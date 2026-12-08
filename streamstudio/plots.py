"""A traced entry's PLOTS — the graphs an installed package ships that plot one entry, drawn in the view popup.

A drawing view draws an entry as a picture (``views.py``). A PLOT GRAPH draws it as a plot: a graph whose contract says
what it reads and what it delivers — ONE input, an item type (``inputs: {input: Signal}``), and ONE plot in its
``records`` (``records: {psd: '*'}``), a recordstream payload that says what it is (``Series``, ``Scatter``,
``Table``). The editor runs the graph's one ``Stream`` over the traced record, the entry the popup shows in the input's
place, and answers the plot in its JSON form (``payload_json``); the page draws it with portail's drawer
(``Portail.drawPayload``, served by :func:`drawer`) and never by the shapes of its arrays.

An installed package offers its plot graphs from a module it names in the ``streamstudio.plugins`` entry-point group
(the group :mod:`streamstudio.lookups` reads its lists from)::

    PLOTS = {"psd": "signal/psd.yaml", "constellation": "signal/constellation.yaml"}

each a graph file, relative to the module's folder. The editor names none: it offers, for an entry, every plot graph
whose input is the entry's type (:func:`plots_of`), and runs one (:func:`plotted`).
"""

import importlib
import importlib.metadata
import threading
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional

from loggair import get_logger

from streamstudio.lookups import PLUGIN_GROUP

logger = get_logger(__name__)

#: The module attribute a plugin's plot graphs are read from: ``{name: graph file}``, a file relative to the module.
PLOTS_ATTRIBUTE = "PLOTS"
#: The portail script that draws a plot from its JSON form, served beside the editor's routes (:func:`drawer`).
DRAWER = "payloads.js"

_FOUND: Optional[Dict[str, Path]] = (
    None  # every plugin's plot graphs, by name — read once per process
)
_FOUND_LOCK = threading.Lock()


def _entry_points() -> Iterable[Any]:  # importlib.metadata.EntryPoint
    return importlib.metadata.entry_points(group=PLUGIN_GROUP)


def plot_graphs() -> Dict[str, Path]:
    """Every installed plot graph, by name — the ``PLOTS`` of each ``streamstudio.plugins`` module, read once per
    process. A plugin that fails to import is a ``warning`` naming it, a file that is not there one naming the file,
    and a name a plugin read earlier already offers is kept as that plugin's."""
    global _FOUND
    with _FOUND_LOCK:
        if _FOUND is not None:
            return _FOUND
        found: Dict[str, Path] = {}
        for entry in _entry_points():
            try:
                module = importlib.import_module(entry.value)
            except (
                Exception
            ) as exc:  # noqa: BLE001 - one broken plugin never costs the others their plots
                logger.warning(
                    f"StreamStudio plugin {entry.name} ({entry.value}) failed to load: {type(exc).__name__}: {exc}"
                )
                continue
            table = getattr(module, PLOTS_ATTRIBUTE, None)
            if (
                not isinstance(table, Mapping)
                or getattr(module, "__file__", None) is None
            ):
                continue
            folder = Path(str(module.__file__)).resolve().parent
            for name, file in table.items():
                path = folder / str(file)
                if not path.is_file():
                    logger.warning(
                        f"StreamStudio plugin {entry.name}: the plot {name!r} names {path}, which is not there"
                    )
                elif str(name) in found:
                    logger.warning(
                        f"StreamStudio plugin {entry.name}: the plot {name!r} is {found[str(name)]}'s already"
                    )
                else:
                    found[str(name)] = path
        _FOUND = found
        return found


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
    """The plot graphs that plot each entry of ``record``: ``{entry: [{name, title}]}`` — every installed one whose
    input is the entry's type (``title`` its contract's name), entries no plot reads left out. A graph that does not
    build is passed over, in the log."""
    readers = []
    for name, path in plot_graphs().items():
        try:
            contract, _ = _built(name, path)
            readers.append((name, str(contract.name or name), _reads(contract)[1]))
        except (
            Exception
        ) as exc:  # noqa: BLE001 - a plot that does not build plots nothing; asked for, it says why
            logger.debug(
                f"the plot {name!r} ({path}) is not offered: {type(exc).__name__}: {exc}"
            )
    out: Dict[str, List[Dict[str, str]]] = {}
    for entry, value in record.items():
        offered = [
            {"name": name, "title": title}
            for name, title, kind in readers
            if isinstance(value, kind)
        ]
        if offered:
            out[str(entry)] = offered
    return out


def plotted(record: Mapping[str, Any], entry: str, plot: str) -> Dict[str, Any]:
    """``entry`` of ``record`` plotted by the plot graph ``plot``: ``{name, payload}``, the plot in its JSON form.

    The graph's stream runs over the record with the entry in its input's place and every other entry of that type
    left out, so the graph reads this one. Refused in words (a ``ValueError``): a plot no package offers, an entry of
    another type, a graph that does not build or writes no plot, and what its ops raise.
    """
    from recordstream.core.stream import Stream
    from recordstream.payloads import Scatter, Series, Table, payload_json

    path = plot_graphs().get(plot)
    if path is None:
        raise ValueError(
            f"no installed package offers the plot {plot!r} — the plots: {', '.join(plot_graphs()) or 'none'}"
        )
    try:
        contract, stream = _built(plot, path)
        slot, kind = _reads(contract)
    except ValueError:
        raise
    except (
        Exception
    ) as exc:  # noqa: BLE001 - confluid's or a class's words: the graph does not build
        raise ValueError(
            f"the plot {plot!r} ({path.name}) does not build: {type(exc).__name__}: {exc}"
        ) from exc
    value = record[entry]
    if not isinstance(value, kind):
        raise ValueError(
            f"the plot {plot!r} reads a {kind.__name__}; {entry!r} is a {type(value).__name__}"
        )
    given = {key: one for key, one in record.items() if not isinstance(one, kind)}
    given[slot] = value
    try:
        out = list(Stream(source=[given], ops=list(stream.ops or [])))
    except (
        Exception
    ) as exc:  # noqa: BLE001 - what the graph's ops raised, in their words
        raise ValueError(f"the plot {plot!r}: {type(exc).__name__}: {exc}") from exc
    (written,) = contract.records
    made = out[0].get(written) if len(out) == 1 else None
    if not isinstance(made, (Series, Scatter, Table)):
        what = "nothing" if made is None else f"a {type(made).__name__}"
        raise ValueError(
            f"the plot {plot!r} wrote {what} as {written!r} — a plot is a Series, a Scatter or a Table, drawn by the "
            "word it carries"
        )
    return {"name": plot, "payload": payload_json(made)}


def drawer() -> str:
    """portail's ``payloads.js`` — the script that draws a plot from its JSON form — as the page loads it beside the
    editor's routes: a host that mounts the editor serves no portail file of its own under the editor's address.
    """
    from portail.web.shell import STATIC

    return (STATIC / DRAWER).read_text(encoding="utf-8")


__all__ = ["DRAWER", "PLOTS_ATTRIBUTE", "drawer", "plot_graphs", "plots_of", "plotted"]
