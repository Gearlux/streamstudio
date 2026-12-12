"""A traced entry's plots — the graphs its item type declares that plot it, drawn in the view popup.

A drawing view draws an entry as a picture (``views.py``). A PLOT GRAPH draws it as a plot: a graph whose contract says
what it reads and what it delivers — ONE input, an item type (``inputs: {input: Signal}``), and ONE plot in its
``records`` (``records: {psd: '*'}``), a recordstream payload that says what it is (``Series``, ``Scatter``,
``Table``). The editor runs the graph's one ``Stream`` over the traced record, the entry the popup shows in the input's
place, and answers the plot in its JSON form (``payload_json``); the page draws it with portail's drawer
(``Portail.drawPayload``, served by :func:`drawer`) and never by the shapes of its arrays.

An item type declares its plot graphs (``plots``, read beside its module — recordstream's ``views_of``): the editor
offers, for an entry, the plots its type declares (:func:`plots_of`), and runs one (:func:`plotted`). Nothing names a
plot to the editor from outside the record's types.
"""

from pathlib import Path
from typing import Any, Dict, List, Mapping

from loggair import get_logger
from recordstream import views as recordstream_views

logger = get_logger(__name__)

#: The portail script that draws a plot from its JSON form, served beside the editor's routes (:func:`drawer`).
DRAWER = "payloads.js"


def _built(name: str, path: Path) -> Any:
    """Plot ``name``'s graph built: ``(contract, stream)`` — refused in words for a graph without ONE ``GraphContract``
    reading ONE input and naming ONE plot, or without ONE ``Stream``."""
    from recordstream.core.stream import Stream
    from recordstream.flow.settings import load_graph
    from recordstream.ops.contract import GraphContract

    document = load_graph(path)
    values = list(document.values()) if isinstance(document, dict) else [document]
    contracts = [value for value in values if isinstance(value, GraphContract)]
    streams = [value for value in values if isinstance(value, Stream)]
    if len(contracts) != 1 or len(streams) != 1:
        raise ValueError(
            f"the plot {name!r} ({path.name}) holds {len(contracts)} contracts and {len(streams)} Streams — a plot "
            "graph runs one Stream and says what it reads and delivers in one contract"
        )
    contract = contracts[0]
    if len(contract.inputs) != 1 or len(contract.records) != 1:
        raise ValueError(
            f"the plot {name!r} ({path.name}) reads {len(contract.inputs)} inputs and names {len(contract.records)} "
            "plots — a plot graph reads the one entry it is given and draws one plot"
        )
    return contract, streams[0]


def _reads(contract: Any) -> Any:  # the slot and the item class
    """The slot a plot graph reads and the item class it reads there."""
    from recordstream.items import get_item_type

    ((slot, kind),) = contract.inputs.items()
    return slot, get_item_type(kind)


def plots_of(record: Mapping[str, Any]) -> Dict[str, List[Dict[str, str]]]:
    """The plots of each entry of ``record``: ``{entry: [{name, title}]}`` — the plot graphs the entry's item type
    declares (recordstream's :func:`~recordstream.views.views_of`), in the order the type declares them; ``title`` is
    the contract's name. A graph that does not build is passed over, in the log."""
    out: Dict[str, List[Dict[str, str]]] = {}
    for plot in recordstream_views.views_of(dict(record)).plots:
        try:
            contract, _ = _built(plot.name, plot.file)
        except Exception as exc:  # noqa: BLE001 - a plot that does not build plots nothing; asked, it says why
            logger.debug(f"the plot {plot.name!r} ({plot.file}) is not offered: {type(exc).__name__}: {exc}")
            continue
        out.setdefault(str(plot.entry), []).append({"name": plot.name, "title": str(contract.name or plot.name)})
    return out


def plotted(record: Mapping[str, Any], entry: str, plot: str) -> Dict[str, Any]:
    """``entry`` of ``record`` plotted by the plot graph ``plot``: ``{name, payload}``, the plot in its JSON form.

    ``plot`` is one of the record's plots for ``entry`` (:func:`plots_of`'s names). The graph's stream runs over the
    record with the entry in its input's place and every other entry of that type left out, so the graph reads this
    one. Refused in words (a ``ValueError``): a plot the record's types do not declare for the entry, a graph that does
    not build or writes no plot, and what its ops raise.
    """
    from recordstream.core.stream import Stream
    from recordstream.flow.session import plot_of

    plots = recordstream_views.views_of(dict(record)).plots
    found = [one for one in plots if one.entry == entry and one.name == plot]
    if not found:
        listed = ", ".join(f"{one.name} ({one.entry})" for one in plots) or "none"
        raise ValueError(f"no plot {plot!r} plots the entry {entry!r} — the record's plots: {listed}")
    path = found[0].file
    try:
        contract, stream = _built(plot, path)
        slot, kind = _reads(contract)
    except ValueError:
        raise
    except Exception as exc:  # noqa: BLE001 - confluid's or a class's words: the graph does not build
        raise ValueError(f"the plot {plot!r} ({path.name}) does not build: {type(exc).__name__}: {exc}") from exc
    value = record[entry]
    if not isinstance(value, kind):
        raise ValueError(f"the plot {plot!r} reads a {kind.__name__}; {entry!r} is a {type(value).__name__}")
    given = {key: one for key, one in record.items() if not isinstance(one, kind)}
    given[slot] = value
    try:
        out = list(Stream(source=[given], ops=list(stream.ops or [])))
    except Exception as exc:  # noqa: BLE001 - what the graph's ops raised, in their words
        raise ValueError(f"the plot {plot!r}: {type(exc).__name__}: {exc}") from exc
    if len(out) != 1:
        raise ValueError(f"the plot {plot!r} gave {len(out)} records for one — a plot answers the record it is given")
    return {"name": plot, "payload": plot_of(contract, out[0], f"the plot {plot!r}")}


def drawer() -> str:
    """portail's ``payloads.js`` — the script that draws a plot from its JSON form — as the page loads it beside the
    editor's routes: a host that mounts the editor serves no portail file of its own under the editor's address.
    """
    from portail.web.shell import STATIC

    return (STATIC / DRAWER).read_text(encoding="utf-8")


__all__ = ["DRAWER", "drawer", "plots_of", "plotted"]
