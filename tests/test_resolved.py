"""A node as confluid DELIVERS it (``POST /api/graphs/<name>/resolved``, the node tab's text): every reference inlined,
every placeholder filled, every top-level key handed to its same-named parameters, the scope's values, every default
written — the values a run is handed, nothing built.
"""

from pathlib import Path
from typing import Any, Dict

from streamstudio.app import create_app

GRAPH = """\
paths:
  data: /data/run1
pattern: "*.png"
chunk_size: 8
small: !scope:small
  chunk_size: 2
images: !class:recordstream.sources.files.FilesSource
  root: "${paths.data}/images"
  pattern: !ref:pattern
stream: !class:recordstream.core.stream.Stream
  source: !ref:images
  ops:
    - !class:recordstream.ops.numpy.Threshold {low_level: 0.5}
"""


def _client(tmp_path: Path, text: str = GRAPH) -> Any:  # flask.testing.FlaskClient
    (tmp_path / "graph.yaml").write_text(text)
    return create_app(tmp_path).test_client()


def _resolved(client: Any, *nodes: str, **body: Any) -> Dict[str, Any]:  # the route's JSON
    response = client.post("/api/graphs/graph/resolved", json={"nodes": list(nodes), **body})
    assert response.status_code == 200, response.get_data(as_text=True)
    answer: Dict[str, Any] = response.get_json()
    return answer


class TestTheValuesARunIsHanded:
    def test_a_reference_and_a_placeholder_are_their_values_and_every_default_is_written_and_marked(
        self, tmp_path: Path
    ) -> None:
        text = _resolved(_client(tmp_path), "images")["texts"]["images"]
        assert text.splitlines() == [
            "images: !class:recordstream.sources.files.FilesSource",
            "  pattern: '*.png'",
            "  root: /data/run1/images",
            "  files: null    # default",
            "  name: files    # default",
            "  exclude: ''    # default",
            "  formats: null  # default",
        ]

    def test_a_wired_card_is_written_in_full_inside_and_a_top_level_key_reaches_its_parameter(
        self, tmp_path: Path
    ) -> None:
        text = _resolved(_client(tmp_path), "stream")["texts"]["stream"]
        lines = text.splitlines()
        assert lines[0] == "stream: !class:recordstream.core.stream.Stream"
        assert "  chunk_size: 8" in lines  # handed by the top-level key, so no `# default`
        assert "  source: !class:recordstream.sources.files.FilesSource" in lines
        assert "    root: /data/run1/images" in lines
        assert "    - !class:recordstream.ops.numpy.Threshold" in lines
        assert "      low_level: 0.5" in lines

    def test_the_scope_asked_is_the_one_read(self, tmp_path: Path) -> None:
        text = _resolved(_client(tmp_path), "stream", scopes=["small"])["texts"]["stream"]
        assert "  chunk_size: 2" in text.splitlines()

    def test_a_step_s_settings_are_laid_over_the_graph(self, tmp_path: Path) -> None:
        text = _resolved(_client(tmp_path), "stream", passed={"chunk_size": 32})["texts"]["stream"]
        assert "  chunk_size: 32" in text.splitlines()


class TestWhatHasNoText:
    def test_a_name_the_settled_document_holds_no_marker_for_answers_none(self, tmp_path: Path) -> None:
        body = _resolved(_client(tmp_path), "stream.ops[0]", "nosuch")
        assert body["problem"] == ""
        assert body["texts"]["nosuch"] is None
        assert body["texts"]["stream.ops[0]"].startswith("stream.ops[0]: !class:recordstream.ops.numpy.Threshold\n")

    def test_a_document_that_does_not_settle_says_why_and_answers_no_text(self, tmp_path: Path) -> None:
        broken = GRAPH.replace("!ref:pattern", "!ref:nowhere")
        body = _resolved(_client(tmp_path, broken), "images")
        assert body["texts"] == {"images": None}
        assert "nowhere" in body["problem"]

    def test_a_scope_the_graph_does_not_declare_is_refused_by_name(self, tmp_path: Path) -> None:
        response = _client(tmp_path).post("/api/graphs/graph/resolved", json={"nodes": ["stream"], "scopes": ["big"]})
        assert response.status_code == 400
        assert "big" in response.get_json()["error"]

    def test_reading_it_changes_nothing(self, tmp_path: Path) -> None:
        client = _client(tmp_path)
        _resolved(client, "stream", scopes=["small"], passed={"chunk_size": 32})
        assert (tmp_path / "graph.yaml").read_text() == GRAPH
        assert client.get("/api/graphs/graph").get_json()["dirty"] is False
