"""The editor's document: a graph (``recordstream.flow.document.Graph``) with what an editor adds to it.

The model, its check and every edit are :class:`~recordstream.flow.document.Graph`'s. :class:`Document` holds the
editor's own state around them:

* **the history** — the texts before each accepted edit, so ``undo`` / ``redo`` walk them;
* **the saved baseline** — what each file held when the editor last read or wrote it: ``dirty``, ``save`` /
  ``save_as`` / ``save_settings``, and the refusal to write over a file that changed on disk;
* **the shipped graph and the moved folder** — a graph a host ships (``open_shipped``), a folder renamed under the
  editor (``moved``);
* **the layout** — positions, groups, connector sides and box directions (``streamstudio.layout``'s sidecar), which
  follow a rename and a list member's shift.

An accepted edit reaches these through the hooks ``Graph`` calls (``_accepted``, ``_renamed``, ``_members_shifted``,
``_members_reordered``, ``_places``, ``_fresh_settings``, ``_derived``) and ``_one_edit``.
"""

import importlib
import os
import re
from contextlib import contextmanager
from pathlib import Path
from types import ModuleType
from typing import (
    TYPE_CHECKING,
    Any,
    Callable,
    Collection,
    Dict,
    Iterable,
    Iterator,
    List,
    Literal,
    Mapping,
    NamedTuple,
    Optional,
    Sequence,
    Tuple,
    Union,
    cast,
)

import yaml
from loggair import get_logger
from recordstream.flow.document import (
    DISK_LOCK,
    Derivation,
    Graph,
    MemberOrder,
    MemberShift,
    Model,
    Texts,
    rename_key,
)
from recordstream.flow.settings import SettingsError, include_settings
from recordstream.flow.settings import settings_path as settings_path_of
from recordstream.flow.yamltext import Edit, YamlText, spell

if TYPE_CHECKING:  # the annotation only: layout is imported on first use (`_layout`), a separate concern
    from streamstudio.layout import Group, Sides

logger = get_logger(__name__)


#: A save refused because someone else wrote the file after the editor read (or wrote) it. It names the
#: two ways on, in the words of the menu: Revert takes theirs, Save As keeps both.
CHANGED_ON_DISK = "{path} changed on disk since the editor read it — Revert to load it, or Save As to keep both"
#: A save refused because a file it would write cannot be READ: the editor cannot tell whether someone else wrote it
#: since, and never writes over what it cannot compare. Measured before: an unreadable file made Save an HTML 500.
CANNOT_READ = (
    "{path} cannot be read: {reason} — the editor never writes over a file it cannot compare with what it read; make "
    "it readable, or Save As to write the graph elsewhere"
)

#: New… refused because its file is there already: the editor never writes over a file it did not read. It names the
#: two ways on, in the words of the dialog and the menu.
ALREADY_EXISTS = "{path} already exists — pick another name, or open it with File ▸ Open"


#: What the disk holds of the files a Save would write, against what the editor last read or wrote of them: the same
#: text (``unchanged``, or no file yet for a steps file the editor holds but has not saved), another text (``changed``
#: — Save refuses it), no file where there was one (``gone`` — deleted or moved away; Save writes it again), or a file
#: that cannot be read.
DiskState = Literal["unchanged", "changed", "gone", "unreadable"]


def unreadable_reason(exc: Union[OSError, UnicodeDecodeError]) -> str:
    """Why a file could not be read, in words: the system's (``Permission denied``), or — for a file that is not UTF-8
    text — which byte stopped it (``it is not UTF-8 text (byte 0xe9 at position 5)``)."""
    if isinstance(exc, UnicodeDecodeError):
        return f"it is not UTF-8 text (byte 0x{exc.object[exc.start]:02x} at position {exc.start})"
    return exc.strerror or str(exc)


def rebase_path(path: Path, old: Path, new: Path) -> Path:
    """``path`` with the folder ``old`` it sits under replaced by ``new`` — compared as given and resolved (a
    folder named through a symbolic link, ``/var/…`` for ``/private/var/…``, matches a resolved path under it and
    gives the resolved ``new``); a path under neither comes back unchanged."""
    for before, after in ((old, new), (old.resolve(), new.resolve())):
        if path.is_relative_to(before):
            return after / path.relative_to(before)
    return path


def _rewrite_includes(text: str, new_dir: Path, locate: Callable[[str], Optional[Path]]) -> str:
    """``text`` with every RELATIVE ``include:`` entry that ``locate`` maps to a file rewritten so that, read from
    ``new_dir``, it names that file. An absolute, ``~`` or ``$VAR`` entry reads the same from anywhere and is left as
    written, as is an entry ``locate`` answers ``None`` for (one that was not resolving beside the file — confluid's
    search tiers found it, or nothing did). A text that is not YAML is returned unchanged (the document's own problem
    says why)."""
    try:
        patched = YamlText(text)
        nodes = patched.nodes()
    except yaml.YAMLError:
        return text
    edits: List[Edit] = []
    for node in nodes:
        if not isinstance(node, yaml.MappingNode):
            continue
        found = patched.pair(node, "include")
        if found is None:
            continue
        value = found[1]
        entries = [value] if isinstance(value, yaml.ScalarNode) else []
        if isinstance(value, yaml.SequenceNode):
            entries = [item for item in value.value if isinstance(item, yaml.ScalarNode)]
        for scalar in entries:
            entry = str(scalar.value)
            if not entry or entry.startswith("~") or "$" in entry or Path(entry).is_absolute():
                continue
            named = locate(entry)
            if named is None:
                continue
            rebased = os.path.relpath(named, new_dir)
            if rebased != entry:
                edits.append(patched.replace_scalar_edit(scalar, spell(rebased)))
    return patched.apply(edits)


def rebase_includes(text: str, old_dir: Path, new_dir: Path, held: Collection[Path] = ()) -> str:
    """``text`` with every RELATIVE ``include:`` entry rewritten so that, read from ``new_dir``, it names
    the file it named from ``old_dir`` — what Save As needs, since confluid reads an include beside the
    document (measured 2026-09-29: the unchanged text one folder over does not load,
    ``ConfigFileNotFoundError``). An entry that names no file beside the old place was not resolving through it
    and is left as written — a file the editor HOLDS but has not saved yet (``held``: a subgraph's steps just moved
    to their own file) counts as there (:func:`_rewrite_includes` has the rest of the rules).
    """
    if old_dir == new_dir:
        return text

    def beside_the_old_place(entry: str) -> Optional[Path]:
        named = old_dir / entry
        return named if named.exists() or named.resolve() in held else None

    return _rewrite_includes(text, new_dir, beside_the_old_place)


#: The same refusal for a file the graph INCLUDES (a steps file): Save As writes a graph that includes the SAME
#: file, so it cannot keep both, and the message does not offer it.
CHANGED_ON_DISK_INCLUDED = (
    "{path} changed on disk since the editor read it — Revert to load it (Save As cannot keep both: the graph "
    "includes this file wherever it is saved)"
)


def follow_includes(
    text: str, file_before: Path, file_after: Path, old: Path, new: Path, held: Collection[Path] = ()
) -> str:
    """``text`` — a file that was ``file_before`` until the folder ``old`` was moved to ``new`` and is ``file_after``
    now — with every RELATIVE ``include:`` entry rewritten to name, from ``file_after``'s folder, the file it named
    before: one that sat inside ``old`` moved with it (to the same place under ``new``), one outside it stayed where it
    was. So an include between two files of the moved folder reads the same, and one out of it is rewritten — what a
    host's move of its folder needs (``Document.moved``). Measured before 2026-10-01: Insert steps file… wrote
    ``../../home/gert/steps/prep.steps.yaml`` from a temporary folder; after the host moved that folder the entry
    named nothing, check said ``does not load: ConfigFileNotFoundError`` and Save wrote a graph that did not load.
    The old folder is gone when this runs, so the entry is read LEXICALLY from ``file_before``'s folder (a ``..``
    is never resolved through a folder that is no longer there); ``held`` (the files the editor holds, by their NEW
    paths) counts as there, as for :func:`rebase_includes`."""
    before_dir = file_before.parent

    def where_it_is_now(entry: str) -> Optional[Path]:
        named = rebase_path(Path(os.path.normpath(before_dir / entry)), old, new)
        return named if named.exists() or named.resolve() in held else None

    return _rewrite_includes(text, file_after.parent, where_it_is_now)


class _Dropped(NamedTuple):
    """What ONE shift of a list's member names dropped: the places (``positions``), group memberships (``groups``:
    per group id, ``(index in its nodes, name)``), connector sides (``sides``) and box directions
    (``directions``) of the names that went — the members
    a removal took out, or the one an undo of an add took out. The step that puts those members back puts them back
    too."""

    positions: Dict[str, Tuple[float, float]]
    groups: Dict[str, List[Tuple[int, str]]]
    sides: Dict[str, "Sides"]
    directions: Dict[str, str]


class _Entry(NamedTuple):
    """One step of the document's history: the texts before an edit, the renames it made (a rename; a wire whose
    producer moved out of a slot to a top-level key — several, for several wires removed as one edit), the shifts of a
    list's
    positional member names it made, in the order they were made (a Convert, a Paste, an add or a removal of list
    members — a removal of several members as ONE edit makes one shift per member), and — per shift — what to put
    back after the step that walks it again: on the undo stack what the edit's shifts dropped (a removed member's
    place and groups, measured before: an undo brought the member back out of its group), on the redo stack what the
    undo's shifts dropped (an added member's place and groups, which a redo then restores) — and the reorders of a
    list's members it made (``orders``, :data:`MemberOrder`)."""

    texts: Texts
    renames: Tuple[Tuple[str, str], ...]
    members: Tuple[MemberShift, ...] = ()
    dropped: Tuple[_Dropped, ...] = ()
    orders: Tuple[MemberOrder, ...] = ()


class Document(Graph):
    """A confluid YAML document on disk, its derived model, and the edits that patch it in place.

    Every edit changes the texts this object HOLDS; only :meth:`save` / :meth:`save_as` write a file —
    the editor's explicit Save — besides :meth:`create`, which writes a NEW file's first text (File ▸ New…).
    :attr:`dirty` says whether the held state differs from what was last read or written.

    Args:
        path: The document's file.
        texts: The text of every file the document spans, by resolved path (the main file at least).
        history_depth: How many edits ``undo`` can walk back.
        saved: What each file held when the editor last read or wrote it — the baseline :attr:`dirty`
            compares against and :meth:`save` checks the disk against. ``None`` = the texts themselves
            (read or written just now); a file it leaves out has no text on disk yet (a steps file Move to its
            own file… made, held until Save).
        shipped: The file a host SHIPS this graph in, while ``path`` is not written yet (:meth:`open_shipped`) —
            ``None`` for a graph that is its own file.

    The graph's SETTINGS file (:attr:`settings_path`, ``recordstream.flow.settings``) is one more text it holds — the
    file the graph names in its own last line (``include: <graph>.settings.yaml``), read with the graph when it is
    there, held from the first setting changed when it is not (that change adds the line). A file beside the graph
    that it does not name is no part of it. A SHIPPED graph is the one exception: its settings are the host's copy
    beside where its own file would go, laid over it explicitly, and a setting never adds a line to the shipped text.
    """

    def __init__(
        self,
        path: Path,
        texts: Texts,
        *,
        history_depth: int = 50,
        saved: Optional[Mapping[Path, str]] = None,
        shipped: Optional[Path] = None,
    ) -> None:
        # Stores only: the model is derived on first use and cached per text.
        super().__init__(path, texts)
        self.shipped = None if shipped is None else Path(shipped)
        self.history_depth = int(history_depth)
        self._saved: Texts = dict(texts) if saved is None else dict(saved)
        # Positions, groups, connector sides or box directions set since the last save: page state not in the files yet.
        self._layout_dirty = False
        # Each entry is the texts BEFORE an edit and the rename that edit made (``None`` for any other
        # edit): positions and groups are the page's state, not the document's, so undoing a rename
        # re-keys the CURRENT ones instead of restoring old ones — a node moved after the rename keeps
        # its place (measured before: undo restored the text only and left them under the new name).
        self._history: List[_Entry] = []
        self._redo: List[_Entry] = []
        self._positions: Optional[Dict[str, Tuple[float, float]]] = None
        # Whether the held positions are WHOLE — the sidecar's taken in and re-keyed (a list's members shifted, see
        # :meth:`_shift_members`), so a name they lack is a node to lay out, never one the sidecar still places: after
        # a member is inserted, the sidecar's entry under its name is the place of the member that moved down.
        self._positions_whole = False
        self._groups: Optional[List["Group"]] = None
        self._sides: Optional[Dict[str, "Sides"]] = None
        self._directions: Optional[Dict[str, str]] = None
        # What each included file the editor does NOT hold said on disk when the drawing was derived
        # (:meth:`_note_spanned`) — an edit of one in another editor is a change on disk like any other.
        self._spanned: Texts = {}
        # A shipped graph's file as :meth:`open_shipped` read it.
        self._shipped_text: Optional[str] = None
        # While set, commits join ONE edit (:meth:`_one_edit`): no history entry each — and the member shifts the
        # joined commits made, with what each dropped, are collected here, for the one entry.
        self._joining = False
        self._joined_shifts: List[MemberShift] = []
        self._joined_dropped: List[_Dropped] = []
        self._joined_orders: List[MemberOrder] = []
        self._joined_renames: List[Tuple[str, str]] = []
        # The member shifts the last undo or redo applied, in order (:attr:`stepped_shifts`).
        self._stepped: Tuple[MemberShift, ...] = ()
        # What the member shifts of the edit being accepted dropped (:meth:`_members_shifted`), for its history entry.
        self._shift_dropped: List[_Dropped] = []

    # -- the hooks of an accepted edit (``Graph._commit``) ----------------------------------------------------------

    def _accepted(
        self,
        before: Texts,
        after: Texts,
        what: str,
        *,
        first_held: Texts,
        renames: Tuple[Tuple[str, str], ...] = (),
        shifts: Tuple[MemberShift, ...] = (),
        orders: Tuple[MemberOrder, ...] = (),
    ) -> None:
        """Keep the edit in the history: the texts before it, the names it moved and what its shifts dropped.

        A file this edit changes for the FIRST time (an included steps file) becomes held here, with the text
        it was read as (:meth:`_text_of`) as its saved baseline — and that text is what it held before every
        earlier edit too, so each older history entry gets it: undoing past this edit restores the file,
        rather than falling back to the disk, which a Save may have changed since (measured before: undo
        after Save showed the saved ``RGB``, and the next Save wrote it back)."""
        self._hold(first_held)
        dropped, self._shift_dropped = tuple(self._shift_dropped), []
        if self._joining:
            self._joined_shifts.extend(shifts)
            self._joined_dropped.extend(dropped)
            self._joined_orders.extend(orders)
            self._joined_renames.extend(renames)
        else:
            self._history.append(_Entry({**before, **first_held}, renames, shifts, dropped, orders))
            del self._history[: -self.history_depth]
            self._redo.clear()

    def _members_shifted(self, owner: str, first: int, shift: int) -> None:
        # the later members' names follow the edit (their places and groups) — and what the shift drops (a removed
        # member's) is kept with the edit, for the undo that brings the member back
        self._shift_dropped.append(self._shift_members(owner, first, shift))

    def _members_reordered(self, owner: str, order: Tuple[int, ...]) -> None:
        self._reorder_members(owner, order)

    def _places(self) -> Dict[str, Tuple[float, float]]:
        return self.positions

    def _renamed(self, old: str, new: str, places: Any = None) -> None:  # places: `_places`' answer, or None
        self._rekey(old, new)
        if places is not None:
            self._pin(places, old, new)

    def _fresh_settings(self) -> None:
        self.follow_settings()  # a change starts from what the file holds, unless an unsaved one is held

    def _derived(self, derivation: Derivation) -> None:
        self._note_spanned(derivation)

    def _including(self, settings: Path) -> Dict[Path, str]:
        # a shipped graph is never changed by a setting: its settings are the host's copy, laid over it explicitly
        return {} if self.is_shipped else super()._including(settings)

    def _settings_named(self) -> bool:
        """Whether :attr:`settings_path` is part of the graph: the held graph names it in its ``include:`` line, or the
        graph is still the shipped one (its settings the host's copy beside where its own file would go)."""
        return self.is_shipped or self._named(self.settings_path.resolve())

    def _naming_on_disk(self, settings: Path) -> Optional[str]:
        """The graph's SAVED text naming ``settings`` in its ``include:`` line — ``None`` when it does already, when
        the graph has no saved text, or for a shipped graph (whose text is never written for a setting)."""
        main = self.path.resolve()
        saved = self._saved.get(main)
        if saved is None or self.is_shipped or not self._named(settings):
            return None
        try:
            naming = include_settings(saved, self.path, settings)
        except SettingsError as refused:
            raise ValueError(str(refused)) from None
        return None if naming == saved else naming

    def replace_text(self, text: str) -> None:
        """Make ``text`` the main file's text (``Graph.replace_text``) — and the undo history starts over: the text
        arrived whole, not as a patch the history could hold. Positions and groups held here are kept."""
        super().replace_text(text)
        self._history.clear()
        self._redo.clear()

    @classmethod
    def open_shipped(cls, path: Union[str, Path], shipped: Union[str, Path], *, history_depth: int = 50) -> "Document":
        """The graph ``path`` — a file NOT written yet — as a host ships it, in ``shipped``: it holds the shipped text
        as the graph's and nothing unsaved, so a Save writes the graph only once it was changed (the COPY), and the
        settings file beside ``path`` from the first setting changed. ``shipped`` itself is never written. Its relative
        ``include:`` entries are rebased to name, from ``path``'s folder, the files they name beside ``shipped``
        (:func:`rebase_includes`): confluid reads an include beside the document, and the folder holds no copy of a
        file shipped with it (measured before 2026-10-27: a shipped graph including a pane shipped beside it loaded
        no node — ``includes pane_view.yaml: Not found``)."""
        given = Path(path)
        with DISK_LOCK:
            read = Path(shipped).read_text()
            texts = {given.resolve(): rebase_includes(read, Path(shipped).parent, given.parent)}
            # the host's copy of the settings, beside where the graph's own file would go — named explicitly: the
            # shipped text does not include it, and the file ``path`` is not there to name it
            own = settings_path_of(given)
            if own.is_file():
                texts[own.resolve()] = own.read_text()
        document = cls(given, texts, history_depth=history_depth, shipped=Path(shipped))
        document._shipped_text = read
        return document

    @classmethod
    def create(cls, path: Union[str, Path], text: str, *, history_depth: int = 50) -> "Document":
        """WRITE ``text`` to the new file ``path`` and answer its document, holding nothing unsaved — File ▸ New…: a
        graph is a file from its first moment, never one that exists only in the editor (the user, 2026-09-29: "New
        ... by mistake should not happen. It should ask to save").

        Refused, writing NOTHING: a file already at ``path`` — the write itself creates the file or fails
        (:data:`ALREADY_EXISTS`), so a file someone made after a caller looked is never written over — and a file the
        disk will not take (``<path> cannot be written: Permission denied — pick another folder``). A write cut short
        (a full disk) removes the file it began: a refusal leaves no half a graph behind.
        """
        given = Path(path)
        created = False
        with DISK_LOCK:
            try:
                with given.open("x") as handle:  # "x": create the file, never open one that is there
                    created = True
                    handle.write(text)
            except FileExistsError:
                raise ValueError(ALREADY_EXISTS.format(path=given)) from None
            except OSError as exc:
                if created:
                    given.unlink(missing_ok=True)
                raise ValueError(f"{given} cannot be written: {exc.strerror or exc} — pick another folder") from None
        return cls(given, {given.resolve(): text}, history_depth=history_depth)

    @classmethod
    def from_held(cls, held: Mapping[str, Any], *, history_depth: int = 50) -> "Document":  # held: :meth:`held`'s JSON
        """The document :meth:`held` described, as the editor held it — its texts, the baseline each file is compared
        to (a file someone changed on disk since is still refused by :meth:`save`), its positions and groups — with
        an empty undo history. Reads nothing; the caller checked the shape (``streamstudio.app`` reads the file)."""
        document = cls(
            Path(str(held["path"])),
            {Path(key): str(text) for key, text in held["texts"].items()},
            history_depth=history_depth,
            saved={Path(key): str(text) for key, text in held["saved"].items()},
            shipped=None if held.get("shipped") is None else Path(str(held["shipped"])),
        )
        positions = held.get("positions")
        if positions is not None:
            document._positions = {str(name): (float(xy[0]), float(xy[1])) for name, xy in positions.items()}
            document._positions_whole = bool(held.get("positions_whole", False))
        groups = held.get("groups")
        if groups is not None:
            document._groups = list(groups)
        sides = held.get("sides")
        if sides is not None:
            document._sides = dict(sides)
        directions = held.get("directions")
        if directions is not None:
            document._directions = dict(directions)
        document._layout_dirty = bool(held.get("layout_dirty", False))
        return document

    # -- reading -----------------------------------------------------------------------------

    @property
    def dirty(self) -> bool:
        """Whether the editor holds something the files do not: a text that differs from what was last
        read or written (undoing back to it is clean again), or positions / groups set since the last save. Never
        for a READ-ONLY graph (:attr:`read_only`): nothing of it is ever saved, so cards moved there are only seen."""
        if self.read_only:
            return False
        return self._layout_dirty or any(self._saved.get(key) != text for key, text in self._texts.items())

    def held(self) -> Dict[str, Any]:  # JSON: strings, lists, numbers, booleans
        """What the editor holds of this document, as JSON — what a stop keeps of a graph with unsaved work (the
        recovery file, ``streamstudio.app``) and :meth:`from_held` opens again: ``path``; ``texts``, the text of every
        file it spans by resolved path (the graph, a steps file it includes or holds); ``saved``, what each of those
        held when the editor last read or wrote it (none for a file never on disk); ``positions`` / ``groups`` held
        here (``null`` when none were set) with ``positions_whole`` and ``layout_dirty``; ``shipped``, the file a host
        ships the graph in while its own is not written (``null`` otherwise). The undo history is NOT kept — an undo
        after a restore has nothing to walk back."""
        return {
            "path": str(self.path),
            "shipped": None if self.shipped is None else str(self.shipped),
            "texts": {str(key): text for key, text in self._texts.items()},
            "saved": {str(key): text for key, text in self._saved.items() if key in self._texts},
            "positions": (
                None if self._positions is None else {name: [x, y] for name, (x, y) in self._positions.items()}
            ),
            "positions_whole": self._positions_whole,
            "groups": None if self._groups is None else [dict(group) for group in self._groups],
            "sides": None if self._sides is None else {name: dict(entry) for name, entry in self._sides.items()},
            "directions": None if self._directions is None else dict(self._directions),
            "layout_dirty": self._layout_dirty,
        }

    def disk_state(self) -> Tuple[DiskState, Optional[str]]:
        """What the disk holds of the files :meth:`save` would write (:data:`DiskState`), and — for ``unreadable`` —
        the file and why in words (``<path> cannot be read: Permission denied``). Never raises: the recovery question
        is asked from this, and a file that cannot be read must be reported there, never stop the editor starting
        (measured before: a ``chmod 000`` file of another folder made every start die with ``PermissionError``)."""
        pending = [key for key, text in self._texts.items() if self._saved.get(key) != text]
        changed = gone = False
        with DISK_LOCK:
            for key in pending:
                if not key.is_file():
                    gone = gone or key in self._saved  # one the editor read or wrote, not there any more
                    continue
                try:
                    text = key.read_text()
                except (OSError, UnicodeDecodeError) as exc:
                    return "unreadable", f"{key} cannot be read: {unreadable_reason(exc)}"
                changed = changed or text != self._saved.get(key)
        if changed:
            return "changed", None
        return ("gone", None) if gone else ("unchanged", None)

    def changed_on_disk(self) -> bool:
        """Whether a file this document spans says something else on disk than the editor last read or wrote — a text
        it holds, an included file its drawing was derived from, the file a host ships it in — what makes
        ``streamstudio.app.Studio.document`` read a document holding nothing unsaved again. A file gone from disk, one
        never written yet, and one that cannot be read do not count: never raises."""
        with DISK_LOCK:
            named = self.settings_path.resolve()
            if self._settings_named() and named not in self._texts and named.is_file():
                return True  # the settings file the graph names, written since it was read: what the graph runs changed
            read: Dict[Path, str] = {key: text for key, text in self._spanned.items() if key not in self._texts}
            read.update({key: self._saved[key] for key in self._texts if key in self._saved})
            if self.is_shipped and self.shipped is not None and self._shipped_text is not None:
                read[self.shipped] = self._shipped_text
            for key, before in read.items():
                if not key.is_file():
                    continue
                try:
                    text = key.read_text()
                except (OSError, UnicodeDecodeError):
                    continue
                if text != before:
                    return True
        return False

    def follow_settings(self) -> bool:
        """Take the SETTINGS file's text from disk when the editor holds nothing unsaved of it and the disk says
        something else — whatever else the document holds unsaved (a moved node, an edit of the graph). Answers
        whether it changed anything; never raises (a file that cannot be read is left as held).

        Only the file the graph names (``include:``) is followed — or, for a shipped graph, the host's copy.

        The settings text becomes what the disk holds — and its saved baseline too, so a Save compares to it; a file
        gone from disk is held no more (the graph alone is loaded) — and every undo/redo entry that held the old text
        (or, for a file not held before, none) holds the new one: what the file said before those edits is what it
        says now, so an undo past them never brings the old settings back. An UNSAVED settings edit is never replaced:
        Save's changed-on-disk refusal decides then.

        Why (measured 2026-11-19, the RFUAV detect pane): a document dirty only by a moved node is never read again
        (``streamstudio.app.Studio.document``), so its settings text and baseline stayed hours old while another
        program wrote the file; the settings sheet's change then started from the old text, its save was refused as
        changed on disk, and the stop kept it as unsaved work — whose restore showed settings the file did not hold.
        """
        key = self.settings_path.resolve()
        old = self._texts.get(key)
        if old is not None and self._saved.get(key) != old:
            return False  # an unsaved settings edit: never replaced, Save refuses over a changed file
        if old is None and not self._settings_named():
            return False  # a file beside the graph that the graph does not name is no part of it
        with DISK_LOCK:
            try:
                disk: Optional[str] = key.read_text() if key.is_file() else None
            except (OSError, UnicodeDecodeError):
                return False
        if disk == old:
            return False
        if disk is None:
            self._texts.pop(key)
            self._saved.pop(key, None)
        else:
            self._texts[key] = disk
            self._saved[key] = disk
        self._read.pop(key, None)
        for entry in (*self._history, *self._redo):
            if entry.texts.get(key) != old:
                continue  # an older settings text — what an edit since replaced, kept for its undo
            if disk is None:
                entry.texts.pop(key, None)
            else:
                entry.texts[key] = disk
        logger.debug(f"{key} changed on disk and the editor held nothing unsaved of it — read again")
        return True

    @property
    def unsaved_text(self) -> bool:
        """Whether a TEXT the editor holds differs from its file — :attr:`dirty` without the positions and groups,
        which no run reads."""
        return any(self._saved.get(key) != text for key, text in self._texts.items())

    @property
    def sidecar_path(self) -> Path:
        return self.path.with_suffix(".layout.yaml")

    @property
    def is_shipped(self) -> bool:
        """Whether the graph is still the one its host ships — its own file not written yet."""
        return self.shipped is not None and not self.path.is_file()

    def _note_spanned(self, derivation: Derivation) -> None:
        """Keep what the included files ``derivation`` read from disk say (:meth:`changed_on_disk`). Reading them here
        holds none of them (:meth:`_text_of`)."""
        spanned: Texts = {}
        with DISK_LOCK:
            for key in derivation.files:
                if key in self._texts or not key.is_file():
                    continue
                try:
                    spanned[key] = key.read_text()
                except (OSError, UnicodeDecodeError):
                    continue
        self._spanned = spanned

    def _pin(self, before: Mapping[str, Tuple[float, float]], old: str, new: str) -> None:
        """Keep a card moved from ``old`` to ``new`` — and every card under it — where it was DRAWN: a place the sidecar
        or this document held followed the name already (:meth:`_rekey`); a laid-out place is held now, since the
        layout of the changed document could put the renamed card elsewhere."""
        held = dict(self._positions or {})
        for name, xy in before.items():
            moved = rename_key(name, old, new)
            if moved != name:
                held.setdefault(moved, xy)
        self._positions = held

    def undo(self) -> bool:
        """Step back one edit; ``False`` when there is none. Undoing a rename renames the node's
        position and its group memberships back; undoing a removal of list members puts each member back at its
        place and into the groups it was in (:class:`_Dropped`); undoing a reorder moves what the sidecar holds of
        the members back with them."""
        self._stepped = ()
        if not self._history:
            return False
        entry = self._history.pop()
        texts = dict(self._texts)
        self._texts = dict(entry.texts)
        for owner, order in reversed(entry.orders):
            self._reorder_members(owner, sorted(range(len(order)), key=order.__getitem__))  # the way back
        for old, new in reversed(entry.renames):
            self._rekey(new, old)
        applied: List[MemberShift] = []
        undone: List[_Dropped] = [_Dropped({}, {}, {}, {})] * len(entry.members)
        for index in reversed(range(len(entry.members))):
            owner, first, shift = entry.members[index]
            inverse: MemberShift = (owner, first + shift, -shift)
            undone[index] = self._shift_members(*inverse)
            if index < len(entry.dropped):
                self._restore_dropped(entry.dropped[index])
            applied.append(inverse)
        self._redo.append(_Entry(texts, entry.renames, entry.members, tuple(undone), entry.orders))
        self._stepped = tuple(applied)
        return True

    def redo(self) -> bool:
        """Step forward one undone edit; ``False`` when there is none. A member the undo took out (an add undone)
        comes back at its place and in its groups."""
        self._stepped = ()
        if not self._redo:
            return False
        entry = self._redo.pop()
        texts = dict(self._texts)
        self._texts = dict(entry.texts)
        for old, new in entry.renames:
            self._rekey(old, new)
        redone: List[_Dropped] = []
        for index, shift in enumerate(entry.members):
            redone.append(self._shift_members(*shift))
            if index < len(entry.dropped):
                self._restore_dropped(entry.dropped[index])
        for owner, order in entry.orders:
            self._reorder_members(owner, order)
        self._history.append(_Entry(texts, entry.renames, entry.members, tuple(redone), entry.orders))
        self._stepped = tuple(entry.members)
        return True

    @property
    def stepped_shifts(self) -> Tuple[MemberShift, ...]:
        """The shifts of op list member names the last :meth:`undo` / :meth:`redo` applied, in order —
        ``(list, first, by)``: ``list[i]`` with ``i >= first`` became ``list[i + by]``. Empty after any other step."""
        return self._stepped

    def save_settings(self) -> List[Path]:
        """Write the graph's SETTINGS file alone — what a settings sheet saves after each change (``?only=settings``):
        a change of the graph itself the editor holds stays held, unsaved (user pick 2026-10-05; measured before, the
        sheet's Save wrote the editor tab's unsaved change too). Refused like :meth:`save`, writing nothing, over a
        settings file changed on disk since the editor read it, or one the disk will not take. The graph's file is
        written too when its saved text does not name the settings file yet — that text with the ``include:`` line
        added, nothing else of what the editor holds (``flow.settings.include_settings``) — so the graph names the
        file it saved; refused the same way over a graph changed on disk. A settings text holding nothing is written as an
        empty file while the graph names it. Answers the files written (resolved, the graph's last), ``[]`` when the
        settings hold nothing unsaved."""
        key = self.settings_path.resolve()
        text = self._texts.get(key)
        if text is None or self._saved.get(key) == text:
            return []
        main = self.path.resolve()
        naming = self._naming_on_disk(key)
        files = [key] if naming is None else [key, main]
        with DISK_LOCK:
            self._refuse_changed_on_disk(files)
            self._refuse_unwritable(files)
            self._write(key, text, self._named(key))
            self._saved[key] = text
            if naming is not None:
                self._write(main, naming)
                self._saved[main] = naming
        return files

    def save(self) -> List[Path]:
        """Write every file whose text changed, and the sidecar when positions or groups were set; answer the DOCUMENT
        files written (resolved, in the order written — the graph's own last; never the sidecar), ``[]`` when only
        the sidecar was — what a host that mounts the editor is told (``streamstudio.app.EditorHost.saved``).

        Refused — nothing written, not even the sidecar — when a file about to be written changed on disk
        since the editor read or wrote it (:data:`CHANGED_ON_DISK`, :data:`CHANGED_ON_DISK_INCLUDED`): the
        editor never overwrites what someone else wrote. A file gone from disk meanwhile is written again —
        there is nothing to overwrite, and it is what Revert's refusal promises. Refused the same way when the
        disk will not take one of the files (:meth:`_refuse_unwritable`), and the graph's own file is written
        LAST — so the graph on disk never names a steps file this save did not write.

        The sidecar is written WHOLE, so each block keeps what the other one did not set: positions set
        here are every node's (the laid-out ones frozen with the moved ones, as before groups existed),
        positions NOT set here are what the file already held — a grouping never freezes a layout nobody
        arranged — and the groups are this document's, or the file's when none were set.
        """
        main = self.path.resolve()
        self._name_settings_in_copy()
        pending = {key: text for key, text in self._texts.items() if self._saved.get(key) != text}
        written: List[Path] = []
        with DISK_LOCK:
            self._refuse_changed_on_disk(pending)
            self._refuse_unwritable(pending)
            for key in sorted(pending, key=lambda key: key == main):  # the graph's own file last (False sorts first)
                self._write(key, pending[key], self._named(key))
                self._saved[key] = pending[key]
                written.append(key)
        if self._layout_held():
            layout = _layout()
            kept = self.positions if self._positions is not None else layout.read_sidecar(self.sidecar_path)
            layout.write_sidecar(
                self.sidecar_path, kept, groups=self.groups, sides=self.sides, directions=self.directions
            )
        self._layout_dirty = False
        return written

    def _name_settings_in_copy(self) -> None:
        """A shipped graph whose copy a Save is about to write names the settings file beside it (the host's copy, held
        or on disk) in its own ``include:`` line: from then on the folder's graph is its own file, and nothing finds a
        settings file by its name. A Save writing no copy changes nothing."""
        main = self.path.resolve()
        if not self.is_shipped or self._saved.get(main) == self._texts.get(main):
            return
        settings = self.settings_path.resolve()
        if settings not in self._texts and not settings.is_file():
            return
        try:
            self._texts[main] = include_settings(self._texts[main], self.path, settings)
        except SettingsError as refused:
            raise ValueError(str(refused)) from None

    def save_as(self, target: Path, *, overwrite: bool = False) -> List[Path]:
        """Write the held document to ``target`` and make ``target`` this document's file from now on; answer the
        document files written, resolved and in the order written (the changed included files, then ``target``).

        The old file is left as it was. A relative ``include:`` is rewritten so it still names the same
        file from the new place (:func:`rebase_includes`) — in the held text and in every history entry,
        so undo keeps walking the edits made before. The new sidecar holds the positions and groups the
        editor shows when any were set, else a byte copy of the old sidecar. A pending edit of an INCLUDED
        file is written to that file, under the same changed-on-disk and cannot-be-written refusals as
        :meth:`save`, and before ``target`` — a new graph never names a steps file that was not written. Refused
        when ``target`` exists and ``overwrite`` is not asked.

        The graph's SETTINGS go with it: a settings text the editor holds is written beside ``target``
        (``<target stem>.settings.yaml``, before ``target``) and is that graph's from now on — the new graph's
        ``include:`` line names it in place of the old one (added when the old graph named none: a shipped graph's) —
        refused, like ``target``, when a file is already there and ``overwrite`` is not asked. The old settings file
        stays as it was.
        """
        target = Path(target)
        old_main, new_main = self.path.resolve(), target.resolve()
        if new_main == old_main:
            return self.save()
        if target.exists() and not overwrite:
            raise ValueError(f"{target} already exists — pass overwrite: true to replace it")
        old_settings, new_settings = self.settings_path.resolve(), settings_path_of(target).resolve()
        carried = [new_settings] if old_settings in self._texts else []
        if carried and new_settings.exists() and not overwrite:
            raise ValueError(f"{new_settings} already exists — pass overwrite: true to replace it")
        others = {
            key: text
            for key, text in self._texts.items()
            if key not in (old_main, old_settings) and self._saved.get(key) != text
        }
        with DISK_LOCK:
            self._refuse_changed_on_disk(others)
            self._refuse_unwritable([*others, *carried, target])
            self._save_as_write(target, old_main, new_main, others)
        return [*others, *carried, new_main]

    def _save_as_write(self, target: Path, old_main: Path, new_main: Path, others: Texts) -> None:
        """The writes of :meth:`save_as`, once nothing is refused (under :data:`DISK_LOCK`)."""
        editor_files = frozenset(self._texts)  # a steps file held but not saved yet still counts as beside it
        old_settings, new_settings = self.settings_path.resolve(), settings_path_of(target).resolve()
        carry = old_settings in self._texts

        def where_it_goes(entry: str) -> Optional[Path]:
            # the old settings file is the new one's (carried beside target); any other entry as rebase_includes
            # reads it
            named = old_main.parent / entry
            if carry and named.resolve() == old_settings:
                return new_settings
            return named if named.exists() or named.resolve() in editor_files else None

        def moved(texts: Texts) -> Texts:
            out = {key: text for key, text in texts.items() if key not in (old_main, old_settings)}
            if old_main in texts:
                out[new_main] = _rewrite_includes(texts[old_main], new_main.parent, where_it_goes)
            if old_settings in texts:
                out[new_settings] = texts[old_settings]
            return out

        held = moved(self._texts)
        if new_settings in held:  # the new graph names the settings it carries
            try:
                held[new_main] = include_settings(held[new_main], target, new_settings)
            except SettingsError as refused:
                raise ValueError(str(refused)) from None
        old_sidecar, new_sidecar = self.sidecar_path, target.with_suffix(".layout.yaml")
        blocks = (self.positions, self.groups, self.sides, self.directions) if self._layout_held() else None
        for key, text in others.items():  # the included files first: a write cut short never leaves a graph naming them
            self._write(key, text)
        if new_settings in held:
            self._write(new_settings, held[new_settings], named=True)
        self._write(target, held[new_main])
        if blocks is not None:
            _layout().write_sidecar(new_sidecar, blocks[0], groups=blocks[1], sides=blocks[2], directions=blocks[3])
        elif old_sidecar.is_file():
            new_sidecar.write_bytes(old_sidecar.read_bytes())
        self._texts = held
        kept = {k: t for k, t in self._saved.items() if k not in (old_main, old_settings)}
        carried = {new_settings: held[new_settings]} if new_settings in held else {}
        self._saved = {**kept, **others, **carried, new_main: held[new_main]}
        self._history = [_Entry(moved(e.texts), e.renames, e.members, orders=e.orders) for e in self._history]
        self._redo = [_Entry(moved(e.texts), e.renames, e.members, orders=e.orders) for e in self._redo]
        self.path = target
        self._cache = None
        self._layout_dirty = False

    def moved(self, old: Path, new: Path) -> None:
        """The folder ``old`` holding this document's files is now ``new`` — a host moved (or copied) its folder and
        the editor serves the new one (``streamstudio.app.Studio.graph_dir``). Every path under ``old`` — the graph's
        own, every text held or read, what each was last saved as, every undo and redo entry's — becomes the same
        path under ``new``; nothing is written, the unsaved edits and the history stay, and a Save writes into
        ``new``. A file outside ``old`` (an include from another folder) keeps its path.

        ``old`` is compared as given and resolved, like the recovery file's rebase: a temporary folder is often named
        through a symbolic link (``/var/…`` for ``/private/var/…``) while the texts are keyed by resolved paths.

        A RELATIVE ``include:`` in a text the editor holds is rewritten so it still names its file
        (:func:`follow_includes` — one out of the moved folder changes, one inside it does not), in every history entry
        too, as Save As does; a graph whose include changed is unsaved afterwards, since the file on disk still names
        the old way.
        """

        held = frozenset(rebase_path(key, old, new) for key in self._texts)

        def move(texts: Texts) -> Texts:
            return {rebase_path(key, old, new): text for key, text in texts.items()}

        def follow(texts: Texts) -> Texts:
            moved: Texts = {}
            for key, text in texts.items():
                after = rebase_path(key, old, new)
                moved[after] = follow_includes(text, key, after, old, new, held)
            return moved

        self.path = rebase_path(self.path, old, new)
        # What the disk holds moved as it was (the baseline Save checks against); what the editor holds follows its
        # includes, so a graph that named a file out of the old folder still names it — and is unsaved until Save.
        self._texts, self._saved, self._read = follow(self._texts), move(self._saved), move(self._read)
        self._history = [entry._replace(texts=follow(entry.texts)) for entry in self._history]
        self._redo = [entry._replace(texts=follow(entry.texts)) for entry in self._redo]
        self._cache = None

    # -- positions ---------------------------------------------------------------------------

    @property
    def positions(self) -> Dict[str, Tuple[float, float]]:
        """Every node's position, on every level: a name in the sidecar keeps its place, an unknown one is
        laid out — each subgraph's inside on its own, by the same layered rule, so a first open of a subgraph
        is arranged; positions set on this document (not yet saved) win. Once the held positions are WHOLE (a
        list's members shifted, :meth:`_shift_members`) they are the only places kept: a name they lack is laid out."""
        return self.positions_of(self.model)

    def positions_of(self, model: Model) -> Dict[str, Tuple[float, float]]:
        """:attr:`positions` for the nodes of ``model`` — the document's own drawing, or one :meth:`under` scopes,
        whose added nodes the sidecar does not place and are laid out."""
        laid: Dict[str, Tuple[float, float]] = {}
        kept = self._positions if self._positions_whole else None
        for level in model.levels():
            laid.update(_layout().positions(level, self.sidecar_path, kept=kept, directions=self.directions))
        if self._positions and not self._positions_whole:
            for name, xy in self._positions.items():
                if name in laid:
                    laid[name] = (float(xy[0]), float(xy[1]))
        return laid

    def set_positions(self, mapping: Mapping[str, Tuple[float, float]]) -> None:
        """Hold these positions (written to the sidecar by :meth:`save`); the document is dirty until then.

        MERGED over the positions already held, never replacing them: a caller sending only the nodes it moved
        must not drop an earlier move that is not saved yet (before Explicit Save each write was saved, so a
        partial map accumulated in the sidecar — the held copy keeps that behaviour)."""
        held = dict(self._positions or {})
        held.update({str(name): (float(xy[0]), float(xy[1])) for name, xy in mapping.items()})
        self._positions = held
        self._layout_dirty = True

    # -- groups ------------------------------------------------------------------------------

    @property
    def groups(self) -> List["Group"]:
        """The boxes the canvas draws around nodes: the ones set on this document, else the sidecar's.

        Opaque (``streamstudio.layout.Group``): stored as the page spelled them, a member the model no
        longer has included — the document has no group spelling, so nothing here can refuse one.
        """
        if self._groups is not None:
            return list(self._groups)
        return list(_layout().read_groups(self.sidecar_path))

    def set_groups(self, groups: Sequence["Group"]) -> None:
        """Replace every group; written to the sidecar by :meth:`save`, never to the document."""
        self._groups = [group for group in groups]
        self._layout_dirty = True

    # -- connector sides ---------------------------------------------------------------------

    @property
    def sides(self) -> Dict[str, "Sides"]:
        """The side of its card each node's connectors were put on (``streamstudio.layout.Sides``), for the nodes
        someone chose them for: the ones set on this document, else the sidecar's."""
        if self._sides is not None:
            return dict(self._sides)
        return dict(_layout().read_sides(self.sidecar_path))

    def set_sides(self, sides: Mapping[str, "Sides"]) -> None:
        """Replace every node's connector sides; written to the sidecar by :meth:`save`, never to the document."""
        self._sides = dict(sides)
        self._layout_dirty = True

    # -- box directions ----------------------------------------------------------------------

    @property
    def directions(self) -> Dict[str, str]:
        """Which way the boxes someone turned run (``streamstudio.layout.DIRECTIONS``), by the box's holder: the ones
        set on this document, else the sidecar's."""
        if self._directions is not None:
            return dict(self._directions)
        return dict(_layout().read_directions(self.sidecar_path))

    def set_directions(self, directions: Mapping[str, str]) -> None:
        """Replace every box's direction; written to the sidecar by :meth:`save`, never to the document."""
        self._directions = dict(directions)
        self._layout_dirty = True

    def _layout_held(self) -> bool:
        """Whether any block of the sidecar was set on this document."""
        return any(block is not None for block in (self._positions, self._groups, self._sides, self._directions))

    # -- internals ---------------------------------------------------------------------------

    def _refuse_changed_on_disk(self, keys: Iterable[Path]) -> None:
        """Refuse a write over a file whose disk text is no longer what the editor last read or wrote — naming
        the remedies that work for it: Revert, and Save As only for the graph's own file. A file gone from
        disk is not refused (writing it overwrites nothing)."""
        changed = self._changed_on_disk(keys)
        if changed:
            message = CHANGED_ON_DISK if changed[0] == self.path.resolve() else CHANGED_ON_DISK_INCLUDED
            raise ValueError(message.format(path=changed[0]))

    def _changed_on_disk(self, keys: Iterable[Path]) -> List[Path]:
        """Those of ``keys`` on disk whose text is not what the editor last read or wrote (under :data:`DISK_LOCK`);
        one that cannot be read is refused (:data:`CANNOT_READ`)."""
        changed = []
        for key in keys:
            if not key.is_file():
                continue
            try:
                text = key.read_text()
            except (OSError, UnicodeDecodeError) as exc:
                raise ValueError(CANNOT_READ.format(path=key, reason=unreadable_reason(exc))) from None
            if text != self._saved.get(key):
                changed.append(key)
        return changed

    def _rekey(self, old: str, new: str) -> None:
        """Move a node's position and group memberships from ``old`` to ``new`` — and, for a subgraph, those of
        every node inside it (``prep/…`` → ``pre/…``, ``layout.rename_key``) — in memory, written by
        :meth:`save`; the sidecar is read first when nothing was set here yet."""
        layout = _layout()
        if self._positions is None and self.sidecar_path.exists():
            self._positions = dict(layout.read_sidecar(self.sidecar_path))
        if self._positions is not None:
            self._positions = {rename_key(name, old, new): xy for name, xy in self._positions.items()}
        if self._groups is None and self.sidecar_path.exists():
            self._groups = list(_layout().read_groups(self.sidecar_path))
        if self._groups:
            self._groups = _layout().rename_member(self._groups, old, new)
        if self._sides is None and self.sidecar_path.exists():
            self._sides = layout.read_sides(self.sidecar_path)
        if self._sides is not None:
            self._sides = {rename_key(name, old, new): entry for name, entry in self._sides.items()}
        if self._directions is None and self.sidecar_path.exists():
            self._directions = layout.read_directions(self.sidecar_path)
        if self._directions is not None:
            self._directions = {rename_key(name, old, new): way for name, way in self._directions.items()}

    def _shift_members(self, owner: str, first: int, shift: int) -> _Dropped:
        """Re-key the positions and group memberships of the members of the list ``owner`` after its length
        changed: ``owner[i]`` with ``i >= first`` — and every name under it (``owner[i]/x``, ``owner[i].slot``)
        — becomes ``owner[i + shift]``; with a negative shift the members ``first + shift … first - 1`` are
        gone, and their names are dropped first — answered, so the step that brings them back restores them
        (:meth:`_restore_dropped`). A member's name IS its position, so without this a Convert
        or a Paste of members left every later member's place and group under a name another member now has.
        In memory, written by :meth:`save`.

        The sidecar's positions are taken in UNDER the held ones first, and the held positions are then WHOLE
        (:attr:`positions` lays out a name they lack): measured before, with a sidecar, a member pasted after
        ``stream.ops[0]`` was drawn at the sidecar's place of the old ``stream.ops[1]`` — on top of that member,
        now ``stream.ops[2]`` — and a later member only the sidecar placed kept its old name when a move was held."""
        member = re.compile(rf"^{re.escape(owner)}\[(\d+)\](?=$|[./\[])")

        def moved(name: str) -> Optional[str]:
            found = member.match(name)
            if found is None:
                return name
            index = int(found.group(1))
            if index < first:
                return None if first + shift <= index else name
            return f"{owner}[{index + shift}]{name[found.end():]}"

        return self._rename_members(moved)

    def _reorder_members(self, owner: str, order: Sequence[int]) -> None:
        """Move what the sidecar holds of the members of the list ``owner`` with them after a reorder: the member now
        ``owner[i]`` was ``owner[order[i]]``, with every name under it. A member's name IS its place, so without this
        the step that took a name took its box's direction, connector sides, place and groups too (measured
        2026-12-03: a turned box dragged to the second place ran left to right again)."""
        member = re.compile(rf"^{re.escape(owner)}\[(\d+)\](?=$|[./\[])")
        now = {was: at for at, was in enumerate(order)}

        def moved(name: str) -> str:
            found = member.match(name)
            if found is None:
                return name
            index = int(found.group(1))
            return f"{owner}[{now.get(index, index)}]{name[found.end():]}"

        self._rename_members(moved)

    def _rename_members(self, moved: Callable[[str], Optional[str]]) -> _Dropped:
        """Pass every name the sidecar holds through ``moved`` — a new name, the same one, or ``None`` for a member
        that is gone: its entries are dropped, and answered (:class:`_Dropped`). All names change at once. In memory,
        written by :meth:`save`; the sidecar's positions are taken in under the held ones first, and are then whole."""
        layout = _layout()
        dropped = _Dropped({}, {}, {}, {})
        if not self._positions_whole and self.sidecar_path.exists():
            self._positions = {**layout.read_sidecar(self.sidecar_path), **(self._positions or {})}
        if self._positions is not None:
            dropped.positions.update({name: xy for name, xy in self._positions.items() if moved(name) is None})
            self._positions = {new: xy for name, xy in self._positions.items() if (new := moved(name)) is not None}
            self._positions_whole = True
        if self._groups is None and self.sidecar_path.exists():
            self._groups = list(layout.read_groups(self.sidecar_path))
        if self._groups:
            for group in self._groups:
                members = group.get("nodes")
                gone = [
                    (index, member)
                    for index, member in enumerate(members if isinstance(members, list) else [])
                    if isinstance(member, str) and moved(member) is None
                ]
                if gone:
                    dropped.groups[str(group.get("id"))] = gone
            self._groups = layout.map_members(self._groups, moved)
        if self._sides is None and self.sidecar_path.exists():
            self._sides = layout.read_sides(self.sidecar_path)
        if self._sides is not None:
            dropped.sides.update({name: entry for name, entry in self._sides.items() if moved(name) is None})
            self._sides = {new: entry for name, entry in self._sides.items() if (new := moved(name)) is not None}
        if self._directions is None and self.sidecar_path.exists():
            self._directions = layout.read_directions(self.sidecar_path)
        if self._directions is not None:
            dropped.directions.update({name: way for name, way in self._directions.items() if moved(name) is None})
            self._directions = {new: way for name, way in self._directions.items() if (new := moved(name)) is not None}
        return dropped

    def _restore_dropped(self, dropped: _Dropped) -> None:
        """Put back what a shift dropped: each name's place, connector sides and box direction, and each name into its
        group at the index it had."""
        if dropped.directions:
            self._directions = {**(self._directions or {}), **dropped.directions}
        if dropped.sides:
            self._sides = {**(self._sides or {}), **dropped.sides}
        if dropped.positions:
            self._positions = {**(self._positions or {}), **dropped.positions}
        if dropped.groups and self._groups:
            restored: List["Group"] = []
            for group in self._groups:
                back = dropped.groups.get(str(group.get("id")))
                copy = dict(group)
                members = copy.get("nodes")
                if back and isinstance(members, list):
                    nodes = list(members)
                    for index, name in sorted(back):
                        if name not in nodes:
                            nodes.insert(min(index, len(nodes)), name)
                    copy["nodes"] = nodes
                restored.append(cast("Group", copy))
            self._groups = restored

    def _hold(self, first_held: Texts) -> None:
        """Start holding files at the texts they were read as: their saved baseline, and what every earlier
        history entry held of them (they were read from disk before any of those edits touched them)."""
        for key, text in first_held.items():
            self._saved.setdefault(key, text)
            for entry in (*self._history, *self._redo):
                entry.texts.setdefault(key, text)

    @contextmanager
    def _one_edit(self) -> Iterator[None]:
        """Several commits as ONE edit: all of them, or none (a refusal of any restores everything, unwritten),
        and ONE history entry — the texts before the first — so one undo walks the whole of it back. The member
        shifts and the renames the joined commits made (a removal of several list members; of several wires, a card
        moved out of a slot for one) are that entry's, in order; a refusal puts the positions and groups they moved
        back too."""
        texts, saved = dict(self._texts), dict(self._saved)
        history, redo = list(self._history), list(self._redo)
        layout_held = (self._positions, self._positions_whole, self._groups, self._sides, self._directions)
        self._joining = True
        self._joined_shifts = []
        self._joined_dropped = []
        self._joined_orders = []
        self._joined_renames = []
        try:
            with super()._one_edit():  # puts the texts back on a refusal
                yield
        except BaseException:
            self._saved, self._history, self._redo = saved, history, redo
            self._positions, self._positions_whole, self._groups, self._sides, self._directions = layout_held
            self._shift_dropped = []
            raise
        finally:
            self._joining = False
        # a file first held during the join: what it read as is what it held before it, as in `_commit`
        first_held = {
            key: self._saved[key] for key in self._texts if key not in texts and key not in saved and key in self._saved
        }
        self._history.append(
            _Entry(
                {**texts, **first_held},
                tuple(self._joined_renames),
                tuple(self._joined_shifts),
                tuple(self._joined_dropped),
                tuple(self._joined_orders),
            )
        )
        del self._history[: -self.history_depth]
        self._redo.clear()


def _layout() -> ModuleType:
    """The layout module, imported on first use (positions are a separate concern with its own tests)."""
    return importlib.import_module("streamstudio.layout")
