"""A node as confluid DELIVERS it — the node tab's text (user request 2026-12-03: "resolve all references and values
so the user can see the actual values").

The graph is loaded to confluid's ``settled`` stage under the scopes and a workflow step's settings the page
holds: every ``!ref:`` is inlined (a plain value as its value, a card as the card itself), every ``${…}`` filled,
every top-level key handed to its same-named parameters, the settings file laid over the graph.
``confluid.dump(defaults=True)`` then writes the node with every parameter its class takes — the dumper's own rules,
never a reading of the editor's — and this module only spells that dump for a person: ``!class:`` tags instead of
``_target_`` keys, a list of plain values on one line, and ``# default`` after a parameter of the node itself the
document hands nothing.

Nothing here builds an object or writes a file. A node the settled document holds no marker for (the host card, a
subgraph's inside, a values card) has no text; a document that does not settle answers why, in one line.
"""

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Dict, List, Mapping, Optional, Sequence

import confluid
import yaml
from confluid.fluid import Fluid
from recordstream.flow import document as graph_module

if TYPE_CHECKING:
    from streamstudio.document import Document

#: The reserved keys ``dump()`` writes a marker with (confluid's machine spelling).
_TARGET, _PARTIAL = "_target_", "_partial_"


@dataclass(frozen=True)
class Resolved:
    """What :func:`resolved` answers.

    Args:
        texts: Per asked node, its YAML as confluid delivers it; ``None`` for a node the settled document holds no
            marker for.
        problem: Why the document did not settle, in one line; blank when it did.
    """

    texts: Dict[str, Optional[str]]
    problem: str


def resolved(
    document: "Document",
    nodes: Sequence[str],
    scopes: Sequence[str] = (),
    passed: Optional[Mapping[str, Any]] = None,  # a workflow step's settings, of any YAML type
) -> Resolved:
    """``nodes`` of ``document`` as confluid delivers them under ``scopes`` and with ``passed`` over the graph — the
    load a run of the graph makes, stopped before anything is built. Never raises for the document's problems."""
    entry, texts = graph_module._entry(document.path, document._texts, document._settings_in(document._texts))
    if passed:
        entry, texts = graph_module.passed_over(document.path, entry, texts, passed)
    try:
        doc, _files = graph_module._load_document(entry, texts, scopes=list(scopes) or None, settled=True)
        builder = graph_module._Builder(document.path, block_locs=graph_module._block_locs(document.path, texts))
        builder.derive(doc)
    except Exception as exc:  # noqa: BLE001 — a document that does not settle is said, never raised
        return Resolved({name: None for name in nodes}, " ".join(str(exc).split()))
    markers = _markers(doc)
    by_name = {name: markers[at] for at, name in builder.seen.items() if at in markers}
    return Resolved({name: _text(name, by_name[name]) if name in by_name else None for name in nodes}, "")


def _markers(value: Any, found: Optional[Dict[int, Fluid]] = None) -> Dict[int, Fluid]:
    """Every marker of the settled document, by ``id`` — the key the builder named each node by (``_Builder.seen``)."""
    found = {} if found is None else found
    if isinstance(value, Fluid):
        if id(value) in found:
            return found
        found[id(value)] = value
        for item in value.kwargs.values():
            _markers(item, found)
    elif isinstance(value, dict):
        for item in value.values():
            _markers(item, found)
    elif isinstance(value, (list, tuple)):
        for item in value:
            _markers(item, found)
    return found


def _text(name: str, marker: Fluid) -> str:
    """The node's YAML: confluid's dump with every default, read back as plain data and spelled with tags."""
    dumped = yaml.safe_load(confluid.dump(marker, defaults=True))
    given = set(marker.kwargs)
    notes = {key: "default" for key in dumped if isinstance(dumped, dict) and key not in given and key != _TARGET}
    return "\n".join(_entry_lines(name, dumped, 0, notes)) + "\n"


def _is_marker(value: Any) -> bool:
    return isinstance(value, dict) and _TARGET in value


def _holds_marker(value: Any) -> bool:
    if _is_marker(value):
        return True
    if isinstance(value, dict):
        return any(_holds_marker(item) for item in value.values())
    if isinstance(value, list):
        return any(_holds_marker(item) for item in value)
    return False


def _unescaped(value: Any) -> Any:
    """The value a run is handed: ``dump()`` writes a literal ``$`` as ``$$``, which the build reads back as ``$``."""
    if isinstance(value, str):
        return value.replace("$$", "$")
    if isinstance(value, list):
        return [_unescaped(item) for item in value]
    if isinstance(value, dict):
        return {key: _unescaped(item) for key, item in value.items()}
    return value


def _scalar(value: Any) -> str:
    """A value holding no marker on one line, quoted as YAML needs it (``'*.png'``, ``[1, 2]``, ``{}``)."""
    text = yaml.safe_dump(
        _unescaped(value), default_flow_style=True, width=1 << 30, allow_unicode=True, sort_keys=False
    )
    return text.strip().removesuffix("...").strip()


def _tag(marker: Dict[str, Any]) -> str:
    return f"!{'partial' if marker.get(_PARTIAL) else 'class'}:{marker[_TARGET]}"


def _kwargs(marker: Dict[str, Any]) -> Dict[str, Any]:
    return {key: item for key, item in marker.items() if key not in (_TARGET, _PARTIAL)}


def _entry_lines(key: Any, value: Any, indent: int, notes: Optional[Mapping[str, str]] = None) -> List[str]:
    """``key: value`` at ``indent``: a marker as its tag and its parameters below it, a container holding a marker as
    a block, anything else on the key's own line. ``notes`` are the comments of ``value``'s own entries."""
    pad = " " * indent
    if _is_marker(value):
        kwargs = _kwargs(value)
        lines = [f"{pad}{_scalar(key)}: {_tag(value)}{'' if kwargs else ' {}'}"]
        rows = [_entry_lines(child, item, indent + 2) for child, item in kwargs.items()]
        return lines + _noted(rows, list(kwargs), notes or {})
    if isinstance(value, dict) and _holds_marker(value):
        return [f"{pad}{_scalar(key)}:"] + [
            line for child, item in value.items() for line in _entry_lines(child, item, indent + 2)
        ]
    if isinstance(value, list) and _holds_marker(value):
        return [f"{pad}{_scalar(key)}:"] + [line for item in value for line in _item_lines(item, indent + 2)]
    return [f"{pad}{_scalar(key)}: {_scalar(value)}"]


def _item_lines(value: Any, indent: int) -> List[str]:
    """One list item at ``indent``: ``- !class:…`` with its parameters below, or ``- value``."""
    pad = " " * indent
    if _is_marker(value):
        kwargs = _kwargs(value)
        head = f"{pad}- {_tag(value)}{'' if kwargs else ' {}'}"
        return [head] + [line for child, item in kwargs.items() for line in _entry_lines(child, item, indent + 2)]
    if isinstance(value, dict) and _holds_marker(value):
        return [f"{pad}-"] + [line for child, item in value.items() for line in _entry_lines(child, item, indent + 2)]
    if isinstance(value, list) and _holds_marker(value):
        return [f"{pad}-"] + [line for item in value for line in _item_lines(item, indent + 2)]
    return [f"{pad}- {_scalar(value)}"]


def _noted(rows: List[List[str]], keys: List[Any], notes: Mapping[str, str]) -> List[str]:
    """The entries' lines, a one-line entry with a note ending in ``# <note>``, the notes in one column."""
    width = max((len(lines[0]) for lines, key in zip(rows, keys) if len(lines) == 1 and key in notes), default=0)
    out: List[str] = []
    for lines, key in zip(rows, keys):
        if len(lines) == 1 and key in notes:
            out.append(f"{lines[0].ljust(width)}  # {notes[key]}")
        else:
            out.extend(lines)
    return out
