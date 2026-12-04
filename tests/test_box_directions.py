"""Which way a sequence's or a stream's box runs (user request 2026-12-03, "Build it now" to: right-click the box's
title bar and choose left to right or top to bottom): the layout sidecar's ``directions:`` block — held until Save,
never in the document, following a box's holder through a rename and a list's changes, a reorder's included."""

from pathlib import Path
from typing import Any

import pytest

from streamstudio import layout
from streamstudio.app import create_app
from streamstudio.document import Document

STREAM = "recordstream.core.stream.Stream"
PROBE = "recordstream.ops.debug.PrintRecordOp"
FILES = "recordstream.sources.files.FilesSource"

TEXT = f"""\
stream: !class:{STREAM}
  ops:
    - !class:{PROBE} {{label: a}}
    - !class:{PROBE} {{label: b}}
    - !class:{PROBE} {{label: c}}
  source: !class:{FILES} {{files: []}}
"""

# a holder that is a list member itself: its name is its place, and moves with it
DIRECTIONS = {"stream": "top-to-bottom", "stream.ops[1]": "top-to-bottom"}


@pytest.fixture
def graph(tmp_path: Path) -> Path:
    path = tmp_path / "demo.yaml"
    path.write_text(TEXT)
    return path


class TestTheSidecarBlock:
    def test_it_round_trips_beside_the_positions_byte_stable(self, tmp_path: Path) -> None:
        side = tmp_path / "g.layout.yaml"
        layout.write_sidecar(side, {"a": (40.0, 40.0)}, directions=DIRECTIONS)
        assert layout.read_directions(side) == DIRECTIONS
        first = side.read_text()
        layout.write_sidecar(side, layout.read_sidecar(side), directions=layout.read_directions(side))
        assert side.read_text() == first
        assert "\ndirections:" in first

    def test_no_turned_box_writes_no_block(self, tmp_path: Path) -> None:
        side = tmp_path / "g.layout.yaml"
        layout.write_sidecar(side, {"a": (40.0, 40.0)}, directions={})
        assert "\ndirections:" not in side.read_text()
        assert layout.read_directions(side) == {}

    @pytest.mark.parametrize(
        "text, at, says",
        [
            ("directions: [a]\n", "1:13", "not a mapping of node name to a direction"),
            ("directions: {a: down}\n", "1:17", "not one of left-to-right, top-to-bottom"),
        ],
    )
    def test_a_malformed_block_is_refused_by_file_line_and_column(
        self, tmp_path: Path, text: str, at: str, says: str
    ) -> None:
        side = tmp_path / "g.layout.yaml"
        side.write_text(text)
        with pytest.raises(ValueError, match=says) as refused:
            layout.read_directions(side)
        assert f"{side}:{at}:" in str(refused.value)


class TestTheDocumentHoldsThem:
    def test_save_writes_them_and_never_into_the_document(self, graph: Path) -> None:
        document = Document.open(graph)
        document.set_directions({"stream": "top-to-bottom"})
        assert document.dirty and graph.read_text() == TEXT and not document.sidecar_path.exists()
        document.save()
        assert graph.read_text() == TEXT and not document.dirty
        assert Document.open(graph).directions == {"stream": "top-to-bottom"}

    def test_a_save_of_a_move_keeps_the_saved_directions(self, graph: Path) -> None:
        layout.write_sidecar(graph.with_suffix(".layout.yaml"), {}, directions=DIRECTIONS)
        document = Document.open(graph)
        document.set_positions({"stream": (500.0, 500.0)})
        document.save()
        assert Document.open(graph).directions == DIRECTIONS

    def test_a_removed_list_member_takes_its_direction_and_undo_brings_it_back(self, graph: Path) -> None:
        document = Document.open(graph)
        document.set_directions(DIRECTIONS)
        document.remove_step("stream.ops[0]")
        assert document.directions == {"stream": "top-to-bottom", "stream.ops[0]": "top-to-bottom"}
        document.remove_step("stream.ops[0]")
        assert document.directions == {"stream": "top-to-bottom"}
        assert document.undo()
        assert document.undo()
        assert document.directions == DIRECTIONS

    def test_a_rename_re_keys_them(self, graph: Path) -> None:
        document = Document.open(graph)
        document.set_directions(DIRECTIONS)
        document.rename_node("stream", "chain")
        assert document.directions == {"chain": "top-to-bottom", "chain.ops[1]": "top-to-bottom"}

    def test_what_a_stop_keeps_opens_with_them(self, graph: Path) -> None:
        document = Document.open(graph)
        document.set_directions(DIRECTIONS)
        assert Document.from_held(document.held()).directions == DIRECTIONS


# a box inside a box, a step before and after it: every name below is a PLACE in the list
NESTED = """\
runnable: !class:recordstream.workflow.Sequence
  steps:
    - !class:recordstream.workflow.Sequence
      steps:
        - !class:recordstream.workflow.Require {}
    - !class:recordstream.workflow.Require {}
    - !class:recordstream.workflow.Require {}
"""
TURNED = {"runnable": "top-to-bottom", "runnable.steps[0]": "top-to-bottom"}
CHOSEN: Any = {"runnable.steps[0].steps[0]": {"inputs": "top"}, "runnable.steps[2]": {"outputs": "bottom"}}


class TestAReorderTakesWhatWasChosenWithTheStep:
    """Measured before (2026-12-03): a turned inner box dragged from the first place to the second ran left to right
    again — its direction stayed on ``runnable.steps[0]``, by then another step."""

    @pytest.fixture
    def document(self, tmp_path: Path) -> Document:
        path = tmp_path / "nested.yaml"
        path.write_text(NESTED)
        document = Document.open(path)
        document.set_directions(TURNED)
        document.set_sides(CHOSEN)
        document.set_groups([{"id": "g", "title": "t", "color": "blue", "nodes": ["runnable.steps[0]", "runnable"]}])
        return document

    def test_directions_sides_and_groups_follow_and_undo_and_redo_walk_them(self, document: Document) -> None:
        assert document.move_member("runnable.steps[0]", 2) == "runnable.steps[2]"
        moved = {"runnable": "top-to-bottom", "runnable.steps[2]": "top-to-bottom"}
        sides = {"runnable.steps[2].steps[0]": {"inputs": "top"}, "runnable.steps[1]": {"outputs": "bottom"}}
        assert document.directions == moved and document.sides == sides
        assert document.groups[0]["nodes"] == ["runnable.steps[2]", "runnable"]
        assert document.undo()
        assert document.directions == TURNED and document.sides == CHOSEN
        assert document.groups[0]["nodes"] == ["runnable.steps[0]", "runnable"]
        assert document.redo()
        assert document.directions == moved and document.sides == sides
        document.save()
        assert Document.open(document.path).directions == moved and Document.open(document.path).sides == sides

    def test_several_moved_together_and_an_undo_after_save_as(self, document: Document, tmp_path: Path) -> None:
        names = ["runnable.steps[0]", "runnable.steps[1]"]
        assert document.move_members(names, 1) == ["runnable.steps[1]", "runnable.steps[2]"]
        assert document.directions == {"runnable": "top-to-bottom", "runnable.steps[1]": "top-to-bottom"}
        assert set(document.sides) == {"runnable.steps[1].steps[0]", "runnable.steps[0]"}
        document.save_as(tmp_path / "copy.yaml")
        assert document.undo()
        assert document.directions == TURNED and document.sides == CHOSEN

    def test_a_saved_place_moves_with_its_step_and_is_left_by_the_step_that_takes_the_name(
        self, tmp_path: Path
    ) -> None:
        path = tmp_path / "nested.yaml"
        path.write_text(NESTED)
        layout.write_sidecar(path.with_suffix(".layout.yaml"), {"runnable.steps[0]": (900.0, 900.0)})
        document = Document.open(path)
        document.move_member("runnable.steps[0]", 1)
        assert document.positions["runnable.steps[1]"] == (900.0, 900.0)
        assert document.positions["runnable.steps[0]"] != (900.0, 900.0)
        assert document.undo()
        assert document.positions["runnable.steps[0]"] == (900.0, 900.0)


class TestTheFirstLayout:
    def test_a_turned_box_stacks_its_ops_and_keeps_other_cards_below_it(self, tmp_path: Path) -> None:
        path = tmp_path / "g.yaml"
        path.write_text(TEXT + f"spare: !class:{PROBE} {{label: z}}\n")
        model = Document.open(path).model
        flat = layout.layered_layout(model)
        down = layout.layered_layout(model, {"stream": "top-to-bottom"})
        ops = [down[f"stream.ops[{index}]"] for index in range(3)]
        assert len({x for x, _ in ops}) == 1 and ops[0][1] < ops[1][1] < ops[2][1]
        assert down["stream.source"][0] == ops[0][0] and down["stream.source"][1] < ops[0][1]
        assert len({y for _, y in (flat[f"stream.ops[{index}]"] for index in range(3))}) == 1
        assert down["spare"][0] == down["stream"][0] and down["spare"][1] > ops[2][1]


class TestTheRoute:
    @pytest.fixture
    def client(self, graph: Path) -> Any:  # flask.testing.FlaskClient — Flask's own alias is not exported
        return create_app(graph.parent).test_client()

    def test_put_holds_them_until_save(self, client: Any, graph: Path) -> None:
        answer = client.put(
            "/api/graphs/demo/directions", json={"directions": {"stream": "top-to-bottom", "other": "left-to-right"}}
        )
        # left to right is how every box without an entry runs: it is never kept
        assert answer.get_json()["directions"] == {"stream": "top-to-bottom"} and answer.get_json()["dirty"] is True
        assert "stream" in answer.get_json()["positions"]
        assert client.get("/api/graphs/demo").get_json()["directions"] == {"stream": "top-to-bottom"}
        assert not graph.with_suffix(".layout.yaml").exists()
        assert client.post("/api/graphs/demo/save").status_code == 200
        assert layout.read_directions(graph.with_suffix(".layout.yaml")) == {"stream": "top-to-bottom"}

    @pytest.mark.parametrize("directions", [["stream"], {"stream": "down"}, {"stream": None}, "top-to-bottom"])
    def test_anything_else_is_refused(self, client: Any, directions: Any) -> None:
        answer = client.put("/api/graphs/demo/directions", json={"directions": directions})
        assert answer.status_code == 400
        assert "demo.yaml: 'directions' must map" in answer.get_json()["error"]
        assert client.get("/api/graphs/demo").get_json()["directions"] == {}
