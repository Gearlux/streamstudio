# Architecture decisions

Design rationale for mechanisms whose existence or shape is not obvious from their name or the
user docs. Each record: Context → Decision → Consequences → Example → What you may change.
User-facing usage lives in the README and the topic pages beside this file (`editor.md`, `settings.md`,
`hosting.md`, `api.md`, `development.md`); agent-facing rules in `AGENTS.md` — this file answers
"why does this mechanism exist?".

## The standalone editor is served by portail (2026-11-24)

**Context.** The editor's command line held its own serving code: a port probe, a per-process scan for the process
listening on a port, a stop (SIGTERM, then a kill), and the signal handling that keeps unsaved work on the way out.
Its `stop` ended WHATEVER listened on the port — it never asked what that program was — and there was no way to list
running editors or to start one detached. portail, the framework a workspace web app is served by, holds all of this
once: a server is found by what it answers (`/api/meta` names the app), and a listener that does not answer as the app
is refused, never signalled.

Measured before portail could serve the editor: it expected a workspace FILE (`open <folder>` was refused as
`workspace file … does not exist`), its shell answered `/api/workspace` — the route the editor's page joins through,
with another answer — and a detached start was rebuilt from the path and the port alone, losing `--templates-dir`.
portail gained a folder workspace (`AppSpec(workspace="folder")`), serving options a workspace carries
(`Served.options`) and a shell that leaves `/api/workspace` to an app that answers it.

**Decision.** `cli.py` says who the editor is (`SPEC`), what it serves (`Folder`: the graph folder IS the workspace)
and what is its own; everything else is portail's.

- `open` (the default) and `restart` are the editor's commands, because they carry `--templates-dir`; they call
  `Lifecycle.open` / `Lifecycle.restart` with `options={"templates_dir": …}`. `list` is registered by portail. `stop`
  wraps portail's: it asks every running editor what it holds unsaved BEFORE the stop and, for each one gone
  afterwards, reads the recovery file back and says where the work is.
- The unsaved work is kept by `Hooks.leaving`; the page check runs in `Hooks.prepare` (the terminal) and
  `Hooks.starting` (the serving process).
- The standalone app is the editor's own Flask app with portail's shell mounted after its routes (`index=False`).
  A host that mounts the editor's blueprint gets none of this.

**Consequences.**

- `stop` and `restart` never signal a program that is not the editor; a server is named by its port or its folder.
- `list`, `--background`, `--auto-port` and `--browser` exist. Two editors on two ports are independent, and two on
  one folder are told apart by their ports.
- `psutil` is no longer a dependency; `portail` is.
- The state folder `~/.streamstudio` holds portail's registry of running editors (`servers/`) and the folder served
  last, beside the templates.
- A restart of a port serves with the templates folder the running editor has.
- The standalone page's ↻ and ⏻ are the shell's (the update below).

**Update 2026-11-25 — the page's ↻ and ⏻ are portail's shell.** The page loads the shell's script from beside itself
(`portail/shell.js`, a relative address, so it holds behind a path proxy) and hands it one slot in the bar, after
**Run** (`frontend/src/shell.ts`). The shell draws the two buttons there, so ↻ is `streamstudio restart <port>` and ⏻
is `streamstudio stop <port>`: the unsaved work is kept by the same `Hooks.leaving`, and every open tab is told.
Tried on a real editor: ↻ came back under a new process id with the tab reloaded; ⏻ with one unsaved edit closed the
tab, left the graph file as it was and wrote the edit into the folder's recovery file.

The page asks for the script only where it is served. `GET /api/workspace` answers `shell: true` when the app routes
`/portail/…`, and the slot exists only for a page that is not `?embed`ded and has no host (`wantsServerButtons`): in a
host's panel the server is the host's, and stopping it is the host's button. Measured before the answer carried
`shell`: the page asked for the script in every app, an app mounting the editor answered 404, the browser logged it,
and 127 browser tests failed on their zero-console-errors gate.

Rejected: a stop and a restart route of the editor's own (a second way out beside the one portail holds — the
recovery file would be written by two paths); probing for the script with a request and ignoring the 404 (the
console line is the browser's, a page cannot silence it); a build-time switch (one built page is served standalone
and mounted). Pins: `frontend/src/__tests__/shell.test.ts`, `tests/test_built_on_portail.py`.

**Example.**

```
$ streamstudio graphs --port 8191 --background
$ streamstudio list
8191  /home/me/graphs  http://127.0.0.1:8191
$ streamstudio stop 5432
Error: port 5432 is held by something that is not streamstudio (pid 801 postgres) — not stopping it
```

**What you may change.** What the editor's own commands take and say. Do not define a port probe, a process lookup, a
stop or a signal handler in `cli.py` again (`tests/test_built_on_portail.py`), and do not answer `/api/meta` from the
editor's blueprint — a host's app is the host's.

## The graph document is the truth; the canvas is derived and edits are located text patches (`streamstudio.document`, 2026-09-28)

**Context.** An earlier editor, removed before the first release, kept TWO documents of every graph: a canvas file
and the confluid YAML a converter produced from it, re-checked on every start. Three things went
wrong, each measured before the rewrite was scoped (`docs/rewrite.md` §2.1, §6, §9):

- **A canvas file stores a node's values by POSITION.** `widgets_values = [25000000.0, 0.025, 'a Bluetooth
  packet …']` carries no names, so when `Refuse(max_band_hz, max_duration_s, hint)` gained `note` as its
  FIRST parameter every saved canvas re-opened one slot off — `{'note': 25000000.0, 'max_band_hz': 0.025,
  'max_duration_s': 'a Bluetooth packet …'}`, the hint lost — while the YAML, keyed by name, shifted nothing.
- **Re-dumping a loaded document loses what the loader never kept.** `confluid.dump` of the shipped
  24-step Bluetooth pane: 275 lines with 148 comment lines → 179 lines with 0, and
  `root: $DATA_ROOT/pets` → the resolved path, the variable baked in.
- **A graph's boundary needs a root key that collides with nothing.** A top-level `source:` / `files:` /
  `sink:` key beside a class whose constructor has that parameter is BROADCAST into it — a root named
  `source` next to a source-less `Stream` made `Stream.source` the contract object, and a `class_names`
  slot wired to a producer landed in `Stream.class_names` and refused to load. So the root key is
  `contract`, the class-vocabulary slot is `classes` (`recordstream.ops.contract.CLASS_VOCABULARY_SLOT`),
  and the contract refuses a slot named after a parameter of any class the graph uses.

**Decision.** One document. `Document` opens the YAML text and derives a `Model` — nodes with typed
sockets, wires, located problems — from `confluid.load(text, until="document")` (markers kept, each
stamped `file:line:col`) and the declarations that already exist: `recordstream.algorithm_spec`, an
op's `consumes`/`produces`/`flags`/`reports`, `confluid.input_specs`/`output_specs`/`to_pydantic`,
`GraphContract.inputs`/`outputs`, and the `recordstream.items` registry for socket types. Every edit is
a patch of the TEXT at the marker's location through recordstream's `flow.yamltext.YamlText`: PyYAML's composed tree
(`yaml.compose` with the SafeLoader — any tag is tolerated, no constructor runs) has a start mark per
node, and those marks coincide with confluid's stamps, so a marker's `file:line:col` names exactly one
composed node and the edit is expressed against its spans (a kwarg's value, a step's lines, a `!ref:`
tag). The patched text is re-derived; if it no longer loads or `check()` gains a problem, the edit is
refused with the located message and nothing is written. **Update, 2026-09-30:** "gains" compares the problems'
messages with every location taken out (`file:line:col`, PyYAML's `line N, column M`), COUNTED — measured before,
the whole message was compared, so a step inserted above an existing problem moved it from `:6:9` to `:9:9` and the
edit was refused for the problem that was already there; counting keeps the other half (a second copy is gained). Positions never enter the document: they
live in a sidecar `<graph>.layout.yaml` keyed by node NAME, and the graph loads and runs with the
sidecar deleted. Node names are the engine's (`recordstream.flow.Tracer`): a `flow:` step by its key,
a list member `path[i]`, a nested marker by its document path, the contract root by its key.

**Consequences.** Comments, `$VAR` spellings, key order and number formats survive every edit (one
line differs per `set_param`; 148 comment lines before and after, pinned). Values are keyed by name,
so a constructor change moves nothing. A refusal is located. The costs are the patcher's own: a
multi-line block VALUE is replaced by one flow-style line, so a comment INSIDE that value is the one
thing a patch may lose; and a node's rename must re-key the sidecar in the same operation, or its
entry is orphaned (`layout.stale_positions` reports what is left). The undo history is a ring of
whole texts per document, shared by canvas edits and agent edits, because both are text patches.

**Example.**

```python
doc = Document.open("pane.yaml")                  # reads the text; parses nothing yet
doc.model.node("size").params["max_band_hz"]      # Param(value=25000000.0, spelled=True, …)
doc.set_param("size", "max_band_hz", 30e6)        # ONE line: '      max_band_hz: 25.0e6' -> '      max_band_hz: 30000000.0'
doc.save()                                        # 148 comment lines still 148; '$DATA_ROOT' still spelled
doc.set_param("count", "field", "image")          # ValueError: cannot wire decode.image (Image) into count.label (Label)
                                                  #             at pane.yaml:4:9: the types do not meet   (file untouched)
```

**What you may change.** The patcher's spellings (block or flow form, how an inserted step is laid
out), which declaration a socket type is read from as long as it is a recordstream or confluid
declaration, the first-layout algorithm. What must hold: the file is never re-emitted from the loaded
object graph; a refused edit writes nothing; node names are the engine's names; positions stay out of
the YAML. Pins: `tests/test_document.py::TestSetParam::test_the_bluetooth_pane_keeps_its_259_comment_lines`,
`recordstream/tests/test_flow_document_document.py::TestProblems`, `tests/test_layout.py`.

**What `check()` holds beside the derive.** Two rules of the check, each from a document that looked clean:

- `check()` also BUILDS the document once deriving found nothing. A document that derives but does not build — a
  value the class's own constructor refuses — is ONE located problem, never a clean check followed by a run that
  fails. Pin: `recordstream/tests/test_flow_document_document.py::TestProblems::test_a_document_that_derives_but_does_not_build_is_one_located_problem`.
- A load problem is located where the error IS (`document._load_problem`), never by a pattern matched on the
  message alone: a path may hold spaces, and a pattern that stops at the first space names another file or no line.
  Pins: `recordstream/tests/test_flow_document_document.py::TestAFolderWithASpaceKeepsTheLine`, `::TestAMissingIncludedFile`.

**Update, 2026-10-01 — the first layout stacks a column by each card's height (`layout.card_height`).**
*Context.* The first layout (`layout.layered_layout`, and `layout.positions` for a node the sidecar does not name)
spaced the cards of one column by a fixed `ROW_DY = 200`, so a card taller than about 180 px was drawn over the next
one. Measured on the shipped Bluetooth pane once its head step became `known` (`CollectKnownAccessCodes`, ten
parameters): `known` at (40, 40) is 373 px tall, and the `contract` root at (40, 240) showed only its last 8 px. Over
the 32 graph levels of the shipped annotation panes and annotation-workspace templates, 8 pairs of drawn cards
overlapped. *Decision.* Within a column the next card's y is the previous card's y plus
`max(ROW_DY, card_height(previous) + CARD_GAP)`, rounded up to the canvas's 10-px snap grid (`layout.GRID`, React
Flow's `snapGrid`: a corner off it jumps on its first drag). `positions` starts fresh nodes below the lowest kept
card's BOTTOM (its top plus that pitch) rather than its top + `ROW_DY`; a subgraph's inside goes through the same two
functions. The server never sees the drawing, so `card_height` ESTIMATES it from what `GenericNode.tsx` draws: 37 for
the title, 24 per input socket, parameter and output socket, 20 for a note line, 26 for a subgraph's inner-steps bar.
The parts were calibrated on the page itself — every graph of a scratch copy of those folders plus a one-subgraph
flow opened headless at 1400x900, each React Flow node's measured height beside its row counts from the model:

| card | rows (in / params / out) | measured | estimate |
| --- | --- | --- | --- |
| `bte_view` `known` | 1 / 10 / 3 | 373 | 373 |
| `bte_view` `contract` | 0 / 4 / 2 | 181 | 181 |
| an op with a note | 1 / 3 / 2 | 201 | 201 |
| a subgraph card | 1 / 1 / 2 | 159 | 159 |
| a subgraph `<in>` pill (a note) | 1 / 0 / 0 | 80 | 81 |
| the classification workspace value | 2 / 34 / 1 | 925 | 925 |

Over all 197 cards the estimate is exact on 195 and 1 px over on the two pills — never under. `CARD_GAP = 17` is what
`ROW_DY` leaves under the TALLEST card it fits — a five-row subgraph card, 37 + 5 × 24 + 26 = 183 px (a six-row op card
is 181) — so every card that fitted the fixed pitch keeps its place: 25 of the 32 shipped levels lay out
byte-identically, the 7 that moved are exactly the ones that overlapped, and 8 overlapping pairs became 0. A gap
measured under the six-row op card alone (19 = 200 − 181) left the subgraph bar out: the card below a five-row
subgraph card moved from (40, 240) to (40, 250) although nothing overlapped (measured on the page, the Bluetooth pane
with two steps made a subgraph). Rejected: letting the page send its measured heights back (the graph answer carries positions before the
page has drawn, and a layout that depends on an open page is no longer a function of the document); placing the
unwired root where no step can be taller (it fixes one pane, not the other six levels). *Consequences.* The estimate
mirrors the card's CSS: a new row type, a taller widget or a changed font makes it stale, and only the browser test
(`tests/test_canvas.py::TestFirstLayout`) sees that, so such a change re-runs the calibration. `layout.py` still
reads only the model's shape — the counts come through `getattr` with a default, and a node without them is a
title-only card that keeps the fixed pitch. The page's *Arrange* (dagre over measured boxes) is unchanged.
*Example.*

```python
layout.card_height(model.node("known"))      # 373 — 37 + 14 rows × 24; the page measured 373
layout.layered_layout(model)["contract"]      # (40.0, 430.0) — was (40.0, 240.0), under `known`
```

*What you may change.* The part heights and the gap (re-calibrated), the rounding. What must hold: the estimate is
never below a drawn card, `ROW_DY` stays the MINIMUM pitch so short cards keep their places, `CARD_GAP` is
`ROW_DY` minus the tallest card shape that fits it (re-derived with every part height —
`::TestTallCards::test_no_card_shape_the_fixed_pitch_fitted_moves_the_next_card` enumerates the shapes), and
`layout.py` imports no document code. Pins: `tests/test_layout.py::TestCardHeight`, `::TestTallCards`,
`::test_bte_views_first_layout_overlaps_no_two_cards_of_a_column`, `tests/test_canvas.py::TestFirstLayout`.

## The canvas page is a build artifact beside the package, and a drawn wire is the server's to spell (`frontend/`, `streamstudio.app.page_blueprint`, 2026-09-28)

**Context.** Phase 3 of the rewrite (`docs/rewrite.md` §2.3) puts a React Flow page over the phase-2
routes. Two things had to be decided before the first line: where the built page LIVES — inside the
wheel (every install has it, every build changes the package) or beside it (an install may lack it) —
and what a wire the user DRAWS means, when no route writes one (a Stream's record wires ARE its `ops:`
order, a flow's are `from:` / `bind:`, a contract's are `!ref:`; phase 2 writes parameters, positions,
names and steps). The May-2026 attempt had gitignored the whole `frontend/` tree, so even the source
was invisible to git; the workspace's other vite frontend commits its source, ignores `dist/`, and
serves the build when it is there.

**Decision.** The source is committed under `frontend/`, the build (`frontend/dist`) is gitignored, not
in `package-data`, and not built by CI. `web_dist()` resolves `<repo>/frontend/dist` off `__file__` and
answers it only when `index.html` is there; `page_blueprint(dist)` serves `/` and `/<file>` from it, or a
placeholder that names the build command and lists the API routes; `create_app(graph_dir, web_dist=…)`
takes the directory so a test asks for either page deterministically. The page is built with
`base: './'` and reaches the API through RELATIVE paths (`api/graphs`), so one bundle serves at `/` and
under any mount prefix. The type test the page applies while dragging is the model's own: `GET /api/types`
serves `document.supertypes()` — the `_meets` rule as a table — and the page's `compatible(a, b)` is
identity, the wildcard, or `types[a]` containing `b`; a mismatch never becomes an edge. What a drop whose
types meet becomes is the SERVER's to decide, never the page's: in phase 3 no route could spell a wire, so the drop
was a dashed edge the document did not hold. *Update 2026-10-04:* a drop is sent to `POST …/wires`, and the server
saves it in the document's own spelling or refuses it in one line — "A drawn wire is saved in the document's own
spelling" below; the page draws no edge of its own any more.

**Consequences.** `pip install streamstudio` gives the API and the placeholder, never a page that is out
of step with its routes; a developer builds once and the checkout serves it (since 2026-10-02 a server's start
builds it whenever its source changed — "The canvas page builds itself at a server's start" below).
*Update 2026-10-04:* where the build lives was reversed — it is committed inside the package, `streamstudio/canvas`,
and every install serves it ("The built page is committed inside the package" below); the rest of this record holds. Every element the page renders is addressable by `data-*` (`data-node`, `data-socket`,
`data-type`, `data-kind`, `data-param`, `data-problem`, `data-toast`, `data-saves`), so the playwright
suite reads the SPEC and never a class name. The page never guesses a spelling: adding a wire to the
document by a rule of the page's own would invent semantics the document never stated, so the server, which reads
the document, is the one place a wire is spelled.

**Example.**

```python
app = create_app(graph_dir)                          # web_dist() -> <repo>/frontend/dist when built, else None
client.get("/")                                      # the built index.html, or the placeholder naming the build command
client.get("/api/types").get_json()["Stream"]        # ["Source"]  — the page's compatible("Stream", "Source") is True
```

```
drag decode.image -> count.label  : isValidConnection False -> no edge, no toast, file unchanged
drag decode.image -> boost.image  : POST …/wires -> 400 "The editor can't save wires in this kind of graph yet." — no edge
```

**What you may change.** Where the build lands (as long as `web_dist()` and the build command agree),
the toolchain versions, the widget mapping, the toast wording. What must hold: the page is derived from
the model the routes serve and writes only through them; the type test is `document.supertypes()`, never
a table typed into the page; a wire is spelled by the server or not written; the source is committed
(and, since 2026-10-04, the build with it). Pins: `tests/test_canvas.py`, `tests/test_app.py::TestTypes`,
`tests/test_app.py::TestMounting`, `frontend/src/__tests__/model.test.ts`.

## Undo is two histories under one gesture: the document's text history on the server, the layout's on the page (`frontend/src/history.ts`, 2026-09-28)

**Context.** The canvas changes two different things. A parameter, a step, a rename change the DOCUMENT — the YAML,
which already keeps a ring of whole texts per open document (`Document.undo`), shared by every client of the routes,
an agent's tools included. A move, an arrange, a group change the LAYOUT — the sidecar, which the document never
sees and which has no history anywhere. The prototype undid both by snapshotting React Flow's two arrays on the page;
that cannot serve here: a page-side copy of the text would restore a document out of step with the file an agent just
edited, and the server cannot undo a move it never recorded as an edit.

**Decision.** One gesture, two histories. A document edit is recorded on the page as a bare MARKER (`{kind:
"document"}`); undoing it is `POST …/undo`, which answers the text the document's own history holds. A layout change
is recorded with its before and after (`{kind: "positions" | "groups", before, after}`); undoing it is the page
writing the before back (`PUT …/positions` / `…/groups`). The page's `Timeline` orders the two so Ctrl/Cmd+Z reverses
the latest thing the person did, whichever kind. When the page holds no entry — after a reload, or for an edit an
agent made — undo still asks the server. A new entry drops the PAGE's redo side; the server keeps its own until its
next edit.

**Consequences.** An agent's `set_param` and a canvas edit sit in one text history, and either side's undo reaches
both. A move is undoable without ever touching the document's history (pinned: one Ctrl+Z restores the moved node
and leaves the edit made before it; the next restores the text and moves nothing). The cost is the seam between the
two: an operation that changes BOTH — a rename re-keys the sidecar — is undone on the server as text only, so the
sidecar keeps the new name (measured, tracked in `TASKS.md`); the page re-keys its own layout entries on a rename so
its half stays consistent.

**Example.**

```
set low_level 0.9 (POST …/param)   timeline: [document]
drag stream.ops[2] by (120, 80)    timeline: [document, positions{before (720, 40), after (840, 120)}]
Ctrl+Z                             PUT …/positions {stream.ops[2]: [720, 40]}      text unchanged
Ctrl+Z                             POST …/undo → low_level 0.5                      sidecar unchanged
Shift+Ctrl+Z, Shift+Ctrl+Z         POST …/redo, then PUT …/positions {… [840, 120]}
```

**Update, 2026-09-28.** The server's history entries carry the RENAME an edit made, beside the texts before
it. Undo and redo re-key the current positions and groups by that rename rather than restoring a stored
layout, because the layout is the page's state: restoring would throw away a move made after the rename.
Measured before: undo restored the text only, the renamed node was laid out afresh and its group named a
member that no longer existed.

**What you may change.** The page's depth (`HISTORY_DEPTH`), which layout changes are recorded, the shortcuts. What
must hold: the page never restores document text of its own; a layout change never enters the document's history.
Pins: `tests/test_canvas.py::TestUndoRedo`, `::TestArrange`, `::TestGroups::test_ctrl_z_undoes_a_grouping_on_the_pages_side_and_redo_puts_it_back`,
`frontend/src/__tests__/history.test.ts`.

## A group lives in the layout sidecar only, stored as the page spelled it (`streamstudio.layout.Group`, `PUT /api/graphs/<name>/groups`, 2026-09-28)

**Context.** A group — a titled, coloured box that carries its members when dragged — is how a person arranges a
drawing; the pipeline does nothing different because two nodes are boxed. The document has no spelling for it, and
giving it one would make boxing two nodes a document edit (an undo entry, a re-validation, a diff in a pipeline
file) and make two graphs that RUN identically differ as files.

**Decision.** The sidecar holds two blocks, `positions:` and `groups:`; a group is `{id, title, color, nodes}` plus
any key the page adds, written as sent and read back as written (the shape — a list of mappings — is checked by line,
nothing else). The server reads inside a group in ONE place, `layout.rename_member`: a rename is one operation over
every reference to a node, its group membership included. On the page the box is DERIVED from its members on every
draw (`groups.withGroups`: their absolute positions and measured sizes, the corner on the 10-px grid) and the
members are React Flow children with RELATIVE positions, so dragging the box moves them for free; the sidecar keeps
ABSOLUTE positions, so ungrouping moves nothing.

**Consequences.** A graph runs, exports and diffs the same with or without its groups, and deleting the sidecar
loses the drawing, never the pipeline. A group naming a node the model no longer has is kept and not drawn. Members
are NOT clamped into their box (`extent: "parent"`): measured, the clamp drew members up to 37 px off their saved
place for 0.1–0.8 s after a load, because the box is sized from assumed card heights until React Flow measures
them — the box follows the members instead, and a member dragged past the edge grows it.

**Example.**

```python
layout.write_sidecar(side, {"a": (40.0, 40.0)}, groups=[{"id": "g1", "title": "front end", "color": "#3b82f6", "nodes": ["a"]}])
layout.read_groups(side)                       # the same list, keys and order as written
layout.rename_member(layout.read_groups(side), "a", "z")[0]["nodes"]   # ["z"]
```

**What you may change.** The group's page-side fields, the colours, the padding. What must hold: groups never enter
the document; the server stores them as sent and interprets them only to follow a rename. Pins:
`tests/test_layout.py::TestGroups`, `tests/test_app.py::TestGroups`, `tests/test_canvas.py::TestGroups`,
`frontend/src/__tests__/groups.test.ts`.

## The canvas is a React Flow page over the document routes, and every editor behaviour is a route call on the document, not a second model (`frontend/`, 2026-09-28)

**Context.** A canvas library that keeps a graph model of its own — a JSON of its own, values by position — is a
second copy of every graph, to be kept in step with the YAML by converters in both directions (the record "The graph
document is the truth" above lists what that cost). The canvas needs the behaviours a node-graph editor is expected to
have — typed sockets refused while dragging, widgets on the node, a search palette on double-click and on a dropped
wire, groups, undo/redo, pan/zoom/minimap/snap/multi-select/copy-paste, auto-layout, titles and colours, JSON in and
out — WITHOUT bringing a document model of its own. Fourteen libraries were measured on 2026-09-27 (licence, release
and commit activity, framework, and those nine behaviours one by one, `docs/rewrite.md` §2.3). The ones with the most
behaviours built in are the ones that carry a model:

- **litegraph** has 8 of the 9, but its last commit is 2024-01-08, and its fork is archived and npm-deprecated
  ("Package no longer supported").
- **Rete v2** keeps its own editor state across 11 separately versioned packages; four were last released 2024-08-30.
- **Baklava** has native subgraphs, but is Vue-only in a React toolchain; **reaflow** lets ELK own every position, so
  the sidecar could not.

**Decision.** React Flow (`@xyflow/react` 12.12: MIT, 13.5 million weekly downloads, 112 commits in the 90 days before
the choice, React 18 — the vite toolchain the workspace's other frontend already builds with). It is a diagram
toolkit, not an editor: it draws two plain arrays, `nodes` and `edges`, and calls back on every gesture; there is no
model inside it to keep in step. The page REDRAWS those arrays from the model the server answers after every document
edit (`modelToFlow`, node id = the document's node name), and each behaviour is a route call on the document:

| behaviour | the prototype (2026-09-27, a document of its own) | the page (2026-09-28, the document) |
| --- | --- | --- |
| typed sockets | a rule typed into the page (identical, or `Any`) | `isValidConnection` over `GET /api/types` = `document.supertypes()` (subtypes meet) |
| widgets | values held in node data | `POST …/param` — one located line patch; the widget shows the server's value |
| palette, wire dropped on nothing | a node pushed into the arrays | `POST …/steps`, wired by the order the insert creates |
| groups | a parent node in the arrays | the sidecar's `groups:` block; the box derived from its members every draw |
| undo/redo | snapshots of the two arrays | the document's text history on the server + the page's layout timeline |
| copy/paste | a copy of array entries | `add_step` per copied node, with the values the document spells |
| auto-layout | dagre over the arrays | dagre on the page (*arrange* left to right, diagonally or top to bottom) or the server's layering (*columns*), saved as positions |
| save/load | `toDoc`/`load`, a JSON of its own (round trip 2278 bytes in, 2278 out) | none — each route call saves the YAML; `serialize.ts` has no successor |

**Consequences.** Measured, the prototype (685 lines, one generic node component, a synthetic catalogue): palette of
400 entries open in 6.9 ms, typing narrows it; dagre on 40 nodes / 39 edges in 9 ms; 60 nodes loaded in 72 ms; 392 KB
of JS, 128 KB gzipped; build 1.2 s. The page as landed, against the real registry: 447 classes, 200 rows drawn,
6.2 ms from gesture to DOM; 411.7 kB of JS, 134.8 kB gzipped (`gzip -c dist/assets/*.js | wc -c` → `134831`); 44
browser tests and 57 unit tests, every browser test pinned to zero console errors (bar the one `400` line of a
refusal provoked on purpose). The cost of the library: what React
Flow leaves to the caller — the palette, the widget mapping, undo, copy/paste — is ours, about the size the
evaluation estimated; React Flow 12 has no double-click event on the pane, so the page listens itself and
zoom-on-double-click is off. The cost of the document: a gesture the document cannot spell is not available on the
canvas — a drawn wire stays a proposal, a step cannot enter a `Stream`'s `ops:` list, a pasted `2.0` becomes `2` —
and each is a missing ROUTE, tracked in `TASKS.md`, never a page-side model. Collapse to subgraph is a convention in
React Flow (a node standing for an `include:` file) and is deferred.

**Example.**

```ts
// the page never edits its arrays itself: it asks the document, then redraws what the server answered
const graph = await setParam(name, "stream.ops[1]", "low_level", 0.9);   // POST …/param → {model, text, positions, …}
const { nodes, edges } = modelToFlow(graph.model, graph.positions);      // node ids are the document's node names
```

**What you may change.** The library version, the widget mapping, the palette's layout, dagre's options, the bundle's
shape. What must hold: the page keeps no document of its own — no serializer, no page-side text history, no wire or
step it invents without a route — and one generic node component renders every class. A library that carries its own
graph model (LiteGraph, Rete's editor state) is the rejected alternative, not an upgrade path. Pins:
`tests/test_canvas.py`, `frontend/src/__tests__/*.test.ts`.

**Update, 2026-09-29.** Three rows of the table changed with the menu scope, each with its own record below: copy and
paste carry the document's text (so a `2.0` stays `2.0`); nothing reaches the file until Save; and collapse to
subgraph landed as the subgraph node, whose inside the canvas opens in place. A step still cannot be added to, or
deleted from, a `Stream`'s `ops:` list from the palette; paste and Convert selection to subgraph do insert members.
The suites: 82 browser tests, 203 unit tests.

**Update, 2026-10-14.** This page is the package's only editor. The record's subject is unchanged: no serializer, no
page-side text history, no wire or step the page invents without a route.

## Changes stay in the editor until Save, and Save refuses to overwrite a file changed on disk (`Document.save`, `POST /api/graphs/<name>/save`, 2026-09-29)

**Context.** Phases 2 and 3 saved every accepted edit at once: `POST …/param` wrote the file before it answered.
Two things the menu scope asked for cannot live with that: Move to its own file… makes a steps file you have not
asked to write yet, and Revert needs a saved state to go back to. And a file can change under the editor — a teammate, a `git pull`, an agent —
which an editor that writes on every change overwrites without a word. The user chose (the menu
scope's decision 1): changes stay in the editor until Save, and ● says so.

**Decision.** Every editing route changes the in-memory `Document`, and `dirty` says whether any text differs
from what was last written, or positions/groups were set since. `Document.save` first compares each file on disk
with what the editor last read or wrote; any difference refuses the WHOLE save with the path and writes nothing.
So does a file the disk will not take (2026-09-30, the update below). Otherwise it writes every changed file — the
graph's own last — and the sidecar. The trace, the check and every derive run the in-memory
text. Holding text in memory brought four mechanisms, each from a measured break:

- a load hands confluid the graph's path and every file the editor holds, the graph's own text included, as
  `texts=`: confluid parses a held text instead of reading the file, so an `include:` naming a steps file that
  exists only in the editor loads, and nothing is written; saves, disk reads and loads run under one process-wide lock (`_DISK_LOCK`),
  because Flask serves threaded and a save empties a file before it writes the new text;
- an included file enters the held texts only when an EDIT changes it (a Copy or a template read goes to disk),
  and when it first enters, every older history entry gets the text it was read as;
- a positions write MERGES over what the editor holds;
- Save As rebases relative includes (`rebase_includes`) so the new file names the same steps files.

**Consequences.** Measured:

- A value edit: before, the file said `{low_level: 0.9}` the moment the route answered; now it keeps `0.5`, the
  answer says `dirty: true`, and `POST …/save` writes it.
- A save after someone appended a line to the file: `400 …/demo.yaml changed on disk since the editor read it —
  Revert to load it, or Save As to keep both`, nothing written. For an included steps file the message offers
  Revert only: a graph written by Save As would include the same file.
- The held texts: after Move to its own file…, 5 checks and 5 edits leave the graph folder as it was during every
  load (`['demo.yaml']`); with the folder made read-only they still check, edit and trace, and Save writes
  `prep.steps.yaml` once the folder can be written again.
- The lock: graph A saved a steps file 300 times while graph B, which includes it without holding it, was checked
  352 times; without the lock 4 of B's loads read the file half-written (`Subgraph: steps is empty`, a
  `ParserError`), with it none.
- The merge: `PUT {prep: [11, 22]}` then `PUT {mask: [33, 44]}` put `prep` back at its laid-out place; now both
  reach the sidecar.
- The undo rule: after Save, two undos left an included edit in place and the next Save wrote it; now the undo
  restores the text the file was read as.

The costs: a teammate's change is found at Save, not while you edit; what the editor holds lives only in the process
until a stop writes it to the recovery file (the record "Unsaved work is kept in a hidden file of the served folder");
the editor needs confluid 0.4.0, the release whose `load` takes `texts=`.

**Example.**

```
POST /api/graphs/demo/param {node: prep/scaled, param: target_max, value: 2.0}  → dirty: true;  demo.yaml: target_max: 1.0
POST /api/graphs/demo/save                                                       → dirty: false; demo.yaml: target_max: 2.0
(someone appends a line to demo.yaml; the editor holds another edit)
POST /api/graphs/demo/save  → 400 …/demo.yaml changed on disk since the editor read it — Revert to load it, or Save As to keep both
```

**What you may change.** The shape of the dirty signal, the messages, how Save As asks to overwrite. What must
hold: no editing route writes to disk, and no load does either — what the editor holds reaches confluid as
`texts=`; Save never overwrites a file that changed since the editor read it, and writes nothing when one of its
files cannot be written; the graph's own file is written last; the trace runs what the editor shows; saves, disk
reads and loads take the lock. Pins: `tests/test_app_save.py`,
`tests/test_app.py::TestTrace::test_the_trace_runs_what_the_editor_shows_not_the_file_on_disk`.

**Update, 2026-09-29 — File ▸ New… writes its file at once.** Explicit Save covers EDITS; making a graph is not an
edit. Asked whether a graph made with New… by mistake needed a "clear workspace", the user answered: *"New ... by
mistake should not happen. It should ask to save."* A graph that lives only in the editor is exactly what makes a
mistaken New… hard to get rid of: it sits in the list, a stop keeps it in the recovery file, and nothing on disk
shows it. So the New… dialog asks the name and the folder, and Create writes the starter at once
(`Document.create`: it creates the file or fails, and never opens one that is there, so a file someone made after
the check is never written over). Measured, `POST /api/graphs {name: fresh, kind: flow}`:

```
before:  {name: fresh, dirty: true}    no fresh.yaml on disk; ● fresh in the list; a stop kept it in the recovery file
after:   {name: fresh, dirty: false}   fresh.yaml holds the starter; a stop with no edit keeps nothing (stash() == [])
POST /api/graphs {name: demo, kind: flow}   (demo.yaml exists)
         → 400 …/demo.yaml already exists — pick another name, or open it with File ▸ Open    demo.yaml byte for byte
```

The consequences: every graph the editor shows is a file, so Save has one path and the recovery file holds only
changed files; Revert of a graph made with New… goes back to its starter; a file made in another folder joins the
list like one opened with File ▸ Open (`clip~2` when the name is taken). The cost: a mistaken New… leaves a file,
which the person sees and deletes — the point of the user's answer. What must hold: no graph exists only in the
editor; New… never writes over a file; every refusal (the file exists, the folder is missing, is not a folder or
cannot be written, a bad name) comes before anything is written. Pins: `tests/test_app_files.py::TestNew`,
`tests/test_canvas.py::TestNewAndOpen`.

**Update, 2026-09-30 — a file the editor holds never reaches the disk before Save.** confluid resolves an
`include:` to a FILE, so the first cut of Explicit Save wrote each held text into its place for the length of every
load and put the old content back after, under the lock. That kept a steps file made by Move to its own file… in the
graph folder during every check, edit and trace, left it there if the process died mid-load, and made a read-only
folder refuse every edit. The user picked the option that has confluid take the texts: `confluid.load(..., texts=)`
parses a held text in place of the file — through the same search, with every `file:line:col` naming the real
path — so `_load_document` hands over the graph's path and every held file, the graph's own text included, and
writes nothing; every include, in the graph or in a held file, is found beside the file that names it by confluid
itself (the update below). Measured through the routes, a flow
holding one subgraph, Move to its own file…, then 5 checks and 5 edits with nothing saved:

```
before  the folder during those loads:   ['demo.yaml', 'prep.steps.yaml']
        the same, folder chmod 555:      edit 400 …/prep.steps.yaml:4:7: …/demo.yaml: does not load:
                                         PermissionError: [Errno 13] Permission denied: '…/prep.steps.yaml'
after   the folder during those loads:   ['demo.yaml']
        the same, folder chmod 555:      edit 200
both    the folder afterwards:           ['demo.yaml']        after Save: ['demo.yaml', 'prep.steps.yaml']
```

The lock stays, for what still needs it: a load reads the includes the editor does NOT hold from disk, and a save of
another graph may be writing one of them (the lock bullet above). The rejected alternative is the first cut itself —
writes into the person's folder that only the lock kept from colliding — measured in confluid's own record ("A
caller can hand `load` the texts of the files it holds"). Pins:
`tests/test_app_save.py::TestAHeldTextNeverTouchesTheDisk` — a read-only folder, the folder listed during every
load, inner nodes located in the held file, a nested include beside a held file, a held text over a different file
on disk.

Three consequences, found by the review of that change and settled in the same round:

- **A Save writes all of its YAML files or none.** With loads no longer writing, Move to its own file… into a folder
  that cannot be written is ACCEPTED (it used to fail at the staging write), and the first Save after it wrote the
  graph, then met the steps file: `400 …/parts/prep.steps.yaml cannot be written: Permission denied`, with
  `run.yaml` already saying `steps: {include: parts/prep.steps.yaml}` and a fresh `confluid.load(run.yaml)` raising
  `ConfigFileNotFoundError`. Save As wrote `other/run2.yaml` the same way. `Document._refuse_unwritable` now checks
  every file before the first write (`_unwritable`: an existing file must be writable, a new one needs a folder
  that exists and can be written) and refuses in the words a failed write gives; and the graph's own file is written
  LAST, so a failure no check can foresee (a full disk) still never leaves a graph naming a file that is not there.
  The rejected alternative — refusing Move to its own file… in a folder that cannot be written — would take back
  what this update is for: working in a folder you may only read until you choose to save.
  The positions sidecar is written after the YAML files and is not in the check yet (`TASKS.md`).
- **The graph reaches confluid as its path, with its own text among the `texts=`.** The first cut parsed the
  graph's text itself and handed confluid the parsed data, rewriting each relative include beside the graph so
  confluid would find it. confluid names parsed data `<cwd>/string.yaml`, so an include the rewrite could not
  find — a missing file — was searched for in the editor's working directory. Measured, `graphs/demo.yaml` with
  `steps: {include: prep.steps.yaml}` and no such file, the editor started in `streamstudio/`:

  ```
  before  …/graphs/demo.yaml: does not load: ConfigFileNotFoundError: …/streamstudio/string.yaml includes
          prep.steps.yaml: Not found: prep.steps.yaml (searched: …/streamstudio/prep.steps.yaml,
          …/streamstudio/prep.steps.yaml, …/streamstudio/config/prep.steps.yaml, ~/.config/…, /etc/xdg/…)
          at …/graphs/demo.yaml
  after   …/graphs/demo.yaml: does not load: ConfigFileNotFoundError: …/graphs/demo.yaml includes
          prep.steps.yaml: Not found: prep.steps.yaml (searched: …/graphs/prep.steps.yaml,
          …/streamstudio/prep.steps.yaml, …/streamstudio/config/prep.steps.yaml, ~/.config/…, /etc/xdg/…)
          at …/graphs/demo.yaml:5:18
  ```

  Handing confluid the path makes ONE resolver — confluid's search tiers, the including file's folder first —
  decide every include, the graph's and a steps file's alike; the editor keeps no second copy of that rule. The
  location of the include line is the editor's (`_include_loc`: the entry the message names, in a file the
  editor holds). Every load now passes `texts=`, so the editor needs confluid 0.4.0; a load that passed it only
  when a steps file was held was dropped with the first cut — before 1.0 nothing is kept for an older confluid.
  The cost, measured: a graph opened through a symbolic link names its REAL file in its nodes' locations
  (`real/demo.yaml:3:9`, where the first cut said `link/demo.yaml:3:9`), because confluid names every file it
  loads by its resolved path — as the graph's steps files always were; the messages keep the path the graph was
  opened by, and every edit compares files resolved. For a graph that is a symbolic link to a FILE the choice
  reaches further: confluid reads its includes from the REAL file's folder, so every place the editor reads an
  include of the graph's own text itself — Copy's inlining, Save as template — starts there too
  (`Document._folder`). Measured on the first cut, `served/demo.yaml` → `shared/demo.yaml` with a different
  `prep.steps.yaml` in each folder: the canvas showed `shared/`'s (`mode: L`), Copy and the template took
  `served/`'s (`mode: RGB`), and with none in `served/` both were refused for a graph that loaded clean. One folder
  for all of them is the rule; the link's folder was never the one confluid read.
  The location of a missing include matches the entry by every name confluid gives it — as written, and as its own
  `resolve_config_path` made it (`~` expanded; a folder its search found, by its full path) — because confluid's
  message names what it RESOLVED, not what was written: `include: ~/nope.steps.yaml` reads
  `… includes /home/me/nope.steps.yaml: Not found`, and the first cut, comparing the text as written, pointed at
  the bare graph file.
- **A held file is matched by the path its include resolves to, spelled as written.** On a disk that ignores case
  the staged file used to be found under any spelling; a held one is not: an include respelled
  `PREP.steps.yaml` for a held, unsaved `prep.steps.yaml` is refused (`… includes PREP.steps.yaml: Not found`)
  until Save puts the file on disk. The editor keys an included file by the spelling its include resolves to, so an
  edit of `Prep.steps.yaml` included as `prep.steps.yaml` is what runs and what Save writes. Matching held files by
  their identity on disk would give confluid a second identity for a file, which its own record rules out; the case
  is a documented limit.

Pins: `tests/test_app_save.py::TestASaveTheDiskRefusesWritesNothing`, `::TestAnIncludeSpelledInAnotherCase`,
`tests/test_document.py::TestEveryLoadHandsConfluidTheGraphsPath`, `recordstream/tests/test_flow_document_document.py::TestAMissingIncludedFile`,
`tests/test_document.py::TestAGraphFileThatIsASymbolicLink`, `tests/test_app_clipboard.py::TestAGraphFileThatIsASymbolicLink`.

**Which stream the trace runs (`app._fed_stream`).** The trace runs the in-memory document, and of several streams
with a source it runs the one no other node reads as its `source`: a pipeline may hold a helper stream that only
makes a source indexable for the split or the range the run stream then reads. Measured before the rule: such a graph
was refused whole (`several streams draw records (['indexable', 'runnable.stream'])`). Several streams that are each
an end of the graph are still refused by name — nothing says which one the person means. A graph with no fed stream
runs the record a host supplies. Pin: `tests/test_trace_stream.py`.

## A subgraph is one node outside and a nested model inside, its steps named `prep/grey` (`Model.inside`, 2026-09-29)

**Context.** The engine gained `recordstream.flow.subgraph.Subgraph` — a `flow:` mapping used as one op, written
inline in the step that uses it. Drawn the way every other op was, a subgraph step was ONE opaque node whose `steps`
parameter was a form field, and three things broke, measured:

- a form edit of `steps` replaced the whole block with one flow-style line: 18 → 11 lines, 4 → 3 comments;
- one subgraph step made the whole flow's canvas check answer `[]`: an unbuilt marker switched the check off, so a
  real defect two steps later went unreported;
- renaming an OUTER step `grey` also rewrote an inner `from: grey`, and the saved file failed with
  `flow step 'mask': from: 'mono' does not name an EARLIER step`.

The design decisions (`docs/rewrite.md` §6b) fixed the vocabulary: the result line is `result:`, inner names are
`prep/grey`, and an outer step may not read a value inside.

**Decision.** A `Subgraph` marker — recognised by the engine's class attribute `FLOW_SUBGRAPH` — is one node of
kind `subgraph`: `record` in and out, plus the entry sockets the engine derives, and ONE parameter, `result`. Its
inside is a nested `Model` in `model.inside[<node>]`, derived by the same builder, so every inner node carries its
real `file:line:col` (the steps file's line when the steps are included). Inner names are the engine's, qualified
(`prep/grey`; a Stream member `stream.ops[1]/grey`, which the trace maps to the engine's `ops[1]/grey`), and each
inside gains two boundary nodes, `prep/<in>` and `prep/<out>`, where the record enters and leaves. The deriver
BUILDS a subgraph marker, so the chain check stays on. A step name is scoped to its own steps mapping: the text
patcher follows no `from:` / `merge_from:` / `bind:` into a marker's `steps:`, and a rename stays on its level. An
inner problem is reported once, on its inside and at the top; the engine's refusal of the whole subgraph only when
the inside derived clean.

**Consequences.** Editing `target_max` of `prep/scaled` changes one line and keeps every comment (4 → 4, pinned).
The check stays on: the defect after a subgraph is reported at its node (`:floor: NeedsSpectrogram needs the record
entry 'spectrogram', which nothing before it produces …`). Renaming the outer `grey` changes only its own key line,
and the file runs. The costs: `/` is reserved in step names (the engine refuses it); the patcher tells a subgraph by
its `!class:` tag, so a `_target_:`-spelled Subgraph is not scoped (a documented limit); a subgraph held in another
op's slot (`maybe.op`) is drawn and edited like any other, but the engine does not descend there, so its inside has
no trace rows. Deriving the 25-node Bluetooth pane costs what it did (27.9 ms before, 28.1 ms after, best of 7).
Two more rules follow from the node being the engine's: a name the editor gives a new step matches
`document._STEP_NAME` and is never `include` (the key a steps mapping reads as its include), and the palette, the
Nodes sidebar and Add Node ▸ leave the `Subgraph` class out (`sidebar.SUBGRAPH_CLASS`) — an empty one is refused
(`Subgraph: steps is empty`), and a subgraph is made from steps: Convert selection to subgraph, Insert template ▸,
Insert steps file…. Every refusal of an inner edit starts with its `file:line:col`, and one defect is one message.

**Example.**

```python
doc = Document.open("demo.yaml")                        # the flow of prep (a Subgraph of grey, scaled) and mask
[(n.name, n.kind) for n in doc.model.nodes]             # [('prep', 'subgraph'), ('mask', 'op')]
[(n.name, n.kind) for n in doc.model.inside["prep"].nodes]
# [('prep/<in>', 'boundary'), ('prep/grey', 'op'), ('prep/scaled', 'op'), ('prep/<out>', 'boundary')]
list(doc.model.node("prep").params)                     # ['result']
doc.set_param("prep/scaled", "target_max", 2.0)         # one line of demo.yaml changes; doc.dirty is True
```

**What you may change.** How an inside is laid out and drawn, the boundary nodes' spelling, the separator — only
together with the engine's (`recordstream.flow.steps.SUBGRAPH_SEPARATOR`). What must hold: `steps` is never a form
field; the deriver builds a subgraph marker; a name is scoped to its level; the editor's inner names are the
engine's. Pins: `tests/test_subgraph_model.py`, `tests/test_subgraph_edits.py`, `tests/test_app_subgraph.py`.

## Reuse is a copy, a template or an include — never a YAML anchor or a `!ref:` (2026-09-29)

**Context.** A subgraph may be needed in two places. The YAML already has two ways to say "the same thing twice" —
anchors (`&` / `*` / `<<`) and confluid's `!ref:` — and a third exists for files, `include:`. Each was measured on the
same two-step subgraph (mask mean 0.2855 on a test image):

- **A merge key** (`flow: {<<: *prep, mask: …}`) puts the merged steps FIRST whatever line it is written on
  (`['grey', 'scaled', 'first', 'mask']`); a second `<<: *prep` in one flow silently vanishes
  (`['grey', 'scaled', 'mask']`); and a host step that shares a name with an inner step silently REPLACES it
  (`ConnectedComponents expects a 2-D mask; got shape (120, 160, 3)`, while the canvas check said `[]`).
- **`!ref:`** makes both uses ONE object: after a run the first use's `@output` read `0.7145` — the other use's
  value — instead of its own `0.2855`; `!ref:thr {low_level: 0.2}` written on one use set BOTH uses to 0.2, and the
  same override on a dotted target silently did nothing.
- **`steps: {include: prep.steps.yaml}`** in two uses built two SEPARATE sets of op objects
  (`same inner op objects across uses: False`) and ran right (mask mean `0.2855`).

The user's rule: "if a subgraph is needed twice (either copy it, use templates … or use the include
construction)".

**Decision.** Three ways, each a text operation: **copy** (the clipboard holds the step's own text; a subgraph
whose steps are included is copied with those steps inline — next record); **templates** (a steps file in a
templates folder outside every graph, written at once; Insert template adds a copy, and nothing links back);
**include** (Move to its own file… writes the steps to `<name>.steps.yaml` and `steps: {include: …}` in their place;
Insert steps file… adds another use). Nothing in the editor writes an anchor or a `!ref:` as a reuse spelling.

**Consequences.** A copy and a template are independent: editing one never changes another. An include is shared on
purpose: an edit through one use lands in the steps file and changes every use — tuning one use alone is what a copy
is for. A steps file is a bare steps mapping, so the graph list leaves `*.steps.yaml` out. Copying an included
subgraph used to paste `steps: {include: prep.steps.yaml}`, which bound silently to whatever file of that name sat
beside the target graph (measured: the paste read `mode: RGB` where the original was `L`); it now pastes the steps
inline. Anchors and `!ref:` stay valid in a hand-written file — the editor reads one; it never writes one for reuse.

**Example.**

```yaml
flow:
  prep:
    op: !class:recordstream.flow.subgraph.Subgraph
      steps: {include: prep.steps.yaml}
      result: scaled
  mask:
    op: !class:recordstream.ops.numpy.Threshold {low_level: 0.5}
  prep2:
    op: !class:recordstream.flow.subgraph.Subgraph
      steps: {include: prep.steps.yaml}
    from: mask
outputs: prep2
```

```
POST …/param {node: prep/scaled, param: target_max, value: 0.5}
→ prep/scaled 0.5 and prep2/scaled 0.5 — both located at prep.steps.yaml:4:7
```

**What you may change.** Where templates live (`--templates-dir`), how a copy names itself (`_2`), the template's
first line. What must hold: three ways and no fourth; a template insert and a paste are copies; the editor never
writes an anchor or a `!ref:` for reuse. Pins: `tests/test_app_clipboard.py`, `tests/test_app_templates.py`,
`tests/test_subgraph_model.py::TestUsingOneStepsFileTwice`.

## Copy and paste carry the document's TEXT (`POST …/copy`, `POST …/paste`, 2026-09-29)

**Context.** Phase 3 pasted a node as `add_step(class, params)` with the params read off the model's JSON. JSON has
one number type, so a copied `{gain: 2.0}` pasted as `{gain: 2}`; comments and `$VAR` spellings were lost; and a
subgraph — a whole nested block — cannot be rebuilt from a class and a flat parameter map. The user asked that
copying a subgraph node paste "a full, independent copy of its block".

**Decision.** `POST …/copy {nodes}` answers `{text, kind}`: the copied flow steps' own lines as a steps mapping
(dedented, comments kept), or the copied `ops:` members as a YAML sequence. The page's clipboard holds that text.
`POST …/paste {text, after}` inserts it after `after`, on `after`'s level: a taken name is renamed (`grey` →
`grey_2`) and references among the pasted steps follow; a pasted step that read a step NOT pasted reads the one
before it, so the block lands as a chain; the step that read `after` now reads the last pasted one; ONE undo entry.
A subgraph whose steps are included is copied with those steps inline.

**Consequences.** `2.0`, comments and `$VAR` survive; a copy pastes into another graph, and into a Stream as list
members. The clipboard is filled by the server's answer, so a paste pressed before the copy answered must wait for
it — it does (measured before: `data-saves` stayed 0 and the paste was dropped). A pasted text holding an
`include:` key is refused.

**Example.**

```
POST /api/graphs/chain/copy {nodes: [prep]}
→ {kind: steps, text: "prep:\n  op: !class:recordstream.flow.subgraph.Subgraph\n    steps:\n      grey:\n        op: !class:… {mode: L}   # to one channel\n…"}
POST /api/graphs/chain/paste {text: <that text>, after: prep}
→ pasted: [prep_2]; the nodes are prep, prep_2, mask
```

**What you may change.** The rename rule, how an outside reference is chained. What must hold: the clipboard is
document text, never a page-side model; a paste is one edit and one undo entry. Pins: `tests/test_app_clipboard.py`,
`tests/test_canvas.py::TestCopyPaste`, `tests/test_canvas.py::TestPasteRightAfterCopy`.

## The CLI serves one editor and refuses an option that reaches nothing (`streamstudio.cli`, 2026-10-14)

**Context.** `streamstudio` is a liquifai app with three commands: `run` (the default — bare `streamstudio`), `stop` and
`restart`. It once launched two editors, chosen by an option; a second, older editor was removed before the first
release, and with it that option. What is left is a launcher, and a launcher has a failure a configuration-driven
command does not: it materializes nothing, so liquifai's usual leniency — a key that matches no parameter is carried on
as configuration, and a warning speaks only when something was materialized from it — would make a mistyped option
indistinguishable from one that worked (`--templates-dri /x` would start the editor on the default templates folder and
say nothing). Three faults of the same family were measured while the CLI took its shape: a folder given relative was
handed to the editor as written (`streamstudio graphs` listed `graphs/chain.yaml` while the file browser looked in
`graphs/graphs`; `streamstudio .` opened both dialogs on `/`, where Save As would have written to the filesystem root);
and the busy-port hint suggested `streamstudio --port 8195`, which served the CURRENT directory with the default
templates folder, not the one the person had asked for.

**Decision.** (1) The app is declared with `strict_flags=True`: every command takes PLAIN values, there is no
configuration document for an override to fall through to, so an option that names no parameter of the command is an
error that names it (and the nearest declared parameter, when there is one) before anything starts. (2) The folders are
resolved to absolute paths ONCE, before any work (the graph folder as the command opens it, the templates folder in
`cli.open_folder`) — and before `restart` stops anything, so a folder that is not there is refused naming it while the
running editor is still running. liquifai binds CLI values verbatim as strings, so they are coerced there; every graph
path the editor then answers is absolute, and a path from `GET /api/graphs` can be sent back. (3) `stop` and `restart`
default to the running editor and find a server by what it answers ("The standalone editor is served by portail");
the way out of a start keeps the person's unsaved work ("Unsaved work is kept in a hidden file of the served folder").

Rejected: a lenient mode that warns (the warning is the thing a launcher cannot raise, having materialized nothing);
argparse's spellings (liquifai's `strict_flags` gives the same refusal with its own boolean and list spellings).

**Consequences.** Measured 2026-10-14, each output beside the command that produced it:

```
$ streamstudio graphs --templates-dri x
Error: streamstudio: unknown option 'templates_dri' — it names no parameter of
the 'run' command and no key in the configuration. Did you mean 'templates_dir'?
Declared parameters: graph_dir, port, templates_dir.                              (exit 1, nothing served)

$ streamstudio graphs --port 18197                     (a program already listens on 18197)
Port 18197 is already in use — StreamStudio may already be running there.

    Open it:  http://127.0.0.1:18197

If that is a different program, run StreamStudio elsewhere:  streamstudio /abs/graphs --port 18198

$ streamstudio restart grpahs --port 18198
Graph directory not found: /abs/grpahs                                            (nothing was stopped)
```

The cost: a start script that spells an option the command does not declare fails at once — which is the point.

**Example.**

```python
from streamstudio import cli

sorted(cli.app._commands)        # ['restart', 'run', 'stop']  — liquifai's registry of the three commands
cli.EDITOR_PORT                  # 8190                        — the port all three default to
```

**What you may change.** The port, the option spellings, the wording of the editor's own lines. What must hold: an
option no command declares is refused, never ignored; the folders are resolved once, before any work, and `restart`
checks its folder before it stops anything. Pins: `tests/test_cli_editor.py::TestTheCommands`,
`::TestServingTheCanvas`, `::TestStopAndRestart`.

**Update 2026-11-25 — four commands, and `open` takes a graph's file.** With portail serving the editor ("The
standalone editor is served by portail") the commands are `open` (the default), `stop`, `restart` and `list`; `open`
and `restart` are the editor's own because they carry `--templates-dir`, which rides `Folder.options` into a
background start and a restart. `open` also takes a graph's FILE (an existing `*.yaml`): its folder is served — the
workspace stays a folder, portail is handed nothing else — and one line names the page opened on that graph
(`?graph=<stem>`), printed by `cli.create_app` for a server this process runs, else by `open_` from the running
server's port (`cli._NAMED_GRAPH`). The browser opens on that graph (user request 2026-11-25): the `Folder` carries
portail's optional `page`, and `--browser`, left out, is `always` for a file and `never` for a folder — decided in the
command's body, so the signature's default is blank and an explicit value wins. `restart` opens none. The editor
has no wait-and-open thread of its own: opening the browser is portail's. Command
bodies coerce their string values themselves, and a default that depends on the home directory is computed in the
body (`app.default_templates_dir()`), never in the signature. The start's line about kept unsaved work is printed
by `cli.create_app`, and after a `--background` start it is asked of the new server. Pins:
`tests/test_cli_editor.py::TestServingTheCanvas::test_a_graph_file_serves_its_folder_and_names_the_graphs_address`,
`::TestWhatTheCliSaysAboutItself`.

## Unsaved work is kept in a hidden file of the served folder when the editor stops, and the PAGE asks what to do with it (`Studio.stash`, `GET /api/workspace`, 2026-09-29)

**Context.** Explicit Save (above) made the editor hold edits in memory until Save. `streamstudio stop` and
`restart` stop the editor with SIGTERM, and measured at the start of this round SIGTERM ended it at once (exit
-15): every unsaved edit was gone, without a word. The user: *"streamstudio stop or restart should save the file to
a tmp workspace file (hidden), when opening that same workspace streamstudio should ask to start from the tmp file
or the original"*. That leaves four questions: where the work is kept, when it is written, who asks, and what may
never be lost.

**Decision.**

- **Where: one hidden JSON file in the folder the editor was started on**, `.streamstudio-workspace.json`, holding
  every graph with unsaved work, graphs opened from other folders included. Three
  alternatives were rejected:
  - *writing the unsaved text into the graph files* (an autosave) undoes Explicit Save: a stop would write what
    nobody chose to save, and "Open the saved files" would have nothing left to open;
  - *a file beside each graph* (`demo.yaml.unsaved`): work from other folders would land where the next start
    does not look, and the graph list and the file browser would need a second hidden kind;
  - *a folder under the home directory*: the work would be cut off from the folder it belongs to, and nobody looking
    at the folder would see that something waits. In the served folder, "the same workspace" is the same folder.

  JSON, not YAML: it is editor state (texts, what each file held when read, positions), not a confluid document,
  and nothing should ever load it as a graph.
- **When: only as the process stops, and only when something is unsaved.** The CLI turns SIGTERM into the Ctrl+C
  way out and writes in a `finally`. There is no periodic autosave: it was not asked for, and a timer writing into a
  folder under version control makes files nobody asked for.
- **Who asks: the page, not the terminal.** The editor often starts where nobody watches the terminal (in the
  background, from a `restart` another tool ran), and a terminal prompt would block the start until answered. The
  CLI prints one line; the page asks before it opens any graph, because opening one reads the file on disk and the
  next edit would fork from the saved text. The answers are routes of `Studio`, so an agent's tool can answer the
  same question.
- **What is never lost.** A file nobody answered yet is merged into, never overwritten: a second stop (two editor
  processes on one folder, a restart before anyone answered) keeps the earlier graphs, and one file kept twice is two
  entries. A file the editor cannot read is moved aside, never deleted. Restore opens a kept version BESIDE a graph
  that holds other unsaved changes (`demo~2`). The write goes through a temporary file of its own, renamed over the
  real one under a `flock` on the folder, so two stops at once, or a stop cut short, leave a whole file. A browser
  tab of an earlier editor cannot write into the new one: each editor has a session, and a request from another
  session is refused with `409` before anything changes.

**Consequences.** Measured:

```
before:  streamstudio stop  →  the editor ends at once (exit -15); no file; the unsaved edit is gone
after:   $ streamstudio stop --port 8196
         Stopped StreamStudio on port 8196 (pid 57474). Its unsaved work (demo.yaml) is kept in …/graphs/.streamstudio-workspace.json — the next start asks what to do.
         $ streamstudio …/graphs --port 8196
         Unsaved work from the last session (29 Sep 20:06): demo.yaml — the page asks whether to restore it.
```

- Two editor processes on one folder, stopped at once: before, work was lost in 4 of 4 trials and one file was not JSON;
  after, both editors' graphs were kept in 4 of 4.
- A tab left open across a restart: before, its next edit went to the new editor's document, read from disk, and
  the kept value (0.8) was gone for good; after, the edit is refused (`409`, nothing changed) and the tab asks the
  question, whose Restore brings 0.8 back.
- A graph file of the kept work that cannot be read (`chmod 000`, or not UTF-8): before, every start died with a
  `PermissionError`; after, the start comes up and the dialog's row names the file and the reason
  (`…/other/away.yaml cannot be read: Permission denied`).

The costs: the file lives in the person's folder, so a repository holding editor graphs must ignore
`.streamstudio-workspace*.json`. The undo history is not kept. `stop` asks the editor first and waits up to 5 s,
so a listener that never answers HTTP stops up to 5 s later. A `kill -9` and a crash
keep nothing. **Update, 2026-09-30:** SIGHUP — the terminal window the editor runs in closed — takes the same way out
as SIGTERM (the user's pick); measured before, it ended the editor at once (exit -1) with no file written, and a first
version kept the work but exited 120 because the final flush to the vanished terminal failed.

**Example.**

```
POST /api/graphs/demo/param {node: stream.ops[2], param: low_level, value: 0.8}   → dirty: true
(the editor stops: stop / restart / Ctrl+C / terminal closed)                            → .streamstudio-workspace.json; demo.yaml unchanged
GET  /api/workspace          → {folder, session, recovery: {saved_at, error: null, aside: null,
                                  graphs: [{name: demo, disk: unchanged, changed_on_disk: false, …}]}}
POST /api/workspace/recovery/restore   → [{name: demo, dirty: true, restored: true}, …]
POST /api/workspace/recovery/restore   → 404 no unsaved work of an earlier session in …/graphs
```

**What you may change.** The file's inner layout, the wording of the lines and the dialog, how rows are named.
Adding a periodic autosave is a new decision to put to the user (it writes files unasked). What must hold: a stop never writes a graph file; the recovery file is written only when something is
unsaved and removed only by an answer; an unanswered or unreadable file is never overwritten or deleted; no graph
opens before the question is answered; a stop never claims work was kept without reading the file back. Pins:
`tests/test_recovery.py`, `tests/test_recovery_process.py`, `tests/test_cli_editor.py::TestWhatStopSays`,
`tests/test_canvas.py::TestUnsavedWorkOfTheLastSession`, `tests/test_canvas.py::TestATabLeftOpenAcrossARestart`.

## An op-list member is named by its place, so an edit re-keys the members after it (`Document._shift_members`, the `shifts` answer, 2026-09-29)

**Context.** A `flow:` step has a key; a member of a `Stream`'s `ops:` (a `Pipeline`'s `transforms:`) has only its
place, so the canvas names it `stream.ops[2]` — the engine's name. Adding or removing a member (the user's answer
"yes", 2026-09-29) changes the place of every member after it. The sidecar keeps positions and groups by name, the
page keeps card sizes and its level by name, and the undo history brings names back. Measured before the re-key was
complete: a member added between two others was drawn on the sidecar's place of the member it pushed down (both at
`(200, 0)`), the undo of a removal brought the member back outside its group, and Ctrl+Z inside a subgraph member
showed another subgraph under the same breadcrumb.

**Decision.** Names stay positional — no ids are written into the YAML (the document-is-the-truth record). Every
add, remove, undo and redo re-keys the positions and group entries of the LATER members in the same operation;
the sidecar's positions are merged under the ones the editor holds first, so a missing name means "lay it out
afresh", never "use what the sidecar kept for that name". `POST …/undo` and `…/redo` answer the renames they made,
`shifts: [{list, first, by}]`, and the page moves its own per-name state through them instead of guessing.
Which slots are op lists is derived (`document.OP_LISTS`, from `_NAMED_SLOTS`), never typed. Members are added and
removed only through `POST …/steps` and `…/steps/remove`, written in the list's own style (block or flow). A comment
on its own line directly above a member belongs to that member: it moves and goes with it
(`Document._member_start`).

**Consequences.** A later member keeps its place and group across an insert (`stream.ops[3]` → `stream.ops[4]`),
and an undo moves the names back. The cost is one more field in two answers and one rule every per-name map must
follow: a new per-name map on the page must be re-keyed through `shifts`, or it drifts after an undo.

**Example.**

```
POST …/steps/remove {nodes: [stream.ops[2], stream.ops[4]]}   → both lines gone, one undo entry
POST …/undo  → changed: true, shifts: [{list: stream.ops, first: 2, by: 1}, {list: stream.ops, first: 4, by: 1}]
```

**What you may change.** How the page applies `shifts`, the layout of a fresh member. What must hold: member names
are the engine's positional names; every edit that moves a member re-keys what is kept by name in the same
operation; undo and redo say how they renamed. Pins: `tests/test_op_lists.py::TestPositionsFollowTheMembers`,
`tests/test_op_lists.py::TestTheRoutes`, `tests/test_canvas.py::TestAnUndoInsideASubgraphMember`.

## A host mounts the editor through three methods, and the editor follows it (`app.EditorHost`, `editor_blueprint(host=…)`, 2026-10-01)

**Context.** A consuming workspace shows the editor in a panel of its own page, mounted in its own Flask app (no
second process, no second tab). Three things it needs could not be expressed by mounting the blueprint over a
folder: its graphs sit in a STATE folder it moves on its first save (and copies on a save-as), so a folder fixed at
registration would list and save into a folder that no longer exists; its panes are graphs WITHOUT a source — the
record is whatever the person has selected in the workspace's page, with the window and band it shows filled into
the chain's ops — so the run refused them ("a host supplies the record (mount the editor in one) or wire a source")
with nothing behind the sentence; and it re-runs its panes when a graph file changes, which with an explicit Save
means "when a Save wrote one". A bespoke route per consumer would spell the same three needs differently each time.

**Decision.** The mounting app passes a HOST — a `typing.Protocol` of three methods and a `name`, no base class:
`folder() -> Path` (asked at each request), `record(graph, path) -> HostRecord` (a Run of a graph that has no
source of its own) and `saved(paths)` (after every Save that wrote a document file); `name` is what the page calls
the host, and `GET /api/workspace` answering `host: {name}` is how the page knows it is mounted. `editor_blueprint` takes a
folder OR a host, never both. The folder is a property of the `Studio` that asks the host and, when the answer
changed, rebases every registry entry and every held document under the old folder — the document's texts, its
saved baseline and its undo history re-keyed, nothing read or written (`Document.moved`). A host's record runs
through the texts the editor holds on recordstream's tracer, with the host's `fills` set on the top-level ops that
hold every attribute of a group — the same rule a consuming workspace applies to its own chains — so pause, step and
rerun work as for a graph's own record, and the run says what it filled. `Document.save` answers the files it wrote
so `saved` gets exactly those; a host failing on the news never turns a written file into a refused Save.

Rejected — the two larger alternatives first:

- **A second editor in the consuming workspace** (an editor of its own, with a copy of each document in a format of its
  own, or a form, run and save grown over the same YAML). Two editors over one document is two answers to "what does
  this graph run": the measurement that started this phase was exactly that — an edit saved in the canvas editor
  (`fft_size` 1024 → 2048) was not what the pane ran (it read the JSON copy the other editor wrote, its cache keyed on
  that file's time) and was thrown away at the next start when the copy check rebuilt the YAML from the JSON. A second
  editor also brings back what the rewrite removes: a second process, a JSON copy and a converter between them. One
  editor mounted where the person works keeps one document, one save and one undo history.
- **An iframe-only bridge** (the page asks the host's PAGE for the record and the folder through `postMessage`, and
  tells it of a Save the same way; no server-side host). The record a pane runs is a server-side object — a capture's
  samples as a numpy array, the regions drawn on it — so every Run would serialise it into the browser and back into the
  server it came from; the folder a Save writes into would be whatever a page last said, while the host moves that
  folder on the server; and a Save made through the routes by a tool (phase 5's agent tools) or a second tab would go
  unheard. The page does speak to its host page through its messages ("The page in a host's panel" below), but
  only for what a page decides — which graph and tab to show, and that a Save happened, so the host's own page can
  re-draw; what runs and where files go is the server's, through these three methods.

And three narrower ones: re-opening the documents of a moved folder (loses the undo history of exactly the graphs the
person was editing); reading a record from the host over HTTP (the host is in-process — a route would add a second
protocol for one function call); a fill table keyed by class (a closed list that drifts — attributes are what the ops
declare, and "every attribute of the group" keeps a window from half-applying to an op with only a `start_s`).

**Consequences.** A standalone editor is unchanged (no host: the old refusal, word for word). The host's `folder()`
is called on every request, so it must be cheap. Fills reach the graph's own level only — an op inside a subgraph
step keeps its own values (a documented limit). The stop of a host is the host's: it calls
`studio_of(app).stash()`, the same method the CLI calls, so the recovery file and the page's restore question are
one mechanism for both.

**Example.**

```python
class Host:
    name = "the workspace"
    def folder(self): return workspace.state_dir()
    def record(self, graph, path):
        return HostRecord({"input": capture, "regions": regions}, fills=({"start_s": 0.001, "stop_s": 0.003},))
    def saved(self, paths): workspace.rerun_panes_reading(paths)

app.register_blueprint(editor_blueprint(host=Host()), url_prefix="/studio")
# POST /studio/api/graphs/view_psd/trace {}  ->  record: null,
#      host: {label: "…", filled: {"stream.ops[0]": {start_s: 0.001, stop_s: 0.003}}}, statuses: {… "ok"}
```

**Update 2026-10-01 (the review of the mount).** Five things a host met, each measured, and the rule each became:

- **One spelling for a path.** `record()` got `<folder>/view_x.yaml` as the host spelled its folder, `saved()` the
  resolved `/private/…/view_x.yaml` — not under `folder()` for a macOS temporary folder, so a host matching the two
  missed every save. Every path the host is handed is now spelled under `folder()` as `folder()` spells it
  (`Studio._spelled`; resolved only for a file outside the folder). Rejected: resolving everything (the host would
  have to resolve its own folder before every comparison — the trap it fell into).
- **New… is a write.** It writes its starter at once, so the host hears it through `saved()` like a Save (a host
  finding its panes through `saved` never heard of a new one).
- **The host writes files too.** A conversion, an edit of its own source graph: the editor kept the first text it
  read for the process's life. A document holding NOTHING unsaved is now read again when its file changed on disk
  (`Studio.document`); a document holding unsaved work keeps it, and its Save refuses as before. Rejected: a host
  call "I wrote this file" (a contract for the host to forget; the disk is the truth either way).
- **A move rewrites includes out of the folder.** Insert steps file… writes an include relative to the graph's
  folder; after the host moved that folder the include named nothing, and Save wrote a graph that did not load. A
  move now rewrites the held texts' relative includes the way Save As does (`document.follow_includes`): read
  lexically from the old folder (gone by then), a target inside moved with it, one outside stayed. The graph is then
  unsaved — the file on disk still names the old way — and Save writes the corrected one.
- **Every failure of the host is words.** A `record()` raising anything but `ValueError`, or answering no
  `HostRecord`, reached the page as werkzeug's HTML 500 (a `KeyError` as a 404 `'rec_0042'`); a `folder()` raising
  broke every request the same way. Both are now the request's 400 naming the host and the error. A graph whose own
  source yields NOTHING (a source the host fills when IT runs the graph — the files graph) says so instead of
  `the source yields only 0 records`: the editor runs the source as the document spells it.

**Update 2026-10-05 — a fourth method, `shipped()`.** A host may ship graphs from outside its folder (a package's
templates); the editor lists and opens them while the folder holds no file of their name, and writes the copy only on
the first Save of a change to the graph itself. The record "A graph's settings live in a file of their own" has why.
A shipped graph's relative `include:` entries are rebased from the shipped file's folder to the host's
(`rebase_includes` in `Document.open_shipped`), so a shipped graph including a file shipped beside it loads there and
its saved copy keeps reaching it — never a second include search path. Measured before 2026-10-27: such a graph
opened with no node, and every `app:` entry was refused. The shipped file is never written; Revert reads it again.
Pin: `tests/test_graph_settings.py::TestAShippedGraphThatIncludesAFileShippedBesideIt`.

**Update 2026-10-14 — mounting costs an import and nothing else.** `import streamstudio.app` takes about 0.2 s and
loads no torch (measured: 0.20–0.22 s in three fresh processes, `import streamstudio.cli` 0.10 s); the package root
answers `__version__` and the HuggingFace lookups the pickers call, registers nothing, and never changes the host's
environment (no `NO_COLOR`, no colour setting). A host that mounts the editor pays for it only when it serves one. Pins:
`tests/test_lazy_package.py`,
`tests/test_logflow_colorize_default.py::test_a_host_mounting_the_editor_keeps_its_environment_and_its_colors`.

**Update 2026-11-25 — what a host CALLS is the editor's too.** The four methods are what the editor asks the host.
The other direction — what a host calls on the editor — had no home: each host wrote it again. Measured across two
hosts: both registered the two blueprints under a prefix and both built the panel's link by hand, each with its own
arguments; one kept the unsaved work on its stop through a helper of its own, and the second imported that helper
from the first — a host depending on another host for a call of the editor's; one dropped a graph it had replaced by
reaching into `Studio._documents`; and both set several settings with a loop of `set_param` followed by `save`. The
loops differed from the editor's own gesture in two ways that showed on screen: neither was one undo, and a save
refused as changed on disk left the edit HELD, so the host's stop kept it and the next start offered to restore a
change the person never saw land.

So `streamstudio.app` holds the calls, and a host makes them and nothing lower:

| call | what it replaces in a host |
|---|---|
| `mount_editor(app, host, prefix="/studio")` | registering `editor_blueprint` and `page_blueprint` by hand; answers the `Studio` |
| `editor_link(graph, tab, only, prefix)` | a link built by hand; always relative, an unknown `tab` or `only` is a `ValueError` naming the known ones |
| `keep_unsaved_edits(app)` | `studio_of(app).stash()` behind a check that an editor is mounted; no editor answers `[]` |
| `Studio.forget(name)` | deleting from `Studio._documents`; answers whether unsaved edits went with it |
| `Studio.settings(name)`, `set_settings(name, values)`, `reset_settings(name)` | the `set_param` loop plus `save` |

`set_settings` is one turn of the editor (`Studio.lock` held across read, change and save), takes the settings by
their keys, and a refused save undoes the change before it answers — the rule the page's own `?only=settings` change
follows (`POST …/param {save: "settings"}`), now one implementation for the page and the hosts. An unknown key is a
`ValueError` before anything changes.

Rejected: a base class a host inherits (`EditorHost` is a Protocol so a host imports nothing to conform; a base class
would turn four answers into a framework); a refusal from `forget` while the graph holds unsaved edits (the host
calls it AFTER it replaced the file — refusing then leaves the editor showing a graph that is gone; the answer says
what was lost and the host words it); keeping the helpers in the first host and importing them from there (the
editor would depend on a package that depends on it). Pins: `tests/test_host.py::TestMountEditor`, `::TestEditorLink`,
`::TestKeepUnsavedEdits`, `::TestForget`, `tests/test_graph_settings.py::TestAHostSetsSeveralSettings`.

**What you may change.** What a host adds beyond the four methods, how a run labels the record, the fill rule's
reach (into subgraphs, once the tracer exposes their ops). What must hold: the editor never caches the host's folder
across requests; a moved folder keeps the held documents' edits and history; a host's record runs the held texts,
never the files; `saved` hears only of document files actually written, every path spelled one way; a clean
document never shows an older text than its file. Pins: `tests/test_host.py`.

## The page in a host's panel speaks through its link and three messages (`?embed=1`, `frontend/src/host.ts`, `link.ts`, 2026-10-01)

**Context.** A consuming workspace shows the page in a panel of its own page (an `<iframe>`), not in a second tab. Its
buttons must open a graph on a given tab ("graph", "settings"); before it closes the panel it must know whether the
person holds unsaved edits; and the moment a Save writes a graph its own panes must re-run. Measured before: the
page always opened on the text tab (no link could ask for the settings), a `?graph=` naming a graph the folder did
not hold opened the FIRST graph without a word, and a switch by setting the iframe's `src` reloads a page that may
hold unsaved work — the browser then asks "Leave site?".

**Decision.** The link says what to show — `?graph=`, `?level=`, `?tab=text|settings|run`, and `?embed=1` for the
panel (chrome removed, every function kept) — and follows what the page shows, so a reload opens the same view. A
graph the list does not hold opens NOTHING: the canvas names it and the graphs there are. Three `postMessage`
messages, same origin only, between the page and its OWN parent window: the page posts `state` (the graph shown,
dirty, every unsaved graph, the tab) on every change and `saved` (graph, path) after a Save; it takes one command,
`open` (graph, tab, level). Run on a graph without a source of its own sends no record number and the server asks
the host (the server decides; the page's `hasOwnSource` only words the panel).

Rejected: switching graphs by setting the iframe's `src` (the "Leave site?" question over unsaved work, and the
page's own state — the run, the undo of the layout — lost); a JavaScript API the host calls into the iframe (couples
the host to the bundle's internals, and a cross-origin mount could not call it); telling the host of a Save only
through `postMessage` (a Save made by a tool through the routes would go unheard — the server's `EditorHost.saved`
is the authoritative one; the message is for the host's PAGE).

**Consequences.** A host needs no code of the editor's: an iframe, a listener and one `postMessage` call. The
messages are a contract with the hosts that read them — a field renamed here is a host broken there. A message from
any window other than the parent, or another origin, is ignored.

**Example.**

```js
// the host's page
studio.src = "/studio/?graph=view_bte&tab=settings&embed=1";            // first open
addEventListener("message", (e) => e.data?.type === "saved" && rerunPanes(e.data.path));
studio.contentWindow.postMessage({target: "streamstudio", type: "open", graph: "view_fft", tab: "run"}, location.origin);
// the page posts: {source: "streamstudio", type: "state", graph: "view_fft", dirty: false, unsaved: [], tab: "run",
//                  asking: false}
```

**Update 2026-11-10: `state` says when the page is ASKING.** No graph opens before the recovery question is answered
("Unsaved work is kept in a hidden file"), and a host covering its panel until the graph it asked for shows (a veil
reading `loading <graph>…`) could not tell that wait from a slow load: measured, a host's veil covered the question for good
and the person saw nothing else. `state` now carries `asking` — true while the recovery dialog or its discard question
is up (`recovery.waitsForAnswer`) — and a host uncovers the panel while it is. Rejected: a host uncovering whenever
the page shows no graph (a normal first load would flash an empty editor for the seconds the catalogue takes), and a
message of its own (`state` is already what a host follows, posted on every change).

**Update 2026-10-28: `hints` and `style`.** Two more messages a host may send. `{graph, hints: {param: line}}` shows
each line under the setting of that name (`[data-field-hint]`): never written, the last one sent standing.
`{font_size_px?, font_family?}` sets the settings form's font (`--host-font-size` / `--host-font-family` on
`.app.settings-only .settings`), so a host's panel reads at the host's size. An `open` of the graph already shown
presents it again when its TEXT or its MODEL changed: a host that saved a setting through the editor leaves the text
as it was, and only the model shows the change. Pins: `frontend/src/__tests__/host.test.ts`,
`tests/test_canvas.py::TestTheSettingsOnlyPage::test_the_host_sets_the_font_and_a_line_under_a_setting`,
`::TestTheHostHearsAndFollows::test_a_setting_the_host_saved_through_the_editor_is_shown_when_the_host_opens_it`.

**Update 2026-10-01 (the review of the panel).** An `open` arrives while the person is doing something in the panel,
with no click inside it — measured before: a value typed into `gain` and not left was committed into the NEXT graph's
`gain` (the card is the same React component, and its draft survived), and Set source… stayed up over the next graph
and wrote its source THERE (every Stream names its stream `stream`). The rule is that a gesture belongs to the graph
it began on: an `open` first blurs the focused field (its commit goes out through `graphRef` to the graph shown),
then closes Set source… with the palette and the context menu; an answer arriving for a graph no longer shown only
marks the list (`accept`); a node's widgets are keyed by the graph. An `open` of the graph already shown reads it
again (the host may have rewritten it), and every `open` (and New…) asks the editor's folder afresh — the page used to
read it once, so after a move New… named one folder and wrote into another. The panel opens a graph's top level
fitted: at zoom 1 from the top-left a 900x700 panel showed 1 of the Bluetooth pane's 30 cards. Rejected: queueing the
host's `open` until the person is done (the host's page has moved on — its pane, its selection; the panel must follow
it), and refusing it while a dialog is up (the host cannot see the panel's dialogs).

**Update 2026-10-02 (a page that is not the editor).** When there is no editor to serve — the page is not built,
Node was missing at the server's start, or the start's build failed — `/` answers a short page that says which and
what to do. In a host's panel that page used to say nothing to its parent, and a host that covers its panel until
the editor's first `state` (so a graph is never shown under another's name) covered it for good — measured: the
panel read `loading sink…` over `The editor's page is not built and Node is not installed — run the workspace's setup`.
That page now posts a fourth message, `{source: "streamstudio", type: "unavailable"}`, under the same rules (`?embed`
only, its parent, same origin): no editor will answer here, so the host uncovers the page and, to show another graph,
loads the frame again rather than posting `open`. Rejected: posting `state` from it (the host would then post `open`
to a page that cannot take it, and the next button would hang the same way), and having the host read the frame's
document to guess whether it is the editor (couples the host to the bundle's markup).

**What you may change.** The panel's styling, what `state` adds (a new field is harmless to a host that ignores it),
further commands. What must hold: the same-origin and own-parent checks; an `open` never reloads the page; an unknown
graph is said, never replaced by another; the server, not the page, decides whose record a Run runs; nothing begun on
one graph lands in another. Pins:
`tests/test_canvas.py::TestTheHostHearsAndFollows::test_the_hosts_panel_hears_state_and_saved_and_opens_a_graph_by_command`,
`::TestMountedInAHost`, `::TestTheHostsOpenKeepsEachEditInItsGraph`, `::TestTheEmbeddedPanelOpensFitted`,
`frontend/src/__tests__/host.test.ts`, `link.test.ts`.

## A short class name is looked up one entry point at a time, and the page asks for the catalogue on first need (`recordstream.flow.classes`, `frontend/src/catalogue.ts`, 2026-10-02)

**Context.** A document may name a class by its registry key (`!class:AnnotationUpdateSink`), and a key resolves only
once the module defining it has been imported. On a miss the editor imported EVERY `confluid.configurables` entry
point (`confluid.load_configurables`) — 127 of them on the development machine, torch, transformers and every
training and detection backend among them. Measured 2026-10-02, the editor mounted in a host app over a sink graph
naming one class from a signal domain's sinks module: the first `GET /studio/api/graphs` took 13.9 s on a cold disk cache, 6.0 s
on a warm one, all of it that import. Second, the page asked `GET api/palette` as it opened — the whole catalogue,
which runs the same full import in another request thread. The two contend for the import locks: with only the
lookup narrowed, the first graph list still took 7.2 s in one run of two while the catalogue was being built beside
it (1.2 s alone). A page opened to look at a graph or change a value paid for both.

**Decision.** Two halves, because either alone leaves the wait.

1. **Server.** A short-name miss imports the entry points ONE AT A TIME and stops at the first after which the name
   resolves (`recordstream.flow.classes._import_until`). Entry points of a package that is already imported go first — their
   dependencies are loaded, and the key usually lives there — then the rest in their listed order. An entry point
   whose module is already imported is loaded all the same: that costs nothing, and it WAITS when another thread is
   still running the module's body — Python lists a module in `sys.modules` before its body runs, and the catalogue
   imports every entry point in its own request thread. A failing one is skipped with the warning line
   `confluid.load_configurables` writes for it. Each entry point is imported at most once per process: the walk
   takes it off one shared list, so a later miss starts where the last stopped, and a name nothing defines ends with
   all of them imported once and costs nothing afterwards. The walk holds a lock, and a request that waited for it
   looks the name up again before walking on: the walk it waited for may have registered the name and taken its entry
   point off the list.
2. **Page.** The catalogue is asked for when something that lists it is first shown — the Nodes sidebar (also when
   the page starts with it open), Add Node ▸, the palette, Set source… — once per page; each shows "loading the
   catalogue…" until it arrives. A failed answer is a toast and the next need asks again. `data-palette-ready` still
   means "the catalogue has arrived".

Rejected: a background thread that warms the catalogue at server start (the same import-lock contention, moved to
the first seconds of every session, and paid by a host that never opens the editor — a helper PROCESS started when the
page opens has neither cost: "The catalogue is built by a helper process", 2026-10-05); a persisted name → module index
(a second source of truth that goes stale when a package is installed — not decided, see below); keeping the page's
fetch at open and only narrowing the server's lookup (measured: 7.2 s for the graph list while the catalogue builds
beside it).

**Consequences.** Measured the same day, warm cache, a fresh host process each run: the first graph list 6.0 s →
1.1–1.3 s (the lookup imports 15 of the 127 entry points and stops at the sink's); the first graph read after it
0.002 s either way; the catalogue costs its 6.5–8.4 s only when a list of it is opened. **What it does not fix:** an
editor started on its own, whose graphs name a class in a package nothing has imported yet. Over the 21 shipped
annotation panes the first graph list stays at 6.1 s (5.7 s before): `WindowSignal`'s package is not imported yet,
so nothing ranks its entry points first, and the walk loads 85 entry points — every backend listed before them —
until the signal domain's detection package, the 116th listed, registers it. **A short name two installed classes share** resolves to
the first one the walk imports, because the other is not imported yet: before, every entry point was imported first,
so the name was ambiguous and resolved to nothing. With every package installed 18 short names are shared (measured
2026-10-02, e.g. `FourierOp` in a signal domain's `fourier` and `fourier_torch` modules); no shipped graph spells one.
Measured on `FourierOp` in a fresh process:

```
first lookup:          <class 'domain.fourier.fourier.FourierOp'>
after the catalogue:   None                     (the graph: cannot resolve the class 'FourierOp')
a run (strict):        AmbiguousClassError 'FourierOp' is registered by 2 classes, so a bare lookup cannot choose …
```

Walking on through the rest of the defining package (`domain.*`) would settle the 14 shared within one package
(4 are shared between two packages) and costs the sink lookup 0.12 s on a warm disk, 9.5 s on a cold one (the
torchsig backend); not done — the shared name is a documented limit, and its dotted path is the spelling that works
everywhere.
**Two lookups at once**, both measured before the fix with module bodies held half-way by events: a lookup beside the
catalogue's import of the defining module skipped it as imported and answered "cannot resolve" (`walk answered:
None`, the class registered a moment later), and a request that waited for another's walk answered "cannot resolve"
when nothing was left to walk, or imported an entry point nobody needed when something was. A test that counts what
a document load imports must reset `_pending_entry_points` (and serve its own entry points), since a walk earlier in
the process has already consumed part of the list.

**Example.**

```
# a host app, its sink graph spelling !class:AnnotationUpdateSink, first GET /studio/api/graphs
before:  confluid.load_configurables()          127 entry points imported      6.0 s
after:   recordstream.flow.classes._import_until("AnnotationUpdateSink")
           domain-lte, recordstream-ops-predict, …, domain-sinks  ->  found after 15     1.1 s

# the page
before:  page open  ->  GET api/graphs, GET api/types, GET api/workspace, GET api/palette
after:   page open  ->  GET api/graphs, GET api/types, GET api/workspace
         N (Nodes sidebar)  ->  GET api/palette   (once; the sidebar, Add Node ▸, the palette and Set source… share it)
```

**What you may change.** The order of the walk (a better guess of which entry point defines a key — a persisted
index, say — is the open question for the standalone case), and which surfaces count as a need. What must hold: a
miss never imports an entry point twice in one process; an already-imported module's body never runs again; a lookup
never answers "not found" for a name another request's import is about to register; the page
asks for the catalogue at most once while an answer is on its way or has arrived, and never while it opens. Pins:
recordstream's `tests/test_short_name_lookup.py`, `tests/test_canvas.py::TestTheCatalogueIsAskedForOnFirstNeed`,
`frontend/src/__tests__/catalogue.test.ts`.

### Amended 2026-11-10: within each tier, a module named with the name's words goes first (`_shared_words`)

**Context.** User report from a host: opening one graph's settings panel took long. The host's workspace type ships 48
graphs, and the first `GET api/graphs` derives them all. Three keys (`ExportMask`, `MeasureRecordLevels`,
`GeneratedSignals`) live in one sub-package of a top-level package the host had imported, and that package lists
eight other heavy packages' entry points before them: in listed order deriving the 48 graphs took 15.2 s and imported
8 600 modules.

**Decision.** The two tiers stay (an imported package's entry points, then the rest); within each, the entry points
whose module's own name shares the most words with the key go first — the key split at its capitals, the module's last
component at `_`, each word compared by its stem (`generated` and `generate`, `levels` and `level`) — then the listed
order. A hint only: a module named otherwise is still reached in its turn, and nothing is imported that the listed
order would not reach.

**Consequences.** The 48 graphs derive in 1.5 s, importing 140 modules, to the same nodes and problems as before (every
graph compared). A key two entry points define still resolves to the first the walk imports, which may now be the one
whose module carries the key's words. Pin: recordstream's `tests/test_short_name_lookup.py::test_a_module_named_with_the_names_words_is_tried_first_within_its_tier`.

## The canvas page builds itself at a server's start when its source changed (`streamstudio.page.ensure_page_built`, 2026-10-02)

**Context.** The page is TypeScript/React in `frontend/` (committed), built by `npm run build` into `frontend/dist`
(gitignored, never in the wheel — the 2026-09-28 record above). Nothing rebuilt it but a person: after a `git pull`
that changed the page, every start on that machine served the page built BEFORE the pull — its routes and its page
out of step — and a machine that had never built it served the placeholder `The canvas page is not built. Build it
once — cd streamstudio/frontend && npm install && npm run build — and reload`. A host app that mounts the editor showed
the same stale page in its panel. And `page_blueprint` decided ONCE, when it was made, whether a page existed, so a
page built while the server ran was never served. A packaged editor sidesteps all of this by shipping its page
prebuilt inside a Python package; a source checkout
cannot — the page in it is whatever the last build left.

**Decision.** A server's START builds the page when what the build reads changed since the last build.

1. ONE public function, `ensure_page_built()` (`streamstudio/page.py`, re-exported by `streamstudio.app`), called by
   the editor's CLI after a taken port is refused and before its app is made (the port is asked again after it), and
   by a host app before it announces its server anywhere and before its app is made. Never at app or blueprint
   creation: tests make apps by the hundred.
2. The source fingerprint is a SHA-256 over every input's relative path and bytes — `src/` and `public/` minus the
   page's tests and hidden files, plus `index.html`, `package.json`, `package-lock.json`, `vite.config.*`,
   `tsconfig*.json` and the two `.env` files a clone carries that `vite build` loads in production mode (`.env`,
   `.env.production`) — and the STAMP is
   `dist/.built-from`, written after a successful build. vite empties `dist` as a build starts, so an interrupted
   build, or one run by hand, leaves no stamp, and the next start builds. (Since 2026-10-04 the stamp is
   `streamstudio/canvas/.built-from`, committed, and a build by hand writes it too — the record below.)
3. `npm ci` runs first only when `node_modules/.package-lock.json` — npm's own record of its last install — is
   missing or older than `package-lock.json`. By time: npm keeps no fingerprint of the lock it installed from.
4. Nothing about it stops a start: without Node, or when npm fails or outlives its time limit (300 s for `npm ci`,
   120 s for the build; npm runs in a session of its own and its whole process group is stopped), the start prints
   why, and the page at `/` — decided per request now — says the same instead of serving an out-of-date page. A page
   with NO stamp and no Node to rebuild it is served as it is (it may well be current). Ctrl+C during the check stops
   npm and ends the start in one line.
5. An answer that did not make the page current is kept per page folder with the fingerprint it was given for: a
   second check in the same process repeats neither npm nor its lines, and a server process the start launches takes
   it over from its environment (`page_check_environment()`) instead of running npm where nobody sees the output.
6. Only a build takes an exclusive `flock` on the page folder (macOS and Linux), so two starts from one checkout build
   once; the second says it waits.

Rejected: **committing `dist`** (every page change becomes a second, generated diff that merges badly, and a commit
that forgets it ships a page out of step with its routes — the very drift this removes; *reversed 2026-10-04* with a
test that catches the forgotten commit and a binary merge rule — "The built page is committed inside the package"
below); **building in the workspace's setup
command** (setup runs once per machine, not after each pull, so the stale page after a pull stays); **building by hand**
(what existed — the measured stale page and placeholder); **building at app creation** (a test suite makes hundreds of
apps and must never run npm); **deciding whether the PAGE is current by modification times instead of contents** (a
branch switched away and back changes every time and nothing in the page). The install decision (item 3) does use
times, because the only record of what npm installed is npm's own file; its cost is one extra `npm ci` when a lock is
rewritten with the same bytes and the page needs a build anyway.

**Consequences.** Measured on a copy of the page folder, the real npm: a start after one source file changed prints
two lines and serves 2.0 s later; an unchanged start prints nothing and the check costs 2.1 ms (56 inputs, 570 KB); a
start without Node prints one line and starts at once; two starts at once from the same folder build once — the
second printed `another start is building the editor's page — waiting for it` and served at the same moment as the
first. The first install of the page's libraries takes about a minute and is said before it starts. A page built by
hand had no stamp, so the next start built it once more (2 s) — since 2026-10-04 `npm run build` writes it. Each start that FAILED to build tries again; the
failure's last 20 lines are printed and shown, and `/` keeps saying so until the next start (a page built by hand
meanwhile is not served — the page tells the person to start the server again). A host that registers its server
before checking would make a server still building look gone to anything that prunes unanswered servers — so the
check comes first. Two starts on ONE port released together by the lock still race between the second port probe and
the bind, exactly as two plain starts always did. Where `fcntl` does not exist (Windows) there is no lock between two
starts.

**Example.**

```python
import os, subprocess
from streamstudio.app import ensure_page_built, editor_blueprint, page_blueprint, page_check_environment

def serve(app, host):                       # a host app's start
    ensure_page_built()                     # silent when the page is current — before the server is announced
    app.register_blueprint(editor_blueprint(host=host), url_prefix="/studio")
    app.register_blueprint(page_blueprint(), url_prefix="/studio")
    app.run(port=8195)

def serve_in_background(argv):              # the start checks in the terminal; the child takes its answer over
    ensure_page_built()
    subprocess.Popen(argv, env={**os.environ, **page_check_environment()}, stdout=subprocess.DEVNULL)
```

```
# after a pull that changed frontend/src/toast.ts
streamstudio: the editor's page changed since its last build — building it
streamstudio: built the editor's page in 2.0 s
# the next start: nothing
# the same change, no Node on PATH: the server starts, and GET / answers
The editor's page is out of date and Node is not installed — run the workspace's setup, then start this server again.
```

**What you may change.** The list of inputs (as long as it covers everything the build reads — a missed input is a
stale page that looks current), the stamp's name and place inside `dist`, the time limits, the wording, how many of
npm's lines are shown. What must hold: only a START checks, never the making of an app; a current page costs no
process, no lock and prints nothing; a start never fails because of the page (Ctrl+C is the person ending it); the
page at `/` never shows a page the start knows is out of date; two starts never build in one folder at once; a folder
without page source is never checked; an answer is never repeated in the process that gave it. Pins:
`tests/test_page_build.py`.

## The built page is committed inside the package (`streamstudio/canvas`, user decision B, 2026-10-04)

**Context.** The page built into `frontend/dist`, gitignored and outside `package-data` (the two records above). So
the page existed only where someone had built it: an install from GitHub — `uv pip install --no-deps
git+https://github.com/Gearlux/streamstudio.git@main`, which is how a consuming app's CI installs the editor — carries
no `frontend/` and no build, `ensure_page_built()` answered `no-source`, and `GET /` served the placeholder `The canvas
page is not built. Build it once — cd streamstudio/frontend && npm install && npm run build …`. Measured 2026-10-04 in
a consuming app's CI mirror (streamstudio installed non-editable from today's `main`): `web_dist()` → `None`, and the
app's ten tests that drive the real editor in its panel SKIPPED (`30 passed, 10 skipped`). A checkout without Node
served the "not built and Node is not installed" page. The build is small — `index.html` (0.4 KB), one js bundle
(511 KB), one css (45 KB); the 1.95 MB source map was the bulk.

**Decision.** B — commit the built page, inside the package.

1. vite writes to `streamstudio/canvas` (`outDir: "../streamstudio/canvas"`, `emptyOutDir: true`; `page.OUT_DIR` says
   the same, `page.built_folder()` derives the folder from the page's source folder). The name collides with
   nothing: not `page` (the module `streamstudio/page.py`), not `static` (Flask serves a `static` folder beside
   `app.py` at `/static/`), not `dist`/`build` (the repository's `.gitignore` drops every folder of those names —
   they are Python's build output).
2. The build record `.built-from` — the fingerprint of the source, `page.fingerprint` — is committed with the build.
   A checkout whose committed page matches its source is `current`: it starts silently and needs no Node. A checkout
   whose page source changed rebuilds at its start as before (Node needed — that is the person editing the page). An
   install with no page source serves the page its package carries; the placeholder is left only for a package with
   no build at all.
3. `package-data` carries `canvas/index.html`, `canvas/.built-from`, `canvas/assets/*.js`, `canvas/assets/*.css`.
   No source map is built (`sourcemap: false`): a committed `.js` would end in `//# sourceMappingURL=…map` for a map
   no install carries, and every page change would add ~2 MB to the history. `npm run dev` still serves the sources
   with maps. A map made by hand is gitignored (`/streamstudio/canvas/**/*.map`) and matches no package-data pattern.
4. THE GUARD, `tests/test_committed_page.py::test_the_committed_editor_page_was_built_from_its_current_source`,
   compares the committed record with `page.fingerprint(page.FRONTEND)` and fails, naming the one build command and
   the folder to commit. It needs no Node, so it runs in CI. It calls the ONE fingerprint; so does the hand build,
   whose `npm run build` is `python3 ../streamstudio/page.py begin && npm run build:page && python3
   ../streamstudio/page.py` (`begin_build()` and `record_build()` — `page.py` imports the standard library only, so a
   `python3` (3.8 or later) command runs it; measured under macOS's `/usr/bin/python3` 3.9.6). A second
   implementation (a vite plugin hashing in JavaScript) was rejected: two hashes drift, and the guard would compare
   one with the other.
   - **`begin` takes the fingerprint BEFORE vite reads a file** (into `node_modules/.cache/streamstudio-page-source`,
     which git ignores and vite's emptying of the built folder does not reach); the last step writes THAT value as the
     record and refuses (`SourceChanged`, exit 1, no record) when the source no longer has it. A record taken after
     the build vouched for a line saved during its ~3 s: measured, a line appended at `rendering chunks` was in the
     source and in the record, not in the bundle (`grep` 1 / 0), the guard passed and every start answered `current`.
     A start already fingerprints before it builds (`_build`), so only the hand build needed the note. Run alone
     (without `begin`) the last step records the source as it is now.
   - **A start runs `npm run build:page`, never `build`** (`page._STEPS`): `build:page` is `tsc --noEmit && vite
     build`, with no `python3` in it, and the start writes its own record. Measured: with `build` ending in
     `python3 …`, a machine with Node on `PATH` and no `python3` command built the page and was told `npm run build
     exited with code 127` (`sh: python3: command not found`), and `/` served the failure page. python.org's Windows
     installer provides `python` and `py` only, and `page.py` supports Windows. The hand build is the developer's, and
     it needs a `python3`.
5. The fingerprint is the same on every machine for the same source: relative POSIX paths and bytes, never mtimes or
   absolute paths — and EVERY input is a file a clone carries: `.env.local`, `.env.production.local` and any `*.local`
   under `src/` or `public/` are `frontend/.gitignore`'s own pattern and are never inputs (`page._read_by_the_build`;
   `tests/test_committed_page.py` fails when one input is git-ignored or when a skipped name is not). Measured with
   a `VITE_DEBUG_PANEL=1` `.env.local` on the developer's machine: the record moved, the guard passed there, a fresh
   clone (without the file) FAILED the guard, and the same clone with no Node was refused the page (`no-node`) though
   nothing of it had changed. The page reads no `import.meta.env` (`grep` finds none), so such a file changes nothing
   the browser runs; if the page ever reads one, the value must come from the committed `.env` / `.env.production`. Bytes means line endings count, so `frontend/.gitattributes` (`* text=auto eol=lf`) checks the
   source out with LF everywhere — a Windows checkout with `core.autocrlf` would otherwise find the page out of date.
6. `.gitattributes` marks `streamstudio/canvas/**` `binary linguist-generated=true`: no diff of minified bundles, no
   line-ending conversion, and a merge of two page changes is a conflict, resolved by building again.

Rejected, each measured or counted against the same consuming CI:
- **A — build only in the release workflow** (Node on the release runner, the page in the wheel): helps nobody until
  a release, and a consuming app's CI installs from GitHub `main`, so its ten editor tests keep skipping.
- **C — build at install** (a setuptools build step running npm): every install, a consumer's CI included, needs
  Node and the npm registry, and is about a minute slower (`npm ci`'s first install takes about a minute).
- **D — keep the honest placeholder**: every install from GitHub stays without an editor.

**Consequences.** Measured 2026-10-04:
- in a copy of the tree (`git ls-files -co`) with no Node on `PATH`, `streamstudio <graphs> --port 8194` printed
  nothing about the page and `GET /` served the committed `index.html` byte for byte — before, the same start printed
  `streamstudio: the editor's page is not built and Node is not installed — run the workspace's setup` and served that line;
- in the consuming app's CI mirror (streamstudio installed non-editable, `--no-deps`, from a copy), `web_dist()` named
  `…/site-packages/streamstudio/canvas`, `page.FRONTEND` did not exist, and the editor tests went from `30 passed, 10
  skipped` to `40 passed`;
- in a scratch copy, one changed line in `frontend/src/canvas/Palette.tsx` failed the guard with its message; a start
  with Node printed `the editor's page changed since its last build — building it` / `built the editor's page in
  5.5 s`, the guard passed, and `git status` listed `.built-from`, `index.html` and the two bundle names — what a page
  change commits;
- review round, same day, real npm in a scratch copy: with only node, npm and `/bin` on `PATH` a start's rebuild
  printed `the editor's page changed since its last build — building it` / `built the editor's page in 10.0 s` (before:
  `npm run build exited with code 127`); a line saved during `npm run build` ended it with `streamstudio: the editor's
  page's source changed since its build began — build again (npm run build)`, left no record, the guard failed, and the
  next start printed `the editor's page has no record of the source it was built from — building it` and the bundle
  held the line; with an ignored `.env.local` the guard passed on the developer's machine AND in a fresh clone, and the
  clone without Node answered `current`.
Every page change now carries a second, generated change (the bundles, ~0.5 MB), which is the price; the guard turns
the forgotten one into a red CI run instead of a page out of step with its routes.

**Example.**

```python
from streamstudio import page
from streamstudio.app import web_dist

page.built_folder()                     # <repo>/streamstudio/canvas — in an install: <site-packages>/streamstudio/canvas
web_dist()                              # the same folder: every install serves the page
page.ensure_page_built().state          # "current" in a checkout whose committed page matches its source; no Node needed
assert page._built_from(page.built_folder()) == page.fingerprint(page.FRONTEND)   # the guard
```

```
$ cd frontend && npm run build          # by hand: note the source, vite into streamstudio/canvas, then the record
…
✓ built in 3.9s
streamstudio: recorded the source of the editor's page in …/streamstudio/canvas/.built-from
```

**What you may change.** The folder's name (with `OUT_DIR`, vite's `outDir`, `package-data`, `.gitignore`,
`.gitattributes` and the release smoke test together), the guard's wording, the attributes. What must hold: the
committed build matches its committed source (the guard, in CI); ONE fingerprint, in `page.py`, over files a clone
carries; the hand build notes it before vite and records it after; a start rebuilds with `build:page` and so needs no
`python3`; no source map in git or a wheel; every install serves the page without Node; a checkout rebuilds only when
its page source changed. Pins:
`tests/test_committed_page.py`, `tests/test_page_build.py::TestAnInstallWithoutPageSource`, `::TestABuildByHand`,
`::TestWhatTheBuildReads`, `tests/test_packaging.py::test_the_wheel_built_from_a_checkout_serves_the_page`,
`::test_every_file_of_the_built_page_is_shipped_and_no_source_map`.

## A drawn wire is saved in the document's own spelling, and a nested producer moves out to a top-level key (`Document.add_wire`, `POST /api/graphs/<name>/wires`, 2026-10-04)

**Context.** Until now a wire drawn on the canvas was never written (the record above): the user wiring a host
workspace's seeded source graph — `stream.source.class_names → contract.classes` — got a dashed edge and a toast
saying the editor "cannot write" `classes: !ref:stream.source`, and the graph stayed undeliverable. Two things stood in
the way. A wire is not ONE spelling: into a root's output slot it is a `delivered:` entry, into a card's slot a
`!ref:`, and into a record entry of the root (the root reads `input`, the source writes `image`) it is a plain key.
And a `!ref:` names a TOP-LEVEL key only — confluid refuses `!ref:stream.source`, attribute references having been
removed — while the seed writes its source INSIDE the Stream's slot.

**Decision.** The server spells every wire, in the document's own words, as one text patch held until Save:
`delivered: {<slot>: !ref:<P>}` into a root's output slot (adding `delivered:` when there is none),
`<slot>: !ref:<P>` into any other card's single slot (`YamlText.set_marker_edit`), and `delivered: {<entry>: <key>}`
from a record-entry output — a source's `produces`, an op's — into a root's record entry. `P` is the producer's
top-level key; a producer written inside another card's slot is MOVED OUT first (`YamlText.hoist_edits`): its text
whole becomes a top-level key named after the slot, inserted above the key that held it, and the slot reads `!ref:P`.
The name must be one no card takes as a constructor parameter: confluid hands a top-level key to every same-named
parameter, so a top-level `source` reached a second, source-less Stream and overrode the `source` a Stream ABOVE it
spelled (measured 2026-10-04, last spec wins) — `Document._free_key` takes `source_2` then. The page sends only the two
ends and draws the answer; it never draws an edge of its own. Every edit re-derives and must draw exactly the wire
drawn (`_drawn`), so a spelling that would draw another wire — a bare `!ref:` is drawn from P's FIRST fitting output —
is refused, never written. Removing is the same patch backwards; the one problem a removal may gain is the required
input it leaves open (`_commit(allow=…)`). Everything with no spelling yet is refused in one plain line
(`document.WIRE_*`): a Stream's record wires ARE its `ops:` order, and a flow's wires are its steps' `from:` / `bind:`
/ gates.

**Consequences.** A wire drawn on the seeded source graph is saved, reopens drawn, and the file passes the host's
`GraphContract.check()`. A card can change its NAME when it is wired (`stream.source` → `source`): the move is a rename
in the history — its sidecar position and groups follow, those of the cards under it too, a laid-out card keeps the
place it was drawn at (`Document._pin`), and one undo puts it back in the slot. A root card grows one input per record
entry and a source card one output per entry it declares, read off the BUILT source, since a source may answer
`produces` from its settings (an op's the same: `ReadImage` follows its `output`); the root card draws no parameter
rows. A `!ref:` written into a one-line card needs a space before `}` (`{thing: !ref:source }`)
— PyYAML reads `!ref:source}` as one tag.

**Example.**

```yaml
# drawn: stream.source.class_names → contract.classes, source.image → contract.input
source: !class:recordstream.sources.huggingface.HuggingFaceSource {path: ylecun/mnist}   # moved out of the slot
stream: !class:recordstream.core.stream.Stream
  source: !ref:source
  ops: []
contract: !class:recordstream.ops.contract.GraphContract
  outputs: {"stream": "Stream", "classes": "List[str]"}
  records: {"input": "Image", "target": "Label"}
  delivered:
    stream: !ref:stream
    classes: !ref:source
    input: image
```

```python
document.add_wire("stream.source", "class_names", "contract", "classes")   # → "source" (the card's name now)
document.add_wire("stream.ops[0]", "record", "stream.ops[1]", "record")
# ValueError: This wire would change the order of the steps — the editor can't save that yet.
```

**What you may change.** The refusal wording, where a moved-out key is inserted, the suffix rule of a taken name. What
must hold: the server spells a wire, never the page; a patch, never a re-dump; a `!ref:` only to a top-level key; a
moved-out name no card takes as a parameter; a wire edit draws exactly the wire asked for or writes nothing. Spelling
the wires still refused — a Stream's `ops:` order, a flow's `from:` / `bind:` — is a new route each, decided with the
user (`TASKS.md`). Pins: `tests/test_wires.py`, `tests/test_app.py::TestWires`, `frontend/src/__tests__/wires.test.ts`,
`tests/test_canvas.py::TestWiringTheSourceGraph`.

**Update, 2026-10-05 — the moved-out card is named after its CLASS (`Document._moved_key`).** Named after the slot,
every source moved out of a Stream was `source`, `source_2` …: the key said where the card had sat, not what it is,
and the user's saved graph read `source: !ref:source`. A moved-out card now takes its class name in snake case
(`document._snake`, the rule generated step names already used): `HuggingFaceSource` → `hugging_face_source`,
`FilesSource` → `files_source`, `HTTPSource` → `http_source`, then `_2`, `_3` … while it is taken. TAKEN now counts
the parameters of EVERY card, the slot's owner included — it was exempt, but a key named like the owner's slot flows
back into that slot through confluid once the person removes the wire (measured 2026-10-05: a top-level `source:`
card was handed to a second, source-less Stream — `second (no source written) got: FilesSource ['a.png']`). The
user's saved graph now reads `hugging_face_source: !class:…HuggingFaceSource {path: ylecun/mnist}`, `source:
!ref:hugging_face_source`, `classes: !ref:hugging_face_source`. Pins:
`recordstream/tests/test_flow_document_wires.py::TestTheMovedOutCardIsNamedAfterItsClass`, `tests/test_wires.py::TestTheUsersSourceGraph`.

```python
document.add_wire("stream.source", "class_names", "contract", "classes")   # → "hugging_face_source"
# a class named like a parameter of any card — Source, in a Stream's `source` slot — takes a suffix:
document.add_wire("stream.source", "stream", "holder", "thing")             # → "source_2"
```

## The catalogue is built by a helper process, and a class's settings are asked when it is selected (`streamstudio.catalogue`, `GET api/palette/<class>`, 2026-10-05)

**Context.** The catalogue — every class the page can list — was built inside the editor's process on the first
`GET api/palette`: import every `confluid.configurables` entry point, then describe every class with its settings.
Measured 2026-10-05 with every backend installed: 21 s at load 23 — 12 s of imports (`raidar.ultralytics` 5.7 s, which
is torch and torchmetrics, the latter importing `transformers` on its own; `deltaid.tensorflow_segmenter` 2.2 s;
`deltaid.unet.flax_unet` 1.1 s), 6 s building each class's settings (`to_pydantic` and pydantic's JSON schema), the
rest describing kinds and sockets — and an 11.6 MB answer, 94 % of it settings. After it the editor held 1.17 GB.
Importing those backends lazily was measured and rejected: ultralytics itself imports in 0.07 s — the cost is torch
and torchmetrics, which every torch package pays — and the TensorFlow and Flax classes inherit from their framework's
own base classes, so they cannot be declared without it; at most 3 s for a refactor across two projects. Building the
catalogue earlier, in a thread of the editor, was rejected on 2026-10-02 (the record above): it contends with the
page's own requests for the import locks.

**Decision.** Two halves.

1. **A helper process builds it** (`python -P -m streamstudio.catalogue`). It imports every entry point and answers
   twice on its stdout, one JSON line each: first the LIST — every class without its settings (`palette.listed`,
   `describe(settings=False)`) — then every class's full spec. It points its file descriptor 1 at stderr before
   importing anything, so what an imported package prints reaches the editor's log, never an answer; `-P` keeps the
   working directory from shadowing an installed package. Serving the editor's page (`page_blueprint`'s `/`) starts
   it; a catalogue request starts it if nothing has. ONE helper per process (`catalogue.CATALOGUE`), the one piece of
   module-level state the editor keeps: the catalogue describes the installed packages, the same for every app the
   process mounts (the palette's own cache was always per process). `?refresh=1` runs a new helper, which — a fresh
   interpreter — also sees packages edited since. A helper that stops before answering is a `503` naming its exit
   code, and the next request runs a new one. The editor adds the classes only ITS registry holds (a host's or a
   test's, no entry point naming them), described in its process.
2. **A class's settings are asked when it is selected** — picked in Set source…, its card shown in the Nodes sidebar
   (`GET api/palette/<class>`, the page's `api.settingsOf`, once per class for the page's life). The answer comes from
   the helper's second line, or at once from the editor's own process when the class's module is already imported
   there (no import, no wait). The list and the full spec must agree on a class's kind, sockets and problem, but the
   list does not build settings — and building them is where a class whose constructor annotations do not resolve
   fails (torch's `DataLoader`). So the list makes confluid's own cheap check (`inspect.signature`,
   `get_type_hints`) and, only when it fails, calls `to_pydantic` for confluid's own words (`palette._check_settings`):
   1.8 s for 825 classes against 6.5 s for building every model (load ~70).

Rejected: settings described in the editor on selection, whatever is imported (measured on a first pick in a fresh
editor: `YOLO26Model` 10.8 s, `TensorFlowSegmenter` 9.3 s at load 112 — each first pick of a torch or TensorFlow
class would load that framework into the editor); the full catalogue persisted on disk between runs (instant when
nothing changed, 21 s again after any edit to a package that declares classes, and a second copy to keep true); one
helper per editor app (a test session making many apps would run one each).

**Consequences.** Measured 2026-10-05, one fresh editor process per line, over the six shipped pane graphs:

```
                                               before (in the editor)     after (helper process)
editor opened, Set source… at once — the list  55.1 s, 11.7 MB  (load 128)  31.0 s, 0.60 MB  (load 120)
a picked class's settings                      in the list                FilesSource 31.0 s (with the list),
                                                                          YOLO26Model 44.2 s (the second answer)
the list asked once the helper answered        —                          3 ms
the editor's memory afterwards                 1.17 GB                    0.13 GB
the first graph list (load ~104, two runs)     4.3 s, 4.4 s               4.1 s, 4.1 s with the helper running
```

Every editor that serves its page runs the helper once — about 20 s of one core at load 23 — even when nobody opens
the catalogue. A short class name two packages share (`FourierOp`, the record above) is no longer refused by name once
the catalogue has been opened: the editor never imports every package now, so a card draws the first the lookup
imports, as before the catalogue, while a run still refuses the name.

**Example.**

```
GET /studio/                                   -> the page; the helper starts
GET /studio/api/palette                        -> [{"class_path": "recordstream.sources.files.FilesSource",
                                                    "kind": "source", "inputs": [...], "outputs": [...], ...}, ...]
                                                  (no "params_schema", no "params_defs")
GET /studio/api/palette/recordstream.sources.files.FilesSource
                                               -> {"class_path": ..., "params_schema": {"files": {...}, "root": {...},
                                                    "pattern": {...}, ...}, "params_defs": {}, ...}
```

```python
from streamstudio.catalogue import Catalogue

catalogue = Catalogue()          # stores only; the helper runs on the first start() or entries()
catalogue.start()                # what serving the page does
entries = catalogue.entries()    # waits for the helper's first answer
spec = catalogue.spec("recordstream.ops.numpy.Threshold")   # at once: recordstream is imported here
catalogue.stop()
```

**What you may change.** When the helper starts (another trigger than the page — a host that opens the editor with
the catalogue in view, say), how the answers travel (two lines on stdout today), and which surfaces count as
selecting a class. What must hold: the editor's process never imports every entry point for the catalogue; the list
carries no settings; a list entry and its full spec agree on kind, sockets and problem; a helper never outlives its
editor; one helper at a time per process. Pins: `tests/test_catalogue.py`,
`tests/test_app.py::TestPaletteAndForm::test_the_palette_lists_at_least_recordstreams_own_classes`,
`frontend/src/__tests__/catalogue.test.ts`.

## A graph's settings live in a file of their own, joined to the graph by confluid's `include:` rule (`recordstream.flow.settings`, `EditorHost.shipped`, 2026-10-05)

**Context.** A host copies every graph it offers into its own folder before the editor opens it — measured on a signal
workspace (2026-10-05): opening the type copied 19 graphs into its `templates/`, the first draw of one pane copied
that pane's graph, and changing one threshold in a pane's settings tab saved the whole 457-line graph. From then on
the workspace runs its frozen copy, and a fix shipped later in the package never reaches it. Most of those changes are
VALUES the graph's `app:` block already names as its settings; very few change the graph itself. The user's design:
a graph and its settings are two files, a graph is copied only when its structure is edited, and the settings a
person made stay in force on the edited copy.

**Decision.**

- **The settings file** sits beside the graph (`view_bte.yaml` → `view_bte.settings.yaml`) and holds one line per
  setting. The editor writes there every value of a field the `app:` block names (`Document.set_param` →
  `settings.set_setting`), and nothing else; every other edit goes to the graph as before.
- **One document, by the rule confluid already has.** The two are loaded as the HELD document
  `include: [<graph>, <settings>]` (`settings.composed`, passed with `texts=`, never written): a key below an include
  wins over it, so a setting wins over what the graph spells, and every location names the real file. Rejected: a
  `configure()` call on the built objects (it cannot address a flow step by name), a settings block inside the
  workspace file (it travels with no graph), and any new confluid spelling or precedence (root ruling "A configuration
  utility, not a compiler").
- **A setting names its node by NAME** — the user's choice — `flow.<step>.op.<param>` for a flow step,
  `<key>.<param>` for a top-level object, so two nodes of one class are set apart; a node with no name (an `ops:` list
  member) falls back to `<Class>.<param>` only while the class is that node's alone. Measured: a nested
  `flow: {first: {op: …}}` block is merged by confluid by MOVING the step to the end of the flow
  (`from: 'first' does not name an EARLIER step`), and a dotted index into a list is refused
  (`a dotted write cannot index a list`) — so neither is a spelling. A parameter ONE node of the drawing alone has
  may be written bare (`floor_db: -60.0`, 2026-10-14): that is confluid's own broadcast spelling, and measured on two
  review graphs it built the one step with the value, whether the graph owns its flow or includes it — so the check
  lets it through where it is exact (`Declared.bare`) and refuses it where two nodes share the parameter, naming the
  full keys (`Declared.ambiguous`). Nothing is added to confluid.
- **A line that is none of the graph's settings is refused where it is written.** Confluid by itself warns and ignores
  an unknown key: measured, a misspelt `line_dbb` loaded with a warning and the pane ran the graph's own value. The
  editor's check and `settings.load_graph` (what a host runs) refuse it at its `file:line:col`.
- **The model applies the settings itself.** A class line reaches its node only at confluid's `settled` stage, after
  the `document` stage the model is derived at — measured, the canvas showed `-90.0` while a run used `-60.0` — so the
  derivation sets each resolved setting on its node (`document._apply_settings`).
- **A host may SHIP a graph** (`EditorHost.shipped()`): listed and opened from the shipped file while the folder holds
  none (`Document.open_shipped` holds the shipped text as unchanged), so a settings change writes only the settings
  file and the first Save of a change to the graph writes the folder's copy.
- **A graph may offer its settings only** (`app: {graph: settings-only}`): every other change is refused first
  (`@_structural`), so a host can show a graph's settings without offering its canvas.

**Consequences.** A host that ships its graphs keeps only what a person changed: settings files, and the graphs whose
structure was edited; a package update reaches every graph not copied, the settings staying on top. A setting naming a
parameter the package later renamed is a located refusal, never a silent fallback. The settings file is a second
text of every document (undo, the recovery file, a folder move and Save As carry it). Removing or renaming a node a
setting names is refused while the setting is there — the line would name nothing.

**Example.**

```python
from recordstream.flow.settings import load_graph

# view_pane.settings.yaml (in the host's folder):   flow.second.op.level: 0.9
built = load_graph(package / "pane_view.yaml", folder / "view_pane.settings.yaml")
built["flow"]["second"]["op"].level        # 0.9 — the graph spells nothing, the class default is 0.5
```

**What you may change.** How a value is spelled on its line, which edits re-key a setting instead of refusing (a
rename could follow its node), and a gesture that drops a setting back to the graph's value. What must hold: a setting
never goes into the graph; the composition stays confluid's `include:` rule; a key that is none of the graph's
settings is refused, never ignored; a shipped file is never written. Pins: `tests/test_graph_settings.py`,
`tests/test_canvas.py::TestTheSettingsOnlyPage`.

**The form, the sheet and the reset.** Four rules of the settings beside the file's own:

- **The form.** `requires` (`document.GATE_PARAM`) is never a field, but stays in the model: the gate wire and
  `layout.card_height` read it. A problem of the `app:` block (`GET …/app`) is never added to `Document.check()`; a
  problem of the SETTINGS FILE is — it stops a host loading the graph. The page narrows the form to the `app:`
  fields until *all parameters* is ticked; a graph without an `app:` block shows none and says so. Pins:
  `tests/test_app_form.py`, `frontend/src/__tests__/settings.test.ts`.
- **The sheet.** `?only=settings` renders the settings form and nothing else — no bar, canvas, Nodes sidebar, tabs
  or *all parameters* box; dialogs and toasts stay — and saves each change at once, the settings file ALONE
  (`Document.save_settings`): a change of the graph itself held in another view stays held (two user picks,
  2026-10-05). The update of 2026-11-21 in "A settings file the editor holds nothing unsaved of follows the disk"
  made the change and its save one request.
- **The reset.** `Document.reset_settings()` (2026-11-19) empties the settings file as ONE edit, undone like any, and
  answers whether it held anything. A Save of a settings text holding nothing REMOVES the file (`Document._write`):
  no file is "no setting changed" on disk, for a host reading the folder too. The page offers no button of its own; a
  host calls it under `Studio.lock`. Pins: `tests/test_graph_settings.py::TestResettingTheSettings`,
  `::TestAShippedGraph::test_a_reset_removes_the_folders_settings_file_and_tells_the_host`.
- **Save As** takes the held settings along (`<new>.settings.yaml`, refused when one is there unasked); the old
  settings file stays.

**Update 2026-12-04 — the settings file's rules are recordstream's.** The module that read the file (the key
spellings, the refusals, `load_graph`) and the YAML text patcher moved to recordstream (`recordstream.flow.settings`,
`recordstream.flow.yamltext`), so a program runs a graph with its settings without the editor. `load_graph` no longer
derives the editor's model to learn the graph's nodes: recordstream lists them itself (`setting_nodes`). The editor
keeps its own list (`document._setting_nodes`, read off the model it draws) and pins the two equal
(`tests/test_graph_settings.py::test_the_cards_the_editor_draws_are_the_nodes_the_settings_are_read_by`). The
short-class-name lookup moved with it (`recordstream.flow.classes`), one list of pending entry points per process.

## What a host hands a rooted graph is one HOST card, and where the host puts it is a derived dashed wire (`_Builder.root_host`, `_Builder.host_wires`, 2026-10-05)

**Context.** A host workspace has two graphs that deliver records: a SOURCE graph and a FILES graph — the files a
person drops. The user asked for the files graph to work like the source graph (approved from a picture, 2026-10-05):
a `FilesSource` card the host fills, a Stream reading each file as an image, a root that delivers the stream, reads
`input` from `image` and MAY deliver a class list (recordstream's `GraphContract.optional`). Until then the root drew
the contract's `inputs` as its OWN outputs: the files graph's root showed a `files · List[str]` output that nothing in
the document wires and nothing could be wired from, while the host's real rule — it fills a list-valued `files` on an
object in the delivered stream's source chain, BY SHAPE — showed nowhere. A pane's root carried `input · Signal` the
same way, and the wires its steps read left the root, a card that is otherwise only wired INTO.

**Decision.** The host's side of a rooted graph is ONE card, the synthetic `<host>` a graph without a root already had
(kind `host`): one output per slot the contract's `inputs` declare — an item-typed slot (`input · Signal`) is an ENTRY
of the record the host hands in, which a step reads by name; any other (`files · List[str]`) is an object — and the root
has no outputs. Where the host PUTS an input is drawn as a wire of its own kind, `host`, mirroring the host's rule: for
each host output naming a constructor PARAMETER of exactly one card of the delivered stream's source chain (the stream
the root delivers, the card in its `source` slot, that card's own `source`, …), a wire from the host card into that
parameter; none or several such cards, no wire. The wire is DERIVED from the document's shape and spelled by no text,
so it is never saved and its removal is refused in one line (`document.WIRE_FROM_THE_HOST`). The card is never a node
of the document: no parameters, Rename and Delete refused (`document.HOST_NOT_A_NODE`), never written. The page titles
it after the host it is mounted in (`from <host>`, `from the host` standalone; `host.hostCardTitle`) and draws the
`host` wire dashed (`.wire-host`); a Delete on it is sent to the server like any wire, whose refusal is the toast — the
page decides nothing.
Rename and Delete of the card itself are greyed on the page while it is all that is selected, and Delete of a
mixed selection leaves it (`CommandState.hostSelected`, `levels.withoutHost`); the server's refusal stays the rule.

**Consequences.** Every rooted graph that declares `inputs` gains the card — the signal domain's panes too: the
Bluetooth pane is 31 nodes, its 59 wires unchanged (no step reads `input` or `regions` by name). The chain check still
starts from the declared inputs (`_Derivation.provided`), and `_contract_problems` reads the declaration from the root's
parameters, not from the root's sockets. A root with no `inputs` draws no card, so an entry nothing produces stays the
chain check's refusal, never a host that supplies anything. An `optional` slot is an input without the required mark
after the record entries, wired and removed like an output, never a problem while unwired. An `optional_records` entry
(recordstream 0a5d82f: a record may lack it) is a record-entry input without the required mark, between the record
entries and the `optional` slots, its doc `OPTIONAL_RECORD_ENTRY`; wired `delivered: {<entry>: <key>}` like a record
entry. Measured 2026-12-03: before, `psd_slice_view.yaml` drew `psd` only and `psd_declared` had no socket.

**Example.**

```yaml
file_source: !class:recordstream.sources.files.FilesSource {}
stream: !class:recordstream.core.stream.Stream
  source: !ref:file_source
  ops:
    - !class:recordstream.ops.image.ReadImage {field: file, output: image}
contract: !class:recordstream.ops.contract.GraphContract
  name: classification files
  inputs: {files: "List[str]"}
  outputs: {stream: Stream}
  optional: {classes: "List[str]"}
  records: {input: Image}
  delivered:
    stream: !ref:stream
    input: image
```

```python
model = Document.open(path).model
[(w.kind, w.source, w.source_socket, w.target, w.target_socket) for w in model.wires]
# [('list', 'stream.ops[0]', 'op', 'stream', 'ops[0]'), ('ref', 'file_source', 'stream', 'stream', 'source'),
#  ('delivered', 'stream', 'stream', 'contract', 'stream'), ('delivered', 'stream.ops[0]', 'image', 'contract', 'input'),
#  ('host', '<host>', 'files', 'file_source', 'files')]
document.remove_wires([("<host>", "files", "file_source", "files")])
# ValueError: The host fills this when it runs the graph — it isn't a wire you can remove.
```

**What you may change.** The card's title and note, the dash, the refusal wording, and the chain the host wire follows
— together with the host's own rule, which it mirrors. What must hold: the host card is drawn, never written; a `host`
wire is never saved and its removal is refused; one card takes an input or none is drawn; the root has no outputs.
Pins: `recordstream/tests/test_flow_document_wires.py::TestTheFilesGraph`, `tests/test_wires.py::TestTheHostWire`, `recordstream/tests/test_flow_document_wires.py::TestAnOptionalSlot`,
`recordstream/tests/test_flow_document_document.py::TestDerive::test_a_rooted_flow_reads_an_item_typed_input_from_the_host_card`,
`frontend/src/__tests__/{host,model,wires}.test.ts`, `tests/test_canvas.py::TestTheFilesGraphsHostCard`.

## A class that is not an op is a card of its own, named like a card moved out of a slot (`Document.add_node`, `POST /api/graphs/<name>/nodes`, 2026-10-05)

**Context.** Adding a class knew two places: a member of an op list (`Document.add_step` → `_add_member`) or a flow
step. A class that is neither — a value like `ClassNamesScan`, a source, an engine, a sink — had no place in a Stream
document, and the page took the host card (and the root) as the node to add after. Measured on the files graph a host
workspace seeds, right-click ▸ Add Node ▸ ClassNamesScan: with nothing selected `add
recordstream.ops.contract.ClassNamesScan to stream.ops at [1] refused at …/files.yaml:12:7: cannot wire
stream.ops[1].object (object) into stream.ops[1] (Op) …`; with the host card selected `a new flow step needs a name —
after '<host>', it has none`. The same path broke the host's own instruction: drag from the root's `classes` socket
onto empty canvas and pick the class-names card.

**Decision.** A class whose node kind is not `op`, `algorithm` or `subgraph` is a CARD of its own (the user's design,
2026-10-05): a NEW top-level key `<key>: !class:<path> {<params>}`, ONE edit. The key follows the move-out rule — the
class name in snake case, `_2` … when it is a top-level key, a card, or a constructor parameter of any card — because a
card added on its own and a card moved out of a slot are the same thing in the text, and both meet confluid's broadcast:
a top-level key is handed to every same-named parameter (`_free_key`, shared with `_moved_key`). The line goes directly
above the root and the comment lines written over it (`YamlText.top_key_line`), so the root stays last, else at the
end. A wire dropped on empty canvas is saved to the new card in the SAME edit (`add_wire`, inside `_one_edit`), or
nothing is added. Which classes are ops is the DOCUMENT's word (`_kind_of`): the catalogue lists 35 classes as values
that the document derives as ops (`recordstream.core.wrappers.FilterOp`, `WrappedOp`, Keras and fastai losses —
measured 2026-10-05 over 829 classes), so `add_step` hands a non-op to `add_node` and the page sends every add through
`POST …/steps`, deciding only how to PLACE the answer (`cards.addPlan`). The host card and the root are never an
anchor. A flow graph and a subgraph's inside refuse a card in the user's line — their top level is steps, and a card
there would be drawn on no level the person is looking at.

**Consequences.** The user's gesture writes `class_names_scan: !class:…ClassNamesScan {}` above the root's comment and
Check graph finds nothing. A rooted graph keeps its root last whatever is added. A non-op class picked with an op's
place (`after: stream.ops[0]`) is a card, not a refusal; an op whose catalogue entry says value still goes into the
list. One known limit, unchanged by this: confluid also hands an EXISTING top-level key to a new card's same-named
parameter (a top-level `source:` reaches a new `ClassNamesScan`'s `source` at load, drawn as no wire — `TASKS.md`).

**Example.**

```python
document = Document.open("files.yaml")                       # the files graph, its root under a comment line
document.add_node("recordstream.ops.contract.ClassNamesScan", {})   # → "class_names_scan", above the root's comment
document.add_step("", "<host>", "recordstream.ops.contract.ClassNamesScan", {})   # the same: no anchor, no op
document.add_node("recordstream.ops.contract.ClassNamesOutput", {}, wire=("", "", "contract", "classes"))
# → "class_names_output"; delivered gains `classes: !ref:class_names_output` — one undo takes both
Document.open("flow.yaml").add_node("recordstream.ops.contract.ClassNamesScan", {})
# ValueError: The editor can't add a value card to a flow graph yet — pick an op.
```

**What you may change.** Where the line goes when there is no root, the refusal wording (the flow line is the user's),
which kinds count as ops — together with `_STEP_KINDS` and `cards.STEP_KINDS`. What must hold: one edit and one undo,
card and wire together or nothing; the move-out naming rule; the root stays last; the document's kind decides, never
the catalogue's; the host card and the root are never an anchor. Pins: `tests/test_add_node.py`,
`tests/test_app.py::TestAddingACard`, `frontend/src/__tests__/{cards,steps}.test.ts`,
`tests/test_canvas.py::TestACardOfItsOwn`.

## A plugin supplies the list beside a field, and a host asks the page to commit before it reads (`streamstudio.lookups`, the widget-kind stamp, `GET /api/lookups/<tag>`, the `commit` command, 2026-10-08)

**Context.** Some producers integrate with a vendor-specific platform — a dataset picker backed by a credentialed
platform API, for example. The editor is a generic package and carries none of that knowledge, yet the integration
needs two things of it: a per-parameter tag saying which field to decorate, and a place for the integration's code to
be found. With nothing behind the tag, a field whose valid values live in a remote service (a dataset on a platform,
the versions of that dataset) could only be typed: a tag the editor did not know was drawn as a plain text field.
Separately, a host that runs something with a graph's settings (a run button beside its settings panel) read the
settings file while the field the person had just typed in was still being written: a field writes when it is LEFT, and
pressing the host's button leaves it — measured, the run read the old value.

**Decision.** (1) *The seam.* A producer stamps a class with `__streamstudio_widget_params__: Mapping[str, str]` (parameter
name → opaque tag). `palette.picker_of` reads it FIRST — before the HuggingFace conventions and the file/folder name
rules — and the form schema carries the tag verbatim as `picker`: there is no registry of tags, and the page draws the
pickers it knows and a plain field for any other. A plugin is a module an installed package names in the
`streamstudio.plugins` entry-point group; one that fails to import is skipped with a `warning` — louder than the
debug-level scan of `confluid.configurables`, because a declared plugin is an explicit opt-in and its failure is
actionable. (2) *The list.* A plugin module may declare `LOOKUPS = {tag: fn}`, `fn(values) -> (names, reason)`, read
once per process. The palette marks a stamped field whose tag is listed `lookup: true` (the tag stays in `picker`), the
page draws the same `LookupPicker` the HuggingFace lists use, and asks `GET /api/lookups/<tag>` with the node's current
scalar values — the one input a dependent list needs (a version list needs the dataset named beside it). Python, not
JS, because the editor serves no plugin code; a list function is the whole of what a plugin needs to say. `answer`
never raises and bounds a list at `TIMEOUT_S` on a daemon thread: a remote service may hang on a login. (3) *Commit.* A
host's `commit` command: the page blurs the active field, waits for every parameter write on its way (`commitParam`
registers each in `writes`), and posts `committed`.

Rejected: a registry of tag kinds (nothing consumes kinds centrally — it would be bookkeeping with no reader); a
class-NAME gate for a vendor's picker (the editor would carry the vendor's name, and a class whose name merely
resembles a convention would get a picker it never asked for — only a stamp triggers one); a delay in the host (a guess
at the round trip — the test that measured the race fails with any fixed wait under load); reading the page's
`state.dirty` (the dirty state arrives only after the write's request returns, so the host saw "clean" first).

**Consequences.** This package carries no vendor knowledge, and every platform integration is a plugin, not a special
case. A dependent list re-asks when any field of its node changes (the cache key holds every value) — a list cheap to
ask is assumed. The `committed` message joins the host contract (`state`, `saved`, `unavailable`); a host that never
sends `commit` is unaffected. The lists are process-level state like the catalogue.

**Example.**

```python
# the producer stamps the parameter with a tag of its own
@configurable(category="value")
class ShopDataset:
    __streamstudio_widget_params__ = {"name": "SHOP_DATASET"}
    def __init__(self, name: str = "", project: str = ""): ...
# palette.picker_of(ShopDataset, "name", str)  ->  "SHOP_DATASET"
```

```toml
# the plugin package's pyproject.toml
[project.entry-points."streamstudio.plugins"]
my-plugin = "my_plugin.studio"          # a module with LOOKUPS
```

```python
# my_plugin/studio.py — the form marks `name` lookup: true because this table lists its tag
LOOKUPS = {"SHOP_DATASET": lambda values: (shop.datasets(values.get("project", "")), "")}
```

```js
// a host about to run what the settings panel wrote
frame.contentWindow.postMessage({target: "streamstudio", type: "commit"}, location.origin);
// … then, on {source: "streamstudio", type: "committed"}: read the settings file, run.
```

**What you may change.** The label, the timeout, which values are sent (keep every one the list may depend on in the
cache key); further optional, `getattr`-read attributes of the plugin contract; the stamp's value type if a field ever
needs more than a tag (on the stamp, never with a name rule). What must hold: a list never fails a request; a tag no
plugin lists stays a plain field; no vendor name, class-name gate or second discovery mechanism beside the entry-point
group; `committed` is never posted before the writes land. Pins: `tests/test_plugin_lookups.py`,
`tests/test_pickers.py::TestWhichParameterGetsWhichPicker::test_a_producers_stamp_wins`,
`frontend/src/__tests__/{pickers,api,host}.test.ts`,
`tests/test_canvas.py::TestTheHostHearsAndFollows::test_commit_writes_the_field_being_typed_in_and_answers_committed`.

**Update, 2026-10-14.** The stamp and the entry-point group, first decided on 2026-08-25, are decided here: a plugin
supplies lists, and nothing else is read from its module.

**Update, 2026-10-16: "↻ ask again".** A list's answer is kept for the page's life (`pickers.cachedLookup`), and a host
that embeds the page re-targets it rather than reloading it (a reload of a page holding unsaved work asks "Leave
site?"), so a list a plugin answers from the disk or a platform went stale: a model packaged after the list was first
opened never showed until the host's whole page was reloaded. A plugin's list now ends in a "↻ ask again" entry
(`pickers.ASK_AGAIN`, a NUL-led value no name can be); picking it forgets that one answer (`pickers.forgetLookup`) and
asks the editor again, and picks nothing. Rejected (the user's pick between three): asking again every time the person
reaches for a list — a platform list would ask a remote service on every hover; asking again on every panel open — a
list would stay stale while the panel stays open. The HuggingFace lists keep their answer for the page's life (a column
lookup can open a dataset). Pins: `frontend/src/__tests__/pickers.test.ts` (forgetLookup),
`tests/test_canvas.py::TestAPluginsListIsAskedAgainOnTheWord`.

## A field another parameter does not ask for is grayed, by the value the HOST runs (`settings.offReason`, the `values` command, 2026-10-08)

**Context.** A class whose parameters belong to one choice among several (a detector's rule: a margin for most rules,
an absolute level for one, CFAR cells for another) showed every field live in the settings form whatever the choice,
so a person tuned a value the run never read (user request 2026-10-08: "setting the method must gray out the settings
… if not applicable"). And a host may RUN a graph with values the graph does not spell — knobs on its own pane,
applied by name and never written — so the graph's own value of the choice is not always the one that runs.

**Decision.** (1) The dependency is DECLARED on the parameter, in its schema: `applies_when: {<parameter>: [values]}`,
an `Annotated` pydantic `Field(json_schema_extra=…)` that `confluid.to_pydantic` already keeps — nothing new in the
server, nothing new in confluid. The form grays the field (a `fieldset disabled`, so every input a widget draws goes
with it) while the named parameter holds none of the values; its title says which value it waits for. (2) A host's
third command, `values` (`{graph, values}`), says what it runs the graph with; the form compares the host's value
first, the node's otherwise. Rejected: HIDING the field (switching back to the choice that reads it, the person no
longer sees the value that returns); refusing a value set on a grayed field (it is a setting the next choice reads);
a list of dependencies kept by the form or the host (it drifts from the signature, and every other form — an MCP
schema — would need its own); an expression language in the declaration (a configuration utility, not a compiler —
a list of values per parameter, all of them holding, is the whole grammar).

**Consequences.** Any form that reads the schema can gray the same way; one that does not (an older client) shows the
field live, which is what it did before. A malformed declaration grays nothing rather than taking a field away. The
`values` message joins the host contract (`open`, `commit`); a host that never sends it gets the node's values. Values
are compared as text, because a host sends what its own field holds.

**Example.**

```python
class Detector:
    def __init__(
        self,
        rule: Literal["fixed", "median"] = "median",
        level: Annotated[float, Field(json_schema_extra={"applies_when": {"rule": ["fixed"]}})] = -150.0,
    ) -> None: ...
```

```js
// the host's pane runs rule "fixed" although the graph says "median": the form follows the pane
frame.contentWindow.postMessage({target: "streamstudio", type: "values", graph: "view_scan",
                                 values: {rule: "fixed"}}, location.origin);
// offReason(levelSchema, {rule: "median"}, {rule: "fixed"}) === ""            — live
// offReason(levelSchema, {rule: "median"})  === "rule is median — read only while rule is fixed"
```

**What you may change.** The wording of the reason, how a grayed field looks. What must hold: grayed is never hidden
and never refused; the host's value wins over the node's; a declaration the form cannot read grays nothing; `values`
writes nothing. Pins: `frontend/src/__tests__/settings.test.ts` (`offReason`), `frontend/src/__tests__/host.test.ts`
(`values`), `recordstream/tests/test_flow_document_document.py::TestDerive::test_a_params_schema_keeps_which_values_of_another_param_read_it`.

## A value node that IS a number offers a number (`palette._built_socket`, `document._socket_of_built`, 2026-10-09)

**Context.** A setting a person types with its unit — a rate, `2.5 MSa/s` — is read by a node of its own (recordstream's
`Quantity`, a `float` subclass) wired into the number setting, so a settings form shows the node's field where the
setting was (user request 2026-10-09: "only the unit node exposes its settings, make this node generic"). Every
parameter row already offered a handle a wire lands on, and `add_wire` already saved `<param>: !ref:<P>` into a
parameter whose schema type the output meets. But a value node offered its instance as `object`, which meets no
`number`: measured, `up_rate.object (object) cannot be wired into upsample_rate.samplerate (number): the types do not
meet`.

**Decision.** A value node's `object` output carries the scalar its class IS — `bool`, `int`, `float`, `str`, tried in
that order (a bool is an int) — else `object`. Any node whose result is a number meets a number setting (user pick
2026-10-09: any node, not the one unit node). The output keeps its name, so saved wires and sidecars are untouched;
the meet rule is unchanged (an integer still meets a number, a number never an integer). The same rule is written in
the palette (`_built_socket`) and the document model (`_socket_of_built`), which keep their own scalar tables.
Rejected: a builder FUNCTION returning the number — `_resolve` answers classes only, so the model could neither draw
nor set it (`up_rate: cannot resolve the class 'qty_probe.quantity_probe'`); a socket per number setting on every
card — the parameter rows already take a wire.

**Consequences.** A graph wires a written unit into any number setting with no change to the class it feeds. A value
node whose class is no scalar offers an `object` as before.

**Example.**

```yaml
rate: !class:recordstream.quantity.Quantity {value: 2.5 MSa/s, kind: rate}   # its output: object (number)
taker: !class:my_pkg.Taker {rate: !ref:rate}                                   # a wire drawn on `rate` saves this
```

**What you may change.** Which scalars count, the output's doc. What must hold: the type follows what the instance IS,
never a name or a category; the output keeps the name `object`. Pins: `tests/test_number_wires.py`.


## One editor request at a time (`Studio.lock`, `_take_turn`/`_end_turn`, 2026-10-13)

**Context.** A host serves the editor's panel and its own routes from ONE threaded server, and both reach the one
`Studio`: its graph list (`_paths`, `_shipped`) and its open documents (`_documents`) are plain dicts every request
reads and rebuilds. Nothing made two requests take turns. Measured on a host's page test (a remembered tool setting
picked while the settings panel was still loading): about one run in fifteen died in the editor's own scan,
`RuntimeError: dictionary changed size during iteration` at `Studio._scan`, the panel's `GET /api/graphs` rebuilding the
list on another thread. A host's read-change-save (`document()`, `set_param`, `save(only="settings")`) can also be cut
in two by the panel's own save.

**Decision.** One reentrant lock per editor, `Studio.lock`. Every editor request holds it from its first hook to its
teardown: `_take_turn` is the blueprint's FIRST `before_request`, so no other hook reads the editor before it, and
`_end_turn` lets go in `teardown_request` — which runs for a refusal (another session's `409`) and a raise alike, and
only for a request whose turn was taken (`g.streamstudio_turn`). `stash()` takes it, so a stop keeps what a request in
flight leaves. A host holds the same lock across a read-change-save of its own. Reentrant because a request's save
tells the host (`saved`), which may ask the editor again on the same thread. Rejected: a lock inside `_scan` and
`document()` only — the crash goes, but a host's read-change-save and the panel's save still interleave; a lock per
document — the graph list is shared by all of them, and the ordering between two locks is one more thing to get wrong.

**Update 2026-10-13 (same day) — a request that waits outside the editor takes no turn.** The catalogue's helper
process imports every installed package; one of them waited forever on a stale torch extension lock, and
`GET /api/palette` waited for the helper HOLDING the lock — every other editor request (the settings panel, a host's
knob save, a tool run, a history pick) hung behind it, where before the lock they had kept working. So the routes that
wait on something outside the editor and read none of its graphs — the catalogue, a class's settings, `types`, plugin
lists, the HuggingFace routes — are `TURN_FREE` and take no turn; a Run (`trace`, `rerun`) is too, and `Studio.trace`
takes the lock itself only to read and build the document and to keep the run, never across the host's `record()` or
the run itself.

**Consequences.** Editor requests that read the graph list or a document are served one after another; a Run's long
part, the catalogue and the lookups run beside them. The lock order is always the editor's first, then whatever the host takes inside `saved` or
`folder` — a host never calls into the editor while holding a lock of its own that those callbacks take. The page
blueprint (static files) takes no lock.

**Example.**

```python
from streamstudio.app import studio_of

studio = studio_of(app)
with studio.lock:                       # the panel's request, if one is being served, finishes first
    document = studio.document("tool_move")
    document.set_param("mover", "folder", "/data/tier2")
    studio.save("tool_move", only="settings")
```

**What you may change.** Where the turn is taken (a decorator per route instead of the hooks), the lock's kind if a
reentrant call goes away, which waits are `TURN_FREE`. What must hold: no editor request reads the graph list or a
document without the lock; nothing waits on a process, a plugin or the network while holding it; a refusal and a raise
let go of it; a host's read-change-save is one turn. Pins: `tests/test_studio_threads.py`.

## The file browser's shortcut buttons and New folder are the server's (`Studio.places`, `Studio.new_folder`, 2026-10-28)

**Context.** The file browser browses the machine the EDITOR runs on, starting in the graph folder; reaching a data
or model folder meant typing its path. A run's outputs need a folder that is often not there yet, and the browser
could only pick an existing one (user request 2026-10-28: shortcut buttons to `HOME`, `PROJECT_ROOT`, `DATA_ROOT`,
`MODEL_ROOT`, … and a new folder for outputs).

**Decision.** Every listing (`GET /api/files`) carries `places`: the graph folder as `Graphs`, then each of
`PLACE_VARIABLES` — `HOME`, `PROJECT_ROOT`, `DATA_ROOT`, `MODEL_ROOT`, `RUN_DIR` — that the editor's environment sets
to an absolute folder, resolved. The server decides because the folders are the editor's machine's, not the
browser's; resolved so the page marks the button whose path equals the listing's `dir`. An unset, empty, relative or
non-folder value is left out, never an error: a published editor runs where none is set. Riding on the listing costs
a handful of `stat`s and no second request. `POST /api/files/folder {dir, name}` makes one folder (no parents) and
answers its listing, so the page enters it with the answer it already draws. It is the third gesture that writes
without Save — a folder holds no unsaved state. Rejected: a fixed list in the page (the variables are the server's);
a `STREAMSTUDIO_PLACES` override (user choice 2026-10-28: a fixed list); every `*_ROOT`/`*_DIR` variable (it would
offer `TMPDIR`-like folders nobody asked for).

**Consequences.** A new shortcut is one entry in `PLACE_VARIABLES`. A name starting with `.` is refused because the
browser hides it — a folder made and then invisible. The browser in a host's panel offers the same buttons, its
`Graphs` being the host's folder.

**Example.**

```python
studio.places()
# [{'name': 'Graphs', 'path': '/home/me/graphs'}, {'name': 'HOME', 'path': '/home/me'},
#  {'name': 'DATA_ROOT', 'path': '/data'}]
studio.new_folder("$DATA_ROOT", "outputs")["dir"]   # '/data/outputs', made
```

**What you may change.** The variables and their order, the `Graphs` label, where the buttons sit. What must hold:
the page draws only the server's list; a refused name makes nothing; New folder never makes parents. Pins:
`tests/test_app_files.py::TestPlaces`, `::TestNewFolder`, `tests/test_canvas.py::TestFileDialogPlacesAndNewFolder`.

## A card's sockets follow the drawing: top and bottom on a level whose wires run down (`layout.runsDown`, `DownContext`, 2026-11-08)

**Context.** The page arranges a level three ways — left to right, diagonally, top to bottom (dagre over the measured
cards, `layout.arrange`). A card drew its input sockets on its left and its outputs on its right, so after *Arrange
top to bottom* every wire left one card sideways and curled back into the side of the card below it (seen on a
six-step forked flow on a scratch editor). The user asked for the sockets to move to the top and bottom edges there.

**Decision.** The direction is READ from the drawing, never stored: `layout.runsDown` calls a level down when more of
its wires run down than across — a wire runs down when its target starts below its source's bottom by more than the
two cards' horizontal gap (negative when they overlap). The canvas works it out from the sidecar's positions and the
measured sizes (not the drag in progress, so the sockets turn on release) and hands it to every card through
`DownContext`; a card then draws its input and output sockets on its top and bottom edges, spread in row order, and
asks React Flow to measure its handles again only when the direction TURNS (re-measuring every card as it mounts held
back the first fit of a host's panel and of a subgraph's inside). A parameter's small handle stays on its row.
Rejected: a `directions:` block in the sidecar, set by the arrange that last ran — it needs a sidecar block, a route,
the recovery file and an undo entry kind for state the positions already imply, and it would be wrong after the
person drags the cards into another shape.

**Consequences.** A reload, an undo and the next arrange turn the sockets with the cards for free; dragging most cards
of a level into a column turns them too. The diagonal stays across because its step (`DIAGONAL_GAP`, 20 px) is smaller
than a column's gap (dagre's `ranksep`, 80 px) — keep it smaller, or diagonal levels draw down. A wide fan-out can tie
(its outer children sit beside the parent rather than under it); a tie is across.

**What you may change.** The rule's threshold, the spread of the sockets on an edge. What must hold: no layout state
outside the positions and groups; *Arrange top to bottom* yields a down level and the other two arranges an across one
(`frontend/src/__tests__/layout.test.ts`, `runsDown`). Pins: `tests/test_canvas.py::TestArrange::test_top_to_bottom_moves_the_sockets_to_the_top_and_bottom_edges_and_undo_moves_them_back`.

## A settings file the editor holds nothing unsaved of follows the disk (`Document.follow_settings`, 2026-11-19)

**Context.** An annotaide workspace's detect pane showed `seed_margin_db` 0 dB in its settings panel while the
settings file said 16 dB. The editor held the pane's graph with a node moved on its canvas: unsaved LAYOUT, so the
document was dirty, and `Studio.document` re-reads only a document holding nothing unsaved. Its settings text and the
baseline Save compares to stayed at what the file said hours earlier, while other programs wrote the file. The
settings sheet's change — saved "at once" — then started from the old text and its save was refused as changed on
disk; a reset refused the same way held an EMPTY settings text, the next change wrote one line over it
(`ThresholdOverNoise.seed_margin_db: 10`), and the stop kept it as unsaved work. Its restore showed every other setting
at the graph's default. Reproduced on a copy: a moved node, another program's write, a reset, one change → the held
text one line, the baseline the old file, the disk untouched — the recovery file's exact shape.

**Decision.** The settings file is the one text of a document that follows the disk on its own: whenever the editor
holds nothing unsaved of it (not held, or held as its baseline) and the disk says otherwise, `follow_settings` takes
the disk's text as both the held text and the baseline (a file gone is held no more), and every undo/redo entry that
held the old text holds the new one — what the file said before those edits is what it says now, so an undo never
brings old settings back. It runs at every `Studio.document` (each request, a restored document included) and at the
start of `set_param` of a setting and of `reset_settings`, for a host holding the document between requests. An
unsaved settings edit is never replaced: Save's changed-on-disk refusal stays the answer to two writers.

**Rejected.** Re-reading the whole dirty document: it would drop the moved node and the history. A per-line three-way
merge of the settings at Save: right in most cases, but it decides a conflict for the person; the refusal remains for
the case where the editor holds an unsaved settings edit.

**Pins.** `tests/test_graph_settings.py::TestTheSettingsFollowTheDisk`; annotaide's
`tests/test_settings_survive_restart.py` drives it through a mounted editor.

**Update 2026-11-21 — the settings sheet's change and its save are one request.** The refusal that stays (an unsaved
settings edit of another view, a file another program wrote) still left the SHEET's change held: the page set it in
one request and saved in a second, and a refused save showed an error and kept the change, for the stop to keep as
unsaved work. Now `POST …/param {save: "settings"}` (`Studio.set_param`) sets and saves in the same turn of
`Studio.lock`, and a refused save undoes the change before it raises — what annotaide's own settings path does
(`_save_settings_or_undo`). Rejected: the page sending Undo after the refusal — a third request, and another view's
edit landing between the save and the Undo would be the one undone. Pins:
`tests/test_graph_settings.py::TestASettingSavedAtOnce`,
`tests/test_canvas.py::TestTheSettingsOnlyPage::test_a_change_whose_save_is_refused_is_not_kept_and_the_form_shows_what_is`.

## A reference to a top-level plain value is that value (`_Builder.value_references`, `Param.ref`, 2026-11-25)

**Context.** A graph keeps its knobs at the top (`limit: 3`, `split_name: train`) and hands each to the parameters
that use it (`stop: !ref:limit`), so a scope replaces one key. The model knew a `!ref:` only as a wire from a card:
any reference made its parameter a slot (`_slot_sockets`), a marker holding one was never built (`_build`), and
`resolve_references` reported a target that is no node. Measured 2026-11-25 on a conversion graph with nine such
references: nine problems (`source.stop: !ref:limit names no node`), nine open `*` sockets where fields belong, and
no card holding one built. With the nine values written in place of their references the same graph derived ten nodes
and no problem.

**Decision.** Before a marker is described, a parameter filled by `!ref:<key>` where `<key>` is a top-level key
holding a plain value (nothing of a class inside; never `flow`, `outputs`, `app`, `include`, …) is described and
built with that value (`_Builder.value_references`). It is a parameter of the node again, carrying `Param.ref`, the
key. Every level reads the root's keys, as every level hands its references to the root. `set_param` of such a field
is refused, naming the key: the key may feed several parameters (one split name fed a view and a sink), and replacing
one reference by a literal would silently cut that parameter loose. The page shows `limit = 3` in place of a box
(`model.refLabel`), with the reason as its title. The value is the document's own, before any scope: the model is
derived at confluid's `document` stage.

**Rejected.** A card per referenced key, wired to its users (option B, shown to the user as a drawing): nine more
cards on a graph of ten, and add, rename, delete and wiring rules for a card that is no object. Editing the key from
the field: one field would change another card's setting.

**Consequences.** A reference to a key that is not there says `names no node and no top-level value`; a plain value
named where a card is wired (a slot by name or by annotation) says `names the top-level value <key>, and a card is
wired here`. A root's `delivered:` and a subgraph marker are read as before.

**Update 2026-12-03.** The first version also called a plain value in a list member or a map entry of a parameter a
problem, and knew only keys holding a value of their own. Measured: `recordstream run --dry_run` accepts four shipped
graphs (`sets: [!ref:folder]`, `train_config: {lr: !ref:learning_rate}`, `checkpoint_path: !ref:checkpoint` in a map,
`class_names: !ref:label_names` under `label_names: !ref:standards_names`) that the editor reported 1, 4, 1 and 4
problems for with no scope ticked — confluid hands the value over wherever the reference stands. A plain value now
fills a list member or map entry without a wire or problem (`read_as_value`: only where the socket is not one a class
declares for a card), and a top-level key that is a reference to a plain value is that value (`chain_values`; a
circle or a reference to a card is not). Pins: `recordstream/tests/test_flow_document_value_references.py::TestAReferenceInsideAListOrAMapOrAChain`.

**What you may change.** The label's wording. What must hold: the parameter stays a field and is never drawn as a
wire; the editor never replaces the reference by a literal. Pins: `tests/test_value_references.py`,
`tests/test_canvas.py::TestAValueReadFromATopLevelKey`.

## A container of plain values has a field, decided from the parameter's schema (`frontend/src/pickers.ts`, `ParamWidget`, 2026-11-25)

**Context.** A parameter holding a list or a map had no field of its own in a card or the settings form. A field
chosen per class or per parameter name would be a table in the page that drifts from the classes.

**Decision.** Four containers have a field, each decided from the parameter's SCHEMA in `pickers.ts`, never from a
class or a name (user picks 2026-11-25):

- **A list of names** (`List[str]`) is ONE text box, the names separated by commas (`TextListField`,
  `pickers.parseTextList` / `textListEditable`). An emptied box is `[]`; a box left empty on a list the document
  never set commits nothing; a list the box cannot spell back (a name with a comma or outer spaces, numbers, nested
  lists, a value that is no list) stays read-only.
- **A list of numbers** is one text box (`numberList` / `parseNumberList`); text that is no list of numbers goes
  back, and nothing is sent.
- **A fixed count of numbers** is that many boxes (`tupleEnds`; the `(min, max)` pair is the count of two, and
  `PairWidget` draws any count).
- **Names with a number or a text each** are one ROW per name (`scalarMap` / `parseMapRows`, `MapField`), sent only
  while the rows ARE a map: a half-typed row waits (`data-map-waits`).

No other container gets a field.

**Consequences.** A map's rows need more than one line, so a card passes `oneRow` and shows the map read-only: no
field on a card is taller than one row, because the first layout's `layout.card_height` counts one row per
parameter. A map's names stay in the order typed. Two places could have sorted them: recordstream's
`flow.yamltext.spell` does not, and the routes answer through the editor's own `jsonify` (`app.py`) — Flask's sorts
names by a setting of the APP, which is the host's when the editor is mounted, so no route answers through it.

**What you may change.** The separators, the wording of a read-only field. What must hold: the schema decides, never
a class or a name; nothing is sent for text the field cannot read; a map keeps its order. Pins:
`frontend/src/__tests__/pickers.test.ts`, `tests/test_canvas.py::TestContainersOfPlainValues`,
`tests/test_host.py::TestTheMount::test_a_map_set_through_the_mounted_editor_keeps_the_order_it_was_sent_in`,
`recordstream/tests/test_flow_document_add_node.py::TestTheWireDroppedOnEmptyCanvas::test_the_names_typed_into_the_new_card_are_written_as_a_list`.

## A sidebar's width is the person's, never the graph's (`frontend/src/widths.ts`, `panels/SizeEdge.tsx`, 2026-11-26)

**Context.** The Nodes sidebar and the side panel had fixed widths (user request 2026-11-26: make them sizable).

**Decision.** Each sidebar's edge facing the canvas is dragged (`panels/SizeEdge.tsx`). The rule is `widths.ts`:
`MIN_WIDTH`, `MIN_CANVAS`, and the dragged sidebar gives way to the other. The width is kept in the browser's
`localStorage` and handed to the layout as `--nodes-width` / `--side-width` on `.app`. `--side-width` is set ONLY
once its edge was dragged: until then the stylesheet's value stands (a host's panel has its own), so a page nobody
dragged is laid out as before. A double click forgets the width. The width never goes into the layout sidecar or
the graph's file: it is the person's, kept by the browser like the Nodes sidebar's open state.

**What you may change.** The limits, where the width is remembered on the person's side. What must hold: nothing of
it reaches the sidecar or a graph's file. Pins: `frontend/src/__tests__/widths.test.ts`,
`tests/test_canvas.py::TestTheSidebarsAreSizable`.

## A full run is one of portail's jobs over recordstream's own hooks (`Studio.plan`, `Studio.run_all`, 2026-11-26)

**Context.** The run panel traces ONE record. A graph that holds a `runnable:` — a conversion, a dataset build — is
also run whole, over every record, which `recordstream run` does from a terminal. The editor starts, counts and
stops that run, and shows first what it would do (user approvals 2026-11-26).

**Decision.** Four `Studio` methods and their routes: `plan` (`POST …/plan`), `run_all` (`POST …/run-all`),
`job_list` (`GET api/jobs`) and `stop_job` (`POST api/jobs/<job>/stop`).

- The graph's `runnable:` is built from the SAVED texts — `Document.unsaved_text` refuses, and positions do not
  count — under the asked scopes (`Document.load(scopes)`, `declared_scopes()`; an undeclared scope is refused by
  name). A run that is not the file's would be a run nobody can repeat from the command line.
- `plan` answers `recordstream.workflow.plan_of`: the same plan `recordstream run --dry_run` prints.
- `run_all` starts `runnable.run()` as `Studio.jobs.start("run:<graph>", …)` — portail's jobs. One per graph: a
  second start answers the first. The count is the runnable's `set_progress_callback`; the stop is
  `set_stop_request(lambda: job.stop)`, read between two records, so what was written is kept.
- All four routes are in `TURN_FREE`; `Studio._runnable` takes the editor's lock itself to read and build the
  document. `recordstream.workflow` is imported at the call, so `import streamstudio.app` stays light.

On the page (`panels/RunAll.tsx` in the run tab, the strip `JobBar` under the bar — `.app.with-strip` adds its row)
both buttons are greyed, with the reason, on a graph with no `runnable` node. The page asks `api/jobs` once at its
start and then only while a job runs (`runall.POLL_MS`); a host's panel, `?embed` and the settings sheet never ask
and show no button (`fullRuns`). The plan's `delete …` actions (`runall.deleteLines`, the plan's and its steps') are
repeated in amber above Start run (`data-plan-deletes`): said, never a second confirm, and never computed by the
editor — a sink says them (`planned_changes()`).

Rejected: raising out of the progress callback to stop (recordstream swallows it), killing the thread, a subprocess
or a second runner of the editor's own (a second way to run a graph beside the engine's).

**What you may change.** The poll interval, where the buttons sit, what a job's line shows. What must hold: a full
run reads the saved graph; one job per graph; the count and the stop are recordstream's hooks; the editor computes
no part of the plan. Pins: `tests/test_run_all.py`, `tests/test_canvas.py::TestTheFullRun`,
`frontend/src/__tests__/runall.test.ts`.

## A traced entry's picture is recordstream's, shown in the run tab (`Studio.picture`, `GET /api/runs/<run>/picture`, 2026-11-25)

**Context.** The run tab showed each traced entry as a summary line; an image, a mask or a 2-D array of numbers
is better judged as a picture.

**Decision.** The picture is the engine's (`Tracer.picture`; user pick A 2026-11-25): `Studio.picture` names the node
as the document does and answers the PNG (`GET /api/runs/<run>/picture`, in `TURN_FREE`, `no-store`). The editor
never renders one and imports neither numpy nor Pillow for it. The page shows it in the run tab only (`RunPanel`'s
`SummaryTable`), never on a card: open for what the node MADE (`run.pictureOpen`), behind "show" for the rest. The
toggle sits in the entry's empty value cell, so the table gains no column; the address carries the node's
generation, so a rerun asks again (`run.pictureHref`); the enlarged one asks for no width.

A ROW of the run table opens its step's entry (`RunPanel`'s `onInspect` → the app's `inspected` name) — never
through the selection, which is where the next run pauses. A traced step with no card (`findNode` answers none: a
subgraph whose `steps` are a `!ref:`) gets its entries and pictures and no `RerunForm`.

**What you may change.** Which entries open by default, the sizes. What must hold: the editor draws nothing itself;
inspecting a step never moves the selection. Pins: `tests/test_run_picture.py`,
`tests/test_canvas.py::TestThePicturesOfATracedNode`, `::TestARowOfTheRunTableInspectsItsStep`,
`frontend/src/__tests__/run.test.ts`.

## The user documentation is a short README and topic pages, and names only this package (2026-10-14, 2026-10-15)

**Context.** The README is the page the package index shows. It had grown with every feature to about 1,700 lines,
with installation at line 1,627 (user correction 2026-10-15). And the package is published: its user documentation
is read where the workspace it was developed in means nothing (user instructions 2026-10-14).

**Decision.** The README is the short page: the pitch, installation, a quick start that runs, what it does, the
editor at a glance, mounting, plugins, the command line, the documentation index, development. The depth is in the
topic pages `docs/editor.md`, `docs/settings.md`, `docs/hosting.md`, `docs/api.md` and `docs/development.md`. A new
feature adds its full description to its topic page and at most a line to the README. The user documentation — the
README, the CHANGELOG (shipped in the sdist) and the topic pages — and the package description name neither the
workspace the package is developed in nor its setup tool, nor a project that depends on this one, nor an editor
removed before the first release. User pages carry no dated measurement, no test reference (`docs/development.md`
excepted) and no history: the reasons and the numbers are this file's.

**Consequences.** Every example in the user pages runs as written (`docs/hosting.md`'s smallest host was run on
2026-10-15). Pin: `tests/test_packaging.py::test_the_published_text_names_no_workspace_no_dependent_and_no_removed_editor`.

**What you may change.** The README's sections and their order. What must hold: installation stays near the top;
the depth stays out of the README; the published text names only this package and its dependencies.

## A top-level mapping of plain values is one card, wired to its readers (`values` kind, `_Builder.add_block`, 2026-12-02)

**Context.** A graph keeps related knobs in ONE top-level mapping and hands each key on: `standardize: {only: [],
workers: auto, folder: …, min_free_gb: 180}` read as `only: !ref:standardize.only` and as `"${standardize.workers}"`
inside a `RunConfig`'s `settings`. The 2026-11-25 record read only a reference to a WHOLE top-level key, so every
`!ref:<key>.<sub>` became an open socket and a problem. Measured 2026-12-02 on the 33 workspace graphs that spell such
a reference: 176 problems `!ref:<key>.<sub> names no node and no top-level value`, no card for any mapping, no wire;
one such graph of a domain package alone (four dataset conversions in a row): 7 problems, 9 cards; the mapping, the one place the run's knobs
are set, showed nowhere on the canvas.

**Decision** (chosen over extending the 2026-11-25 field to dotted keys with no card). A top-level mapping that holds nothing of a class, is not empty and is no loader key (`flow`,
`app`, …) is ONE node of kind `values` (no class path, no inputs): a field (`Param`) and an output (`Socket`) per key,
its location the mapping's first key (`_block_locs`, read from the main file's text). A parameter reading
`!ref:<card>.<key>[.<deeper>]` is described and built with the value and carries `Param.ref = "<card>.<key>"`, as a
reference to a top-level plain value does, AND gets a `ref` wire from the card's output `<key>` (`block_wires`, no meet
test: the constructor took the value). A dotted reference where no field reads it (an entry of a mapping, a slot) is
wired from the card into that socket (`read_from_card`). A value spelling `${<card>.<key>}` inside a top-level card's
parameter is a `text` wire (`_interpolation_wires`, from the TEXT: the document stage has already put the value in).
Edits: the card's field patches the key (`set_param` at the card's location), so every reader follows; a reader's field
is refused naming the card; `add_wire` from the card writes `<param>: !ref:<card>.<key>` (`_wire_from_card`); a wire
into the card is refused; removing a `ref` wire cuts the pair, a `text` wire writes the value in its place; a rename rewrites
every `!ref:<card>.…` and `${<card>.…}` (`YamlText.rename_edits`). Removing a `text` wire writes the key's value in place of
`${<card>.<key>}` (`_unspell_interpolation`: the whole scalar in the value's own spelling, else the text with it put
in) — the setting keeps what it ran with; a ref wire into an entry of a map setting cuts that entry
(`_map_entry`, `cut_entry_edit`). A map setting is edited by entry as the TEXT spells it (`map_entries`, `set_map`:
a value is YAML text, so a `${…}` or a `!ref:` in it survives an edit of another entry, which a value round-tripped
through the model would not — the document stage has already put the key's value in its place). Measured after: the 33 graphs 176 → 6 such problems
(the six are `!ref:recordstream.collate_records` / `collate_list`, a function, not a mapping), 38 cards, 343 → 716
wires; `config/standardize.yaml` 0 problems, 7 `ref` and 8 `text` wires.

**Rejected.** A card for a top-level SCALAR (`limit: 3`): the 2026-11-25 record stands — no card, a field showing
`limit = 3`. Wires from cards inside a subgraph's inside: a card is a top-level key, so a reader inside a subgraph keeps
its field and draws no wire across the level.

**What you may change.** The card's look. What must hold: the card is derived from the mapping, never written; a
reader's parameter stays a field; the editor never replaces a reference by a literal. Pins:
`tests/test_values_cards.py`, `tests/test_canvas.py::TestAValuesCard`, `frontend/src/__tests__/model.test.ts`.

## A step that runs a config opens it, and the bar holds the scope (`Studio.config_of`, `passed_over`, `scopes.ts`, 2026-12-02)

**Context.** A workflow graph (`standardize.yaml`) runs one config per dataset through `RunConfig` steps, each handing
its config `scopes: !ref:standardize.scopes` and `settings` (`runnable.workers`, `standard_folder`). The editor drew
the step as a card and nothing more: its config could only be opened by path, and then ran with none of what the step
hands it — a Run of the config was not the run the workflow makes. A scope could be ticked only in Run all's plan; Run
(one record) ran under none. User request 2026-12-02: the step opens its config, the config runs there with the
settings passed on from the main graph, and the scope is set in the editor — one chooser in the bar, which can be
changed for an opened config (a scope the step does not pass on).

**Decision.** A class an installed package registers under liquifai's `liquifai.config_refs` entry points (recordstream
registers `RunConfig.config`) marks its card `opens: <parameter>` (`config_parameter`) — no class is named here.
`POST …/config-of {node, scopes, passed}` builds the graph under the bar's scopes with its own passed settings, reads the
step (`config`, `scopes`, `settings`, `label`), resolves the config as confluid does (`pkg://` the distribution's file, a
relative path from the graph's folder), opens it like File ▸ Open and answers it with what the step hands it. The page
keeps the chain (`scopes.ts`'s `Origin`), shows it in a strip over the canvas, starts the config's chooser at the scopes
the step passes on that it declares, and sends the step's settings as `passed` with every Run, plan and Run all of it.
`Document.load(scopes, passed)` lays `passed` over the graph and its settings file as a HELD text included last
(`passed_over`, each value spelled as JSON) — the same precedence as `recordstream run <config> key=value`: measured
2026-12-02 on `dataset_b.yaml` from `standardize.yaml` at `quick`, the editor's plan (101 records) and the step's own
`recordstream run … --scope quick runnable.workers=auto standard_folder=… --dry-run` (101 records) agree; the passed
`standard_folder` wins over the config's `quick` scope both ways. Run all of an opened config is an editor job like any
full run (count, Stop) — not the step's own subprocess (user left the choice open; the one-record Run needs the
overlay anyway, so both agree). The scope choice is per graph for the tab's life — kept with the chain of opened configs in `sessionStorage`, so a reload
carries both (2026-12-03) — and the model stays the document's own,
before any scope.

**Rejected.** Running the step's own command (`RunConfig.run`) for Run all: no count, no Stop between records, and a
Run of one record could not share it. Re-reading the step at each run instead of sending its settings: the strip shows
what is sent, and a parent edited meanwhile is read again by opening the step again.

**What you may change.** The strip's wording and look. What must hold: no class is named by the editor (the entry point
decides); a passed setting wins over the config's own and over its scope; the chain is forgotten when any other graph is
shown. Pins: `tests/test_run_config.py`, `frontend/src/__tests__/scopes.test.ts`.

## The canvas shows the graph under the ticked scope, and edits stay the graph's own (`Document.under`, 2026-12-03)

**Context.** The bar's scope chooser reached Run, the plan and Run all, while the canvas kept drawing the document before
any scope: `standardize.yaml` at `quick` still showed `min_free_gb: 180` and `scopes: []` on every step. User request
2026-12-03: when a scope is selected the editor must reflect the changes of the scope applied.

**Decision.** `Document.under(scopes)` derives the drawing from the same held texts loaded with the scopes, and
`GET …/scoped` answers it beside what differs from the drawing without them. The document stage alone does not show
everything a scope changes: a top-level key it sets reaches a same-named parameter only at confluid's broadcast
(measured 2026-12-03 on a render config: `quick: {max_files_per_folder: 20}` left the file selection card at 0 while a
run read 20). So both readings are also loaded to the `settled` stage and every plain value that differs there is shown
on its card (`_deliver`) — confluid's own delivery, no rule of the editor's. Top-level values no card draws are listed
in the strip, so a scope that sets something never looks like one that sets nothing.

The page draws the answer in place of the graph's model and keeps the graph's own answer for every write
(`scopes.drawnGraph`). A value the scope sets is read-only, and so is a card the scope writes (another class, kind or
place in the text under that name); cards and wires are not added, removed, renamed or rewired while a scope is drawn. A
node is addressed by its name, and a scope that replaces a list renumbers its members: an edit by a name read off the
scoped drawing could land on another card of the graph.

**Rejected.** Writing an edit made under a scope into the scope's block: the block may sit in an included file, merge
into a mapping, or apply with a second scope — which line an edit means would be the editor's guess. A read-only canvas:
the values a scope leaves alone are the graph's own lines, and editing them is safe.

**What you may change.** The marks' look and the strip's wording; allowing structural edits under a scope that writes
and leaves out no card. What must hold: the drawing under a scope is confluid's reading, never the editor's own merge; an
edit is a patch of the graph without a scope and never changes a value the person sees as the scope's. Pins:
`tests/test_scoped.py`, `tests/test_canvas.py::TestTheCanvasUnderAScope`, `frontend/src/__tests__/scopes.test.ts`.

## A config a step opened is drawn with the step's settings (`_under_step`, 2026-12-03)

**Context.** **open ▸** on a `RunConfig` card listed the step's settings in the strip and sent them with every run, while
the cards kept showing the config's own values: a dataset's conversion opened from the graph that runs them all, at
`quick`, showed its writer's folder as the config's own `…/quick`, and a run from there was handed the step's `…/1.0`.
User request 2026-12-03: show on the cards the settings a step passes in.

**Decision.** `GET …/scoped` also takes `passed`, and `Document.under(scopes, passed)` loads the same held include a run
from the editor does (`passed_over`). The drawing under the scopes alone is the base: what differs from it is the
step's. Difference is not enough — a step handing `runnable.workers: auto` to a file that spells `auto` still decides
what a run gets, and an edit of that field would silently do nothing from here. So the settings are loaded once more
with each value replaced by a mark of its own, and every parameter the settled document hands a mark is the step's.

A value the step sets is read-only. Without a scope, and while the settings only set values, the drawn cards are the
graph's own by name, so adding, removing and wiring stay open; a wire into a step's value is refused. Where the settings
write or leave out a card, structure is closed as under a scope. **without the step** forgets the chain, so the file's
own value can always be reached.

**Rejected.** Leaving the fields editable with a note: the typed value would show nowhere and reach no run from this
view. Reading what a setting reaches from its key (`runnable.workers` → card `runnable`): a top-level key reaches
parameters by reference, interpolation and broadcast, which is confluid's rule, not one to rebuild here.

**What you may change.** The colour and wording; how a reach is found, as long as a value equal to the file's still
shows as the step's. Pins: `tests/test_scoped.py::TestTheDrawingWithAStepsSettings`,
`tests/test_canvas.py::TestTheCanvasOfAConfigAStepOpened`, `frontend/src/__tests__/scopes.test.ts`.

## A node's connectors can be put on any side (`layout.Sides`, `sides.ts`, `PUT /api/graphs/<name>/sides`, 2026-12-03)

**Context.** Where sockets sat was read from the drawing alone, a whole level at a time (`layout.runsDown`). User
request 2026-12-03: "it must be possible to put the connectors to the top/bottom/left/right of an individual node".

**Decision.** A node holds a side for its inputs and one for its outputs, each optional, chosen from its right-click
menu. It is how a person arranged the drawing, so it lives in the layout sidecar (`sides:`) beside the groups, never
in the YAML. Without a choice the level's direction decides, as before. A parameter's socket stays on its row: spread
along an edge, a card's many parameters would be unlabelled dots. A subgraph's `<in>` / `<out>` is no step and gets
none of a card's commands, but it has connectors, so its menu offers the one kind it has and a selected pill moves with
the selection.

**Rejected.** One orientation per node (four presets): it cannot say "in from the top, out to the right", which a chain
that turns a corner needs. A side per socket: a menu per dot, for a need nobody named.

**What you may change.** The menu's wording, how sockets share an edge. A sidecar with a `sides:` block is refused by
an earlier streamstudio, which knows no such block. Pins: `tests/test_connector_sides.py`,
`tests/test_canvas.py::TestConnectorSides`, `frontend/src/__tests__/sides.test.ts`.

## VS Code shows the files, the editor reads them back (`vscode.py`, `Studio.open_in_vscode`, `App.followDisk`, 2026-12-03)

**Asked.** Launch VS Code from the editor and view or edit a graph's YAML there.

**Decided.** The server starts VS Code's command line on a file of the graph (`code --goto file:line:col`); VS Code is
the second editor of the same files, and the editor's existing rule decides who wins: a document holding nothing
unsaved is read again, one holding unsaved work is kept and its Save refused. So the page asks before opening unsaved
work, and reads the graph again when the person comes back to it.

**Measured before.** `changed_on_disk` compared only the texts the editor HOLDS, and a file an `include:` brings is
held only once an edit touched it: a graph including `prep.steps.yaml` showed `mode: L` after the file said
`mode: RGB`, with Revert greyed. The drawing now keeps what each such file read as (`_note_spanned`) — keeping it holds
nothing, so Copy and the other read-only operations behave as they did.

**Rejected.** A `vscode://file/…` link the browser opens: it names a path of the SERVER's machine to the browser's, and
needs no answer, so a missing VS Code is silence. A text editor inside the page: VS Code is what was asked for, and a
second YAML editor would need the document's refusals while typing. Polling the disk while VS Code is open: the focus
coming back is when the person looks. Saving unasked before opening: Save is the person's gesture.

**What you may change.** The command line's search, the question's words, a poll beside the focus. What must hold: the
page never names a file or a command; unsaved work is never replaced by a file read from disk.

## A sequence is a box of runnables chained in list order, and a drag in it moves the member in the list (`RunnableList`, `Document.move_member`, `sequences.ts`, `POST /api/graphs/<name>/steps/move`, 2026-12-03)

**Context.** A workflow is a `Sequence` whose `steps` are runnables run in list order. Measured 2026-12-03 on a
workspace workflow (a `Sequence` of two `Require` and four `RunConfig`): the `Sequence` card had six inputs
`steps[0]` … `steps[5]`, each step a card wired into one by a `list` wire and placed wherever the sidecar put it; the
run order showed only in the input names, and adding a runnable with a step selected wrote a new top-level card
instead of a step. The user asked for "a group … the runnables connected to each other, a bit like the ops connect".

**Decision** (the user's approval 2026-12-03 of the drawn proposal). A list kwarg of a runnable whose every item is a
runnable WRITTEN IN PLACE is a SEQUENCE (`RunnableList(holder, slot, members)`, `Model.sequences`, an inner one listed
before the one holding it). Consecutive members are joined by a derived `then` wire (`then` output → `after` input,
type `Run`); it is never saved, and removing or drawing one is refused (`WIRE_IS_THE_ORDER`) — the order is the list.
A sequence is an op list for every edit: `_op_member`/`_op_list` accept it, so `add_step` after a member or into the
list writes a member in the list's own style, a removal takes the comment above with it, and later members shift. An
op added to a sequence (and a runnable to an op list) is refused naming both (`_refuse_misfit`). `move_member` cuts a
member's lines (comments above included) and writes them before the member at the target place (moving up) or after
it (moving down): ONE edit, no shift map — every member keeps a place, only names change. A member's name is its place,
so what the sidecar holds under it (a box's direction, connector sides, groups, a place) is re-keyed in the new order,
all names at once (`_reorder_members`), and the history entry keeps the order (`_Entry.orders`) so undo and redo walk
it. Measured before, 2026-12-03: a turned box dragged to the second place ran left to right again, its direction left
on the step that took its name. The page draws each outer
sequence as a React Flow parent node (`sequence`), the holder's card first and each member's column left to right,
cards written in a member below it, a member holding a sequence a box in its column (`sequences.ts`); children are
placed RELATIVE to their box from measured sizes (`refitSequences`), so the sidecar keeps only the outer holder's
place and the box's corner is `HOLDER_OFFSET` up-left of it. A member dropped in its box asks for the place counted
by the other members whose centre is left of its own (`dropIndex`), then snaps back to the answer's drawing.

**Rejected.** A subgraph (a sequence's members are not a flow's steps, and a box drawn round them changes no text);
`then` wires as the editable order (a drawn wire would have to express insert-and-shift, and an undrawn one would
leave a member nowhere); a sidecar place per member (the order would be two truths).

**What you may change.** The box's look, gaps and title. What must hold: a sequence is derived from the text, never
written; a `then` wire is never saved; a move is one edit that leaves every other line byte for byte; a list holding
anything but runnables written in place is drawn as before. Pins: `tests/test_sequences.py`,
`frontend/src/__tests__/sequences.test.ts`.

## A stream is a box from source to sink, and the sink is no input of the runnable (`StreamBox`, the `feed` wire, `sequences.boxShape`, 2026-12-03)

**Context.** Measured 2026-12-03 on a `DatasetProcessor` holding a `Stream` (a `FilesSource`, three ops) and an
`HDF5Sink`: 7 cards and 8 wires. Every wire but two pointed into a holder — the source into `stream.source`, each op
into `stream.ops[i]`, the Stream and the sink into the runnable's `stream` and `sink` — and only the two `record`
wires between the ops followed the records; nothing joined the source to the first op or the last op to the sink. The
user asked, the same day the sequence box landed, for "something similar for a stream", and found it "weird for a
runnable to have the sink as an input since it consumes the records".

**Decision** (the user's approval 2026-12-03 of the drawn proposal). A Stream whose every `ops` item is an op written
in place, holding an op or a source written in place, is a STREAM BOX (`StreamBox(holder, stream, slot, members,
source, sink)`, `Model.streams`). A runnable holding ONE such stream in place and at most one sink in place (and no
sequence) is its holder and the sink ends it; else the Stream holds itself and has no sink. A stream read in another
node's `source` slot is no box (it stays a card in that stream's source column). Derived `feed` wires (type `Record`)
join the source to the first op and the last op to the sink (the source straight to the sink without ops), on a
`record` output added to the source and a `record` input added to the sink; they are never saved, and removing or
drawing one is refused (`WIRE_IS_THE_STREAM`, the `Record` type refusal). The page draws the box with the sequence
box's machinery (`sequences.ts`: a stream box is one more list, `isStream`): the holder's column holds the holder and
the Stream's card, then the source, the ops (moved by a drag through `move_member`, as members are) and the sink. The
`ref`/`list` wires from the box's parts into its holder or its Stream are left out on the page with the handles only
they use (`boxShape`) — the model keeps them, so every route, trace and wire edit reads the document as before.

**Rejected.** Moving the sink into the stream's `ops` in the text (a `RecordSinkOp`): it changes what runs, and the
YAML is the truth. Turning the runnable's `sink` wire round (sink as a reader of the runnable): the wire would no
longer be the `sink:` line it stands for. A new socket kind for the sink: sockets come from recordstream, and
`Record` is what flows.

**What you may change.** The box's colour and its badges. What must hold: a box is derived from the text, never
written; a `feed` wire is never saved; the holding wires stay in the model; an op's move is one edit that leaves every
other line byte for byte; a stream that holds an op by `!ref:` is drawn as before. Pins: `tests/test_stream_boxes.py`,
`frontend/src/__tests__/streamboxes.test.ts`,
`tests/test_canvas.py::TestLoading::test_every_wire_of_the_model_is_an_edge_but_what_a_stream_box_holds`.

## A box runs left to right or top to bottom, chosen per box (`directions.ts`, `sequences.placeDown`, `PUT /api/graphs/<name>/directions`, 2026-12-03)

**Context.** A sequence's box ran left to right only: three steps with a condition each were 1,300 px wide, and the
wire from a condition under its step looped round both cards. With connector sides chosen per node the `then` sockets
still sat left and right of the title.

**Decision** (the user's "Build it now" 2026-12-03 to the drawn proposal). Each box — a sequence's or a stream's —
holds a direction in the layout sidecar (`directions: {holder: top-to-bottom}`; left to right is no entry), chosen
from the holder's menu, which the title bar opens. Top to bottom keeps the holder's column at the left and makes every
further column a row: its head in one column, the cards written inside it beside it, one place further right per level
of nesting (a member's box stands in the head column and sets no column's width). The `then` wires leave a card's
bottom and arrive at the next one's top, `SEQ_RUN_X` in from the left edge, so they run straight whatever the cards'
widths; a stream box's `record` and `feed` sockets move there too, and a wire from a card beside a row leaves its left
and enters the right of the card it is read by (`boxFaces`). A side the person chose wins. Cards in such a box ignore
the level's direction. The server's first layout stacks a turned box's rows (`layout._rows_down`), so a card nobody
placed lands under the box, not in it.

**Update 2026-12-03: a turned box makes room for itself** (`clearance.clearTurned`). A box keeps its corner when it
turns, so it changes shape where it stands, and the cards a person placed stayed where they were: turned down, the
box lay over the card under it. Now what the turned box would cover and did not before — a card, another box (by its
holder's place), a group (by its members' places, and its bounds when sized) — moves down when the box grew taller,
right when it grew wider, to `CLEAR_GAP` past the box, and so does everything beyond it that overlaps it across that
way, so nothing moved lands on anything else. The places are written with the direction and recorded in the same
timeline entry (`moved`), so one undo takes both back. Rejected: drawing the covered cards elsewhere without writing
their places (the drawing would no longer be the sidecar's); moving the box instead (its corner is where the person
put it); pushing only the covered card (the one under it would then be covered). Under a scope a turn moves nothing:
that drawing is not the graph's alone.

**Rejected.** Moving only the `then` sockets to the top and bottom: the steps still side by side, each wire loops. The
cards of a step under it, as left to right: the order wire would cross them. One direction per level or per graph: the
box is what the person is looking at, and a nested box often wants the other way. Following *Arrange top to bottom*:
arrange never places what a box holds.

**What you may change.** The gaps, where the cards beside a row stand, the menu's words. What must hold: the direction
is never written into the YAML; the order stays the list; a box without an entry is drawn left to right. An earlier
streamstudio refuses a sidecar that has the block. Pins: `tests/test_box_directions.py`,
`tests/test_canvas.py::TestBoxDirections`, `frontend/src/__tests__/boxdirections.test.ts`.

## What a top-level key hands a parameter by its name is drawn (`_handed_by_name`, `Param.by_name`, the `named` wire, 2026-12-03)

**Context.** confluid hands a top-level key to every same-named constructor parameter its card spells nothing for, a
config's file-selection settings among them (`sets: [!class:…]`, `pattern: [...]`, `max_files_per_folder: 0` beside a
`FileSelection` reached only by the comment "the selection's settings above reach it by their names"). The model is
derived at confluid's `document` stage, before that hand-over, so the canvas drew none of it. Measured 2026-12-03 on a
domain's dataset-standardization config: the selection card showed `pattern = **/*` (the class default) and an unwired
`sets` while a run read four globs and a dataset; on a class-signal extraction config, 13 parameters of three cards
showed defaults the run never read. The user read the top-level `sets` as unused. User request 2026-12-03: the editor
draws the link, and still under a scope that sets it to something else. It also closes the backlog item of 2026-10-05
(a card added beside a top-level key of one of its parameters' names receives it at load, drawn as no wire), whose
options were refuse, draw, or document.

**Decision.** After deriving (and after a settings file is applied), `derive` loads the same texts and scopes to
confluid's `settled` stage and walks its markers (`_handed_by_name`), matching each to its card by location
(`format_yaml_loc`). A parameter a card does not spell (not `spelled`, no `ref`, no wire the text draws into it) that the
settled reading fills with the TOP-LEVEL key of its name is the key's: a plain value equal to the key's settled value
is laid on the card with `Param.by_name = <key>`; a card is the key's only when it is the key's very marker (confluid
hands over the same objects: measured, a list is a copy whose members are the key's markers), and each such card gets
a `named` wire into the parameter (a field: one socket, `Param.by_name_cards` names them) or into a named slot's
member sockets (`sources[0]`, `sources[1]`, as a `list` wire is drawn). A field the graph's `app:` block names is left a
setting. The editor makes no rule of its own: what confluid does not hand over (measured: a single top-level card beside
another card's slot of its name) draws nothing. `set_param` and the map editor refuse a by-name field
(`BY_NAME_FIELD`), `remove_wires` a `named` wire (`WIRE_BY_NAME`): the key may reach several cards, and a value written
on one card would leave it — and every scope setting the key — behind. Under a scope `Document.under` derives the
scoped texts the same way, so the scope's value is handed over and `_deliver` marks it; a scope that replaces the key
by a reference to another key (`sets: [!ref:folder]`) shows the value AND the key's spelling, `Param.by_name_spelled =
"[!ref:folder]"` read from the document stage (`_reference_spelling`; the page shows `[!ref:folder] = [""]` — the value alone hid that `folder` is what to
change), and the card it replaced is in `removed`. Cost measured on
three domain configs: 4 to 17 ms more per derive (14 → 31 ms on the largest).

**Rejected.** Writing `sets: !ref:sets` into the card for the person: the user's file stays as written, and a reference
is the editor choosing a spelling. A card per by-name key wired to its readers: the key is already drawn (a card, or a
value no card draws), and the wire or the value on the reader is what was missing. Allowing a by-name field to be
typed in: confluid would take the card's value over the key's, silently cutting the card loose from the key and from
every scope that sets it.

**What you may change.** The wire's and the field's colour, the label (`← sets[0]`, the value) and the title. What must
hold: the hand-over is read from confluid's settled reading, never inferred from names alone; the drawing writes
nothing; a declared setting stays settable. Pins: `tests/test_by_name.py`, `frontend/src/__tests__/model.test.ts`.

## An empty `steps` list is a sequence with no member, by the parameter's name (`RUNNABLE_LISTS`, `_open_for_steps`, 2026-12-03)

**Context.** The sequence box (record above) recognised a sequence only by its members: a list whose every item is a
runnable written in place. A `Sequence` with no step had no box. Measured 2026-12-03 on `runnable: !class:…Sequence {}`
and on `steps: []`: the card showed a `steps` field of type `object` (`null` / `[]`) and no socket, and a runnable added
with the `Sequence` selected — or with nothing selected — was written as a new top-level card
(`require: !class:…Require {}`) beside it. The user: "how do I draw an empty sequence? this does not seem to work".

**Decision.** `Sequence.steps` is annotated `Optional[List[Any]]` (an item may be a deferred marker), so the type says
nothing about runnables; as for the engine slots (`_NAMED_SLOTS`), the NAME is the honest signal. A runnable's
parameter named in `RUNNABLE_LISTS` (`steps`) and annotated as a list is a `RunnableList` with no member when its value
is not written, `None` or empty — its field goes, the page draws the box with the holder alone and a dashed place for
the first step. The op-list path takes it as any sequence (`_op_list` skips the "takes no list" socket check for a
sequence); the first member is written in a block list (`steps: []` and a bare `steps:` become one, a missing key is
added). A holder written in braces on one line is opened into a block mapping in the SAME edit (`_open_for_steps`:
each pair as written, one per line, a comment after the braces kept on the holder's line), because a Sequence's steps
on one line would grow to the right with every step; a holder in braces over several lines is left as it is.

**Rejected.** Every runnable's `List[Any]` parameter as a sequence: a trainer's `callbacks: Optional[List[Any]]` would
be drawn as an empty box. Keeping the braces and writing `{steps: [!class:… {}]}`: correct YAML, one line per graph.

**What you may change.** The list of names (a runnable whose list of runnables has another name joins it); the hint's
words. What must hold: a written list is a sequence only when its items are runnables written in place; the first add
and the opening of a one-line holder are one edit, one undo. Pins: `tests/test_sequences.py::TestAnEmptySequence`,
`frontend/src/__tests__/sequences.test.ts` ("a sequence with no step yet").

## Several members dragged together move as one group (`Document.move_members`, `sequences.groupDrop`, 2026-12-03)

**Context.** A box's member dropped at another place moves there in the list (record "A sequence is a box"); several
selected members dragged together snapped back and changed nothing (`alone.length !== 1`), listed as not covered yet.
The user picked it from the open actions.

**Decision.** Members of ONE list dragged together go side by side, in list order, the first of them at the place
counted by the other members whose centre is left of the middle of the dragged ones (`groupDrop`; `dropIndex` is its
one-member case). The server rewrites the list's run of member blocks in the new order (`move_members`: each block is a
member's lines with the comments above it, `_member_start`/`_member_stop`, so the list's own comment above its first
member stays first) — ONE edit, every other line byte for byte; `move_member` is its one-member case; an order that
does not change writes nothing. `POST …/steps/move` takes `{nodes, index}` beside `{node, index}`. Members of two lists
(a box and a box inside it) say no one place and snap back; a card that is no member (a condition card) dragged along
snaps back while the members move.

**What you may change.** Where the group lands (the middle of it). What must hold: one edit, one undo; members keep
their list order among themselves. Pins: `tests/test_sequences.py::TestMoveSeveralMembers`,
`frontend/src/__tests__/sequences.test.ts` ("members dragged together").

## Delete removes a card, and a runnable's slot takes the card picked for it (`_remove_card`, `_add_in_slot`, 2026-12-03)

**Context.** Measured 2026-12-03 on a graph of the user's: a `DatasetProcessor` and a `Stream` added from
the canvas were written `dataset_processor: !class:…DatasetProcessor {stream: !ref:stream_2 , show_progress: true}`
and `stream_2: !class:…Stream {}`. Delete refused both (`'stream_2' is not a flow step (the steps are: [])`):
`remove_step` knew flow steps and list members only, so a card the editor could add, it could not remove. And the
Stream, a card of its own read by `!ref:`, was never the runnable's stream box — a box needs the Stream written inside
the runnable, which no gesture wrote. The user asked to fix both.

**Decision** (the user's go, 2026-12-03). (1) `remove_step` hands a CARD — a top-level key, or a card written in a
slot of another card on the main level (`_is_card`) — to `_remove_card`: its lines (or its pair) go, and every
`!ref:<card>` that reads it whole goes with it, its pair or its list item, in ONE edit; the required inputs it fed are
left open on purpose (`_commit(allow=…)`). (2) A wire dragged out of a RUNNABLE's single slot and dropped on empty
canvas writes the card picked INSIDE the runnable, in that slot (`_add_in_slot`), a one-line holder opened into a block
first (`_open_for_steps`); `verify` refuses a card whose output does not fit the slot. (3) A Stream whose `ops` is
empty or not written is a stream box with no op once a runnable holds it, and its first op opens its braces into a
block list — as an empty `Sequence` is a box its first step is added to. (4) A runnable that reads its Stream and
sink by `!ref:<card>` holds their box as one holding them in place does (`hold_stream`, `stream_holders`) — the user's
graph drew the Stream as a box of its own and refused a wire from its last op to the sink (no `record` input); a
Stream two runnables read stays its own.

**Rejected.** Writing every new card in place: a card of its own is the user's design for values, sources and other
cards (2026-10-05) — only a runnable's slot, where the box is, takes the card. A "Move into…" gesture that inlines a
card read by `!ref:`: two gestures for one result; Delete plus a drag out of the slot does it. Removing a card some
text reads inside a value (`"${ref:files}"`) by rewriting that text: the line is the person's; it is refused, located.
(confluid reads no key of a card, so no `!ref:<card>.<key>` exists to handle.)

**What you may change.** The refusal lines. What must hold: a removal is one edit and one undo; a `!ref:` that reads
the removed card never survives it; a card dropped from a runnable's slot is written in that slot or nothing is
written; an empty Stream of its own stays a card. Pins: `tests/test_removing_a_card.py`,
`tests/test_stream_boxes.py::TestAStreamWrittenIntoItsRunnable`, `::TestARunnableReadingItsStreamByRef`.

## The strip takes a row of its own, and a cut-off value is shown on hover (`.canvas-stage`, `scopes.fullValue`, 2026-12-03)

**Context.** The strip of a scope or of a step lay over the canvas: with a step's settings in it (long paths) it wrapped
to three lines and more and covered the cards under it. And a marked row showed about 15 characters of a path in its
96 px box, which, being disabled, cannot be scrolled — the one value the person looks for after opening a step.

**Decision.** The strip is a flex row of the canvas above `.canvas-stage` (React Flow and the breadcrumb), capped at
30% of the canvas's height and scrolling beyond; a long setting wraps inside its chip. A read-only row whose value is
longer than the row shows carries it in a box that appears on hover, above the row (the row's native title, saying why
it is read-only, opens below the pointer). The hovered card is raised over its neighbours.

**Rejected.** A taller row showing the whole value: `layout.card_height` is an upper bound the first layout stacks by.
A wider card: columns are placed for the card's width, and the next one would be covered. The value in the row's title
alone: a native tooltip waits, and mixes the value into the sentence about the lock. Moving the cards down by the
strip's height under an overlaid strip: the strip's height changes with the page's width.

**What you may change.** The cap, the length from which the box appears (`ROW_SHOWS`), its looks. Ticking the first
scope now shifts the drawing down by the strip's height. Pins: `tests/test_canvas.py::TestTheCanvasOfAConfigAStepOpened`,
`frontend/src/__tests__/scopes.test.ts`.

## The model and the edits are recordstream's; the editor's document adds history, Save and layout (`Document(Graph)`, 2026-12-04)

**Context.** `Document` held three things in one class: the model derived from the YAML, the edits that patch it, and
the editor's own state (undo, the saved baseline, the layout file). A script or a tool that changes a graph — add a
step, move a wire — needed the editor installed to reach the first two.

**Decision.** The model, its check and every edit moved to `recordstream.flow.document` (class `Graph`).
`streamstudio.document.Document` is a subclass that keeps what only an editor has: `undo` / `redo`, `dirty`, `save` /
`save_as` / `save_settings`, `changed_on_disk`, `follow_settings`, `open_shipped`, `moved`, `held` / `from_held`, and
positions, groups, sides and directions. `Graph._commit` checks an edit and then calls hooks that do nothing there;
`Document` overrides them: `_accepted` adds the history entry and the first-held baseline, `_renamed` re-keys and pins
the layout, `_members_shifted` / `_members_reordered` move a list member's places, `_fresh_settings` follows the
settings file on disk, `_derived` notes the included files, and `_one_edit` joins several edits into one history
entry. `replace_text` clears the history after the base accepted the text.

**What you may change.** What `Document` keeps around an edit. Not: a rule of the model or of an edit in this
package — it is changed in recordstream, where its test is. The tests that need only a `Graph` live there
(`recordstream/tests/test_flow_document_*.py`); the ones here use the history, Save, the layout or the routes. Pins:
`tests/test_document.py::TestHistory`, `tests/test_layout.py`, `recordstream/tests/test_flow_graph.py::TestHooks`.
