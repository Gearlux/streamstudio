"""Open in VS Code (``streamstudio.vscode``, ``POST …/vscode``): the command line the editor finds and what it is
asked, the file and line of a node, and what the editor reads again after a file was saved in another editor. No test
starts VS Code: a script of the test's own stands in for ``code``, or ``vscode.open_file`` is replaced."""

import sys
from pathlib import Path
from typing import Any, Dict, List, Mapping, Sequence, Tuple

import pytest
from flask import Flask

from streamstudio import vscode
from streamstudio.app import HostRecord, create_app, mount_editor

SUBGRAPH = "recordstream.flow.subgraph.Subgraph"
CONVERT = "recordstream.ops.image.ConvertMode"
THRESHOLD = "recordstream.ops.numpy.Threshold"

STEPS_TEXT = f"# the shared prep\ngrey:\n  op: !class:{CONVERT} {{mode: L}}\n"
GRAPH_TEXT = f"""\
flow:
  prep:
    op: !class:{SUBGRAPH}
      steps: {{include: prep.steps.yaml}}
  mask:
    op: !class:{THRESHOLD} {{low_level: 0.5}}
outputs: mask
"""


@pytest.fixture
def graph_dir(tmp_path: Path) -> Path:
    folder = tmp_path / "my graphs"  # a space: the path reaches VS Code as one argument
    folder.mkdir()
    (folder / "prep.steps.yaml").write_text(STEPS_TEXT)
    (folder / "demo.yaml").write_text(GRAPH_TEXT)
    return folder


@pytest.fixture
def client(graph_dir: Path, tmp_path: Path) -> Any:  # flask.testing.FlaskClient
    return create_app(graph_dir, templates_dir=tmp_path / "templates").test_client()


@pytest.fixture
def opened(monkeypatch: pytest.MonkeyPatch) -> List[Tuple[Path, int, int]]:
    """What VS Code was asked to open, in place of starting it."""
    asked: List[Tuple[Path, int, int]] = []
    monkeypatch.setattr(vscode, "open_file", lambda path, line=0, column=0: asked.append((path, line, column)))
    return asked


def _ok(response: Any) -> Dict[str, Any]:
    assert response.status_code == 200, response.get_json()
    body: Dict[str, Any] = response.get_json()
    return body


def _mode(body: Mapping[str, Any]) -> Any:
    inside = body["model"]["inside"]["prep"]["nodes"]
    return next(node for node in inside if node["name"] == "prep/grey")["params"]["mode"]["value"]


def _script(folder: Path, body: str) -> str:
    """An executable standing in for ``code``."""
    script = folder / "code"
    script.write_text(f"#!{sys.executable}\nimport sys, time\n{body}\n")
    script.chmod(0o755)
    return str(script)


class TestTheCommandLine:
    def test_code_on_path_is_used(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(vscode.shutil, "which", lambda name: f"/somewhere/{name}")
        assert vscode.find_command() == "/somewhere/code"

    def test_a_mac_installation_without_code_on_path_is_found(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        command = tmp_path / "code"
        command.write_text("")
        monkeypatch.setattr(vscode.shutil, "which", lambda name: None)
        monkeypatch.setattr(vscode, "app_commands", lambda: [tmp_path / "missing", command])
        assert vscode.find_command() == str(command)

    def test_without_either_the_refusal_says_how_to_get_it(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(vscode.shutil, "which", lambda name: None)
        monkeypatch.setattr(vscode, "app_commands", lambda: [])
        with pytest.raises(ValueError, match="Install 'code' command in PATH"):
            vscode.find_command()

    @pytest.mark.parametrize(("line", "column", "suffix"), [(0, 0, ""), (7, 3, ":7:3"), (7, 0, ":7:1")])
    def test_it_is_asked_to_go_to_the_file_and_line(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, line: int, column: int, suffix: str
    ) -> None:
        said = tmp_path / "said"
        command = _script(tmp_path, f"open({str(said)!r}, 'w').write(repr(sys.argv[1:]))")
        monkeypatch.setattr(vscode, "find_command", lambda: command)
        target = tmp_path / "a graph.yaml"
        vscode.open_file(target, line, column)
        assert said.read_text() == repr(["--goto", f"{target}{suffix}"])

    def test_a_command_line_that_fails_is_said_in_its_words(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        command = _script(tmp_path, "sys.stderr.write('no window'); sys.exit(3)")
        monkeypatch.setattr(vscode, "find_command", lambda: command)
        with pytest.raises(ValueError, match="exited 3.*no window"):
            vscode.open_file(tmp_path / "g.yaml")

    def test_one_that_does_not_return_is_given_up(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        command = _script(tmp_path, "time.sleep(30)")
        monkeypatch.setattr(vscode, "find_command", lambda: command)
        monkeypatch.setattr(vscode, "LAUNCH_TIMEOUT", 0.5)
        with pytest.raises(ValueError, match="did not take"):
            vscode.open_file(tmp_path / "g.yaml")

    def test_a_loc_splits_from_the_right(self) -> None:
        assert vscode.split_loc("/a b/c:d.yaml:12:5") == (Path("/a b/c:d.yaml"), 12, 5)


class TestTheRoute:
    def test_the_graphs_file(self, client: Any, graph_dir: Path, opened: List[Tuple[Path, int, int]]) -> None:
        path = (graph_dir / "demo.yaml").resolve()
        answer = _ok(client.post("/api/graphs/demo/vscode", json={"node": ""}))
        assert answer == {"file": str(path), "line": 0, "column": 0, "shipped": False}
        assert opened == [(path, 0, 0)]
        assert _ok(client.get("/api/graphs/demo"))["dirty"] is False

    def test_a_node_opens_at_its_line(self, client: Any, graph_dir: Path, opened: List[Tuple[Path, int, int]]) -> None:
        answer = _ok(client.post("/api/graphs/demo/vscode", json={"node": "mask"}))
        assert Path(answer["file"]) == (graph_dir / "demo.yaml").resolve()
        assert "Threshold" in GRAPH_TEXT.splitlines()[answer["line"] - 1]

    def test_a_node_of_an_included_file_opens_that_file(
        self, client: Any, graph_dir: Path, opened: List[Tuple[Path, int, int]]
    ) -> None:
        answer = _ok(client.post("/api/graphs/demo/vscode", json={"node": "prep/grey"}))
        assert Path(answer["file"]) == (graph_dir / "prep.steps.yaml").resolve()
        assert "ConvertMode" in STEPS_TEXT.splitlines()[answer["line"] - 1]

    def test_a_node_without_a_line_of_its_own_opens_the_graph(
        self, client: Any, graph_dir: Path, opened: List[Tuple[Path, int, int]]
    ) -> None:
        answer = _ok(client.post("/api/graphs/demo/vscode", json={"node": "prep/<in>"}))
        assert (Path(answer["file"]), answer["line"]) == ((graph_dir / "demo.yaml").resolve(), 0)

    def test_an_unknown_node_starts_nothing(self, client: Any, opened: List[Tuple[Path, int, int]]) -> None:
        assert client.post("/api/graphs/demo/vscode", json={"node": "nosuch"}).status_code == 404
        assert opened == []

    def test_a_request_without_a_json_body_starts_nothing(
        self, client: Any, opened: List[Tuple[Path, int, int]]
    ) -> None:
        """What another site's page can send without asking first."""
        response = client.post("/api/graphs/demo/vscode", data='{"node": ""}', content_type="text/plain")
        assert response.status_code == 400 and opened == []

    def test_no_vs_code_is_a_refusal_in_words(self, client: Any, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(vscode.shutil, "which", lambda name: None)
        monkeypatch.setattr(vscode, "app_commands", lambda: [])
        response = client.post("/api/graphs/demo/vscode", json={"node": ""})
        assert response.status_code == 400 and response.get_json()["error"] == vscode.NOT_FOUND

    def test_a_file_gone_from_disk_is_refused(
        self, client: Any, graph_dir: Path, opened: List[Tuple[Path, int, int]]
    ) -> None:
        _ok(client.post("/api/graphs/demo/param", json={"node": "mask", "param": "low_level", "value": 0.7}))
        (graph_dir / "demo.yaml").unlink()
        response = client.post("/api/graphs/demo/vscode", json={"node": ""})
        assert response.status_code == 400 and "is not on disk" in response.get_json()["error"]
        assert opened == []


class _Shipping:
    """A host that ships one graph from outside its folder."""

    name = "the test host"

    def __init__(self, folder: Path, shipped: Path) -> None:
        self.where, self.shipped_file = folder, shipped

    def folder(self) -> Path:
        return self.where

    def record(self, graph: str, path: Path) -> HostRecord:
        raise ValueError("no record")

    def saved(self, paths: Sequence[Path]) -> None:
        return None

    def shipped(self) -> Mapping[str, Path]:
        return {"view": self.shipped_file}


class TestAShippedGraph:
    def test_the_hosts_file_opens_and_an_edit_of_it_is_read(
        self, tmp_path: Path, opened: List[Tuple[Path, int, int]]
    ) -> None:
        text = f"flow:\n  mask:\n    op: !class:{THRESHOLD} {{low_level: 0.5}}\noutputs: mask\n"
        shipped = tmp_path / "package" / "view_file.yaml"
        shipped.parent.mkdir()
        shipped.write_text(text)
        folder = tmp_path / "workspace"
        folder.mkdir()
        app = Flask("host")
        mount_editor(app, _Shipping(folder, shipped), "/studio")
        client = app.test_client()
        answer = _ok(client.post("/studio/api/graphs/view/vscode", json={"node": "mask"}))
        assert answer["shipped"] is True and Path(answer["file"]) == shipped
        assert opened == [(shipped, answer["line"], answer["column"])]
        assert not (folder / "view.yaml").exists()
        shipped.write_text(text.replace("0.5", "0.9"))
        assert "0.9" in _ok(client.get("/studio/api/graphs/view"))["text"]


class TestWhatWasSavedInAnotherEditor:
    def test_an_included_file_is_read_again_while_nothing_is_unsaved(self, client: Any, graph_dir: Path) -> None:
        assert _mode(_ok(client.get("/api/graphs/demo"))) == "L"
        (graph_dir / "prep.steps.yaml").write_text(STEPS_TEXT.replace("mode: L", "mode: RGB"))
        body = _ok(client.get("/api/graphs/demo"))
        assert _mode(body) == "RGB" and body["dirty"] is False and "disk_changed" not in body

    @pytest.mark.parametrize("changed", ["demo.yaml", "prep.steps.yaml"])
    def test_under_unsaved_work_the_answer_says_the_disk_changed_and_keeps_the_editors_copy(
        self, client: Any, graph_dir: Path, changed: str
    ) -> None:
        held = _ok(client.post("/api/graphs/demo/param", json={"node": "mask", "param": "low_level", "value": 0.7}))
        assert "disk_changed" not in held
        file = graph_dir / changed
        file.write_text(file.read_text() + "# saved elsewhere\n")
        body = _ok(client.get("/api/graphs/demo"))
        assert body["disk_changed"] is True and body["dirty"] is True and body["text"] == held["text"]
        reverted = _ok(client.post("/api/graphs/demo/revert"))
        assert "disk_changed" not in reverted and reverted["dirty"] is False
