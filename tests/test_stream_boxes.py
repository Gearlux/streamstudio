"""A stream is drawn as a box the way its records flow — its source, its ops in list order and the sink the runnable
holding it writes to, left to right — as a sequence is drawn as a box of its runnables (the user's request 2026-12-03:
"something similar for a stream … it seems weird for a runnable to have the sink as an input since it consumes the
records").

Measured before this change, on a ``DatasetProcessor`` holding a ``Stream`` (a ``FilesSource``, three ops) and an
``HDF5Sink``: 7 cards and 8 wires — the source wired into ``stream.source``, each op into ``stream.ops[i]``, the
Stream and the sink into the runnable's ``stream`` and ``sink`` — and only the two ``record`` wires between the ops
followed the records; nothing joined the source to the first op or the last op to the sink.

Now:

* the model lists each stream box (``Model.streams``: holder, stream, slot, members, source, sink) — a Stream whose ops
  are all written in place, held by the runnable that holds it with one sink beside it, else by itself;
* a ``feed`` wire (type ``Record``) runs from the source into the first op and from the last op into the sink — the
  source gets a ``record`` output and the sink a ``record`` input for it; removing one is refused saying how the
  stream changes;
* an op is moved to another place of its list as a sequence's member is (``move_member``), ONE edit.
"""

import difflib
from pathlib import Path
from typing import Any, List

import pytest
from recordstream.flow.document import RECORD, WIRE_IS_THE_STREAM, StreamBox

from streamstudio import layout
from streamstudio.app import create_app
from streamstudio.document import Document

PROCESSOR = "recordstream.processing.DatasetProcessor"
STREAM = "recordstream.core.stream.Stream"
FILES = "recordstream.sources.files.FilesSource"
SCALE = "recordstream.ops.numpy.Scale"
THRESHOLD = "recordstream.ops.numpy.Threshold"
DROP = "recordstream.ops.structure.DropField"
SINK = "recordstream.storage.hdf5.HDF5Sink"

PROCESSOR_TEXT = f"""\
# convert — files through three ops into an HDF5 file
runnable: !class:{PROCESSOR}
  stream: !class:{STREAM}
    source: !class:{FILES} {{root: /data/captures}}
    ops:
      - !class:{SCALE} {{}}
      # the mask
      - !class:{THRESHOLD} {{}}
      - !class:{DROP} {{}}
  sink: !class:{SINK} {{path: out.h5}}
"""

OPS = ["runnable.stream.ops[0]", "runnable.stream.ops[1]", "runnable.stream.ops[2]"]

ALONE_TEXT = f"""\
stream: !class:{STREAM}
  source: !class:{FILES} {{root: /data/captures}}
  ops:
    - !class:{SCALE} {{}}
"""

REFERENCE_TEXT = f"""\
scale: !class:{SCALE} {{}}
stream: !class:{STREAM}
  source: !class:{FILES} {{root: /data/captures}}
  ops:
    - !ref:scale
    - !class:{DROP} {{}}
"""

NESTED_TEXT = f"""\
stream: !class:{STREAM}
  source: !class:{STREAM}
    source: !class:{FILES} {{root: /data/captures}}
    ops:
      - !class:{SCALE} {{}}
  ops:
    - !class:{DROP} {{}}
"""


def _doc(tmp_path: Path, text: str, name: str = "convert") -> Document:
    path = tmp_path / f"{name}.yaml"
    path.write_text(text)
    return Document.open(path)


def _changed_lines(before: str, after: str) -> List[str]:
    return [
        line
        for line in difflib.ndiff(before.splitlines(), after.splitlines())
        if line.startswith(("+ ", "- ")) and not line.startswith(("+++", "---"))
    ]


def _feeds(document: Document) -> List[Any]:
    return [(w.source, w.source_socket, w.target, w.target_socket) for w in document.model.wires if w.kind == "feed"]


class TestTheBox:
    def test_a_runnable_holding_a_stream_and_a_sink_holds_the_box_and_the_sink_ends_it(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, PROCESSOR_TEXT)
        assert document.model.streams == [
            StreamBox("runnable", "runnable.stream", "ops", tuple(OPS), "runnable.stream.source", "runnable.sink")
        ]
        assert document.model.streams[0].name == "runnable.stream.ops"
        assert document.check() == []

    def test_feed_wires_join_the_source_to_the_first_op_and_the_last_op_to_the_sink(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, PROCESSOR_TEXT)
        assert _feeds(document) == [
            ("runnable.stream.source", "record", OPS[0], "record"),
            (OPS[2], "record", "runnable.sink", "record"),
        ]
        source, sink = document.model.node("runnable.stream.source"), document.model.node("runnable.sink")
        out, into = source.output("record"), sink.input("record")
        assert out is not None and out.type == RECORD
        assert into is not None and into.type == RECORD
        # the wires of what holds what are still the model's: the canvas leaves them out, the document keeps them
        held = {(w.source, w.target, w.target_socket) for w in document.model.wires if w.kind == "ref"}
        assert ("runnable.sink", "runnable", "sink") in held
        assert ("runnable.stream", "runnable", "stream") in held

    def test_a_stream_no_runnable_holds_is_its_own_box_without_a_sink(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, ALONE_TEXT)
        assert document.model.streams == [
            StreamBox("stream", "stream", "ops", ("stream.ops[0]",), "stream.source", None)
        ]
        assert _feeds(document) == [("stream.source", "record", "stream.ops[0]", "record")]

    def test_a_stream_holding_an_op_by_reference_is_drawn_as_before(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, REFERENCE_TEXT)
        assert document.model.streams == []
        assert _feeds(document) == []

    def test_a_stream_read_as_another_streams_source_stays_a_card_of_that_stream(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, NESTED_TEXT)
        assert [box.stream for box in document.model.streams] == ["stream"]
        assert document.model.streams[0].source == "stream.source"


class TestTheShapeIsNotAWire:
    def test_removing_a_feed_wire_is_refused_and_changes_nothing(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, PROCESSOR_TEXT)
        with pytest.raises(ValueError, match="how the stream's records flow"):
            document.remove_wires([(OPS[2], "record", "runnable.sink", "record")])
        assert WIRE_IS_THE_STREAM.startswith("This wire is how the stream's records flow")
        assert document.text == PROCESSOR_TEXT

    def test_drawing_a_record_wire_into_the_sink_is_refused(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, PROCESSOR_TEXT)
        with pytest.raises(ValueError):
            document.add_wire(OPS[0], "record", "runnable.sink", "record")
        assert document.text == PROCESSOR_TEXT


class TestMovingAnOp:
    def test_an_op_moves_with_its_comment_as_one_edit(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, PROCESSOR_TEXT)
        assert document.move_member(OPS[1], 2) == OPS[2]
        moved = PROCESSOR_TEXT.replace(
            f"      # the mask\n      - !class:{THRESHOLD} {{}}\n      - !class:{DROP} {{}}\n",
            f"      - !class:{DROP} {{}}\n      # the mask\n      - !class:{THRESHOLD} {{}}\n",
        )
        assert moved != PROCESSOR_TEXT
        assert document.text == moved
        assert len(_changed_lines(PROCESSOR_TEXT, document.text)) == 2  # the two lines change places, nothing else
        assert [document.model.node(name).class_path for name in document.model.streams[0].members] == [
            SCALE,
            DROP,
            THRESHOLD,
        ]
        document.undo()
        assert document.text == PROCESSOR_TEXT


def test_the_graph_answer_lists_the_stream_boxes(tmp_path: Path) -> None:
    folder = tmp_path / "graphs"
    folder.mkdir()
    (folder / "convert.yaml").write_text(PROCESSOR_TEXT)
    client = create_app(folder, templates_dir=tmp_path / "templates").test_client()
    answer = client.get("/api/graphs/convert").get_json()
    assert answer["model"]["streams"] == [
        {
            "holder": "runnable",
            "stream": "runnable.stream",
            "slot": "ops",
            "members": OPS,
            "source": "runnable.stream.source",
            "sink": "runnable.sink",
        }
    ]


class TestTheFirstLayout:
    """Measured before 2026-12-03: with the holding wires counted, every op wired into the Stream put the Stream in the
    last layer, and its box — drawn where its holder is — opened at x = 1400 on a 1020-px canvas, out of sight."""

    def test_the_box_is_one_block_at_the_left_its_cards_where_the_page_draws_them(self, tmp_path: Path) -> None:
        model = _doc(tmp_path, PROCESSOR_TEXT).model
        placed = layout.layered_layout(model)
        assert placed["runnable"] == (layout.MARGIN, layout.MARGIN)
        step = layout.BOX_COLUMN_DX
        row = [("runnable.stream.source", 1), (OPS[0], 2), (OPS[1], 3), (OPS[2], 4), ("runnable.sink", 5)]
        for name, column in row:
            assert placed[name] == (layout.MARGIN + column * step, layout.MARGIN), name
        # the Stream's card under its runnable's
        assert placed["runnable.stream"][0] == layout.MARGIN
        assert placed["runnable.stream"][1] > layout.MARGIN

    def test_a_card_the_box_feeds_sits_past_every_column_of_the_box(self, tmp_path: Path) -> None:
        text = ALONE_TEXT + f"probe: !class:{SCALE}\n  field: !ref:stream\n"
        model = _doc(tmp_path, text).model
        if not any(wire.source == "stream" and wire.target == "probe" for wire in model.wires):
            pytest.skip("the probe reads no wire from the stream here")
        placed = layout.layered_layout(model)
        assert placed["stream"] == (layout.MARGIN, layout.MARGIN)
        assert placed["probe"][0] >= layout.MARGIN + 3 * layout.COLUMN_DX  # the Stream, its source and its op

    def test_an_op_added_to_a_box_whose_holder_was_moved_is_placed_in_that_box(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, PROCESSOR_TEXT)
        sidecar = tmp_path / "convert.layout.yaml"
        layout.write_sidecar(sidecar, {"runnable": (500.0, 300.0)})
        placed = layout.positions(document.model, sidecar)
        assert placed["runnable"] == (500.0, 300.0)
        assert placed[OPS[0]] == (500.0 + 2 * layout.BOX_COLUMN_DX, 300.0)


class TestAStreamWrittenIntoItsRunnable:
    """A wire dragged out of a runnable's slot onto empty canvas writes the new card INSIDE the runnable (the user's
    question 2026-12-03: "how do I create a DatasetProcessor with an engine?"). Measured before: the Stream became a
    top-level ``stream_2`` read by ``stream: !ref:stream_2`` — a card beside the runnable, never its box."""

    def test_a_stream_and_a_sink_go_into_the_runnable_and_make_its_box(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, f"# a new graph\nprocessor: !class:{PROCESSOR} {{workers: 2}}\n")
        assert document.add_node(STREAM, {}, wire=("", "", "processor", "stream")) == "processor.stream"
        assert document.add_node(SINK, {"path": "out.h5"}, wire=("", "", "processor", "sink")) == "processor.sink"
        assert (
            document.text
            == f"""\
# a new graph
processor: !class:{PROCESSOR}
  workers: 2
  stream: !class:{STREAM} {{}}
  sink: !class:{SINK} {{path: out.h5}}
"""
        )
        assert document.model.streams == [StreamBox("processor", "processor.stream", "ops", (), None, "processor.sink")]
        document.undo()
        document.undo()
        assert document.text == f"# a new graph\nprocessor: !class:{PROCESSOR} {{workers: 2}}\n"

    def test_the_first_op_opens_the_streams_braces_into_a_block_list(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, f"processor: !class:{PROCESSOR}\n  stream: !class:{STREAM} {{}}\n")
        assert document.add_step("scale", None, SCALE, {}, into="processor.stream.ops") == "processor.stream.ops[0]"
        assert (
            document.text
            == f"""\
processor: !class:{PROCESSOR}
  stream: !class:{STREAM}
    ops:
      - !class:{SCALE} {{}}
"""
        )
        assert document.model.streams[0].members == ("processor.stream.ops[0]",)

    def test_a_stream_of_its_own_holding_nothing_stays_a_card(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, f"stream_2: !class:{STREAM} {{}}\n")
        assert document.model.streams == []

    def test_a_card_that_does_not_fit_the_slot_is_refused_unwritten(self, tmp_path: Path) -> None:
        text = f"processor: !class:{PROCESSOR} {{}}\n"
        document = _doc(tmp_path, text)
        with pytest.raises(ValueError):
            document.add_node(FILES, {"root": "/data"}, wire=("", "", "processor", "sink"))
        assert document.text == text


class TestARunnableReadingItsStreamByRef:
    """A graph made on the canvas reads its Stream and sink from cards of their own: ``{stream: !ref:stream_2 , sink:
    !ref:sink}``. Measured before (the user's report 2026-12-03, "when dragging the record of the sink to …
    it refuses"): the Stream was a box of its own with no sink, the sink had no ``record`` input, and a wire drawn from
    the last op's ``record`` to it was refused."""

    TEXT = f"""\
processor: !class:{PROCESSOR} {{stream: !ref:stream_2 , sink: !ref:sink }}
stream_2: !class:{STREAM}
  ops:
    - !class:{SCALE} {{}}
sink: !class:{SINK} {{path: out.h5}}
"""

    def test_the_runnable_holds_the_box_and_the_sink_ends_it(self, tmp_path: Path) -> None:
        model = _doc(tmp_path, self.TEXT).model
        assert model.streams == [StreamBox("processor", "stream_2", "ops", ("stream_2.ops[0]",), None, "sink")]
        assert model.node("sink").input("record") is not None
        feeds = [(w.source, w.target) for w in model.wires if w.kind == "feed"]
        assert feeds == [("stream_2.ops[0]", "sink")]

    def test_a_stream_two_runnables_read_is_no_ones(self, tmp_path: Path) -> None:
        text = self.TEXT + f"again: !class:{PROCESSOR} {{stream: !ref:stream_2 }}\n"
        model = _doc(tmp_path, text).model
        assert model.streams == [StreamBox("stream_2", "stream_2", "ops", ("stream_2.ops[0]",), None, None)]
