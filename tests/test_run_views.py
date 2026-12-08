"""``GET /api/runs/<run>/views`` and ``POST /api/runs/<run>/view`` — a traced entry drawn by an installed drawing view.

A traced entry that is no raster (a waveform's complex samples) has no picture of its own: its package's drawing view
draws it. The editor lists, per entry of a traced snapshot, the views recordstream's ``views_for`` offers — the
catalogue's ``view`` classes imported first — and answers one entry drawn by one of them: recordstream's PNG
(``views.drawn_png``), its axes and its layers. The view here is a SYNTHETIC one, shaped like a domain's: a wave item
drawn as one row of its magnitudes over a time axis.
"""

from pathlib import Path
from typing import Any, Dict, Iterator, List, Literal, Optional

import numpy as np
import pytest
from confluid import configurable
from recordstream.describe import Field
from recordstream.items import Boxes, Label, NDArrayItem, Record
from recordstream.payloads import Axis, Overlay, Raster
from recordstream.views import View

from streamstudio import catalogue as catalogue_module
from streamstudio import views as views_module
from streamstudio.app import create_app

MOD = __name__


class Wave(NDArrayItem):
    """A waveform: complex samples, one dimension — no raster, so no picture of its own."""


@configurable(category="view")
class WaveView(View):
    """A wave as its magnitudes, ``rows`` rows of them, time across.

    Args:
        entry: The wave entry to draw.
        rows: How many rows the magnitudes are folded into.
        scale: How the magnitudes are drawn.
        colormap: The colormap.
    """

    def __init__(
        self, entry: str = "", rows: int = 4, scale: Literal["linear", "db"] = "linear", colormap: str = "gray"
    ) -> None:
        super().__init__(entry=entry, colormap=colormap)  # type: ignore[arg-type]
        if rows < 1:
            raise ValueError(f"rows must be 1 or more, got {rows}")
        self.rows = rows
        self.scale = scale

    @classmethod
    def draws(cls, field: Field) -> bool:
        return field.type == Wave.__name__

    def render(self, record: Record, *, size: Any = None) -> Raster:
        wave = np.abs(np.asarray(record[self.entry or "wave"])).reshape(self.rows, -1).astype(np.float32)
        across = Axis(label="time", unit="s", start=0.0, step=1e-3)
        down = Axis(label="row", unit="", start=0.0, step=1.0)
        return Raster(data=wave, kind="values", x=across, y=down, low=float(wave.min()), high=float(wave.max()))


@configurable(category="source", group="run-views-test")
class Waves:
    """Two records: a 64-sample wave, its id, a label and a set of boxes."""

    def __iter__(self) -> Iterator[Record]:
        for index in range(2):
            samples = np.exp(1j * np.linspace(0.0, 6.0, 64)) * np.linspace(1.0, 2.0, 64) * (index + 1)
            yield {
                "wave": Wave(samples.astype(np.complex64)),
                "class": Label("tone"),
                "meta": {"rate": 1000.0, "parts": [{"start": 0, "stop": 32}], "name": f"rec_{index}"},
                "boxes": Boxes(boxes=np.zeros((0, 4), dtype=np.float32), canvas=(4, 16)),
            }


TEXT = f"""\
stream: !class:recordstream.core.stream.Stream
  source: !class:{MOD}.Waves {{}}
  ops:
    - !class:recordstream.ops.structure.CopyField {{src: class, dst: kind}}
"""

NODE = "stream.ops[0]"


@pytest.fixture(autouse=True)
def listed(monkeypatch: pytest.MonkeyPatch) -> List[Dict[str, Any]]:
    """The catalogue's list as the helper would give it — never the real helper, which imports every package."""
    entries = [
        {"class_path": f"{MOD}.WaveView", "category": "view"},
        {"class_path": f"{MOD}.Waves", "category": "source"},
    ]
    monkeypatch.setattr(catalogue_module.CATALOGUE, "entries", lambda refresh=False: entries)
    return entries


@pytest.fixture
def client(tmp_path: Path) -> Any:  # flask.testing.FlaskClient
    (tmp_path / "graph.yaml").write_text(TEXT)
    return create_app(tmp_path).test_client()


def _run(client: Any, **body: Any) -> str:
    response = client.post("/api/graphs/graph/trace", json=body)
    assert response.status_code == 200, response.get_json()
    return str(response.get_json()["run"])


def _views(client: Any, run: str, **query: Any) -> Any:
    return client.get(f"/api/runs/{run}/views", query_string=query)


def _view(client: Any, run: str, **body: Any) -> Any:
    return client.post(f"/api/runs/{run}/view", json=body)


class TestWhichEntriesAViewDraws:
    def test_the_wave_is_drawn_by_its_view_and_the_label_by_none(self, client: Any) -> None:
        answer = _views(client, _run(client), node=NODE).get_json()
        assert list(answer["entries"]) == ["wave"]
        (offered,) = answer["entries"]["wave"]
        assert offered["name"] == "WaveView" and offered["class_path"] == f"{MOD}.WaveView"

    def test_a_view_s_settings_are_its_constructor_s_but_the_entry(self, client: Any) -> None:
        (offered,) = _views(client, _run(client), node=NODE).get_json()["entries"]["wave"]
        settings = {one["name"]: one for one in offered["settings"]}
        assert list(settings) == ["rows", "scale", "colormap"]
        assert settings["rows"]["default"] == 4
        assert settings["scale"]["choices"] == ["linear", "db"]

    def test_the_input_side_is_the_node_s_input(self, client: Any) -> None:
        answer = _views(client, _run(client), node=NODE, side="input").get_json()
        assert list(answer["entries"]) == ["wave"]


class TestTheEntryDrawn:
    def test_it_is_recordstream_s_png_with_its_axes(self, client: Any) -> None:
        answer = _view(client, _run(client), node=NODE, entry="wave", view="WaveView", width=16, height=4).get_json()
        assert answer["png"].startswith("data:image/png;base64,")
        assert (answer["width"], answer["height"]) == (16, 4)
        assert answer["x"] == {"label": "time", "unit": "s", "start": 0.0, "end": pytest.approx(0.016)}
        assert answer["layers"] == [{"name": "picture", "kind": "base", "shown": True}]

    def test_a_setting_changes_the_drawing(self, client: Any) -> None:
        answer = _view(client, _run(client), node=NODE, entry="wave", view="WaveView", settings={"rows": 2}).get_json()
        assert (answer["width"], answer["height"]) == (32, 2)

    def test_the_next_record_draws_the_next_record_s_wave(self, client: Any) -> None:
        first = _view(client, _run(client, record=0), node=NODE, entry="wave", view="WaveView").get_json()
        second = _view(client, _run(client, record=1), node=NODE, entry="wave", view="WaveView").get_json()
        assert second["high"] == pytest.approx(2 * first["high"])


class TestThePictureIsALayer:
    def test_switched_off_the_drawing_is_black_and_keeps_its_axes(self, client: Any) -> None:
        run = _run(client)
        shown = _view(client, run, node=NODE, entry="wave", view="WaveView", width=16, height=4).get_json()
        hidden = _view(
            client, run, node=NODE, entry="wave", view="WaveView", width=16, height=4, layers={"picture": False}
        ).get_json()
        assert hidden["png"] != shown["png"]
        assert (hidden["x"], hidden["high"]) == (shown["x"], shown["high"])
        assert hidden["layers"][0] == {"name": "picture", "kind": "base", "shown": False}


class TestWhatIsRefused:
    @pytest.mark.parametrize(
        "body, words",
        [
            ({"entry": "class", "view": "WaveView"}, "no view 'WaveView' draws the entry 'class'"),
            ({"entry": "nothing", "view": "WaveView"}, "has no output entry 'nothing'"),
            ({"entry": "wave", "view": "WaveView", "settings": {"rows": 0}}, "rows must be 1 or more"),
            ({"entry": "wave", "view": "WaveView", "settings": {"depth": 3}}, "WaveView:"),
            ({"entry": "wave", "view": "WaveView", "width": 0}, "'width' must be 1 to"),
            ({"entry": "wave", "view": "WaveView", "width": "wide"}, "'width' must be a whole number"),
            ({"entry": "wave", "view": "WaveView", "side": "sideways"}, "'side' must be input or output"),
        ],
    )
    def test_in_words(self, client: Any, body: Dict[str, Any], words: str) -> None:
        response = _view(client, _run(client), node=NODE, **body)
        assert response.status_code in (400, 404), response.get_json()
        assert words in response.get_json()["error"]

    def test_a_node_is_required_for_the_list(self, client: Any) -> None:
        response = _views(client, _run(client))
        assert response.status_code == 400 and "'node' is required" in response.get_json()["error"]


class TestWhichLayersAreDrawn:
    def test_a_set_of_boxes_is_shown_and_a_mask_once_asked_for(self) -> None:
        boxes, mask = Overlay(name="regions", boxes=np.zeros((0, 4)), canvas=(1, 1)), Overlay(
            name="grid", boxes=np.zeros((0, 4)), canvas=(1, 1), kind="mask"
        )
        assert views_module.layer_shown(boxes, {}) and not views_module.layer_shown(mask, {})
        assert views_module.layer_shown(mask, {"grid": True}) and not views_module.layer_shown(
            boxes, {"regions": False}
        )


class TestAViewNotImportedYet:
    def test_the_catalogue_s_view_class_is_imported_by_its_path(self, monkeypatch: pytest.MonkeyPatch) -> None:
        asked: List[Optional[str]] = []
        monkeypatch.setattr(views_module, "_IMPORTED", {})
        monkeypatch.setattr(views_module, "resolve_class", lambda path: asked.append(path))
        views_module.import_views(
            lambda: [
                {"class_path": "pkg.views.FarView", "category": "view"},
                {"class_path": "pkg.Op", "category": "op"},
            ]
        )
        views_module.import_views(lambda: [{"class_path": "pkg.views.FarView", "category": "view"}])
        assert asked == ["pkg.views.FarView"]  # once per process, and only a view
