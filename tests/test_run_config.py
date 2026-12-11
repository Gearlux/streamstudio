"""A workflow step that runs another config (``RunConfig``): its card opens that config, and the config runs there
with what the step hands it — the step's scopes and settings, read under the scopes the graph runs under.

The bar's scope chooser sends ``scopes`` with Run, the plan and Run all; a config opened from a step sends the step's
settings as ``passed``, laid over the config as ``recordstream run <config> key=value`` lays them (a passed value wins
over the config's own, a scope's included).
"""

import time
from pathlib import Path
from typing import Any, Dict, Iterator, List

import numpy as np
from confluid import configurable
from recordstream.flow.document import config_parameter
from recordstream.items import Image, Record

from streamstudio.app import create_app
from streamstudio.document import Document

MOD = __name__

WRITTEN: Dict[str, List[float]] = {}


@configurable(category="source", group="run-config-test")
class SixImages:
    """Six records, an image each, its value the record's number."""

    def __len__(self) -> int:
        return 6

    def __getitem__(self, index: int) -> Record:
        return {"image": Image(np.full((2, 2), float(index), dtype=np.float32))}

    def __iter__(self) -> Iterator[Record]:
        return (self[index] for index in range(len(self)))


@configurable(category="sink", group="run-config-test")
class KeptValues:
    """Keeps each record's value under ``name``.

    Args:
        name: The list in ``WRITTEN`` the records go to.
    """

    def __init__(self, name: str = "kept") -> None:
        self.name = name

    def write(self, record: Record) -> None:
        WRITTEN.setdefault(self.name, []).append(float(np.asarray(record["image"]).max()))

    def flush(self) -> None:
        pass


CHILD = f"""\
stop: 5
top: 1.0

small: !scope:small
  stop: 2
  top: 4.0

runnable: !class:recordstream.processing.DatasetProcessor
  stop: !ref:stop
  stream: !class:recordstream.core.stream.Stream
    source: !class:{MOD}.SixImages {{}}
    ops:
      - !class:recordstream.ops.numpy.Scale
        source_min: 0.0
        source_max: 1.0
        target_min: 0.0
        target_max: !ref:top
  sink: !class:{MOD}.KeptValues {{name: child}}
"""

PARENT = """\
knobs:
  scopes: []
  stop: 4

small: !scope:small
  knobs:
    scopes: [small]
    stop: 3

runnable: !class:recordstream.workflow.Sequence()
  steps:
    - !class:recordstream.workflow.Require()
      condition: !class:recordstream.workflow.EnvSet()
        name: HOME
      message: set HOME
    - !class:recordstream.workflow.RunConfig()
      name: the_child
      config: parts/child.yaml
      scopes: !ref:knobs.scopes
      settings:
        stop: !ref:knobs.stop
"""


def _client(tmp_path: Path) -> Any:  # flask.testing.FlaskClient
    (tmp_path / "parts").mkdir()
    (tmp_path / "parts" / "child.yaml").write_text(CHILD)
    (tmp_path / "parent.yaml").write_text(PARENT)
    return create_app(tmp_path).test_client()


def _ended(client: Any, job: str) -> Dict[str, Any]:
    """The job's state once it ended. Waited on a clock, never a count of requests: on a loaded machine any number of
    them can be over before the job's thread is."""
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        (state,) = [each for each in client.get("/api/jobs").get_json()["jobs"] if each["id"] == job]
        if not state["running"]:
            return dict(state)
        time.sleep(0.01)
    raise AssertionError(f"job {job} did not end: {state}")


class TestTheCardOfAStepThatRunsAConfig:
    def test_it_names_the_parameter_its_config_is_named_by_and_no_other_card_does(self, tmp_path: Path) -> None:
        nodes = _client(tmp_path).get("/api/graphs/parent").get_json()["model"]["nodes"]
        opens = {node["name"]: node["opens"] for node in nodes}
        assert opens["runnable.steps[1]"] == "config"
        assert {name for name, value in opens.items() if value} == {"runnable.steps[1]"}
        assert config_parameter("recordstream.workflow.RunConfig") == "config"
        assert config_parameter("recordstream.workflow.Require") == ""

    def test_a_graph_answer_names_the_scopes_it_declares(self, tmp_path: Path) -> None:
        assert _client(tmp_path).get("/api/graphs/parent").get_json()["scopes"] == ["small"]


class TestOpeningItsConfig:
    def test_it_answers_the_config_and_what_the_step_hands_it(self, tmp_path: Path) -> None:
        response = _client(tmp_path).post("/api/graphs/parent/config-of", json={"node": "runnable.steps[1]"})
        assert response.status_code == 200, response.get_json()
        body = response.get_json()
        assert body["graph"]["name"] == "child"
        assert Path(body["graph"]["path"]) == (tmp_path / "parts" / "child.yaml").resolve()
        assert body["graph"]["scopes"] == ["small"]
        assert (body["from"], body["node"], body["title"]) == ("parent", "runnable.steps[1]", "the_child")
        assert (body["scopes"], body["settings"]) == ([], {"stop": 4})

    def test_the_graphs_scope_reaches_the_step_as_the_workflow_hands_it_on(self, tmp_path: Path) -> None:
        body = (
            _client(tmp_path)
            .post("/api/graphs/parent/config-of", json={"node": "runnable.steps[1]", "scopes": ["small"]})
            .get_json()
        )
        assert (body["scopes"], body["settings"]) == (["small"], {"stop": 3})

    def test_a_card_that_starts_no_config_is_refused_in_words(self, tmp_path: Path) -> None:
        response = _client(tmp_path).post("/api/graphs/parent/config-of", json={"node": "runnable.steps[0]"})
        assert response.status_code == 400
        assert response.get_json()["error"] == (
            "parent.yaml: runnable.steps[0] (recordstream.workflow.Require) starts no config"
        )

    def test_a_scope_the_graph_does_not_declare_is_refused(self, tmp_path: Path) -> None:
        response = _client(tmp_path).post(
            "/api/graphs/parent/config-of", json={"node": "runnable.steps[1]", "scopes": ["huge"]}
        )
        assert response.status_code == 400
        assert response.get_json()["error"] == "parent.yaml declares no scope 'huge' — its scopes are: small"


class TestRunningItWithWhatTheStepHandsIt:
    def test_a_passed_setting_wins_over_the_configs_own_and_over_its_scope(self, tmp_path: Path) -> None:
        client = _client(tmp_path)
        client.post("/api/graphs/parent/config-of", json={"node": "runnable.steps[1]"})

        def to_build(**body: Any) -> int:
            answer = client.post("/api/graphs/child/plan", json=body).get_json()
            return int(answer["plan"]["details"]["to_build"])

        assert to_build() == 5
        assert to_build(scopes=["small"]) == 2
        assert to_build(passed={"stop": 4}) == 4
        assert to_build(scopes=["small"], passed={"stop": 3}) == 3

    def test_run_all_runs_it_with_the_passed_settings_and_says_so(self, tmp_path: Path) -> None:
        client = _client(tmp_path)
        client.post("/api/graphs/parent/config-of", json={"node": "runnable.steps[1]"})
        started = client.post("/api/graphs/child/run-all", json={"passed": {"stop": 3, "top": 2.0}}).get_json()
        assert started["detail"] == {"graph": "child", "scopes": [], "passed": {"stop": 3, "top": 2.0}}
        state = _ended(client, started["id"])
        assert state["status"] == "done", state
        assert WRITTEN["child"] == [0.0, 2.0, 4.0]

    def test_run_traces_one_record_under_the_scope_and_the_passed_settings(self, tmp_path: Path) -> None:
        client = _client(tmp_path)
        client.post("/api/graphs/parent/config-of", json={"node": "runnable.steps[1]"})

        def scaled(**body: Any) -> Any:
            answer = client.post("/api/graphs/child/trace", json={"record": 1, **body})
            assert answer.status_code == 200, answer.get_json()
            run = answer.get_json()
            (op,) = [node for node in run["trace"]["nodes"] if node["node"] == "runnable.stream.ops[0]"]
            return op

        plain, scoped, passed = scaled(), scaled(scopes=["small"]), scaled(scopes=["small"], passed={"top": 8.0})
        assert [_max(each) for each in (plain, scoped, passed)] == [1.0, 4.0, 8.0]

    def test_run_refuses_a_scope_the_graph_does_not_declare(self, tmp_path: Path) -> None:
        client = _client(tmp_path)
        client.post("/api/graphs/parent/config-of", json={"node": "runnable.steps[1]"})
        response = client.post("/api/graphs/child/trace", json={"record": 0, "scopes": ["huge"]})
        assert response.status_code == 400
        assert response.get_json()["error"] == "child.yaml declares no scope 'huge' — its scopes are: small"


class TestTheDocumentLaysThePassedSettingsOver:
    def test_a_dotted_key_reaches_the_node_and_nothing_is_written(self, tmp_path: Path) -> None:
        path = tmp_path / "child.yaml"
        path.write_text(CHILD)
        built = Document.open(path).load(["small"], {"runnable.stop": 1})
        assert built["runnable"].stop == 1
        assert sorted(each.name for each in tmp_path.iterdir()) == ["child.yaml"]


def _max(traced: Dict[str, Any]) -> float:
    """The largest value of the op's output image, as the trace summarises it."""
    image = traced["output"]["image"]
    return float(image["max"])
