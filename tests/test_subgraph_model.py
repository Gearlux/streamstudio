"""A subgraph is ONE node on its level and a nested model inside — derived by the same builder.

A ``flow:`` step (or a ``Stream``'s ``ops`` member) whose op is a ``recordstream.flow.subgraph.Subgraph``
marker becomes one node of kind ``subgraph``: ``record`` in, ``record`` and ``op`` out, plus the entry
sockets the engine DERIVES from its inner ops (``consumes`` / ``produces`` / ``flags``), and ``result`` as
its only parameter — ``steps`` is never a form field (measured on the prototype: a form edit of it
flattened the whole block, 18 → 11 lines, 4 → 3 comments). Its inside is ``model.inside[<node>]``: the
inner steps with QUALIFIED names (``prep/grey``; a list member's ``stream.ops[0]/grey``; nested
``prep/inner/x``) at their own ``file:line:col``, plus two ``boundary`` nodes, ``prep/<in>`` (the record the
subgraph receives, and every entry its inside reads from it) and ``prep/<out>`` (the record of the result
step).

The subgraph marker is BUILT while deriving, which is what keeps the canvas's chain check on for a
flow holding one (measured before this change: one subgraph step made the whole flow's check answer
``[]``, hiding a real defect further down), and a refusal of the engine's (``result:`` naming no inner step)
is a located problem at the subgraph.
"""

from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import pytest
from confluid import configurable
from recordstream import Image, Record

from streamstudio.app import _model_dict
from streamstudio.document import Document

MOD = __name__
SUBGRAPH = "recordstream.flow.subgraph.Subgraph"
SCALE = "!class:recordstream.ops.numpy.Scale {source_min: 0.0, source_max: 255.0, target_min: 0.0, target_max: 1.0}"


@configurable(category="op", group="sb-model-test")
class SbMakeSpectrogram:
    """Makes the spectrogram entry from the image."""

    consumes = {"image": "*"}
    produces = {"spectrogram": "*"}

    def __call__(self, record: Record) -> Record:
        return {**record, "spectrogram": record["image"]}


@configurable(category="op", group="sb-model-test")
class SbNeedsSpectrogram:
    """Reads the spectrogram entry, writes a floor.

    Args:
        percentile: The percentile rank.
    """

    consumes = {"spectrogram": "*"}
    produces = {"floor": "*"}

    def __init__(self, percentile: float = 25.0) -> None:
        self.percentile = percentile

    def __call__(self, record: Record) -> Record:
        return {**record, "floor": 0.0}


# The design document's subgraph (DESIGN §0.2), with four comment lines.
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
          op: {SCALE}
      result: scaled
  # the mask
  mask:
    op: !class:recordstream.ops.numpy.Threshold {{low_level: 0.5}}
outputs: mask
"""

PREP_STEPS = f"""\
# the prep steps
grey:
  op: !class:recordstream.ops.image.ConvertMode {{mode: L}}
scaled:
  op: {SCALE}
"""

# One steps file, included by two subgraph steps (DESIGN §0.3.3): no anchor, no !ref — two copies on load.
TWICE_TEXT = f"""\
flow:
  read: {{}}
  prep:
    op: !class:{SUBGRAPH}
      steps:
        include: prep.steps.yaml
      result: scaled
  mask:
    op: !class:recordstream.ops.numpy.Threshold {{low_level: 0.5}}
  prep2:
    from: read
    op: !class:{SUBGRAPH}
      steps:
        include: prep.steps.yaml
outputs: mask
"""

ENTRIES_TEXT = f"""\
flow:
  make:
    op: !class:{MOD}.SbMakeSpectrogram {{}}
  measure:
    op: !class:{SUBGRAPH}
      steps:
        floor:
          op: !class:{MOD}.SbNeedsSpectrogram {{}}
outputs: measure
"""

# The critic's §2.7 shape: an UNRELATED earlier subgraph step used to switch the whole flow's check off.
BLIND_TEXT = f"""\
flow:
  prep:
    op: !class:{SUBGRAPH}
      steps:
        grey:
          op: !class:recordstream.ops.image.ConvertMode {{mode: L}}
  floor:
    op: !class:{MOD}.SbNeedsSpectrogram {{}}
outputs: floor
contract: !class:recordstream.ops.contract.GraphContract {{name: blind, inputs: {{image: Image}}, outputs: {{}}}}
"""

INNER_DEFECT_TEXT = f"""\
flow:
  prep:
    op: !class:{SUBGRAPH}
      steps:
        grey:
          op: !class:recordstream.ops.image.ConvertMode {{mode: L}}
        floor:
          op: !class:{MOD}.SbNeedsSpectrogram {{}}
outputs: prep
contract: !class:recordstream.ops.contract.GraphContract {{name: inner, inputs: {{image: Image}}, outputs: {{}}}}
"""

NO_RESULT_TEXT = f"""\
flow:
  prep:
    op: !class:{SUBGRAPH}
      steps:
        grey:
          op: !class:recordstream.ops.image.ConvertMode {{mode: L}}
      result: nosuch
outputs: prep
"""

NESTED_TEXT = f"""\
flow:
  prep:
    op: !class:{SUBGRAPH}
      steps:
        grey:
          op: !class:recordstream.ops.image.ConvertMode {{mode: L}}
        inner:
          op: !class:{SUBGRAPH}
            steps:
              scaled:
                op: {SCALE}
  mask:
    op: !class:recordstream.ops.numpy.Threshold {{low_level: 0.5}}
outputs: mask
"""

PIPE_TEXT = f"""\
stream: !class:recordstream.core.stream.Stream
  ops:
    - !class:{SUBGRAPH}
      steps:
        grey:
          op: !class:recordstream.ops.image.ConvertMode {{mode: L}}
        scaled:
          op: {SCALE}
    - !class:recordstream.ops.numpy.Threshold {{low_level: 0.5}}
"""


def demo_record() -> Record:
    """The 120x160 demo image of the design: two light rectangles on a dark ground (mask mean 0.2855)."""
    pixels = np.empty((120, 160, 3), dtype=np.uint8)
    pixels[...] = (20, 20, 30)
    pixels[20:71, 15:61] = 230
    pixels[50:106, 90:146] = 200
    return {"image": Image(pixels)}


def _write(folder: Path, name: str, text: str) -> Path:
    path = folder / name
    path.write_text(text)
    return path


def _doc(tmp_path: Path, text: str, name: str = "demo.yaml") -> Document:
    return Document.open(_write(tmp_path, name, text))


def _rows(model: Any) -> List[tuple]:  # a Model: (name, kind) per node
    return [(node.name, node.kind) for node in model.nodes]


def _wires(model: Any) -> List[str]:  # a Model: one "a.x -> b.y [kind]" line per wire
    return [f"{w.source}.{w.source_socket} -> {w.target}.{w.target_socket} [{w.kind}]" for w in model.wires]


class TestUsingOneStepsFileTwice:
    """DESIGN §0.3.3 — ``steps: {include: …}`` twice: two independent insides, no anchor, no !ref."""

    @pytest.fixture
    def document(self, tmp_path: Path) -> Document:
        _write(tmp_path, "prep.steps.yaml", PREP_STEPS)
        return _doc(tmp_path, TWICE_TEXT)

    def test_an_edit_through_one_use_changes_the_shared_file_so_both_uses(
        self, document: Document, tmp_path: Path
    ) -> None:
        main_before = document.text
        document.set_param("prep/scaled", "target_max", 2.0)
        assert document.text == main_before  # the main file is not where the step lives
        steps_file = tmp_path / "prep.steps.yaml"
        assert steps_file.read_text() == PREP_STEPS  # held until Save
        model = document.model
        assert model.node("prep/scaled").params["target_max"].value == 2.0
        assert model.node("prep2/scaled").params["target_max"].value == 2.0
        document.save()
        assert "target_max: 2.0" in steps_file.read_text()


class TestTheJson:
    def test_the_model_json_carries_the_inside_recursively(self, tmp_path: Path) -> None:
        body: Dict[str, Any] = _model_dict(_doc(tmp_path, NESTED_TEXT).model)
        assert set(body) == {"nodes", "wires", "problems", "outputs", "sequences", "streams", "inside", "read_only"}
        assert body["read_only"] == "" and body["inside"]["prep"]["read_only"] == ""
        assert list(body["inside"]) == ["prep"]
        prep = body["inside"]["prep"]
        assert [node["name"] for node in prep["nodes"]] == ["prep/<in>", "prep/grey", "prep/inner", "prep/<out>"]
        assert [node["kind"] for node in prep["nodes"]] == ["boundary", "op", "subgraph", "boundary"]
        assert list(prep["inside"]) == ["prep/inner"]
        assert prep["inside"]["prep/inner"]["inside"] == {}
        assert body["inside"]["prep"]["outputs"] == ["prep/inner"]
