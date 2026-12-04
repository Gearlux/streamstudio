"""The graph READ UNDER a scope (``GET /api/graphs/<name>/scoped``): the drawing the canvas shows while the bar's
chooser holds scopes — the values a scope sets, the cards it writes or leaves out, the top-level keys it hands to
same-named parameters — and how that differs from the graph without it. Reading it changes nothing.
"""

import json
from pathlib import Path
from typing import Any, Dict, Iterator
from urllib.parse import urlencode

from confluid import configurable
from recordstream.items import Record

from streamstudio.app import create_app

MOD = __name__


@configurable(category="source", group="scoped-test")
class CappedRows:
    """Rows, at most ``max_rows`` of them.

    Args:
        max_rows: The most rows read (0: all).
        label: A word of the rows.
    """

    def __init__(self, max_rows: int = 0, label: str = "rows") -> None:
        self.max_rows = max_rows
        self.label = label

    def __len__(self) -> int:
        return 0

    def __iter__(self) -> Iterator[Record]:
        return iter(())


@configurable(category="sink", group="scoped-test")
class DroppingSink:
    """Keeps nothing."""

    def write(self, record: Record) -> None:
        pass

    def flush(self) -> None:
        pass


@configurable(category="sink", group="scoped-test")
class CountingSink(DroppingSink):
    """Keeps nothing, under another name."""


GRAPH = f"""\
knobs:
  stop: 5
  top: 1.0

quick: !scope:quick
  knobs:
    stop: 2

capped: !scope:capped
  max_rows: 3
  unread: soon

swapped: !scope:swapped
  rows: !class:{MOD}.CappedRows {{label: other}}

runnable: !class:recordstream.processing.DatasetProcessor
  stop: !ref:knobs.stop
  stream: !class:recordstream.core.stream.Stream
    source: !class:{MOD}.CappedRows {{}}
    ops:
      - !class:recordstream.ops.numpy.Scale
        source_min: 0.0
        target_max: !ref:knobs.top
      - !scope:longer
        - !class:recordstream.ops.numpy.Scale
          target_max: 3.0
  sink: !class:{MOD}.DroppingSink {{}}
  other_sink: !scope:counted
    sink: !class:{MOD}.CountingSink {{}}
"""


def _client(tmp_path: Path) -> Any:  # flask.testing.FlaskClient
    (tmp_path / "graph.yaml").write_text(GRAPH)
    return create_app(tmp_path).test_client()


def _scoped(client: Any, *scopes: str) -> Dict[str, Any]:  # the route's JSON
    query = "&".join(f"scope={scope}" for scope in scopes)
    response = client.get(f"/api/graphs/graph/scoped?{query}")
    assert response.status_code == 200, response.get_json()
    return dict(response.get_json())


def _node(model: Dict[str, Any], name: str) -> Dict[str, Any]:  # one node of a model's JSON
    (found,) = [node for node in model["nodes"] if node["name"] == name]
    return dict(found)


class TestTheDrawingUnderAScope:
    def test_a_value_the_scope_sets_is_drawn_on_its_card_and_on_every_card_that_reads_it(self, tmp_path: Path) -> None:
        body = _scoped(_client(tmp_path), "quick")
        assert body["scopes"] == ["quick"]
        assert _node(body["model"], "knobs")["params"]["stop"]["value"] == 2
        assert _node(body["model"], "runnable")["params"]["stop"]["value"] == 2
        assert body["changes"] == {
            "knobs": {"new": False, "params": {"stop": {"was": 5}}},
            "runnable": {"new": False, "params": {"stop": {"was": 5}}},
        }
        assert (body["removed"], body["values"]) == ([], {})

    def test_a_top_level_key_the_scope_sets_is_drawn_where_it_is_handed(self, tmp_path: Path) -> None:
        client = _client(tmp_path)
        body = _scoped(client, "capped")
        source = "runnable.stream.source"
        assert _node(body["model"], source)["params"]["max_rows"]["value"] == 3
        assert body["changes"] == {source: {"new": False, "params": {"max_rows": {"was": 0}}}}
        assert body["values"] == {"max_rows": 3, "unread": "soon"}
        plain = client.get("/api/graphs/graph").get_json()["model"]
        assert _node(plain, source)["params"]["max_rows"]["value"] == 0

    def test_a_card_the_scope_adds_is_marked_new_and_placed(self, tmp_path: Path) -> None:
        body = _scoped(_client(tmp_path), "longer")
        added = "runnable.stream.ops[1]"
        assert body["changes"] == {added: {"new": True, "params": {}}}
        assert added in body["positions"] and "target_max" in body["form"][added]

    def test_a_card_the_scope_replaces_is_marked_new(self, tmp_path: Path) -> None:
        body = _scoped(_client(tmp_path), "counted")
        assert body["changes"]["runnable.sink"] == {"new": True, "params": {}}
        assert _node(body["model"], "runnable.sink")["class_path"] == f"{MOD}.CountingSink"

    def test_several_scopes_apply_together(self, tmp_path: Path) -> None:
        body = _scoped(_client(tmp_path), "quick", "longer")
        assert set(body["changes"]) == {"knobs", "runnable", "runnable.stream.ops[1]"}

    def test_reading_it_changes_neither_the_graph_nor_its_file(self, tmp_path: Path) -> None:
        client = _client(tmp_path)
        before = client.get("/api/graphs/graph").get_json()
        _scoped(client, "quick", "capped", "longer", "counted")
        assert client.get("/api/graphs/graph").get_json() == before
        assert (tmp_path / "graph.yaml").read_text() == GRAPH

    def test_it_reads_the_text_the_editor_holds(self, tmp_path: Path) -> None:
        client = _client(tmp_path)
        edit = {"node": "knobs", "param": "top", "value": 7.0}
        assert client.post("/api/graphs/graph/param", json=edit).status_code == 200
        body = _scoped(client, "quick")
        assert _node(body["model"], "knobs")["params"]["top"]["value"] == 7.0
        assert "top" not in body["changes"]["knobs"]["params"]

    def test_a_scope_the_graph_does_not_declare_is_refused(self, tmp_path: Path) -> None:
        response = _client(tmp_path).get("/api/graphs/graph/scoped?scope=huge")
        assert response.status_code == 400
        assert response.get_json()["error"] == (
            "graph.yaml declares no scope 'huge' — its scopes are: capped, counted, longer, quick, swapped"
        )


def _handed(client: Any, passed: Dict[str, Any], *scopes: str) -> Dict[str, Any]:  # passed: settings of any YAML type
    query = [("scope", scope) for scope in scopes] + [("passed", json.dumps(passed))]
    response = client.get(f"/api/graphs/graph/scoped?{urlencode(query)}")
    assert response.status_code == 200, response.get_json()
    return dict(response.get_json())


class TestTheDrawingWithAStepsSettings:
    """A config opened from a workflow step is drawn with what the step hands it (user request 2026-12-03)."""

    def test_a_value_the_step_sets_is_drawn_on_its_card_and_on_every_card_that_reads_it(self, tmp_path: Path) -> None:
        body = _handed(_client(tmp_path), {"knobs.stop": 9})
        assert body["passed"] == {"knobs.stop": 9}
        assert _node(body["model"], "knobs")["params"]["stop"]["value"] == 9
        assert _node(body["model"], "runnable")["params"]["stop"]["value"] == 9
        assert body["changes"] == {
            "knobs": {"new": False, "params": {"stop": {"was": 5, "step": True}}},
            "runnable": {"new": False, "params": {"stop": {"was": 5, "step": True}}},
        }
        assert (body["removed"], body["values"], body["problems"]) == ([], {}, [])

    def test_a_value_the_step_hands_as_the_file_spells_it_is_still_the_steps(self, tmp_path: Path) -> None:
        body = _handed(_client(tmp_path), {"knobs.top": 1.0})
        assert body["changes"]["knobs"]["params"] == {"top": {"was": 1.0, "step": True}}
        scale = "runnable.stream.ops[0]"
        assert body["changes"][scale]["params"] == {"target_max": {"was": 1.0, "step": True}}

    def test_a_top_level_key_the_step_sets_is_drawn_where_it_is_handed(self, tmp_path: Path) -> None:
        body = _handed(_client(tmp_path), {"max_rows": 4})
        source = "runnable.stream.source"
        assert _node(body["model"], source)["params"]["max_rows"]["value"] == 4
        assert body["changes"] == {source: {"new": False, "params": {"max_rows": {"was": 0, "step": True}}}}

    def test_the_steps_value_wins_over_the_scopes_as_in_a_run(self, tmp_path: Path) -> None:
        body = _handed(_client(tmp_path), {"knobs.stop": 9, "max_rows": 7}, "quick", "capped")
        source = "runnable.stream.source"
        assert _node(body["model"], "knobs")["params"]["stop"]["value"] == 9
        assert _node(body["model"], source)["params"]["max_rows"]["value"] == 7
        assert body["changes"]["knobs"]["params"] == {"stop": {"was": 2, "step": True}}
        assert body["changes"][source]["params"] == {"max_rows": {"was": 3, "step": True}}
        assert body["values"] == {"unread": "soon"}

    def test_reading_it_changes_neither_the_graph_nor_its_folder(self, tmp_path: Path) -> None:
        client = _client(tmp_path)
        before = client.get("/api/graphs/graph").get_json()
        _handed(client, {"knobs.stop": 9}, "longer")
        assert client.get("/api/graphs/graph").get_json() == before
        assert sorted(path.name for path in tmp_path.iterdir() if "passed" in path.name or "run" in path.name) == []

    def test_settings_that_are_no_object_are_refused(self, tmp_path: Path) -> None:
        response = _client(tmp_path).get("/api/graphs/graph/scoped?passed=%5B1%5D")
        assert response.status_code == 400
        assert "'passed' must be a JSON object" in response.get_json()["error"]
