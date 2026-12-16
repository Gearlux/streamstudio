"""A ``GraphContract`` root's ``Optional[…]`` record entries are drawn as its inputs, like the others.

A root may give record entries a record may LACK — ``mask: Optional[Image]`` — checked for type only when a record
carries one, and wired like the others: ``mask: {type: Optional[Image], from: <key>}``. The root card draws each such
entry without the required mark and with a plain line saying a record may lack it; a wire from a step's record entry
into it is written and drawn as a ``delivered`` wire, and an unwired one is never a problem.
"""

from pathlib import Path

from recordstream.flow.document import OPTIONAL_RECORD_ENTRY

from streamstudio.document import Document

GRAPH = """\
file_source: !class:recordstream.sources.files.FilesSource {}
stream: !class:recordstream.core.stream.Stream
  source: !ref:file_source
  ops:
    - !class:recordstream.ops.image.ReadImage {field: file, output: image}
    - !class:recordstream.ops.image.ReadImage {field: file, output: mask}
contract: !class:recordstream.ops.contract.GraphContract
  name: optional entries
  gives:
    dataset:
      from: stream
      record:
        input: {type: Image, from: image}
        painted: "Optional[Image]"
"""


def _open(tmp_path: Path, text: str) -> Document:
    path = tmp_path / "graph.yaml"
    path.write_text(text)
    return Document.open(path)


def test_the_optional_entry_is_an_input_after_the_record_entries(tmp_path: Path) -> None:
    document = _open(tmp_path, GRAPH)
    root = document.model.node("contract")
    assert [(s.name, s.type, s.entry, s.required) for s in root.inputs] == [
        ("stream", "Stream", "", True),
        ("input", "Image", "input", False),
        ("painted", "Image", "painted", False),
    ]
    assert root.inputs[-1].doc == OPTIONAL_RECORD_ENTRY
    assert document.check() == []


def test_a_wire_into_it_writes_the_key_it_is_read_from(tmp_path: Path) -> None:
    document = _open(tmp_path, GRAPH)
    document.add_wire("stream.ops[1]", "mask", "contract", "painted")
    assert "        painted: {type: 'Optional[Image]', from: mask}\n" in document.text
    wires = [(w.kind, w.source, w.source_socket, w.target, w.target_socket) for w in document.model.wires]
    assert ("delivered", "stream.ops[1]", "mask", "contract", "painted") in wires
    assert document.check() == []
