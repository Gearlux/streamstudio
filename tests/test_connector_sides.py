"""Which side of its card a node's connectors sit on (user request 2026-12-03: "it must be possible to put the
connectors to the top/bottom/left/right of an individual node"): the layout sidecar's ``sides:`` block — held until
Save, never in the document, following a node through a rename and a list member through its list's changes."""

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

SIDES: "dict[str, layout.Sides]" = {
    "stream.ops[1]": {"inputs": "top", "outputs": "bottom"},
    "stream": {"outputs": "left"},
}


@pytest.fixture
def graph(tmp_path: Path) -> Path:
    path = tmp_path / "demo.yaml"
    path.write_text(TEXT)
    return path


class TestTheSidecarBlock:
    def test_it_round_trips_beside_the_positions_byte_stable(self, tmp_path: Path) -> None:
        side = tmp_path / "g.layout.yaml"
        layout.write_sidecar(side, {"a": (40.0, 40.0)}, sides=SIDES)
        assert layout.read_sides(side) == SIDES
        first = side.read_text()
        layout.write_sidecar(side, layout.read_sidecar(side), sides=layout.read_sides(side))
        assert side.read_text() == first
        assert "sides:" in first

    def test_no_chosen_side_writes_no_block(self, tmp_path: Path) -> None:
        side = tmp_path / "g.layout.yaml"
        layout.write_sidecar(side, {"a": (40.0, 40.0)}, sides={})
        assert "\nsides:" not in side.read_text()
        assert layout.read_sides(side) == {}

    @pytest.mark.parametrize(
        "text, at, says",
        [
            ("sides: [a]\n", "1:8", "not a mapping of node name"),
            ("sides: {a: top}\n", "1:12", "are not a mapping"),
            ("sides: {a: {input: top}}\n", "1:13", "no connectors 'input'"),
            ("sides: {a: {inputs: up}}\n", "1:21", "not one of left, right, top, bottom"),
        ],
    )
    def test_a_malformed_block_is_refused_by_file_line_and_column(
        self, tmp_path: Path, text: str, at: str, says: str
    ) -> None:
        side = tmp_path / "g.layout.yaml"
        side.write_text(text)
        with pytest.raises(ValueError, match=says) as refused:
            layout.read_sides(side)
        assert f"{side}:{at}" in str(refused.value)


class TestTheDocumentHoldsThem:
    def test_save_writes_them_and_never_into_the_document(self, graph: Path) -> None:
        document = Document.open(graph)
        document.set_sides(SIDES)
        assert document.dirty
        assert not document.sidecar_path.exists()
        document.save()
        assert graph.read_text() == TEXT
        assert layout.read_sides(document.sidecar_path) == SIDES
        assert Document.open(graph).sides == SIDES

    def test_a_save_of_a_move_keeps_the_saved_sides(self, graph: Path) -> None:
        layout.write_sidecar(graph.with_suffix(".layout.yaml"), {}, sides=SIDES)
        document = Document.open(graph)
        document.set_positions({"stream": (10.0, 20.0)})
        document.save()
        assert layout.read_sides(document.sidecar_path) == SIDES

    def test_a_removed_list_member_takes_its_sides_and_undo_brings_them_back(self, graph: Path) -> None:
        document = Document.open(graph)
        document.set_sides({"stream.ops[1]": {"inputs": "top"}, "stream.ops[2]": {"outputs": "left"}})
        document.remove_step("stream.ops[1]")
        assert document.sides == {"stream.ops[1]": {"outputs": "left"}}
        document.undo()
        assert document.sides == {"stream.ops[1]": {"inputs": "top"}, "stream.ops[2]": {"outputs": "left"}}
        document.redo()
        assert document.sides == {"stream.ops[1]": {"outputs": "left"}}

    def test_a_rename_re_keys_them(self, tmp_path: Path) -> None:
        path = tmp_path / "flow.yaml"
        path.write_text(f"files: !class:{FILES} {{files: []}}\nstream: !class:{STREAM} {{source: !ref:files }}\n")
        layout.write_sidecar(path.with_suffix(".layout.yaml"), {}, sides={"files": {"outputs": "bottom"}})
        document = Document.open(path)
        document.rename_node("files", "inputs")
        assert document.sides == {"inputs": {"outputs": "bottom"}}

    def test_what_a_stop_keeps_opens_with_them(self, graph: Path) -> None:
        document = Document.open(graph)
        document.set_sides(SIDES)
        assert Document.from_held(document.held()).sides == SIDES


class TestTheRoute:
    @pytest.fixture
    def client(self, graph: Path) -> Any:  # flask.testing.FlaskClient — Flask's own alias is not exported
        return create_app(graph.parent).test_client()

    def test_put_holds_them_until_save(self, client: Any, graph: Path) -> None:
        assert client.get("/api/graphs/demo").json["sides"] == {}
        answer = client.put("/api/graphs/demo/sides", json={"sides": {"stream": {"outputs": "left"}, "x": {}}})
        assert answer.json == {"sides": {"stream": {"outputs": "left"}}, "dirty": True}
        assert client.get("/api/graphs/demo").json["sides"] == {"stream": {"outputs": "left"}}
        assert not graph.with_suffix(".layout.yaml").exists()
        assert client.post("/api/graphs/demo/save").status_code == 200
        assert layout.read_sides(graph.with_suffix(".layout.yaml")) == {"stream": {"outputs": "left"}}

    @pytest.mark.parametrize("sides", [[], {"stream": "top"}, {"stream": {"inputs": "up"}}, {"stream": {"in": "top"}}])
    def test_anything_else_is_refused(self, client: Any, sides: Any) -> None:
        answer = client.put("/api/graphs/demo/sides", json={"sides": sides})
        assert answer.status_code == 400
        assert "each one of left, right, top, bottom" in answer.json["error"]
        assert client.get("/api/graphs/demo").json["sides"] == {}
