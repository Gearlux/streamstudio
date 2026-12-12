"""``POST /api/runs/<run>/plot`` — a traced entry plotted by a plot graph its item type declares.

A plot graph says in its contract what it reads — ONE input, an item type — and the ONE plot it delivers (a
``Series``, ``Scatter`` or ``Table``). An item type declares its plot graphs (``plots``, recordstream's ``views_of``);
the editor lists, per entry of a traced snapshot, the plots its type declares (beside the views, ``GET …/views``), runs
one over the entry and answers the plot in recordstream's JSON form. The plot graph and the item type here are
SYNTHETIC, shaped like a domain's: a tone item plotted as its magnitudes over time.
"""

from pathlib import Path
from typing import Any, ClassVar, Dict, Iterator, Tuple

import numpy as np
import pytest
from confluid import configurable
from recordstream.items import Label, NDArrayItem, Record, register_item
from recordstream.payloads import Series

from streamstudio import catalogue as catalogue_module
from streamstudio import plots as plots_module
from streamstudio.app import create_app

MOD = __name__


@register_item
class Tone(NDArrayItem):
    """A tone: complex samples, one dimension. The tests set the plot graphs it declares (``plots``)."""

    plots: ClassVar[Tuple[str, ...]] = ()


@configurable(category="op", group="run-plots-test")
class ToneLevels:
    """The record's one tone as its magnitudes over time, written as the plot ``levels``.

    Args:
        rate: The samples per second.
    """

    def __init__(self, rate: float = 1000.0) -> None:
        self.rate = rate

    def __call__(self, record: Record) -> Record:
        (tone,) = [value for value in record.values() if isinstance(value, Tone)]
        magnitudes = np.abs(np.asarray(tone))
        if not np.isfinite(magnitudes).all():
            raise ValueError("a tone holds a value that is not finite")
        times = np.arange(magnitudes.size) / self.rate
        return {
            **record,
            "levels": Series(x=times, lines={"level": magnitudes}, x_label="time", x_unit="s"),
        }


@configurable(category="source", group="run-plots-test")
class Tones:
    """Two records: a 32-sample tone (the second twice as loud) and a label."""

    def __iter__(self) -> Iterator[Record]:
        for index in range(2):
            yield {
                "tone": Tone((np.exp(1j * np.linspace(0.0, 3.0, 32)) * (index + 1)).astype(np.complex64)),
                "class": Label("tone"),
            }


TEXT = f"""\
stream: !class:recordstream.core.stream.Stream
  source: !class:{MOD}.Tones {{}}
  ops:
    - !class:recordstream.ops.structure.CopyField {{src: class, dst: kind}}
"""

PLOT = f"""\
stream: !class:recordstream.core.stream.Stream
  ops:
    - !class:{MOD}.ToneLevels {{rate: 1000.0}}

contract: !class:recordstream.ops.contract.GraphContract
  name: tone levels
  inputs: {{input: Tone}}
  outputs: {{}}
  records: {{levels: '*'}}
"""

NODE = "stream.ops[0]"


@pytest.fixture(autouse=True)
def plugin(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Dict[str, Path]:
    """The plot graphs a ``Tone`` declares — one file, named by its absolute path."""
    folder = tmp_path / "plots"
    folder.mkdir()
    (folder / "levels.yaml").write_text(PLOT)
    declared = {"levels": folder / "levels.yaml"}
    monkeypatch.setattr(Tone, "plots", (str(declared["levels"]),))
    monkeypatch.setattr(catalogue_module.CATALOGUE, "entries", lambda refresh=False: [])
    return declared


@pytest.fixture
def client(tmp_path: Path) -> Any:  # flask.testing.FlaskClient
    (tmp_path / "graph.yaml").write_text(TEXT)
    return create_app(tmp_path).test_client()


def _run(client: Any, **body: Any) -> str:
    response = client.post("/api/graphs/graph/trace", json=body)
    assert response.status_code == 200, response.get_json()
    return str(response.get_json()["run"])


def _plot(client: Any, run: str, **body: Any) -> Any:
    return client.post(f"/api/runs/{run}/plot", json={"node": NODE, **body})


class TestWhichEntriesAPlotReads:
    def test_the_tone_is_plotted_by_the_plot_that_reads_a_tone_and_the_label_by_none(self, client: Any) -> None:
        answer = client.get(f"/api/runs/{_run(client)}/views", query_string={"node": NODE}).get_json()
        assert answer["plots"] == {"tone": [{"name": "levels", "title": "tone levels"}]}


class TestTheEntryPlotted:
    def test_it_is_the_plot_in_recordstream_s_json_form(self, client: Any) -> None:
        answer = _plot(client, _run(client), entry="tone", plot="levels").get_json()
        assert answer["name"] == "levels"
        payload = answer["payload"]
        assert payload["payload"] == "series" and payload["x"]["unit"] == "s"
        assert [line["name"] for line in payload["lines"]] == ["level"]
        assert payload["lines"][0]["values"][0] == pytest.approx(1.0)

    def test_the_next_record_plots_the_next_record_s_tone(self, client: Any) -> None:
        first = _plot(client, _run(client, record=0), entry="tone", plot="levels").get_json()
        second = _plot(client, _run(client, record=1), entry="tone", plot="levels").get_json()
        assert second["payload"]["lines"][0]["values"][0] == pytest.approx(
            2 * first["payload"]["lines"][0]["values"][0]
        )


class TestWhatIsRefused:
    @pytest.mark.parametrize(
        "body, words",
        [
            (
                {"entry": "tone", "plot": "spectrum"},
                "no plot 'spectrum' plots the entry 'tone' — the record's plots: levels (tone)",
            ),
            (
                {"entry": "class", "plot": "levels"},
                "no plot 'levels' plots the entry 'class' — the record's plots: levels (tone)",
            ),
            ({"entry": "nothing", "plot": "levels"}, "has no output entry 'nothing'"),
            (
                {"entry": "tone", "plot": "levels", "side": "sideways"},
                "'side' must be input or output",
            ),
        ],
    )
    def test_in_words(self, client: Any, body: Dict[str, Any], words: str) -> None:
        response = _plot(client, _run(client), **body)
        assert response.status_code in (400, 404), response.get_json()
        assert words in response.get_json()["error"]

    def test_a_graph_that_writes_no_plot_says_what_it_wrote(self, client: Any, plugin: Dict[str, Path]) -> None:
        plugin["levels"].write_text(PLOT.replace("records: {levels: '*'}", "records: {input: '*'}"))
        response = _plot(client, _run(client), entry="tone", plot="levels")
        assert "'input' is a Tone, no Series, Scatter or Table" in response.get_json()["error"]


class TestPlotsComeFromTheRecordSTypes:
    def test_a_type_declaring_no_plots_offers_none(self, client: Any, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(Tone, "plots", ())
        answer = client.get(f"/api/runs/{_run(client)}/views", query_string={"node": NODE}).get_json()
        assert answer["plots"] == {}

    def test_a_plot_the_graph_of_another_type_reads_is_not_offered(self, client: Any, plugin: Dict[str, Path]) -> None:
        plugin["levels"].write_text(PLOT.replace("inputs: {input: Tone}", "inputs: {input: Label}"))
        assert plots_module.plots_of({"tone": Tone(np.zeros(4, dtype=np.complex64))}) == {}

    def test_a_graph_that_does_not_build_is_passed_over(self, plugin: Dict[str, Path]) -> None:
        plugin["levels"].write_text(PLOT.replace("records: {levels: '*'}", "records: {}"))
        assert plots_module.plots_of({"tone": Tone(np.zeros(4, dtype=np.complex64))}) == {}

    def test_no_plugin_group_is_read_for_plots(self) -> None:
        assert not hasattr(plots_module, "plot_graphs") and not hasattr(plots_module, "PLOTS_ATTRIBUTE")


class TestTheDrawer:
    def test_it_is_portail_s_payload_drawer(self, client: Any) -> None:
        response = client.get("/api/plots/drawer.js")
        assert response.status_code == 200 and response.mimetype == "text/javascript"
        assert "Portail.drawPayload" in response.get_data(as_text=True)
