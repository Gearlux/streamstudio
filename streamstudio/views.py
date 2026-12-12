"""A traced entry drawn by a DRAWING VIEW — what the run panel's view popup shows.

A traced node's picture (``Tracer.picture``) is drawn only of a raster: an image, a mask, a 2-D array of numbers. A
domain's item that is no raster — a signal's complex samples — has its own picture in the drawing view its package
registers (``@configurable(category="view")``; recordstream's ``views_for`` asks each which entries it draws). This
module answers, for one traced snapshot, which entries an installed view draws (:func:`views_of`), and one entry drawn
by one of them (:func:`drawn`): recordstream's PNG of it (``views.drawn_png``: coloured in the view's colormap, its
masks tinted, its boxes outlined — the editor renders nothing) with the axes it lies on and the layers lying on it.

The views are the installed packages' (:func:`import_views`): the catalogue's helper process lists every class with its
category, and each class it lists under ``view`` is imported here by its path, one module at a time — the server never
imports every package itself (``docs/architecture.md``, "The catalogue is built by a helper process").
"""

import base64
import threading
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Tuple

from confluid import qualname, sanitize_schema, to_pydantic
from confluid.registry import resolve_class
from recordstream import views as recordstream_views
from recordstream.describe import describe_record
from recordstream.views import (
    PICTURE_LAYER,
    VIEW_CATEGORY,
    View,
    ViewError,
    describe_views,
    drawn_png,
    layer_shown,
    views_for,
)

from streamstudio import palette

#: The widest and tallest a view's drawing may be asked, in cells: a popup is a few hundred pixels, a full screen a few
#: thousand — a larger ask is a mistake, never a picture.
MOST_CELLS = 4096
#: A popup's drawing when nothing asks another size: ``(width, height)`` cells.
DEFAULT_CELLS = (640, 480)

_IMPORTED: Dict[str, bool] = {}  # class path → imported (or tried) once in this process
_LOCK = threading.Lock()


def import_views(listed: Callable[[], Sequence[Mapping[str, Any]]]) -> None:
    """Every installed drawing view imported, so recordstream's ``views_for`` offers it beside the views this process
    already registered (recordstream's ``ImageView``, a test's): the classes the catalogue lists (``listed()``, its
    list's entries) under the category ``view``, each imported by its path once per process. A class that cannot be
    imported is passed over, as the catalogue passes over a package that fails to import."""
    for entry in listed():
        path = str(entry.get("class_path", ""))
        if entry.get("category") != VIEW_CATEGORY or not path:
            continue
        with _LOCK:
            if path in _IMPORTED:
                continue
            _IMPORTED[path] = True
        try:
            resolve_class(path)  # imports its module: the class registers itself under ``view``
        except Exception:  # noqa: BLE001 - a package that fails to import draws nothing; the catalogue says why
            continue


def _popup_settings(settings: Mapping[str, Any]) -> List[Dict[str, Any]]:
    """A view's settings (recordstream's JSON-schema properties) as the popup lists them: ``[{name, default, choices,
    type, doc}]``, in the constructor's order."""
    out: List[Dict[str, Any]] = []
    for name, schema in settings.items():
        choices = schema.get("enum")
        if choices is None:  # a Literal inside an anyOf (``Union[int, Literal[...]]``) is not offered as a list
            choices = next((one["enum"] for one in schema.get("anyOf", []) if "enum" in one), None)
        default = schema.get("default")
        out.append(
            {
                "name": name,
                "default": default,
                "choices": list(choices) if isinstance(choices, list) else None,
                "type": type(default).__name__ if default is not None else str(schema.get("type", "")),
                "doc": str(schema.get("description", "")),
            }
        )
    return out


def _described(view: type) -> Dict[str, Any]:
    """One view class as recordstream's ``describe_views`` lists it — ``{name, class_path, doc, settings}`` — for the
    drawing a type names that ``views_for`` does not offer for the entry."""
    import warnings

    with warnings.catch_warnings():  # a default pydantic cannot serialise is a lost default, not a view
        warnings.filterwarnings("ignore", module=r"pydantic\.json_schema")
        schema = sanitize_schema(to_pydantic(view).model_json_schema())
    return {
        "name": view.__name__,
        "class_path": qualname(view),
        "doc": (view.__doc__ or "").strip().split("\n", 1)[0],
        "settings": {name: one for name, one in schema.get("properties", {}).items() if name != "entry"},
    }


def views_of(record: Mapping[str, Any]) -> Dict[str, List[Dict[str, Any]]]:
    """The views that draw each entry of ``record``: ``{entry: [{name, class_path, doc, settings}]}``, entries no view
    draws left out — recordstream's ``describe_views`` over the record's described fields, the settings as the popup
    lists them. The class of the drawing recordstream's :func:`~recordstream.views.views_of` names for the record
    (what the record's type says draws it) comes first for the entry it draws, the others after in their order; a
    drawing ``views_for`` does not offer for that entry is listed all the same."""
    fields = describe_record(dict(record))
    listed = describe_views(fields)
    drawing = recordstream_views.views_of(dict(record)).drawing
    if drawing is not None and drawing.entry:
        offered = listed.get(drawing.entry, [])
        path = qualname(type(drawing))
        own = [view for view in offered if view["class_path"] == path] or [_described(type(drawing))]
        listed = {**listed, drawing.entry: own + [view for view in offered if view["class_path"] != path]}
    return {
        entry: [{**view, "settings": _popup_settings(view["settings"])} for view in views]
        for entry, views in listed.items()
    }


def _view_class(record: Mapping[str, Any], entry: str, name: str) -> type:
    """The view called ``name`` (its class name or its path) among those that draw ``entry`` — the ones ``views_for``
    offers and the drawing the record's item type declares, as :func:`views_of` lists them — refused in words naming
    the ones that do."""
    allowed = list(views_for(describe_record(dict(record))).get(entry, []))
    drawing = recordstream_views.views_of(dict(record)).drawing
    if drawing is not None and drawing.entry == entry and type(drawing) not in allowed:
        allowed.insert(0, type(drawing))
    for view in allowed:
        if name in (view.__name__, palette.class_path_of(view)):
            return view
    offered = ", ".join(view.__name__ for view in allowed) or "none"
    raise ValueError(f"no view {name!r} draws the entry {entry!r} — the views that do: {offered}")


def _cells(width: Optional[int], height: Optional[int]) -> Tuple[int, int]:
    """The ``(width, height)`` a drawing is asked at — refused in words outside ``1 … MOST_CELLS``."""
    asked = (DEFAULT_CELLS[0] if width is None else width, DEFAULT_CELLS[1] if height is None else height)
    for side, value in zip(("width", "height"), asked):
        if not 1 <= value <= MOST_CELLS:
            raise ValueError(f"'{side}' must be 1 to {MOST_CELLS} cells, got {value}")
    return asked


def _axis(axis: Any, cells: int) -> Dict[str, Any]:  # a recordstream Axis
    """An axis as the popup labels it: what it measures, its unit, and where its first and last cell's edges lie."""
    return {"label": axis.label, "unit": axis.unit, "start": axis.start, "end": axis.start + axis.step * cells}


def drawn(
    record: Mapping[str, Any],
    entry: str,
    view: str,
    *,
    settings: Optional[Mapping[str, Any]] = None,
    width: Optional[int] = None,
    height: Optional[int] = None,
    layers: Optional[Mapping[str, bool]] = None,
) -> Dict[str, Any]:
    """``entry`` of ``record`` drawn by the view ``view`` built with ``settings``, at ``width`` x ``height`` cells —
    recordstream's drawing (``views.drawn_png``: one whose two axes share a unit keeps its shape inside them).

    Answers ``{view, entry, png, width, height, x, y, low, high, layers}``: ``png`` a ``data:`` address, ``x`` / ``y``
    the axes (:func:`_axis`), ``low`` / ``high`` the range its colours span, ``layers`` ``[{name, kind, shown,
    colours}]`` — recordstream's :func:`~recordstream.views.layers`: the drawing itself first (``picture``: switched
    off, what lies on it is drawn on black; no layer at all when nothing lies on the drawing), then each set of boxes
    or mask lying on it, drawn as ``layers`` switches it (``{layer: shown}``) and, one it does not name, a set of boxes
    shown and a mask not (recordstream's :func:`~recordstream.views.layer_shown`), with the colour each of its types is
    drawn in (``colours``, recordstream's ``Raster.legend``: ``[{label, colour}]``, a mask's with each class's
    ``value``). A setting the view refuses, and an entry it cannot draw, are a ``ValueError`` in the view's words."""
    cls = _view_class(record, entry, view)
    try:
        built: View = cls(entry=entry, **dict(settings or {}))
    except (TypeError, ValueError) as refused:
        raise ValueError(f"{cls.__name__}: {refused}") from refused
    try:
        switched = dict(layers or {})
        picture = drawn_png(
            built,
            dict(record),
            size=_cells(width, height),
            shown=lambda overlay: layer_shown(overlay, switched),
            picture=bool(switched.get(PICTURE_LAYER, True)),
        )
        listed = recordstream_views.layers(picture.raster, switched)
    except (ViewError, TypeError, ValueError) as refused:  # a setting the view reads only as it draws, too
        raise ValueError(f"{cls.__name__}: {refused}") from refused
    raster = picture.raster
    rows, cols = raster.data.shape[:2]
    return {
        "view": cls.__name__,
        "entry": entry,
        "png": "data:image/png;base64," + base64.b64encode(picture.png).decode("ascii"),
        "width": int(cols),
        "height": int(rows),
        "x": _axis(raster.x, int(cols)),
        "y": _axis(raster.y, int(rows)),
        "low": raster.low,
        "high": raster.high,
        "layers": listed,
    }


__all__ = ["DEFAULT_CELLS", "MOST_CELLS", "drawn", "import_views", "views_of"]
