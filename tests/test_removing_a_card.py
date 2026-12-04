"""Delete removes a CARD — a top-level key the editor added, or a card written in another card's slot — and every
``!ref:`` that reads it whole (the user's request 2026-12-03: "I can't delete the stream_2 and dataset_processor
nodes").

Measured before, on the user's graph with ``dataset_processor: !class:…DatasetProcessor {stream: !ref:stream_2 ,
show_progress: true}`` and ``stream_2: !class:…Stream {}`` added from the canvas: ``remove_steps(["stream_2"])`` was
refused ``'stream_2' is not a flow step (the steps are: [])``, and so was the runnable — Delete knew flow steps and
list members only.
"""

from pathlib import Path

import pytest

from streamstudio.document import Document

PROCESSOR = "recordstream.processing.DatasetProcessor"
STREAM = "recordstream.core.stream.Stream"
FILES = "recordstream.sources.files.FilesSource"
SCALE = "recordstream.ops.numpy.Scale"
SINK = "recordstream.storage.hdf5.HDF5Sink"

ADDED = f"""\
limit: 3
dataset_processor: !class:{PROCESSOR} {{stream: !ref:stream_2 , show_progress: true}}
stream_2: !class:{STREAM} {{}}
"""


def _doc(tmp_path: Path, text: str) -> Document:
    path = tmp_path / "graph.yaml"
    path.write_text(text)
    return Document.open(path)


class TestACardOfItsOwn:
    def test_the_card_goes_and_the_ref_reading_it_goes_with_it_leaving_the_input_open(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, ADDED)
        document.remove_steps(["stream_2"])
        assert document.text == f"limit: 3\ndataset_processor: !class:{PROCESSOR} {{show_progress: true}}\n"
        assert "stream_2" not in document.model.names()

    def test_the_runnable_that_read_it_goes_alone(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, ADDED)
        document.remove_steps(["dataset_processor"])
        assert document.text == f"limit: 3\nstream_2: !class:{STREAM} {{}}\n"

    def test_both_in_one_edit_and_one_undo_brings_both_back(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, ADDED)
        document.remove_steps(["dataset_processor", "stream_2"])
        assert document.text == "limit: 3\n"
        document.undo()
        assert document.text == ADDED

    def test_a_list_item_reading_it_leaves_the_list(self, tmp_path: Path) -> None:
        text = f"""\
scale: !class:{SCALE} {{}}
stream: !class:{STREAM}
  source: !class:{FILES} {{root: /data}}
  ops:
    - !ref:scale
    - !class:{SCALE} {{}}
"""
        document = _doc(tmp_path, text)
        document.remove_steps(["scale"])
        assert (
            document.text
            == f"""\
stream: !class:{STREAM}
  source: !class:{FILES} {{root: /data}}
  ops:
    - !class:{SCALE} {{}}
"""
        )

    def test_a_card_read_inside_a_text_is_refused_naming_the_line(self, tmp_path: Path) -> None:
        text = f'files: !class:{FILES} {{root: /data}}\nstream: !class:{STREAM} {{source: "${{ref:files}}"}}\n'
        document = _doc(tmp_path, text)
        with pytest.raises(ValueError, match=r"graph\.yaml:2:\d+ reads files inside its text"):
            document.remove_steps(["files"])
        assert document.text == text

    def test_the_root_is_refused(self, tmp_path: Path) -> None:
        text = f"""\
stream: !class:{STREAM}
  source: !class:{FILES} {{root: /data}}
contract: !class:recordstream.ops.contract.GraphContract
  name: g
  outputs: {{stream: Stream}}
  delivered: {{stream: !ref:stream }}
"""
        document = _doc(tmp_path, text)
        with pytest.raises(ValueError, match="is the graph's root"):
            document.remove_steps(["contract"])
        assert document.text == text


class TestACardInASlot:
    def test_the_sink_leaves_its_slot(self, tmp_path: Path) -> None:
        text = f"""\
runnable: !class:{PROCESSOR}
  stream: !class:{STREAM}
    source: !class:{FILES} {{root: /data}}
    ops:
      - !class:{SCALE} {{}}
  sink: !class:{SINK} {{path: out.h5}}
"""
        document = _doc(tmp_path, text)
        document.remove_steps(["runnable.sink"])
        assert document.text == text.replace(f"  sink: !class:{SINK} {{path: out.h5}}\n", "")
        assert document.model.streams[0].sink is None
