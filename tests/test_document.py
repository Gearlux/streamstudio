"""The confluid document is the only truth: a canvas MODEL is derived from it, and every edit
patches the line a marker came from — never a re-dump.

The scope (``docs/rewrite.md`` §2.1, §5) measured what a re-dump costs: the shipped Bluetooth
pane, 275 lines with 148 of them comments, comes back as 179 lines with 0 comments and its
``$DATA_ROOT`` baked in. So ``Document`` reads text, derives nodes/wires/problems from
``confluid.load(text, until="document")``, and writes back by patching the located line.

Every test runs on synthetic documents built from recordstream's own ops and the small classes
defined in this module (spelled ``!class:<this module>.<Class>``). A domain's shipped graphs are
pinned in that domain's own suite: it depends on this package, never the reverse.
"""

import sys
import types
from pathlib import Path
from typing import Annotated, Any, Dict, List, Literal, Optional, Tuple

import confluid
import pytest
import yaml
from annotated_types import Interval
from confluid import configurable
from pydantic import Field
from recordstream import Algorithm, Image, Label, Mask, Record, register_item, returns
from recordstream.flow.document import Model
from recordstream.flow.settings import settings_path

import streamstudio
from streamstudio.document import Document
from streamstudio.layout import Group, read_groups, read_sidecar, write_sidecar

MOD = __name__


# ------------------------------------------------------------------------------------------------
# synthetic ops — the documents below spell them as !class:<MOD>.<Class>
# ------------------------------------------------------------------------------------------------


@configurable(category="op", group="doc-test")
class DocGain:
    """Scale the image entry — a plain op declaring its interface by NAME.

    Args:
        gain: The multiplier.
        requires: The flag that gates this step (blank = always runs).
        offset: Added after the multiplication.
    """

    consumes = {"image": "Image"}
    produces = {"image": "Image"}

    def __init__(self, gain: float = 1.0, requires: str = "", offset: float = 0.0) -> None:
        self.gain = gain
        self.requires = requires
        self.offset = offset

    def __call__(self, record: Record) -> Record:
        return {**record, "image": record["image"] * self.gain + self.offset}


@configurable(category="op", group="doc-test")
class DocRuled:
    """A rule and a level only one of its values reads.

    Args:
        rule: How to decide.
        level: The ``fixed`` rule's level.
    """

    consumes: Dict[str, str] = {}
    produces: Dict[str, str] = {}

    def __init__(
        self,
        rule: Literal["fixed", "median"] = "median",
        level: Annotated[
            float, Interval(ge=-250.0, le=50.0), Field(json_schema_extra={"applies_when": {"rule": ["fixed"]}})
        ] = -150.0,
    ) -> None:
        self.rule = rule
        self.level = level

    def __call__(self, record: Record) -> Record:
        return record


@configurable(category="op", group="doc-test")
class DocDecide:
    """A TEST node: raises one of two outcomes and reports what it found.

    Args:
        level: The mean above which the image counts as bright.
        requires: The flag that gates this step.
        margin: A tolerance around the level.
    """

    consumes = {"image": "Image"}
    produces: Dict[str, str] = {}
    flags = ("bright", "dark")
    reports = "decide"

    def __init__(self, level: float = 0.5, requires: str = "", margin: float = 0.0) -> None:
        self.level = level
        self.requires = requires
        self.margin = margin

    def __call__(self, record: Record) -> Record:
        return record


@configurable(category="op", group="doc-test")
class DocMode:
    """An op with a closed Literal — the refused-value case.

    Args:
        mode: fast or slow.
        requires: The flag that gates this step.
    """

    consumes = {"image": "Image"}
    produces = {"image": "Image"}

    def __init__(self, mode: Literal["fast", "slow"] = "fast", requires: str = "") -> None:
        self.mode = mode
        self.requires = requires

    def __call__(self, record: Record) -> Record:
        return record


@configurable(category="op", group="doc-test")
class DocNeedsSpectrogram:
    """Consumes an entry no synthetic op produces — the add_step refusal.

    Args:
        percentile: The percentile rank.
    """

    consumes = {"spectrogram": "*"}
    produces = {"floor": "*"}

    def __init__(self, percentile: float = 25.0) -> None:
        self.percentile = percentile

    def __call__(self, record: Record) -> Record:
        return record


@configurable(category="op", group="doc-test")
class DocBackground(Algorithm):
    """The background level of the image.

    Args:
        percentile: Percentile rank across the per-row medians.
    """

    percentile: float = 25.0

    @returns("background")
    def compute(self, image: Image) -> float:
        """One record's ``background``.

        Args:
            image: The image to read.

        Returns:
            background: The background level.
        """
        return 1.0


@configurable(category="op", group="doc-test")
class DocMaskFrom(Algorithm):
    """Cells above a threshold, as a mask.

    Args:
        threshold: Cells above it are set.
    """

    threshold: float = 0.5

    @returns("mask")
    def compute(self, image: Image) -> Mask:
        """One record's ``mask``.

        Args:
            image: The image to threshold.

        Returns:
            mask: True where the cell is above the threshold.
        """
        return Mask(image > self.threshold)


@configurable(category="op", group="doc-test")
class DocDecodeImage(Algorithm):
    """Produce an image (a stand-in decoder)."""

    @returns("image")
    def compute(self) -> Image:
        """What it gives.

        Returns:
            image: The decoded image.
        """
        return Image([[0]])


@configurable(category="op", group="doc-test")
class DocCountLabel(Algorithm):
    """Consume a label (a stand-in counter)."""

    @returns("count")
    def compute(self, label: Label) -> int:
        """One record's ``count``.

        Args:
            label: The label to count.

        Returns:
            count: How many.
        """
        return 1


@register_item
class DocBigImage(Image):
    """A registered SUBCLASS of Image — an output of this type meets an Image input."""


@configurable(category="op", group="doc-test")
class DocDecodeBig(Algorithm):
    """Produce a DocBigImage under the entry ``image``."""

    @returns("image")
    def compute(self) -> DocBigImage:
        """What it gives.

        Returns:
            image: The decoded big image.
        """
        return DocBigImage([[0]])


@configurable(category="source", group="doc-test")
class DocSource:
    """A source that yields nothing — its ``root`` keeps a ``$VAR``.

    Args:
        root: Where the files are.
    """

    def __init__(self, root: str = "") -> None:
        self.root = root

    def __iter__(self) -> Any:
        return iter(())


class DocRefuse:
    """V1 of the CON case: three parameters, no ``note``.

    Args:
        max_band_hz: The widest band.
        max_duration_s: The longest window.
        hint: What the signal occupies, in words.
    """

    def __init__(self, max_band_hz: float = 0.0, max_duration_s: float = 0.0, hint: str = "") -> None:
        self.max_band_hz = max_band_hz
        self.max_duration_s = max_duration_s
        self.hint = hint

    def __call__(self, record: Record) -> Record:
        return record


class DocRefuseV2:
    """V2 of the CON case: ``note`` added as the FIRST parameter.

    Args:
        note: Free text shown in the refusal.
        max_band_hz: The widest band.
        max_duration_s: The longest window.
        hint: What the signal occupies, in words.
    """

    def __init__(self, note: str = "", max_band_hz: float = 0.0, max_duration_s: float = 0.0, hint: str = "") -> None:
        self.note = note
        self.max_band_hz = max_band_hz
        self.max_duration_s = max_duration_s
        self.hint = hint

    def __call__(self, record: Record) -> Record:
        return record


# ------------------------------------------------------------------------------------------------
# documents
# ------------------------------------------------------------------------------------------------

# A flow WITHOUT a contract: what its head consumes comes from the host, drawn as ONE node '<host>'.
# Ten comment lines, a $VAR the resolver leaves alone, block AND one-line flow forms.
FLOW_TEXT = f"""\
# 0 ten comment lines in all
# 1 the graph
# 2 a comment
data: !class:{MOD}.DocSource {{root: $DATA_ROOT/pets}}
flow:
  gain:
    # 3 the first step reads the host's image
    op: !class:{MOD}.DocGain {{gain: 2.0}}
  floor:
    # 4 the background level
    op: !class:{MOD}.DocBackground
      percentile: 30.0   # 5 a trailing comment survives too
    from: gain
  decide:
    # 6 the decision
    op: !class:{MOD}.DocDecide
      level: 0.5
    from: floor
  bright:
    # 7 one branch
    op: !class:{MOD}.DocGain
      gain: 0.5
      requires: bright
    from: decide
  mask:
    # 8 reads the floor's output through a bind
    op: !class:{MOD}.DocMaskFrom {{}}
    from: bright
    bind: {{threshold: floor.background}}
  # 9 the output
outputs: mask
# 10 the end
"""

# The same flow rooted in a contract: the host's record is declared, so the chain can be REFUSED by name.
# The root is APPENDED after the flow, the shape that builds: placed before it, the flow's own top-level
# ``outputs: mask`` line is a GraphContract parameter too and confluid gives it to the contract (the
# document is resolved in order, last spec wins) — CONTRACT_FIRST_TEXT below is that shape.
_CONTRACT_ROOT = """\
contract: !class:recordstream.ops.contract.GraphContract
  name: doc view
  inputs: {image: Image}
  outputs: {}
"""
CONTRACT_FLOW_TEXT = (
    f"""\
flow:
  gain:
    op: !class:{MOD}.DocGain {{gain: 2.0}}
  floor:
    op: !class:{MOD}.DocBackground
      percentile: 30.0
    from: gain
  decide:
    op: !class:{MOD}.DocDecide
      level: 0.5
    from: floor
  bright:
    op: !class:{MOD}.DocGain
      gain: 0.5
      requires: bright
    from: decide
  mask:
    op: !class:{MOD}.DocMaskFrom {{}}
    from: bright
    bind: {{threshold: floor.background}}
outputs: mask
"""
    + _CONTRACT_ROOT
)

# The shape that does NOT build (measured 2026-09-28 on the shipped Bluetooth pane).
CONTRACT_FIRST_TEXT = _CONTRACT_ROOT + CONTRACT_FLOW_TEXT[: -len(_CONTRACT_ROOT)]

# A graph whose `app:` block names one parameter as its SETTING — a pane's shape; three comment lines.
SETTINGS_TEXT = f"""\
# a pane with one setting
flow:
  size:
    # the window's limits
    op: !class:{MOD}.DocRefuse
      max_band_hz: 6.0e6   # the setting the app block names
      hint: a packet is at most 2 MHz wide
  gain:
    # reads the host's image
    op: !class:{MOD}.DocGain {{gain: 2.0}}
    from: size
outputs: gain
app:
  inputs:
    - [DocRefuse, max_band_hz]
  outputs: [DocGain]
"""

# A contract-rooted SOURCE graph in the twins' shape: the root keyed `contract`, never after the slot.
SOURCE_TEXT = f"""\
stream: !class:recordstream.core.stream.Stream
  source: !class:{MOD}.DocSource {{root: $DATA_ROOT/pets}}
  ops:
    - !class:recordstream.ops.numpy.Threshold {{low_level: 0.5}}
    - !class:recordstream.ops.numpy.ConnectedComponents {{}}
names: !class:recordstream.ops.contract.ClassNamesOutput {{names: [cat, dog]}}
contract: !class:recordstream.ops.contract.GraphContract
  name: doc source
  inputs: {{files: "List[str]"}}
  outputs: {{stream: Stream, classes: "List[str]"}}
  records: {{input: Image}}
  delivered:
    stream: !ref:stream
    classes: !ref:names
"""

JOINT_TEXT = f"""\
joint: !class:recordstream.core.stream.JointStream
  streams:
    - !class:recordstream.core.stream.Stream
      source: !class:{MOD}.DocSource {{root: /a}}
    - !class:recordstream.core.stream.Stream
      source: !class:{MOD}.DocSource {{root: /b}}
"""

MISMATCH_TEXT = f"""\
flow:
  decode:
    op: !class:{MOD}.DocDecodeImage {{}}
  count:
    op: !class:{MOD}.DocCountLabel {{keys: {{label: image}}}}
    from: decode
"""

SUBCLASS_TEXT = f"""\
flow:
  decode:
    op: !class:{MOD}.DocDecodeBig {{}}
  floor:
    op: !class:{MOD}.DocBackground {{}}
    from: decode
"""


# a flow whose subgraph reads its steps from ``prep.steps.yaml`` — and a steps file whose brace on line 2 never closes,
# so PyYAML stops at line 3, column 7 (the ``:`` after ``scaled``)
INCLUDING_TEXT = """\
flow:
  prep:
    op: !class:recordstream.flow.subgraph.Subgraph
      steps:
        include: prep.steps.yaml
      result: scaled
outputs: prep
"""

UNCLOSED_STEPS_TEXT = """\
grey:
  op: !class:recordstream.ops.image.ConvertMode {mode: L, oops
scaled:
  op: !class:recordstream.ops.numpy.Scale {source_min: 0.0, source_max: 255.0}
"""


_GROUP: Group = {"id": "g1", "title": "front end", "color": "#335", "nodes": ["gain", "floor"]}


def _write(tmp_path: Path, text: str, name: str = "graph.yaml") -> Path:
    path = tmp_path / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def _open(tmp_path: Path, text: str, name: str = "graph.yaml") -> Document:
    return Document.open(_write(tmp_path, text, name))


def _wires(model: Model, kind: Optional[str] = None) -> List[Tuple[str, str, str, str]]:
    return [(w.source, w.source_socket, w.target, w.target_socket) for w in model.wires if kind in (None, w.kind)]


def _comment_lines(text: str) -> int:
    return sum(1 for line in text.splitlines() if line.lstrip().startswith("#"))


def _line_of(text: str, needle: str) -> int:
    """1-based line number of the first line containing ``needle``."""
    for number, line in enumerate(text.splitlines(), start=1):
        if needle in line:
            return number
    raise AssertionError(f"{needle!r} not in text")


@pytest.fixture
def fake_layout(monkeypatch: pytest.MonkeyPatch) -> types.ModuleType:
    """A stand-in ``streamstudio.layout`` with the exact API the parallel agent ships.

    The document imports it lazily, so these tests never depend on the real module existing;
    the sidecar is a plain YAML ``{name: [x, y]}`` file with no ``groups:`` block (the real
    module's groups are pinned in ``test_layout.py`` and through the routes in ``test_app.py``).
    """
    mod = types.ModuleType("streamstudio.layout")

    def layered_layout(model: Model) -> Dict[str, Tuple[float, float]]:
        return {node.name: (float(index * 100), 0.0) for index, node in enumerate(model.nodes)}

    def read_sidecar(path: Path) -> Dict[str, Tuple[float, float]]:
        if not path.exists():
            return {}
        loaded = yaml.safe_load(path.read_text()) or {}
        return {str(k): (float(v[0]), float(v[1])) for k, v in loaded.items()}

    def write_sidecar(
        path: Path,
        positions: Dict[str, Tuple[float, float]],
        groups: Optional[List[Any]] = None,
        sides: Optional[Dict[str, Any]] = None,
        directions: Optional[Dict[str, str]] = None,
    ) -> None:
        assert not groups and not sides and not directions, "the stand-in's sidecar holds positions only"
        path.write_text(yaml.safe_dump({k: [x, y] for k, (x, y) in positions.items()}, sort_keys=False))

    def read_groups(path: Path) -> List[Any]:  # the stand-in's sidecar has no groups block
        return []

    def read_sides(path: Path) -> Dict[str, Any]:  # nor a sides block
        return {}

    def read_directions(path: Path) -> Dict[str, str]:  # nor a directions block
        return {}

    def rename_member(groups: List[Any], old: str, new: str) -> List[Any]:
        return list(groups)

    def positions(
        model: Model,
        sidecar: Path,
        *,
        kept: Optional[Dict[str, Tuple[float, float]]] = None,
        directions: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Tuple[float, float]]:
        kept = read_sidecar(sidecar) if kept is None else dict(kept)
        laid = layered_layout(model)
        return {node.name: kept.get(node.name, laid[node.name]) for node in model.nodes}

    mod.layered_layout = layered_layout  # type: ignore[attr-defined]
    mod.read_sidecar = read_sidecar  # type: ignore[attr-defined]
    mod.write_sidecar = write_sidecar  # type: ignore[attr-defined]
    mod.positions = positions  # type: ignore[attr-defined]
    mod.read_groups = read_groups  # type: ignore[attr-defined]
    mod.read_sides = read_sides  # type: ignore[attr-defined]
    mod.read_directions = read_directions  # type: ignore[attr-defined]
    mod.rename_member = rename_member  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "streamstudio.layout", mod)
    monkeypatch.setattr(streamstudio, "layout", mod, raising=False)
    return mod


# ------------------------------------------------------------------------------------------------
# derive
# ------------------------------------------------------------------------------------------------


# ------------------------------------------------------------------------------------------------
# problems
# ------------------------------------------------------------------------------------------------


# ------------------------------------------------------------------------------------------------
# a problem keeps its line in a folder whose name has a space
# ------------------------------------------------------------------------------------------------

#: A graph whose key ``flow`` is written twice: confluid refuses it while it LOADS, with the location in the message
#: only (``duplicate key 'flow' at <file>:5:1``) — no YAML mark.
DUPLICATE_KEY_TEXT = """\
flow:
  a:
    op: !class:recordstream.ops.numpy.Threshold {}
outputs: a
flow: {}
"""

#: The steps INCLUDING_TEXT includes, sound.
STEPS_TEXT = """\
grey:
  op: !class:recordstream.ops.image.ConvertMode {mode: L}
scaled:
  op: !class:recordstream.ops.numpy.Scale {source_min: 0.0, source_max: 255.0}
"""

#: The same steps with ``grey`` written twice (line 5): a load error located in the steps file by its message only.
DUPLICATE_STEPS_TEXT = STEPS_TEXT + "grey:\n  op: !class:recordstream.ops.image.ConvertMode {mode: L}\n"

SPACED = ["nospace", "with space"]


# ------------------------------------------------------------------------------------------------
# a missing included file is named by the file that includes it, searched from that file's folder
# ------------------------------------------------------------------------------------------------


class TestEveryLoadHandsConfluidTheGraphsPath:
    """confluid reads the graph as the FILE it is — its path — with the text the editor holds for it, and every other
    held file, as ``texts=``: so an include is read beside the file that names it, never beside ``<cwd>/string.yaml``,
    and what is loaded is what the editor shows, saved or not."""

    def test_the_path_and_every_held_text_the_graphs_own_included(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        path = _write(tmp_path, INCLUDING_TEXT, "demo.yaml")
        _write(tmp_path, STEPS_TEXT, "prep.steps.yaml")
        real_load = confluid.load
        calls: List[Tuple[Tuple[Any, ...], Dict[str, Any]]] = []

        def load(*args: Any, **kwargs: Any) -> Any:  # confluid.load's own arguments and answer
            calls.append((args, kwargs))
            return real_load(*args, **kwargs)

        monkeypatch.setattr(confluid, "load", load)
        document = Document.open(path)
        assert document.check() == []
        document.set_param("prep/grey", "mode", "RGB")  # an edit of the included file: the editor holds it now
        steps = (tmp_path / "prep.steps.yaml").resolve()
        assert len(calls) >= 4
        assert {args for args, _kwargs in calls} == {(path.resolve(),)}
        assert calls[0][1]["texts"] == {path.resolve(): INCLUDING_TEXT}
        held = calls[-1][1]["texts"]
        assert held == {Path(key): text for key, text in document.held()["texts"].items()}
        assert set(held) == {path.resolve(), steps} and "{mode: RGB}" in held[steps]

    def test_a_graph_opened_through_a_symlink_names_the_real_file_and_still_edits(self, tmp_path: Path) -> None:
        """confluid names a file by its resolved path — the steps files always were; the graph's own nodes now are
        too (measured before 2026-09-30: ``link/demo.yaml:3:9`` for the graph's node beside ``real/prep.steps.yaml:2:7``
        for its steps). The message still starts with the path the graph was opened by, and edits land."""
        real = tmp_path / "real"
        _write(real, INCLUDING_TEXT, "demo.yaml")
        _write(real, STEPS_TEXT, "prep.steps.yaml")
        (tmp_path / "link").symlink_to(real)
        document = Document.open(tmp_path / "link" / "demo.yaml")
        assert document.model.node("prep").loc == f"{real / 'demo.yaml'}:3:9"
        assert document.model.inside_of("prep").node("prep/grey").loc == f"{real / 'prep.steps.yaml'}:2:7"
        document.set_param("prep", "result", "grey")
        document.set_param("prep/grey", "mode", "RGB")
        assert "result: grey" in document.text and document.check() == []
        document.save()
        assert "result: grey" in (real / "demo.yaml").read_text()
        assert "{mode: RGB}" in (real / "prep.steps.yaml").read_text()


#: A Stream whose second op is a subgraph including ``prep.steps.yaml`` — Copy of ``stream.ops[1]`` inlines it.
LIST_MEMBER_INCLUDING_TEXT = """\
stream: !class:recordstream.core.stream.Stream
  ops:
    - !class:recordstream.ops.debug.PrintRecordOp {label: a}
    - !class:recordstream.flow.subgraph.Subgraph
      steps:
        include: prep.steps.yaml
      result: scaled
"""

#: A subgraph whose steps are written inline, one of them a subgraph including ``prep.steps.yaml`` — Save as
#: template of ``prep`` inlines that nested include.
NESTED_INCLUDING_TEXT = """\
flow:
  prep:
    op: !class:recordstream.flow.subgraph.Subgraph
      steps:
        inner:
          op: !class:recordstream.flow.subgraph.Subgraph
            steps:
              include: prep.steps.yaml
            result: scaled
      result: inner
outputs: prep
"""


class TestAGraphFileThatIsASymbolicLink:
    """``served/demo.yaml`` is a symbolic link to ``shared/demo.yaml``; ``shared/prep.steps.yaml`` says ``mode: L``
    and a different ``served/prep.steps.yaml`` says ``mode: RGB``. confluid loads the graph by its real path, so
    the canvas, Check graph, an edit and a run read ``shared/prep.steps.yaml`` (L). Measured 2026-09-30, before the
    fix: Copy and Save as template read the steps file beside the LINK — ``{mode: RGB}`` — and with no steps file
    beside the link they failed (``the steps file 'prep.steps.yaml' does not exist``) while the graph loaded clean.
    Every case runs with the other file beside the link and without it: both must take the file the canvas shows."""

    @staticmethod
    def _linked(tmp_path: Path, text: str, beside: bool) -> Document:
        shared, served = tmp_path / "shared", tmp_path / "served"
        _write(shared, text, "demo.yaml")
        _write(shared, STEPS_TEXT, "prep.steps.yaml")
        served.mkdir()
        if beside:
            _write(served, STEPS_TEXT.replace("mode: L", "mode: RGB"), "prep.steps.yaml")
        (served / "demo.yaml").symlink_to(shared / "demo.yaml")
        document = Document.open(served / "demo.yaml")
        assert document.check() == []
        return document


class TestSetParam:

    def test_a_refused_value_leaves_the_file_unchanged_and_names_the_location(self, tmp_path: Path) -> None:
        text = f"flow:\n  m:\n    op: !class:{MOD}.DocMode\n      mode: fast\n"
        path = _write(tmp_path, text)
        doc = Document.open(path)
        with pytest.raises(ValueError) as refusal:
            doc.set_param("m", "mode", "hybrid")
        assert f"{path}:3:9" in str(refusal.value)
        assert "'fast' or 'slow'" in str(refusal.value)
        assert doc.text == text
        assert path.read_text() == text
        assert doc.undo() is False  # nothing was pushed

    def test_a_setting_goes_to_the_settings_file_and_a_parameter_patches_one_line(self, tmp_path: Path) -> None:
        """A graph whose ``app:`` block names its settings (the shape of a domain's pane, measured first on one of 457
        lines, 259 of them comments): ``set_param`` on a parameter the block does not name changes ONE line and every
        comment survives; on one it names — a SETTING — the graph's text stays whole and the value goes to the
        settings file."""
        path = _write(tmp_path, SETTINGS_TEXT, "pane.yaml")
        doc = Document.open(path)
        before = doc.text
        comments = _comment_lines(before)
        assert comments == 3
        doc.set_param("size", "hint", "a packet")
        after = doc.text
        assert _comment_lines(after) == comments
        differing = [(a, b) for a, b in zip(before.splitlines(), after.splitlines()) if a != b]
        assert differing == [("      hint: a packet is at most 2 MHz wide", "      hint: a packet")]
        assert len(after.splitlines()) == len(before.splitlines())
        doc.set_param("size", "max_band_hz", 30.0e6)
        assert doc.text == after + "include: pane.settings.yaml\n", "a setting only names its file in the graph"
        assert doc.model.node("size").params["max_band_hz"].value == 30.0e6
        doc.save()
        assert settings_path(path).read_text() == "flow.size.op.max_band_hz: 30000000.0\n"
        assert path.read_text() == after + "include: pane.settings.yaml\n"


# ------------------------------------------------------------------------------------------------
# steps
# ------------------------------------------------------------------------------------------------


class TestSteps:

    def test_add_step_is_refused_before_writing_when_its_input_nothing_produces(self, tmp_path: Path) -> None:
        path = _write(tmp_path, CONTRACT_FLOW_TEXT)
        doc = Document.open(path)
        with pytest.raises(ValueError) as refusal:
            doc.add_step("spec", after="gain", class_path=f"{MOD}.DocNeedsSpectrogram", params={"percentile": 30})
        assert "DocNeedsSpectrogram needs the record entry 'spectrogram', which nothing before it produces" in str(
            refusal.value
        )
        assert doc.text == CONTRACT_FLOW_TEXT
        assert path.read_text() == CONTRACT_FLOW_TEXT
        assert doc.undo() is False


# ------------------------------------------------------------------------------------------------
# rename
# ------------------------------------------------------------------------------------------------


class TestRename:
    def test_rename_moves_the_key_every_from_and_bind_and_the_sidecar_entry(
        self, tmp_path: Path, fake_layout: types.ModuleType
    ) -> None:
        path = _write(tmp_path, CONTRACT_FLOW_TEXT)
        sidecar = path.with_suffix(".layout.yaml")
        sidecar.write_text("floor: [10, 20]\ngain: [0, 0]\n")
        doc = Document.open(path)
        doc.rename_node("floor", "level")
        assert "  level:\n" in doc.text and "  floor:\n" not in doc.text
        assert "    from: level\n" in doc.text
        assert "    bind: {threshold: level.background}\n" in doc.text
        assert [n.name for n in doc.model.nodes] == ["contract", "gain", "level", "decide", "bright", "mask", "<host>"]
        assert doc.positions["level"] == (10.0, 20.0)
        assert "floor" not in doc.positions
        assert doc.check() == []
        doc.save()
        assert yaml.safe_load(sidecar.read_text()) == {name: [x, y] for name, (x, y) in doc.positions.items()}
        assert "floor" not in yaml.safe_load(sidecar.read_text())


# ------------------------------------------------------------------------------------------------
# history
# ------------------------------------------------------------------------------------------------


class TestHistory:
    def test_undo_and_redo_walk_across_every_edit_path(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, CONTRACT_FLOW_TEXT)
        t0 = doc.text
        doc.set_param("floor", "percentile", 40.0)
        t1 = doc.text
        doc.add_step("floor2", after="gain", class_path=f"{MOD}.DocBackground", params={})
        t2 = doc.text
        doc.rename_node("decide", "test")
        t3 = doc.text
        assert doc.undo() and doc.text == t2
        assert doc.undo() and doc.text == t1
        assert doc.undo() and doc.text == t0
        assert doc.undo() is False
        assert doc.redo() and doc.text == t1
        assert doc.redo() and doc.text == t2
        assert doc.redo() and doc.text == t3
        assert doc.redo() is False
        assert [n.name for n in doc.model.nodes] == [
            "contract",
            "gain",
            "floor2",
            "floor",
            "test",
            "bright",
            "mask",
            "<host>",
        ]

    def test_undoing_a_rename_restores_the_old_names_position_and_group(self, tmp_path: Path) -> None:
        """Measured before the fix: undo restored the TEXT only — the sidecar stayed keyed by the new name,
        so the node was laid out afresh, its saved position was dropped and its group named a member that
        no longer exists. Each history entry now carries the rename it made; undo and redo re-key."""
        doc = _open(tmp_path, CONTRACT_FLOW_TEXT)
        write_sidecar(doc.sidecar_path, {"gain": (500.0, 500.0)}, groups=[_GROUP])
        doc.rename_node("gain", "amp")
        assert doc.positions["amp"] == (500.0, 500.0)
        assert doc.undo()
        assert doc.positions["gain"] == (500.0, 500.0) and "amp" not in doc.positions
        assert doc.groups[0].get("nodes") == ["gain", "floor"]
        doc.save()
        assert read_sidecar(doc.sidecar_path)["gain"] == (500.0, 500.0)
        assert "amp" not in read_sidecar(doc.sidecar_path)
        assert read_groups(doc.sidecar_path)[0].get("nodes") == ["gain", "floor"]
        assert doc.redo()
        assert doc.positions["amp"] == (500.0, 500.0)
        assert doc.groups[0].get("nodes") == ["amp", "floor"]

    def test_a_move_made_after_a_rename_survives_the_renames_undo(self, tmp_path: Path) -> None:
        """Positions are the page's state, not the document's: undo re-keys the CURRENT positions rather
        than restoring old ones, so a node moved after the rename keeps its new place under its old name."""
        doc = _open(tmp_path, CONTRACT_FLOW_TEXT)
        write_sidecar(doc.sidecar_path, {"gain": (500.0, 500.0)})
        doc.rename_node("gain", "amp")
        doc.set_positions({**doc.positions, "amp": (700.0, 700.0)})
        assert doc.undo()
        assert doc.positions["gain"] == (700.0, 700.0)

    def test_undoing_an_edit_that_renames_nothing_leaves_positions_and_groups_alone(self, tmp_path: Path) -> None:
        """CON case: only a rename's undo re-keys; undoing a parameter edit moves nothing."""
        doc = _open(tmp_path, CONTRACT_FLOW_TEXT)
        write_sidecar(doc.sidecar_path, {"gain": (500.0, 500.0)}, groups=[_GROUP])
        doc.set_positions({**doc.positions, "floor": (900.0, 100.0)})
        before = doc.positions
        doc.set_param("floor", "percentile", 40.0)
        assert doc.undo()
        assert doc.positions == before
        assert doc.groups[0].get("nodes") == ["gain", "floor"]

    def test_the_ring_holds_fifty_edits(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, CONTRACT_FLOW_TEXT)
        assert doc.history_depth == 50
        texts = [doc.text]
        for i in range(60):
            doc.set_param("floor", "percentile", float(i))
            texts.append(doc.text)
        undone = 0
        while doc.undo():
            undone += 1
        assert undone == 50
        assert doc.text == texts[10]

    def test_a_new_edit_clears_the_redo_side(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, CONTRACT_FLOW_TEXT)
        doc.set_param("floor", "percentile", 1.0)
        doc.set_param("floor", "percentile", 2.0)
        assert doc.undo()
        doc.set_param("floor", "percentile", 3.0)
        assert doc.redo() is False
        assert "percentile: 3.0" in doc.text


# ------------------------------------------------------------------------------------------------
# naming
# ------------------------------------------------------------------------------------------------


class TestNaming:

    def test_an_include_brings_nodes_from_the_included_file_and_set_param_writes_that_file(
        self, tmp_path: Path
    ) -> None:
        """Decision: an included node is edited in the file it came from. ``source_file`` names it,
        ``set_param`` patches that text, and ``save()`` writes every file the document spans — the
        main one and the included one alike; nothing is written before ``save()``.
        """
        sub = tmp_path / "subflow.yaml"
        sub_text = (
            f"floor: !class:{MOD}.DocBackground {{percentile: 30.0}}\n"
            f"level:\n  op: !class:{MOD}.DocDecide {{level: 0.3}}\n  from: floor\n"
        )
        sub.write_text(sub_text)
        main_text = (
            "contract: !class:recordstream.ops.contract.GraphContract\n"
            "  name: doc view\n"
            "  inputs: {image: Image}\n"
            "  outputs: {}\n"
            "flow:\n"
            "  include: subflow.yaml\n"
            "  again:\n"
            f"    op: !class:{MOD}.DocGain {{gain: 2.0}}\n"
            "    from: level\n"
            "outputs: again\n"
        )
        main = _write(tmp_path, main_text, "main.yaml")
        doc = Document.open(main)
        model = doc.model
        assert [n.name for n in model.nodes] == ["contract", "floor", "level", "again", "<host>"]
        assert model.node("floor").source_file == str(sub.resolve())
        assert model.node("floor").loc == f"{sub.resolve()}:1:8"
        assert model.node("again").source_file == str(main)
        assert doc.files == [main.resolve(), sub.resolve()]
        assert _wires(model, "record") == [
            ("floor", "record", "level", "record"),
            ("level", "record", "again", "record"),
        ]
        doc.set_param("floor", "percentile", 45.0)
        assert doc.model.node("floor").params["percentile"].value == 45.0
        assert sub.read_text() == sub_text  # nothing written yet
        assert main.read_text() == main_text
        doc.save()
        assert sub.read_text() == sub_text.replace("percentile: 30.0", "percentile: 45.0")
        assert main.read_text() == main_text
        assert Document.open(main).model.node("floor").params["percentile"].value == 45.0


# ------------------------------------------------------------------------------------------------
# save
# ------------------------------------------------------------------------------------------------


class TestSave:
    def test_save_writes_the_text_and_the_sidecar_and_a_second_open_sees_the_same_model(
        self, tmp_path: Path, fake_layout: types.ModuleType
    ) -> None:
        path = _write(tmp_path, CONTRACT_FLOW_TEXT)
        doc = Document.open(path)
        doc.set_param("floor", "percentile", 40.0)
        positions = dict(doc.positions)
        positions["floor"] = (300.0, 40.0)
        doc.set_positions(positions)
        assert doc.sidecar_path == path.with_suffix(".layout.yaml")
        assert not doc.sidecar_path.exists()
        doc.save()
        assert path.read_text() == doc.text
        assert yaml.safe_load(doc.sidecar_path.read_text())["floor"] == [300.0, 40.0]
        again = Document.open(path)
        assert [n.name for n in again.model.nodes] == [n.name for n in doc.model.nodes]
        assert _wires(again.model) == _wires(doc.model)
        assert again.positions["floor"] == (300.0, 40.0)

    def test_save_without_positions_writes_no_sidecar(self, tmp_path: Path, fake_layout: types.ModuleType) -> None:
        doc = _open(tmp_path, CONTRACT_FLOW_TEXT)
        doc.set_param("floor", "percentile", 40.0)
        doc.save()
        assert not doc.sidecar_path.exists()
        assert doc.path.read_text() == doc.text


# ------------------------------------------------------------------------------------------------
# the text patcher on its own
# ------------------------------------------------------------------------------------------------


# ------------------------------------------------------------------------------------------------
# an edit that only MOVES an existing problem is not refused
# ------------------------------------------------------------------------------------------------

#: A flow with ONE problem that is already there: ``stamp`` binds a value ``probe`` does not have (line 7).
MOVED_TEXT = """\
# a flow whose last step binds a value its source does not have (one existing problem)
flow:
  probe:
    op: !class:recordstream.ops.debug.PrintRecordOp {label: probe}
  stamp:
    op: !class:recordstream.ops.debug.PrintRecordOp {label: stamp}
    bind: {label: probe.nosuch}
outputs: stamp
"""
PROBE = "recordstream.ops.debug.PrintRecordOp"


def _bind_problems(document: Document) -> List[str]:
    return [problem.message for problem in document.check() if "nosuch" in problem.message]
