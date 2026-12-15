"""Every document operation takes a QUALIFIED name — a node inside a subgraph is ``prep/grey``.

The operations are the ones a top-level node has, applied to the level the node lives on:

* ``set_param('prep/scaled', …)`` patches that one line (the prototype's measurement: comments 4 → 4);
* ``add_step(name, after='prep/grey', …)`` inserts inside ``prep``'s ``steps:``; ``remove_step('prep/grey')``
  removes there; both follow the ``add_step`` rule for what read the anchor and for ``result:``;
* ``rename_node('prep/grey', 'prep/mono')`` rewrites ONLY ``prep``'s ``steps:`` mapping and its ``result:``
  — a change of prefix is refused — and renaming an OUTER ``grey`` no longer rewrites an inner
  ``from: grey`` (measured before this change: it did, and the saved file stopped running with
  ``flow step 'prep' (a subgraph): Subgraph: step 'mask' reads 'mono' (from: 'mono') …``);
* renaming the subgraph ``prep`` re-keys every ``prep/…`` position and group member (and a group's
  ``parent``), and its undo re-keys them back;
* positions: the inside is laid out on its own, by the same layered rule, keyed by qualified names;
* copy / paste as text inside a subgraph, with the paste rules of the top level; a paste renaming a step
  never reaches into a pasted subgraph's own ``steps:``.
"""

import difflib
from pathlib import Path
from typing import List

import numpy as np
import pytest
from confluid import configurable
from recordstream import Image, Record
from recordstream.flow.graph import FlowGraph

from streamstudio.document import Document
from streamstudio.layout import MARGIN, Group

MOD = __name__
SUBGRAPH = "recordstream.flow.subgraph.Subgraph"
PROBE = "recordstream.ops.debug.PrintRecordOp"
SCALE_OP = "!class:recordstream.ops.numpy.Scale {source_min: 0.0, source_max: 255.0, target_min: 0.0, target_max: 1.0}"

DEMO_TEXT = f"""\
flow:
  prep:
    op: !class:{SUBGRAPH}
      steps:
        # the inside
        grey:
          op: !class:recordstream.ops.image.ConvertMode {{mode: L}}   # to grey
        scaled:
          # to 0..1
          op: {SCALE_OP}
      result: scaled
  # the mask
  mask:
    op: !class:recordstream.ops.numpy.Threshold {{low_level: 0.5}}
outputs: mask
"""

# The critic's names/inline.yaml, in block form: an OUTER step and an INNER step share the name grey.
NAMES_TEXT = f"""\
flow:
  grey:
    op: !class:recordstream.ops.image.ConvertMode {{mode: L}}   # OUTER step named grey
  prep:
    op: !class:{SUBGRAPH}
      steps:
        grey:
          op: {SCALE_OP}
        mask:
          op: !class:recordstream.ops.numpy.Threshold {{low_level: 0.5}}
          from: grey
      result: mask
  boxes:
    op: !class:recordstream.ops.numpy.ConnectedComponents {{}}
    from: prep
outputs: boxes
"""

ONE_STEP_TEXT = f"""\
flow:
  prep:
    op: !class:{SUBGRAPH}
      steps:
        only:
          op: !class:{PROBE} {{label: only}}
  tail:
    op: !class:{PROBE} {{label: tail}}
outputs: tail
"""

BOXES = [(15, 20, 61, 71), (90, 50, 146, 106)]


@configurable(category="op", group="sb-edit-test")
class SbEditNeeds:
    """Reads an entry nothing in the flow makes — so a contract-less flow draws the host's side."""

    consumes = {"spectrogram": "*"}
    produces: dict = {}

    def __call__(self, record: Record) -> Record:
        return record


def demo_record() -> Record:
    pixels = np.empty((120, 160, 3), dtype=np.uint8)
    pixels[...] = (20, 20, 30)
    pixels[20:71, 15:61] = 230
    pixels[50:106, 90:146] = 200
    return {"image": Image(pixels)}


def _doc(tmp_path: Path, text: str, name: str = "demo.yaml") -> Document:
    path = tmp_path / name
    path.write_text(text)
    return Document.open(path)


def _changed(before: str, after: str) -> List[str]:
    """The - / + lines of a unified diff, headers left out."""
    return [
        line
        for line in difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=0)
        if line[:1] in "+-" and line[:3] not in ("+++", "---")
    ]


def _comments(text: str) -> int:
    return sum(1 for line in text.splitlines() if "#" in line)


class TestSetParam:
    def test_an_inner_parameter_patches_its_one_line_and_keeps_every_comment(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, DEMO_TEXT)
        document.set_param("prep/scaled", "target_max", 2.0)
        assert _changed(DEMO_TEXT, document.text) == [
            f"-          op: {SCALE_OP}",
            f"+          op: {SCALE_OP.replace('target_max: 1.0', 'target_max: 2.0')}",
        ]
        assert (_comments(DEMO_TEXT), _comments(document.text)) == (4, 4)
        assert document.model.node("prep/scaled").params["target_max"].value == 2.0
        assert document.dirty and (tmp_path / "demo.yaml").read_text() == DEMO_TEXT
        assert document.check() == []


class TestRename:
    def test_renaming_the_outer_grey_leaves_the_inner_from_and_the_file_runs(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, NAMES_TEXT)
        document.rename_node("grey", "mono")
        assert _changed(NAMES_TEXT, document.text) == [
            "-  grey:",
            "+  mono:",
        ]
        document.save()
        record = FlowGraph.from_yaml(str(tmp_path / "demo.yaml"))._run(demo_record())
        assert record is not None and record["boxes"].boxes == BOXES

    def test_renaming_a_subgraph_rekeys_every_inner_position_and_group_and_undo_rekeys_back(
        self, tmp_path: Path
    ) -> None:
        document = _doc(tmp_path, NAMES_TEXT)
        document.set_positions({"prep": (10.0, 10.0), "prep/grey": (20.0, 20.0), "prep/mask": (30.0, 30.0)})
        groups: List[Group] = [
            {"id": "g1", "title": "inside", "color": "#fff", "nodes": ["prep/grey", "prep/mask"], "parent": "prep"},
            {"id": "g2", "title": "top", "color": "#000", "nodes": ["prep", "boxes"], "parent": ""},
        ]
        document.set_groups(groups)
        document.rename_node("prep", "pre")
        positions = document.positions
        assert (positions["pre"], positions["pre/grey"], positions["pre/mask"]) == (
            (10.0, 10.0),
            (20.0, 20.0),
            (30.0, 30.0),
        )
        assert [(g["nodes"], g["parent"]) for g in document.groups] == [
            (["pre/grey", "pre/mask"], "pre"),
            (["pre", "boxes"], ""),
        ]
        document.undo()
        assert document.positions["prep/grey"] == (20.0, 20.0)
        assert [(g["nodes"], g["parent"]) for g in document.groups] == [
            (["prep/grey", "prep/mask"], "prep"),
            (["prep", "boxes"], ""),
        ]


class TestPositions:
    def test_each_inside_is_laid_out_on_its_own_by_the_layered_rule(self, tmp_path: Path) -> None:
        positions = _doc(tmp_path, DEMO_TEXT).positions
        column = 340.0
        assert positions == {
            "<host>": (MARGIN, 240.0),  # gives the array `mask` reads
            "prep": (MARGIN, MARGIN),
            "mask": (MARGIN + column, MARGIN),
            "prep/<in>": (MARGIN, MARGIN),
            "prep/grey": (MARGIN + column, MARGIN),
            "prep/scaled": (MARGIN + 2 * column, MARGIN),
            "prep/<out>": (MARGIN + 3 * column, MARGIN),
        }

    def test_inner_positions_are_held_and_saved_under_their_qualified_names(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, DEMO_TEXT)
        document.set_positions({"prep/grey": (500.0, 600.0)})
        document.save()
        sidecar = (tmp_path / "demo.layout.yaml").read_text()
        assert "prep/grey: [500.0, 600.0]" in sidecar
        assert Document.open(tmp_path / "demo.yaml").positions["prep/grey"] == (500.0, 600.0)


# ------------------------------------------------------------------------------------------------
# the edge spellings and every refusal
# ------------------------------------------------------------------------------------------------

ONE_LINE_STEPS_TEXT = f"""\
flow:
  prep:
    op: !class:{SUBGRAPH}
      steps: {{grey: {{op: !class:{PROBE} {{label: grey}}}}, scaled: {{op: !class:{PROBE} {{label: scaled}}}}}}
  tail:
    op: !class:{PROBE} {{label: tail}}
outputs: tail
"""

FLOW_STYLE_READER_TEXT = f"""\
flow:
  prep:
    op: !class:{SUBGRAPH}
      steps:
        head:
          op: !class:{PROBE} {{label: head}}
        bare: !class:{PROBE}
        reader: {{op: !class:{PROBE} {{label: reader}}, from: head}}
outputs: prep
"""

READS_TEXT = f"""\
flow:
  probe:
    op: !class:recordstream.ops.image.ConvertMode {{mode: L}}
  level:
    op: !class:recordstream.ops.image.ConvertMode {{mode: L}}
    merge_from: [probe]
  mean:
    op: !class:recordstream.ops.image.ConvertMode {{mode: L}}

  stamp:
    op: !class:{PROBE} {{label: stamp}}
    bind: {{label: mean.mode}}
outputs: stamp
"""

TWO_LISTS_TEXT = f"""\
first: !class:recordstream.core.stream.Stream
  ops:
    - !class:{PROBE} {{label: a}}
    - !class:{PROBE} {{label: b}}
    - _target_: {PROBE}
      label: c

second: !class:recordstream.core.stream.Stream
  ops:
    - !class:{PROBE} {{label: d}}
flow:
  only:
    op: !class:{PROBE} {{label: only}}
outputs: only
"""


class TestStepsFiles:

    def test_a_steps_file_found_by_confluids_search_is_edited_where_it_was_found(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        (tmp_path / "shared.steps.yaml").write_text(f"mono:\n  op: !class:{PROBE} {{label: mono}}\n")
        (tmp_path / "graphs").mkdir()
        monkeypatch.chdir(tmp_path)
        text = (
            f"flow:\n  prep:\n    op: !class:{SUBGRAPH}\n      steps: {{include: shared.steps.yaml}}\noutputs: prep\n"
        )
        document = _doc(tmp_path / "graphs", text)
        document.set_param("prep/mono", "label", "m")
        document.add_step("more", "prep/mono", PROBE, {})
        document.save()
        assert "more:" in (tmp_path / "shared.steps.yaml").read_text()

    def test_a_steps_file_held_but_not_saved_moves_with_save_as(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, DEMO_TEXT)
        document.extract_steps("prep", tmp_path / "prep.steps.yaml")
        (tmp_path / "elsewhere").mkdir()
        document.save_as(tmp_path / "elsewhere" / "demo.yaml")
        assert "      steps: {include: ../prep.steps.yaml}\n" in document.text
        assert (tmp_path / "prep.steps.yaml").is_file()
        assert document.check() == []
