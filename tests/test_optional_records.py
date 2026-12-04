"""A ``GraphContract`` root's ``optional_records`` entries are drawn as its inputs, like its ``records``.

recordstream (0a5d82f) lets a root declare record entries a record may LACK — ``optional_records: {mask: Image}`` —
checked for type only when a record carries one, and wired like ``records``: ``delivered: {<entry>: <key>}``. The root
card draws each such entry after its record entries, without the required mark and with a plain line saying a record
may lack it; a wire from a step's record entry into it is written and drawn as a ``delivered`` wire, and an unwired
one is never a problem. An entry declared in both ``records`` and ``optional_records`` is recordstream's refusal,
shown as a problem.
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
  outputs: {stream: Stream}
  records: {input: Image}
  optional_records: {mask: Image}
  delivered:
    stream: !ref:stream
    input: image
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
        ("mask", "Image", "mask", False),
    ]
    assert root.inputs[-1].doc == OPTIONAL_RECORD_ENTRY
    assert document.check() == []


def test_a_wire_into_it_writes_a_delivered_pair(tmp_path: Path) -> None:
    document = _open(tmp_path, GRAPH)
    document.add_wire("stream.ops[1]", "mask", "contract", "mask")
    assert "    mask: mask\n" in document.text
    wires = [(w.kind, w.source, w.source_socket, w.target, w.target_socket) for w in document.model.wires]
    assert ("delivered", "stream.ops[1]", "mask", "contract", "mask") in wires
    assert document.check() == []


def test_an_entry_in_both_records_and_optional_records_is_a_problem(tmp_path: Path) -> None:
    document = _open(tmp_path, GRAPH.replace("optional_records: {mask: Image}", "optional_records: {input: Image}"))
    assert any("input" in problem for problem in map(str, document.check()))
