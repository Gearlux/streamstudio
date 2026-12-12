"""``GET /api/runs/<run>/views`` and ``POST /api/runs/<run>/view`` — a traced entry drawn by an installed drawing view.

A traced entry that is no raster (a waveform's complex samples) has no picture of its own: its package's drawing view
draws it. The editor lists, per entry of a traced snapshot, the views recordstream's ``views_for`` offers — the
catalogue's ``view`` classes imported first — and answers one entry drawn by one of them: recordstream's PNG
(``views.drawn_png``), its axes and its layers. The view here is a SYNTHETIC one, shaped like a domain's: a wave item
drawn as one row of its magnitudes over a time axis.
"""

from pathlib import Path
from typing import Any, ClassVar, Dict, Iterator, List, Literal, Optional, Tuple, cast

import numpy as np
import pytest
from confluid import configurable
from recordstream.describe import Field
from recordstream.items import Boxes, Label, NDArrayItem, Record, register_item
from recordstream.payloads import Axis, Overlay, Raster
from recordstream.views import View, layers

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


@register_item
class Hum(NDArrayItem):
    """A hum: samples that name the view drawing them first (``drawing``)."""

    drawing: ClassVar[str] = f"{MOD}.HumView"


@register_item
class Hiss(NDArrayItem):
    """A hiss: samples that name a drawing no view offers for them."""

    drawing: ClassVar[str] = f"{MOD}.HissView"


@configurable(category="view")
class HumPlainView(View):
    """A hum drawn plainly — registered before the view the type names."""

    @classmethod
    def draws(cls, field: Field) -> bool:
        return field.type == Hum.__name__

    def render(self, record: Record, *, size: Any = None) -> Raster:
        return Raster(data=np.zeros((1, 2), dtype=np.float32), kind="values", low=0.0, high=1.0)


@configurable(category="view")
class HumView(HumPlainView):
    """A hum drawn as the type means it to be."""


@configurable(category="view")
class HissView(HumPlainView):
    """A hiss drawn as the type means it to be — a view that does not draw a Hiss entry as offered."""

    @classmethod
    def draws(cls, field: Field) -> bool:
        return False


class TestTheTypesDrawingIsOfferedFirst:
    def test_the_view_the_type_names_leads_the_others(self) -> None:
        offered = views_module.views_of({"hum": Hum(np.zeros(4, dtype=np.complex64))})["hum"]
        assert [one["name"] for one in offered][:2] == ["HumView", "HumPlainView"]
        assert offered[0]["class_path"] == f"{MOD}.HumView"

    def test_a_drawing_the_views_for_does_not_offer_is_listed_first_all_the_same(self) -> None:
        offered = views_module.views_of({"hiss": Hiss(np.zeros(4, dtype=np.complex64))})["hiss"]
        assert [one["name"] for one in offered] == ["HissView"]
        assert offered[0]["class_path"] == f"{MOD}.HissView" and offered[0]["doc"].startswith("A hiss drawn")

    def test_a_declared_drawing_the_views_for_does_not_offer_is_drawn_when_listed(self) -> None:
        record = {"hiss": Hiss(np.zeros(4, dtype=np.complex64))}
        answer = views_module.drawn(record, "hiss", "HissView")
        assert answer["view"] == "HissView"

    def test_an_undeclared_view_the_views_for_does_not_offer_is_still_refused(self) -> None:
        record = {"hiss": Hiss(np.zeros(4, dtype=np.complex64))}
        with pytest.raises(ValueError, match="no view 'HumPlainView' draws the entry 'hiss'"):
            views_module.drawn(record, "hiss", "HumPlainView")

    def test_a_record_nothing_draws_lists_nothing(self) -> None:
        assert views_module.views_of({"class": Label("tone")}) == {}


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
        assert answer["layers"] == []  # nothing lies on the drawing: recordstream lists no layer

    def test_a_setting_changes_the_drawing(self, client: Any) -> None:
        answer = _view(client, _run(client), node=NODE, entry="wave", view="WaveView", settings={"rows": 2}).get_json()
        assert (answer["width"], answer["height"]) == (32, 2)

    def test_the_next_record_draws_the_next_record_s_wave(self, client: Any) -> None:
        first = _view(client, _run(client, record=0), node=NODE, entry="wave", view="WaveView").get_json()
        second = _view(client, _run(client, record=1), node=NODE, entry="wave", view="WaveView").get_json()
        assert second["high"] == pytest.approx(2 * first["high"])


class TestThePictureIsALayer:
    def test_switched_off_where_a_set_lies_on_it_the_drawing_is_black_and_keeps_its_axes(self) -> None:
        record = {"marked": Marked(np.ones((16, 16), dtype=np.float32))}
        shown = views_module.drawn(record, "marked", "MarkedView", width=16, height=16)
        hidden = views_module.drawn(record, "marked", "MarkedView", width=16, height=16, layers={"picture": False})
        assert hidden["png"] != shown["png"]
        assert (hidden["x"], hidden["high"]) == (shown["x"], shown["high"])

    def test_a_record_with_no_regions_is_drawn_with_its_picture_whatever_the_page_switched(self, client: Any) -> None:
        run = _run(client)
        shown = _view(client, run, node=NODE, entry="wave", view="WaveView", width=16, height=4).get_json()
        asked = _view(
            client, run, node=NODE, entry="wave", view="WaveView", width=16, height=4, layers={"picture": False}
        ).get_json()
        assert asked["png"] == shown["png"]  # not all black: nothing lies on it, so no tick could bring it back
        assert asked["layers"] == []

    def test_the_picture_is_listed_first_as_switched_when_a_set_lies_on_it(self) -> None:
        record = {"marked": Marked(np.zeros((16, 16), dtype=np.float32))}
        hidden = views_module.drawn(record, "marked", "MarkedView", width=16, height=16, layers={"picture": False})
        assert hidden["layers"][0] == {"name": "picture", "kind": "base", "shown": False, "colours": []}


@register_item
class Marked(NDArrayItem):
    """A plane with boxes of three types lying on it, in two sets."""


@configurable(category="view")
class MarkedView(View):
    """A marked plane, with its two sets of boxes: ``truth`` (an SSB) and ``blocks`` (a PDCCH and an SSB).

    Args:
        entry: The entry to draw.
    """

    @classmethod
    def draws(cls, field: Field) -> bool:
        return field.type == Marked.__name__

    def render(self, record: Record, *, size: Any = None) -> Raster:
        plane = np.asarray(record[self.entry or "marked"], dtype=np.float32)
        return Raster(
            data=plane,
            kind="values",
            low=0.0,
            high=1.0,
            overlays=[
                Overlay(
                    name="truth", boxes=np.array([[0.0, 0.0, 4.0, 4.0]]), canvas=(16, 16), columns={"label": ["NR_SSB"]}
                ),
                Overlay(
                    name="blocks",
                    boxes=np.array([[0.0, 8.0, 4.0, 12.0], [8.0, 8.0, 12.0, 12.0]]),
                    canvas=(16, 16),
                    columns={"label": ["NR_PDCCH", "NR_SSB"]},
                ),
            ],
        )


class TestEachTypeIsOneColour:
    """A box is drawn in its TYPE's colour, the same in every set — and the answer says each layer's colours."""

    RECORD = {"marked": Marked(np.zeros((16, 16), dtype=np.float32))}

    def _pixel(self, answer: Dict[str, Any], x: int, y: int) -> str:
        import base64
        import io

        from PIL import Image

        png = base64.b64decode(answer["png"].split(",", 1)[1])
        return "#%02x%02x%02x" % cast(Tuple[int, int, int], Image.open(io.BytesIO(png)).convert("RGB").getpixel((x, y)))

    def test_each_layer_says_its_types_colours_and_a_type_is_one_colour_in_both_sets(self) -> None:
        answer = views_module.drawn(self.RECORD, "marked", "MarkedView", width=16, height=16)
        truth, blocks = answer["layers"][1:]
        (ssb,) = truth["colours"]
        colours = {one["label"]: one["colour"] for one in blocks["colours"]}
        assert ssb["label"] == "NR_SSB" and colours["NR_SSB"] == ssb["colour"] != colours["NR_PDCCH"]
        assert self._pixel(answer, 0, 8) == colours["NR_PDCCH"] and self._pixel(answer, 8, 8) == colours["NR_SSB"]

    def test_a_set_switched_off_changes_no_other_set_s_colours(self) -> None:
        shown = views_module.drawn(self.RECORD, "marked", "MarkedView", width=16, height=16)
        hidden = views_module.drawn(self.RECORD, "marked", "MarkedView", width=16, height=16, layers={"truth": False})
        assert hidden["layers"][2]["colours"] == shown["layers"][2]["colours"]
        assert self._pixel(hidden, 0, 0) == self._pixel(shown, 2, 2) != self._pixel(shown, 0, 0)  # truth not drawn
        assert self._pixel(hidden, 0, 8) == self._pixel(shown, 0, 8)


class TestTheLayersAreRecordstreams:
    def test_the_popups_layers_are_recordstreams_list(self) -> None:
        record = TestEachTypeIsOneColour.RECORD
        switched = {"truth": False}
        answer = views_module.drawn(record, "marked", "MarkedView", width=16, height=16, layers=switched)
        raster = MarkedView(entry="marked").render(record)
        assert answer["layers"] == layers(raster, switched)
        assert [one["name"] for one in answer["layers"]] == ["picture", "truth", "blocks"]

    def test_a_layer_switched_by_a_word_is_refused_in_recordstreams_words(self) -> None:
        record = TestEachTypeIsOneColour.RECORD
        with pytest.raises(ValueError, match="MarkedView: .*true or false"):
            views_module.drawn(record, "marked", "MarkedView", layers={"picture": "yes"})  # type: ignore[dict-item]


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
