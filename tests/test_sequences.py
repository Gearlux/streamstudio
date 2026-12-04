"""A sequence — a runnable's list of runnables run in list order, a ``Sequence``'s ``steps`` — is drawn as a box of
its members chained by ``then`` wires, and edited like an op list (the user's request 2026-12-03: "a sequence like this
… a group … the runnables connected to each other, a bit like the ops connect").

Measured before this change, on a workflow config of one taidal project (a ``Sequence`` of two ``Require`` and
four ``RunConfig``): the ``Sequence`` card had six inputs ``steps[0]`` … ``steps[5]``, each step a card wired into one
by a ``list`` wire, placed by the sidecar wherever it fell; the run order showed only in the input names, and
``add_step`` of a runnable after ``runnable.steps[2]`` wrote a new top-level card instead of a step.

Now:

* the model lists each sequence (``Model.sequences``: holder, slot, members) and joins consecutive members by a
  ``then`` wire (``after`` input / ``then`` output, type ``Run``) — a list holding anything but runnables written in
  place is drawn as before;
* a runnable added after a member (or at the end of the list) is a new member, written in the list's own style; an op
  added there is refused naming both; a member is removed like an op list's;
* ``move_member`` moves a member's lines — the comments above it with them — to another place of its list, ONE edit,
  every other line byte for byte; ``POST …/steps/move`` answers the graph and the member's new name;
* ``move_members`` moves several members of one list together (the cards dragged at once): side by side, in list
  order, the first at the place asked, each with the comments above it — ONE edit (the user picked "reorder when
  several cards are dragged at once", 2026-12-03; measured before: such a drag snapped back and changed nothing);
* a ``then`` wire is the order: removing one, or drawing one, is refused saying how the order changes;
* a ``steps`` list that is empty, holds nothing or is not written is a sequence with no member yet (the user's "how do
  I draw an empty sequence? this does not seem to work", 2026-12-03): measured before, ``Sequence {}`` had a ``steps``
  field of type ``object`` and no socket, and a runnable added with it selected became a new top-level card
  (``require: !class:…Require {}``) beside it. Now the first runnable added is its ``steps[0]``, in a block list, a
  holder written ``{…}`` on one line opened into a block mapping in the same edit.
"""

import difflib
from pathlib import Path
from typing import Any, Dict, List

import pytest
from recordstream.flow.document import RUN, WIRE_IS_THE_ORDER, RunnableList

from streamstudio.app import create_app
from streamstudio.document import Document

SEQUENCE = "recordstream.workflow.Sequence"
REQUIRE = "recordstream.workflow.Require"
ENV_SET = "recordstream.workflow.EnvSet"
PROBE = "recordstream.ops.debug.PrintRecordOp"

WORKFLOW_TEXT = f"""\
# a workflow: three runnables in a row
runnable: !class:{SEQUENCE}
  steps:
    - !class:{REQUIRE}
      title: home is set
      condition: !class:{ENV_SET}
        name: HOME
    # the second one
    - !class:{REQUIRE}
      title: path is set
      condition: !class:{ENV_SET} {{name: PATH}}
    - !class:{REQUIRE}
      title: shell is set   # last
      condition: !class:{ENV_SET} {{name: SHELL}}
"""

NESTED_TEXT = f"""\
runnable: !class:{SEQUENCE}
  steps:
    - !class:{REQUIRE}
      condition: !class:{ENV_SET} {{name: HOME}}
    - !class:{SEQUENCE}
      name: inner
      steps:
        - !class:{REQUIRE}
          condition: !class:{ENV_SET} {{name: PATH}}
        - !class:{REQUIRE}
          condition: !class:{ENV_SET} {{name: SHELL}}
"""

REFERENCE_TEXT = f"""\
first: !class:{REQUIRE}
  condition: !class:{ENV_SET} {{name: HOME}}
runnable: !class:{SEQUENCE}
  steps:
    - !ref:first
    - !class:{REQUIRE}
      condition: !class:{ENV_SET} {{name: PATH}}
"""

MEMBERS = ["runnable.steps[0]", "runnable.steps[1]", "runnable.steps[2]"]


def _doc(tmp_path: Path, text: str, name: str = "flow") -> Document:
    path = tmp_path / f"{name}.yaml"
    path.write_text(text)
    return Document.open(path)


def _changed_lines(before: str, after: str) -> List[str]:
    return [
        line
        for line in difflib.ndiff(before.splitlines(), after.splitlines())
        if line.startswith(("+ ", "- ")) and not line.startswith(("+++", "---"))
    ]


def _titles(document: Document) -> List[Any]:
    """The members' titles in list order — what each place of the list holds."""
    sequence = document.model.sequence("runnable.steps")
    assert sequence is not None
    return [document.model.node(name).params["title"].value for name in sequence.members]


class TestTheDrawing:
    def test_a_sequence_is_listed_and_its_members_are_chained_by_then_wires(self, tmp_path: Path) -> None:
        model = _doc(tmp_path, WORKFLOW_TEXT).model
        assert model.sequences == [RunnableList("runnable", "steps", tuple(MEMBERS))]
        then = [(w.source, w.source_socket, w.target, w.target_socket, w.type) for w in model.wires if w.kind == "then"]
        assert then == [
            ("runnable.steps[0]", "then", "runnable.steps[1]", "after", RUN),
            ("runnable.steps[1]", "then", "runnable.steps[2]", "after", RUN),
        ]
        first = model.node("runnable.steps[0]")
        assert first.input("after") is not None and first.output("then") is not None

    def test_a_sequence_inside_a_member_is_one_of_its_own(self, tmp_path: Path) -> None:
        model = _doc(tmp_path, NESTED_TEXT).model
        assert {each.name for each in model.sequences} == {"runnable.steps", "runnable.steps[1].steps"}
        inner = model.sequence("runnable.steps[1].steps")
        assert inner is not None and inner.members == ("runnable.steps[1].steps[0]", "runnable.steps[1].steps[1]")

    def test_a_list_holding_a_reference_is_drawn_as_it_was(self, tmp_path: Path) -> None:
        model = _doc(tmp_path, REFERENCE_TEXT).model
        assert model.sequences == []
        assert not [wire for wire in model.wires if wire.kind == "then"]

    def test_the_graph_answer_carries_the_sequences(self, client: Any) -> None:
        answer = client.get("/api/graphs/flow").get_json()
        assert answer["model"]["sequences"] == [{"holder": "runnable", "slot": "steps", "members": MEMBERS}]


class TestMoveAMember:
    def test_moving_down_puts_its_lines_after_the_member_at_that_place(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, WORKFLOW_TEXT)
        assert document.move_member("runnable.steps[0]", 2) == "runnable.steps[2]"
        assert _titles(document) == ["path is set", "shell is set", "home is set"]
        # the comment above the second member stays above it; nothing but the moved lines changes
        assert (
            "    # the second one\n    - !class:recordstream.workflow.Require\n      title: path is set"
            in document.text
        )
        assert sorted(document.text.splitlines()) == sorted(WORKFLOW_TEXT.splitlines())

    def test_moving_up_takes_the_comment_written_above_it(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, WORKFLOW_TEXT)
        assert document.move_member("runnable.steps[1]", 0) == "runnable.steps[0]"
        assert _titles(document) == ["path is set", "home is set", "shell is set"]
        assert document.text.index("# the second one") < document.text.index("title: home is set")
        assert sorted(document.text.splitlines()) == sorted(WORKFLOW_TEXT.splitlines())

    def test_a_move_is_one_undo(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, WORKFLOW_TEXT)
        document.move_member("runnable.steps[2]", 0)
        assert document.undo() is True
        assert document.text == WORKFLOW_TEXT

    def test_a_move_inside_a_nested_sequence_stays_in_it(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, NESTED_TEXT)
        document.move_member("runnable.steps[1].steps[1]", 0)
        inner = document.model.sequence("runnable.steps[1].steps")
        assert inner is not None
        names = [document.model.node(f"{member}.condition").params["name"].value for member in inner.members]
        assert names == ["SHELL", "PATH"]

    def test_a_place_the_list_has_not_and_a_node_that_is_no_member_are_refused(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, WORKFLOW_TEXT)
        with pytest.raises(ValueError, match=r"has 3 members — \[3\] is no place in it"):
            document.move_member("runnable.steps[0]", 3)
        with pytest.raises(ValueError, match="is not a member of a list"):
            document.move_member("runnable", 0)
        assert document.text == WORKFLOW_TEXT


class TestAddAndRemoveAMember:
    def test_a_runnable_added_after_a_member_is_the_next_member(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, WORKFLOW_TEXT)
        added = document.add_step("", "runnable.steps[0]", REQUIRE, {"title": "new"})
        assert added == "runnable.steps[1]"
        assert _changed_lines(WORKFLOW_TEXT, document.text) == [f"+     - !class:{REQUIRE} {{title: new}}"]
        assert _titles(document) == ["home is set", "new", "path is set", "shell is set"]

    def test_a_runnable_added_to_the_list_goes_at_its_end(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, WORKFLOW_TEXT)
        assert document.add_step("", None, REQUIRE, {"title": "end"}, into="runnable.steps") == "runnable.steps[3]"
        assert _titles(document)[-1] == "end"

    def test_an_op_after_a_member_is_refused_naming_both(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, WORKFLOW_TEXT)
        with pytest.raises(ValueError, match="runnable.steps is a sequence of runnables — PrintRecordOp is an op"):
            document.add_step("", "runnable.steps[0]", PROBE, {})
        assert document.text == WORKFLOW_TEXT

    def test_a_member_is_removed_with_the_comment_above_it(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, WORKFLOW_TEXT)
        document.remove_step("runnable.steps[1]")
        assert _titles(document) == ["home is set", "shell is set"]
        assert "# the second one" not in document.text


class TestTheOrderIsNoWire:
    def test_removing_a_then_wire_is_refused_saying_how_the_order_changes(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, WORKFLOW_TEXT)
        with pytest.raises(ValueError, match="drag a runnable to another place in its box"):
            document.remove_wires([("runnable.steps[0]", "then", "runnable.steps[1]", "after")])
        assert WIRE_IS_THE_ORDER.startswith("This wire is the order of the sequence")

    def test_drawing_a_then_wire_is_refused_the_same_way(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, WORKFLOW_TEXT)
        with pytest.raises(ValueError, match="This wire is the order of the sequence"):
            document.add_wire("runnable.steps[0]", "then", "runnable.steps[2]", "after")
        assert document.text == WORKFLOW_TEXT


@pytest.fixture
def client(tmp_path: Path) -> Any:  # flask.testing.FlaskClient
    folder = tmp_path / "graphs"
    folder.mkdir()
    (folder / "flow.yaml").write_text(WORKFLOW_TEXT)
    return create_app(folder, templates_dir=tmp_path / "templates").test_client()


def _post(client: Any, url: str, body: Dict[str, Any], status: int = 200) -> Dict[str, Any]:
    response = client.post(url, json=body)
    assert response.status_code == status, response.get_json()
    answer: Dict[str, Any] = response.get_json()
    return answer


class TestTheMoveRoute:
    def test_move_answers_the_graph_and_the_members_new_name(self, client: Any, tmp_path: Path) -> None:
        answer = _post(client, "/api/graphs/flow/steps/move", {"node": "runnable.steps[2]", "index": 0})
        assert answer["moved"] == "runnable.steps[0]"
        assert answer["dirty"] is True
        assert answer["text"].index("shell is set") < answer["text"].index("home is set")
        assert (tmp_path / "graphs" / "flow.yaml").read_text() == WORKFLOW_TEXT  # held until Save

    def test_an_index_that_is_no_whole_number_is_a_400(self, client: Any) -> None:
        answer = _post(client, "/api/graphs/flow/steps/move", {"node": "runnable.steps[2]", "index": "0"}, status=400)
        assert "index must be a whole number" in answer["error"]


class TestAnEmptySequence:
    @pytest.mark.parametrize(
        "text",
        [
            f"runnable: !class:{SEQUENCE} {{}}\n",
            f"runnable: !class:{SEQUENCE}\n  steps: []\n",
            f"runnable: !class:{SEQUENCE}\n  steps:\n  title: t\n",
            f"runnable: !class:{SEQUENCE}\n  title: t\n",
        ],
        ids=["braces", "steps: []", "steps: nothing", "no steps key"],
    )
    def test_it_is_a_sequence_with_no_member_and_no_steps_field(self, tmp_path: Path, text: str) -> None:
        model = _doc(tmp_path, text).model
        assert model.sequences == [RunnableList("runnable", "steps", ())]
        assert "steps" not in model.node("runnable").params

    def test_a_list_holding_a_reference_stays_no_sequence(self, tmp_path: Path) -> None:
        assert _doc(tmp_path, REFERENCE_TEXT).model.sequences == []

    def test_the_first_runnable_goes_into_its_steps_and_a_one_line_holder_opens_into_a_block(
        self, tmp_path: Path
    ) -> None:
        text = f"# top\nrunnable: !class:{SEQUENCE} {{title: t, only: [a]}}   # the workflow\nnext: 1\n"
        document = _doc(tmp_path, text)
        assert document.add_step("", None, REQUIRE, {}, into="runnable.steps") == "runnable.steps[0]"
        assert document.add_step("", "runnable.steps[0]", REQUIRE, {"title": "second"}) == "runnable.steps[1]"
        assert document.text == (
            f"# top\nrunnable: !class:{SEQUENCE}   # the workflow\n  title: t\n  only: [a]\n  steps:\n"
            f"    - !class:{REQUIRE} {{}}\n    - !class:{REQUIRE} {{title: second}}\nnext: 1\n"
        )
        sequence = document.model.sequence("runnable.steps")
        assert sequence is not None and sequence.members == ("runnable.steps[0]", "runnable.steps[1]")
        assert document.undo() and document.undo() and document.text == text

    @pytest.mark.parametrize(
        "text, written",
        [
            (f"runnable: !class:{SEQUENCE}\n  steps: []   # none yet\n", "  steps:   # none yet\n    - "),
            (f"runnable: !class:{SEQUENCE}\n  steps:\n  title: t\n", "  steps:\n    - "),
            (f"runnable: !class:{SEQUENCE}\n  title: t\n", "  steps:\n    - "),
        ],
        ids=["steps: []", "steps: nothing", "no steps key"],
    )
    def test_a_block_holder_gets_a_block_list(self, tmp_path: Path, text: str, written: str) -> None:
        document = _doc(tmp_path, text)
        assert document.add_step("", None, REQUIRE, {}, into="runnable.steps") == "runnable.steps[0]"
        assert f"{written}!class:{REQUIRE} {{}}\n" in document.text
        assert document.undo() and document.text == text

    def test_an_empty_sequence_inside_a_step_takes_its_steps_under_that_step(self, tmp_path: Path) -> None:
        text = f"runnable: !class:{SEQUENCE}\n  steps:\n    - !class:{SEQUENCE} {{name: inner}}   # inner\n"
        document = _doc(tmp_path, text)
        assert document.add_step("", None, REQUIRE, {}, into="runnable.steps[0].steps") == "runnable.steps[0].steps[0]"
        assert document.text == (
            f"runnable: !class:{SEQUENCE}\n  steps:\n    - !class:{SEQUENCE}   # inner\n      name: inner\n"
            f"      steps:\n        - !class:{REQUIRE} {{}}\n"
        )

    def test_removing_the_last_step_leaves_an_empty_sequence(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, f"runnable: !class:{SEQUENCE}\n  steps:\n    - !class:{REQUIRE} {{}}\n")
        document.remove_step("runnable.steps[0]")
        assert document.model.sequences == [RunnableList("runnable", "steps", ())]


FIVE_TEXT = f"""\
runnable: !class:{SEQUENCE}
  steps:
    # the list's own comment
    - !class:{REQUIRE} {{title: a}}
    # about b
    - !class:{REQUIRE} {{title: b}}
    - !class:{REQUIRE} {{title: c}}   # c
    - !class:{REQUIRE} {{title: d}}
    - !class:{REQUIRE} {{title: e}}
next: 1
"""


class TestMoveSeveralMembers:
    @pytest.mark.parametrize(
        "names, index, titles",
        [
            (["runnable.steps[1]", "runnable.steps[3]"], 0, ["b", "d", "a", "c", "e"]),
            (["runnable.steps[0]", "runnable.steps[1]"], 3, ["c", "d", "e", "a", "b"]),
            (["runnable.steps[4]", "runnable.steps[0]"], 1, ["b", "a", "e", "c", "d"]),
        ],
    )
    def test_they_go_side_by_side_in_list_order(
        self, tmp_path: Path, names: List[str], index: int, titles: List[str]
    ) -> None:
        document = _doc(tmp_path, FIVE_TEXT)
        moved = document.move_members(names, index)
        assert moved == [f"runnable.steps[{index}]", f"runnable.steps[{index + 1}]"]
        assert _titles(document) == titles
        assert sorted(document.text.splitlines()) == sorted(FIVE_TEXT.splitlines())  # only lines moved
        assert document.undo() and document.text == FIVE_TEXT  # one edit

    def test_each_takes_the_comment_above_it_and_the_lists_comment_stays_first(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, FIVE_TEXT)
        document.move_members(["runnable.steps[1]", "runnable.steps[3]"], 0)
        assert document.text.startswith(
            f"runnable: !class:{SEQUENCE}\n  steps:\n    # the list's own comment\n    # about b\n"
            f"    - !class:{REQUIRE} {{title: b}}\n    - !class:{REQUIRE} {{title: d}}\n"
        )

    def test_a_move_that_keeps_the_order_writes_nothing(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, FIVE_TEXT)
        assert document.move_members(["runnable.steps[1]", "runnable.steps[2]"], 1) == [
            "runnable.steps[1]",
            "runnable.steps[2]",
        ]
        assert document.text == FIVE_TEXT and not document.undo()

    def test_members_of_two_lists_a_non_member_and_a_place_too_far_are_refused(self, tmp_path: Path) -> None:
        document = _doc(tmp_path, NESTED_TEXT)
        with pytest.raises(ValueError, match="are members of 2 lists"):
            document.move_members(["runnable.steps[0]", "runnable.steps[1].steps[0]"], 0)
        with pytest.raises(ValueError, match="'runnable' is not a member of a list"):
            document.move_members(["runnable.steps[0]", "runnable"], 0)
        document = _doc(tmp_path, FIVE_TEXT, "five")
        with pytest.raises(ValueError, match=r"2 moved together start at \[0\] … \[3\], not at \[4\]"):
            document.move_members(["runnable.steps[0]", "runnable.steps[1]"], 4)

    def test_the_route_takes_nodes_and_answers_their_new_names(self, client: Any) -> None:
        answer = _post(
            client, "/api/graphs/flow/steps/move", {"nodes": ["runnable.steps[2]", "runnable.steps[1]"], "index": 0}
        )
        assert answer["moved"] == ["runnable.steps[0]", "runnable.steps[1]"]
        assert (
            answer["text"].index("path is set")
            < answer["text"].index("shell is set")
            < answer["text"].index("home is set")
        )
