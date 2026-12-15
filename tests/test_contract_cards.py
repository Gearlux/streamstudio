"""A contract written as ``takes`` / ``gives`` in the editor: what the server tells the page to draw of it.

recordstream derives the two cards (``recordstream/tests/test_flow_document_sides.py``); here is what the editor adds —
their place and their height, the answer of the routes, and a value at the top of the graph (``batch_size``), which is a
setting no card holds.
"""

import json
from pathlib import Path
from typing import Any, Dict

import pytest

from streamstudio.app import Studio, create_app
from streamstudio.document import Document
from streamstudio.layout import CARD_ROW, CARD_SECTION, CARD_TITLE, card_height, layered_layout

TRAINING = """\
dataset_dir: ""
batch_size: 8
size: 256
train: !class:recordstream.core.stream.Stream
  source: !class:recordstream.sources.files.FilesSource {root: !ref:dataset_dir , pattern: "*.png"}
  ops:
    - !class:recordstream.ops.target.ResizeDetection {width: !ref:size , height: !ref:size }
contract: !class:recordstream.ops.contract.GraphContract
  name: a small training
  takes:
    dataset:
      to: dataset_dir
      parts: [train, val]
      record: {image: Image, target: Boxes}
    parameters: [batch_size, ResizeDetection.frame]
  gives:
    model: checkpoints/model.safetensors
    metrics: [val/map_50]
"""


@pytest.fixture
def folder(tmp_path: Path) -> Path:
    (tmp_path / "training.yaml").write_text(TRAINING)
    return tmp_path


@pytest.fixture
def client(folder: Path, tmp_path_factory: pytest.TempPathFactory) -> Any:  # flask.testing.FlaskClient
    return create_app(folder, templates_dir=tmp_path_factory.mktemp("templates")).test_client()


def _node(answer: Dict[str, Any], side: str) -> Dict[str, Any]:
    found = [node for node in answer["model"]["nodes"] if node["side"] == side]
    assert len(found) == 1
    return dict(found[0])


def test_the_page_is_told_the_sections_and_the_lines_of_both_cards(client: Any) -> None:
    answer = client.get("/api/graphs/training").get_json()
    takes, gives = _node(answer, "takes"), _node(answer, "gives")
    assert [(each["name"], each["section"]) for each in takes["outputs"]] == [
        ("dataset_dir", "dataset · train, val"),
        ("image", "dataset · train, val"),
        ("target", "dataset · train, val"),
    ]
    assert [(each["node"], each["param"], each["value"]) for each in takes["rows"]] == [
        ("", "batch_size", 8),
        ("train.ops[0]", "frame", None),
    ]
    assert [(each["name"], each["section"], each["param"]) for each in gives["rows"]] == [
        ("checkpoints/model.safetensors", "model", ""),
        ("val/map_50", "metrics", ""),
    ]


def test_a_value_at_the_top_is_set_and_saved_as_a_setting(client: Any, folder: Path) -> None:
    app = client.get("/api/graphs/training/app").get_json()
    assert [(each["node"], each["param"]) for each in app["fields"]] == [("", "batch_size"), ("train.ops[0]", "frame")]
    assert app["form"][""] == {"batch_size": {"type": "integer"}}
    body = {"node": "", "param": "batch_size", "value": 16, "save": "settings"}
    answer = client.post("/api/graphs/training/param", json=body).get_json()
    assert _node(answer, "takes")["rows"][0]["value"] == 16
    assert (folder / "training.settings.yaml").read_text().splitlines()[-1] == "batch_size: 16"
    assert "\nbatch_size: 8\n" in (folder / "training.yaml").read_text()


def test_a_host_reads_the_settings_of_such_a_graph(folder: Path) -> None:
    assert Studio(folder).settings("training") == {"batch_size": 8, "ResizeDetection.frame": ""}


def test_what_a_graph_gives_stands_past_everything_else(folder: Path) -> None:
    model = Document.open(folder / "training.yaml").model
    places = layered_layout(model)
    gives = next(node for node in model.nodes if node.side == "gives")
    assert not [wire for wire in model.wires if gives.name in (wire.source, wire.target)]
    assert places[gives.name][0] > max(x for name, (x, _y) in places.items() if name != gives.name)


def test_a_card_is_as_tall_as_its_lines_and_section_titles(folder: Path) -> None:
    model = Document.open(folder / "training.yaml").model
    takes = next(node for node in model.nodes if node.side == "takes")
    gives = next(node for node in model.nodes if node.side == "gives")
    assert card_height(takes) == CARD_TITLE + 5 * CARD_ROW + 2 * CARD_SECTION
    assert card_height(gives) == CARD_TITLE + 2 * CARD_ROW + 2 * CARD_SECTION


def test_a_new_source_graph_starts_with_the_two_blocks(client: Any) -> None:
    answer = client.post("/api/graphs", json={"name": "fresh", "kind": "source"}).get_json()
    assert "  takes:  # what the app hands the graph\n" in answer["text"]
    assert answer["model"]["problems"] == [], json.dumps(answer["model"]["problems"])
    assert [node["side"] for node in answer["model"]["nodes"] if node["side"]] == ["gives", "takes"]
