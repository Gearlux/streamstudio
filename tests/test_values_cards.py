"""A top-level MAPPING of plain values — the knobs a graph keeps together at its top (``standardize: {only: [],
workers: auto}``) — is ONE card of kind ``values``: a field and an output per key. Every parameter that reads a key
(``only: !ref:standardize.only``) is wired from that output, and so is every value that spells the key inside it
(``"${standardize.workers}"``, a ``text`` wire). The reader's parameter stays a field showing the value, built with it.

Measured before, on a graph that keeps its knobs so (the run of four dataset conversions): no card for the mapping,
no wire, and seven problems (``runnable.only: !ref:standardize.only names no node and no top-level value``), one per
reference — the editor read only a reference to a WHOLE top-level key.

The card's field sets the key, so every reader follows; a reader's field is refused, naming the card. A wire drawn
from the card is saved as ``!ref:<card>.<key>``, a rename of the card renames every reference to it, and a ``text``
wire is changed in the text tab.
"""

from pathlib import Path
from typing import List, Tuple

import pytest

from streamstudio.document import Document

GRAPH = """\
# the knobs
knobs:
  level: 0.25     # the threshold
  stop: 4
  workers: auto
  scopes: [quick]
limit: 3

mask: !class:recordstream.ops.numpy.Threshold
  low_level: !ref:knobs.level
  high_level: !ref:limit
run: !class:recordstream.workflow.RunConfig
  config: other.yaml
  scopes: !ref:knobs.scopes
  settings:
    runnable.workers: "${knobs.workers}"
    deep: !ref:knobs.stop
"""


def _open(tmp_path: Path, text: str = GRAPH) -> Document:
    path = tmp_path / "graph.yaml"
    path.write_text(text)
    return Document.open(path)


def _wires(doc: Document) -> List[Tuple[str, str, str, str, str]]:
    return [(w.source, w.source_socket, w.target, w.target_socket, w.kind) for w in doc.model.wires]


class TestTheCard:
    def test_a_mapping_of_plain_values_is_one_card_with_a_field_and_an_output_per_key(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        card = doc.model.node("knobs")
        assert (card.kind, card.class_path, card.inputs) == ("values", "", [])
        assert {name: param.value for name, param in card.params.items()} == {
            "level": 0.25,
            "stop": 4,
            "workers": "auto",
            "scopes": ["quick"],
        }
        assert [(socket.name, socket.type) for socket in card.outputs] == [
            ("level", "number"),
            ("stop", "integer"),
            ("workers", "string"),
            ("scopes", "List[str]"),
        ]
        assert card.loc.endswith("graph.yaml:3:3")  # the mapping's first key: where its fields are patched
        assert doc.check() == []

    def test_a_plain_value_at_the_top_stays_a_field_and_draws_no_card(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        assert "limit" not in doc.model.names()
        high = doc.model.node("mask").params["high_level"]
        assert (high.value, high.ref) == (3, "limit")

    def test_an_empty_mapping_draws_no_card(self, tmp_path: Path) -> None:
        assert "nothing" not in _open(tmp_path, "nothing: {}\n" + GRAPH).model.names()


class TestTheWires:
    def test_every_reader_is_wired_from_the_key_it_reads(self, tmp_path: Path) -> None:
        assert sorted(_wires(_open(tmp_path))) == [
            ("knobs", "level", "mask", "low_level", "ref"),
            ("knobs", "scopes", "run", "scopes", "ref"),
            ("knobs", "stop", "run", "settings.deep", "ref"),
            ("knobs", "workers", "run", "settings", "text"),
        ]

    def test_the_readers_parameter_stays_a_field_built_with_the_value(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        low = doc.model.node("mask").params["low_level"]
        assert (low.value, low.ref, low.spelled) == (0.25, "knobs.level", True)
        assert "low_level" not in [socket.name for socket in doc.model.node("mask").inputs]

    def test_a_key_the_card_does_not_hold_is_a_located_problem(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, GRAPH.replace("!ref:knobs.level", "!ref:knobs.nowhere"))
        (problem,) = doc.model.problems
        assert "mask.low_level: !ref:knobs.nowhere names no node and no top-level value" in problem.message


class TestEditing:
    def test_the_cards_field_sets_the_key_and_every_reader_follows(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        doc.set_param("knobs", "level", 0.5)
        assert "  level: 0.5     # the threshold\n" in doc.text
        assert doc.model.node("mask").params["low_level"].value == 0.5
        assert doc.check() == []

    def test_a_readers_field_is_refused_naming_the_card(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        before = doc.text
        with pytest.raises(ValueError) as refused:
            doc.set_param("mask", "low_level", 0.5)
        assert str(refused.value) == (
            "mask.low_level is the value of the top-level key knobs.level (!ref:knobs.level) — set level on the knobs "
            "card"
        )
        assert doc.text == before and not doc.dirty

    def test_a_wire_drawn_from_the_card_is_saved_as_a_reference_to_its_key(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        assert doc.add_wire("knobs", "level", "mask", "high_level") == "knobs"
        assert "  high_level: !ref:knobs.level\n" in doc.text
        assert ("knobs", "level", "mask", "high_level", "ref") in _wires(doc)
        assert doc.check() == []

    def test_a_wire_into_an_entry_of_a_map_is_saved_as_that_entry(self, tmp_path: Path) -> None:
        """Spelled as the map's other entries read the card, and drawn dotted into the map — no input of its own."""
        doc = _open(tmp_path)
        assert doc.add_wire("knobs", "level", "run", "settings.runnable.level") == "knobs"
        assert '    deep: !ref:knobs.stop\n    runnable.level: "${knobs.level}"\n' in doc.text
        assert ("knobs", "level", "run", "settings", "text") in _wires(doc)
        assert "settings.runnable.level" not in [socket.name for socket in doc.model.node("run").inputs]
        assert doc.model.node("run").params["settings"].value["runnable.level"] == 0.25  # the value, as typed
        assert doc.check() == []

    def test_a_wire_into_an_entry_the_map_holds_replaces_it(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        doc.add_wire("knobs", "level", "run", "settings.runnable.workers")
        assert '    runnable.workers: "${knobs.level}"\n' in doc.text
        assert ("knobs", "workers", "run", "settings", "text") not in _wires(doc)

    def test_a_wire_into_an_entry_of_a_map_not_written_yet_writes_the_map(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        doc.add_wire("knobs", "workers", "run", "environment.WORKERS")
        assert '  environment:\n    WORKERS: "${knobs.workers}"\n' in doc.text
        assert doc.check() == []

    def test_a_wire_into_an_entry_of_what_is_no_map_is_refused(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        with pytest.raises(ValueError):
            doc.add_wire("knobs", "level", "run", "scopes.x")
        assert not doc.dirty

    def test_a_wire_into_the_card_is_refused(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        with pytest.raises(ValueError):
            doc.add_wire("knobs", "stop", "knobs", "level")
        assert not doc.dirty

    def test_removing_a_readers_wire_gives_the_parameter_back_its_default(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        doc.remove_wires([("knobs", "scopes", "run", "scopes")])
        assert "!ref:knobs.scopes" not in doc.text
        assert ("knobs", "scopes", "run", "scopes", "ref") not in _wires(doc)

    def test_removing_a_text_wire_writes_the_value_in_place_of_the_key(self, tmp_path: Path) -> None:
        """The setting keeps what it was and no longer reads the card."""
        doc = _open(tmp_path)
        doc.remove_wires([("knobs", "workers", "run", "settings")])
        assert "    runnable.workers: auto\n" in doc.text
        assert ("knobs", "workers", "run", "settings", "text") not in _wires(doc)
        assert doc.check() == []

    def test_removing_a_text_wire_inside_a_text_keeps_the_rest_of_it(self, tmp_path: Path) -> None:
        doc = _open(tmp_path, GRAPH.replace('"${knobs.workers}"', '"${knobs.workers}/x"'))
        doc.remove_wires([("knobs", "workers", "run", "settings")])
        assert "    runnable.workers: auto/x\n" in doc.text

    def test_removing_a_wire_into_an_entry_of_a_map_takes_the_entry_out(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        doc.remove_wires([("knobs", "stop", "run", "settings.deep")])
        assert "deep:" not in doc.text and '    runnable.workers: "${knobs.workers}"\n' in doc.text
        assert doc.check() == []

    def test_renaming_the_card_renames_every_reference_to_it(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        doc.rename_node("knobs", "dials")
        assert "knobs." not in doc.text and "\ndials:\n" in doc.text  # a comment naming it is the person's
        assert "low_level: !ref:dials.level" in doc.text and '"${dials.workers}"' in doc.text
        assert sorted(_wires(doc))[0] == ("dials", "level", "mask", "low_level", "ref")
        assert doc.check() == []


class TestTheMapEditor:
    def test_the_entries_are_read_as_the_text_spells_them(self, tmp_path: Path) -> None:
        assert _open(tmp_path).map_entries("run", "settings") == [
            {"key": "runnable.workers", "text": '"${knobs.workers}"', "lines": False},
            {"key": "deep", "text": "!ref:knobs.stop", "lines": False},
        ]

    def test_an_unwritten_map_has_no_entries(self, tmp_path: Path) -> None:
        assert (
            _open(
                tmp_path, GRAPH.replace("  config: other.yaml\n", "  config: other.yaml\n  environment:\n")
            ).map_entries("run", "environment")
            == []
        )

    def test_an_entry_is_added_changed_and_taken_out_as_one_edit_and_the_others_stay(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        doc.set_map(
            "run",
            "settings",
            [("runnable.workers", '"${knobs.workers}"'), ("store_root", "/elsewhere"), ("deep", "7")],
        )
        assert '    runnable.workers: "${knobs.workers}"\n    deep: 7\n    store_root: /elsewhere\n' in doc.text
        assert ("knobs", "workers", "run", "settings", "text") in _wires(doc)
        assert ("knobs", "stop", "run", "settings.deep", "ref") not in _wires(doc)
        assert doc.check() == []
        doc.undo()
        assert doc.text == GRAPH

    def test_no_entry_left_takes_the_parameter_out(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        doc.set_map("run", "settings", [])
        assert "settings" not in doc.text and doc.check() == []

    def test_a_map_the_parameter_does_not_hold_yet_is_written(self, tmp_path: Path) -> None:
        doc = _open(tmp_path)
        doc.set_map("run", "environment", [("CUDA_VISIBLE_DEVICES", '"0"')])
        assert '  environment:\n    CUDA_VISIBLE_DEVICES: "0"\n' in doc.text
        assert doc.check() == []

    @pytest.mark.parametrize(
        "entries, said",
        [
            ([("a", "1"), ("a", "2")], "a is written twice"),
            ([(" ", "1")], "every entry needs a name"),
            ([("a", "[1, 2")], "is no YAML value"),
        ],
    )
    def test_a_map_that_cannot_be_written_is_refused_and_nothing_changes(
        self, tmp_path: Path, entries: List[Tuple[str, str]], said: str
    ) -> None:
        doc = _open(tmp_path)
        with pytest.raises(ValueError) as refused:
            doc.set_map("run", "settings", entries)
        assert said in str(refused.value)
        assert not doc.dirty

    def test_a_field_read_from_a_card_is_refused(self, tmp_path: Path) -> None:
        with pytest.raises(ValueError):
            _open(tmp_path).map_entries("run", "scopes")
