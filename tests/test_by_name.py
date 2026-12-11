"""What confluid hands a parameter BY ITS NAME — a top-level key reaching every same-named parameter its card spells
nothing for — is drawn: a plain value on the card, a card handed over as a ``named`` wire.

Measured before, on a file selection whose ``sets``, ``pattern`` and limits are top-level keys: the card showed
``pattern = **/*`` (the class default) and an unwired ``sets``, while a run read the config's globs and its dataset —
and a scope that set ``max_files_per_folder`` drew it only once ticked.

Read from confluid's settled reading, never a rule of the editor's. Such a field is not set from the form (the key may
feed several cards, and every scope that sets the key would be left behind), and the wire is not removed: both are
refused in one line naming the key, nothing changed.
"""

import os
from pathlib import Path
from typing import List, Tuple

import pytest
from confluid import configurable
from recordstream.flow.document import BY_NAME_FIELD, WIRE_BY_NAME

from streamstudio.document import Document

GRAPH_TEXT = """\
# the selection's settings reach it by their names
sets: [/data/a, /data/b]
pattern: ["*.txt", "*.csv"]
max_files: 7
sources:
  - !class:recordstream.sources.range.RangeSource
    stop: 2
  - !class:recordstream.sources.range.RangeSource
    stop: 3
files: !class:recordstream.sources.selection.FileSelection
  formats: []
spelled: !class:recordstream.sources.selection.FileSelection
  pattern: "*.json"
joined: !class:recordstream.sources.concat.ConcatSource {}
quick: !scope:quick
  max_files: 2
"""

#: A single top-level card confluid does NOT hand to the same-named parameter of another card (measured: ``outer``'s
#: settled reading holds no ``source``) — so the editor draws nothing either.
NOT_HANDED_TEXT = """\
source: !class:recordstream.sources.range.RangeSource
  stop: 5
outer: !class:recordstream.sources.range.RangeSource {}
"""

#: The same knob named as a setting by the graph's ``app:`` block: it stays a setting the form sets.
SETTING_TEXT = """\
max_files: 7
files: !class:recordstream.sources.selection.FileSelection
  sets: [/data/a]
  formats: []
app:
  inputs:
    - [FileSelection, max_files]
"""


def _open(tmp_path: Path, text: str) -> Document:
    path = tmp_path / "graph.yaml"
    path.write_text(text)
    return Document.open(path)


def _named(doc: Document) -> List[Tuple[str, str, str, str]]:
    return [
        (wire.source, wire.source_socket, wire.target, wire.target_socket)
        for wire in doc.model.wires
        if wire.kind == "named"
    ]


class TestAPlainValueHandedByName:
    def test_the_card_shows_the_keys_value_and_names_the_key(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, GRAPH_TEXT)
        assert doc.check() == []
        files = doc.model.node("files")
        assert (files.params["pattern"].value, files.params["pattern"].by_name) == (["*.txt", "*.csv"], "pattern")
        assert (files.params["max_files"].value, files.params["max_files"].by_name) == (7, "max_files")
        assert (files.params["sets"].value, files.params["sets"].by_name) == (["/data/a", "/data/b"], "sets")
        assert not files.params["pattern"].spelled  # its card spells nothing: a run is handed the key

    def test_a_parameter_its_card_spells_keeps_its_own_value(self, tmp_path: Path) -> None:
        spelled = _open(tmp_path, GRAPH_TEXT).model.node("spelled")
        assert (spelled.params["pattern"].value, spelled.params["pattern"].by_name) == ("*.json", "")
        assert spelled.params["max_files"].by_name == "max_files"  # what it does not spell still comes by name

    def test_a_parameter_no_key_names_is_left_as_it_was(self, tmp_path: Path) -> None:
        files = _open(tmp_path, GRAPH_TEXT).model.node("files")
        assert (files.params["exclude"].value, files.params["exclude"].by_name) == ("", "")
        assert files.params["formats"].by_name == ""  # spelled on the card

    def test_the_field_is_not_set_from_the_form(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, GRAPH_TEXT)
        before = doc.text
        with pytest.raises(ValueError) as refused:
            doc.set_param("files", "pattern", ["*.x"])
        assert str(refused.value) == BY_NAME_FIELD.format(at="files.pattern", key="pattern")
        assert doc.text == before


MOD = __name__


@configurable(category="value", group="by-name-test")
class NamedFolder(os.PathLike):  # type: ignore[type-arg]
    """A folder an object names, as a download does.

    Args:
        path: The folder.
    """

    def __init__(self, path: str = "") -> None:
        self.path = path

    def __fspath__(self) -> str:
        return self.path


#: A list of cards handed to a parameter that is a FIELD of its card (a file selection's ``sets``), not a slot.
FIELD_TEXT = f"""\
sets:
  - !class:{MOD}.NamedFolder
    path: /data/a
files: !class:recordstream.sources.selection.FileSelection
  formats: []
"""


class TestACardHandedByName:
    def test_each_card_of_the_key_is_a_named_wire_into_the_slot(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, GRAPH_TEXT)
        assert doc.check() == []
        assert _named(doc) == [
            ("sources[0]", "stream", "joined", "sources[0]"),
            ("sources[1]", "stream", "joined", "sources[1]"),
        ]
        assert [socket.name for socket in doc.model.node("joined").inputs] == ["sources[0]", "sources[1]"]

    def test_a_field_is_wired_from_each_card_and_names_them(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, FIELD_TEXT)
        assert doc.check() == []
        assert _named(doc) == [("sets[0]", "object", "files", "sets")]
        sets = doc.model.node("files").params["sets"]
        assert (sets.by_name, sets.by_name_cards) == ("sets", ("sets[0]",))

    def test_the_wire_is_not_removed(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, GRAPH_TEXT)
        before = doc.text
        with pytest.raises(ValueError) as refused:
            doc.remove_wires([("sources[0]", "stream", "joined", "sources[0]")])
        assert str(refused.value) == WIRE_BY_NAME.format(key="sources")
        assert doc.text == before

    def test_a_slot_the_card_wires_itself_keeps_its_own_wire(self, tmp_path: Path) -> None:
        text = GRAPH_TEXT.replace(
            "joined: !class:recordstream.sources.concat.ConcatSource {}",
            "own: !class:recordstream.sources.range.RangeSource {stop: 1}\n"
            "joined: !class:recordstream.sources.concat.ConcatSource\n  sources: [!ref:own]",
        )
        doc = _open(tmp_path, text)
        assert _named(doc) == []

    def test_a_card_confluid_does_not_hand_over_draws_no_wire(self, tmp_path: Path) -> None:
        assert _named(_open(tmp_path, NOT_HANDED_TEXT)) == []


class TestUnderAScope:
    def test_the_scopes_value_is_handed_over_and_marked(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, GRAPH_TEXT)
        scoped = doc.under(["quick"])
        files = scoped.model.node("files")
        assert (files.params["max_files"].value, files.params["max_files"].by_name) == (2, "max_files")
        assert scoped.changes["files"]["params"]["max_files"] == {"was": 7}
        # what the scope leaves alone is still handed over, and the wires are still drawn
        assert files.params["pattern"].by_name == "pattern"
        assert ("sources[0]", "stream", "joined", "sources[0]") in [
            (wire.source, wire.source_socket, wire.target, wire.target_socket) for wire in scoped.model.wires
        ]


#: A scope that replaces the key by a reference to another key: the link is the reference.
FOLDER_TEXT = f"""\
folder: /data/elsewhere
sets:
  - !class:{MOD}.NamedFolder
    path: /data/a
files: !class:recordstream.sources.selection.FileSelection
  formats: []
folder_scope: !scope:folder
  sets:
    - !ref:folder
"""


class TestAKeyThatReadsAnotherKey:
    def test_under_the_scope_the_field_names_the_reference_and_shows_its_value(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, FOLDER_TEXT)
        scoped = doc.under(["folder"])
        sets = scoped.model.node("files").params["sets"]
        assert (sets.value, sets.by_name, sets.by_name_spelled) == (["/data/elsewhere"], "sets", "[!ref:folder]")
        assert scoped.removed == ["sets[0]"]
        assert [wire for wire in scoped.model.wires if wire.kind == "named"] == []

    def test_without_the_scope_the_card_is_wired_and_no_reference_is_named(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, FOLDER_TEXT)
        sets = doc.model.node("files").params["sets"]
        assert (sets.by_name_cards, sets.by_name_spelled) == (("sets[0]",), "")

    def test_a_key_that_is_a_plain_value_names_no_reference(self, tmp_path: Path) -> None:
        pattern = _open(tmp_path, GRAPH_TEXT).model.node("files").params["pattern"]
        assert pattern.by_name_spelled == ""


class TestASettingStaysASetting:
    def test_a_field_the_app_block_names_is_set_into_the_settings_file(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, SETTING_TEXT)
        param = doc.model.node("files").params["max_files"]
        assert param.by_name == ""
        doc.set_param("files", "max_files", 3)
        assert doc.model.node("files").params["max_files"].value == 3
        # the graph only names its settings file (its last line): the settings file holds the value
        assert doc.text == SETTING_TEXT + "include: graph.settings.yaml\n"
