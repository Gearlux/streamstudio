# Architecture decisions

Design rationale for mechanisms whose existence or shape is not obvious from their name or the
user docs. Each record: Context → Decision → Consequences → Example → What you may change.
User-facing usage lives in the README and the topic pages beside this file (`editor.md`, `settings.md`,
`hosting.md`, `api.md`, `development.md`); agent-facing rules in `AGENTS.md` — this file answers
"why does this mechanism exist?".

## The standalone editor is served by portail

**Context.** The editor's command line held its own serving code: a port probe, a scan for the process listening on a
port, a stop (SIGTERM, then a kill) and the signal handling that keeps unsaved work on the way out. Its `stop` ended
WHATEVER listened on the port, there was no way to list running editors, and none to start one detached. portail, the
framework a workspace web app is served by, holds all of this once: a server is found by what it answers (`/api/meta`
names the app), and a listener that does not answer as the app is refused, never signalled.

**Decision.** `cli.py` says who the editor is (`SPEC`), what it serves (`Folder`: the graph folder IS the workspace,
`AppSpec(workspace="folder")`) and what is its own; everything else is portail's.

- `open` (the default) and `restart` are the editor's commands, because they carry `--templates-dir`: they call
  portail's `lifecycle.open` / `lifecycle.restart` with `options={"templates_dir": …}`, which rides `Folder.options`
  into a background start and a restart. `list` is registered by portail. `stop` wraps portail's: it asks every running
  editor what it holds unsaved BEFORE the stop and, for each one gone afterwards, reads the recovery file back and says
  where the work is.
- The unsaved work is kept by `Hooks.leaving` (`cli._keep_unsaved_work`); the page check runs in `Hooks.prepare`
  (`cli._page_checked`, in the terminal), and its outcome reaches the serving process through the environment.
- The standalone app is the editor's own Flask app with portail's shell mounted after its routes
  (`mount_shell(…, index=False)`); `/api/workspace` stays the editor's. A host that mounts the editor's blueprint gets
  none of this.
- The page's ↻ and ⏻ are the shell's. The page loads the shell's script from beside itself (`portail/shell.js`, a
  relative address, so it holds behind a path proxy) and hands it one slot in the bar (`frontend/src/shell.ts`). So ↻
  is `streamstudio restart <port>` and ⏻ is `streamstudio stop <port>`: the same `Hooks.leaving` keeps the unsaved
  work, and every open tab is told.
- The page asks for the script only where it is served: `GET /api/workspace` answers `shell: true` when the app routes
  `/portail/…`, and the slot exists only for a page that is not `?embed`ded and has no host (`wantsServerButtons`). In
  a host's panel the server is the host's, and stopping it is the host's button.

Rejected: a stop and a restart route of the editor's own (a second way out beside portail's — the recovery file would
be written by two paths); probing for the script with a request and ignoring the 404 (the console line is the
browser's, a page cannot silence it; measured: an app mounting the editor answered 404 and 127 browser tests failed
their zero-console-errors gate); a build-time switch (one built page is served standalone and mounted).

**Consequences.**

- `stop` and `restart` never signal a program that is not the editor; a server is named by its port or its folder.
- `list`, `--background`, `--auto-port` and `--browser` exist. Two editors on two ports are independent, and two on
  one folder are told apart by their ports.
- `portail` is a dependency; `psutil` is not.
- The state folder `~/.streamstudio` holds portail's registry of running editors (`servers/`) and the folder served
  last, beside the templates.
- A restart of a port serves with the templates folder the running editor has.

**Example.**

```
$ streamstudio graphs --port 8191 --background
$ streamstudio list
8191  /home/me/graphs  http://127.0.0.1:8191
$ streamstudio stop 5432
Error: port 5432 is held by something that is not streamstudio (pid 801 postgres) — not stopping it
```

**What you may change.** What the editor's own commands take and say. Do not define a port probe, a process lookup, a
stop or a signal handler in `cli.py` again, and do not answer `/api/meta` from the editor's blueprint — a host's app
is the host's. Pins: `tests/test_built_on_portail.py`, `frontend/src/__tests__/shell.test.ts`.

## The graph document is the truth; the canvas is derived and edits are located text patches (`streamstudio.document`)

**Context.** An earlier editor, removed before the first release, kept TWO documents of every graph: a canvas file
and the confluid YAML a converter produced from it. Three things went wrong, each measured (`docs/rewrite.md` §2.1,
§6, §9):

- **A canvas file stores a node's values by POSITION.** When `Refuse(max_band_hz, max_duration_s, hint)` gained
  `note` as its FIRST parameter, every saved canvas re-opened one slot off (`{'note': 25000000.0, 'max_band_hz':
  0.025, …}`, the hint lost), while the YAML, keyed by name, shifted nothing.
- **Re-dumping a loaded document loses what the loader never kept.** `confluid.dump` of a 24-step pane graph: 275
  lines with 148 comment lines → 179 lines with 0, and `root: $DATA_ROOT/pets` → the resolved path.
- **A graph's boundary needs a root key that collides with nothing.** A top-level `source:` key beside a class whose
  constructor has that parameter is BROADCAST into it: a root named `source` next to a source-less `Stream` made
  `Stream.source` the contract object. So the root key is `contract`, the class-vocabulary slot is `classes`
  (`recordstream.ops.contract.CLASS_VOCABULARY_SLOT`), and the contract refuses a slot named after a parameter of any
  class the graph uses.

**Decision.** One document.

- **The model is derived.** The document holds the YAML text and derives a `Model` — nodes with typed sockets, wires,
  located problems — from `confluid.load(path, until="document", texts=…)` (markers kept, each stamped
  `file:line:col`) and the declarations that already exist: `recordstream.algorithm_spec`, an op's
  `consumes`/`produces`/`flags`/`reports`, `confluid.input_specs`/`output_specs`/`to_pydantic`,
  `GraphContract.inputs`/`outputs`, and the `recordstream.items` registry for socket types.
- **Every edit is a patch of the TEXT** at the marker's location, through recordstream's `flow.yamltext.YamlText`.
  PyYAML's composed tree (`yaml.compose` with the SafeLoader: any tag is tolerated, no constructor runs) has a start
  mark per node, and those marks coincide with confluid's stamps, so a marker's `file:line:col` names exactly one
  composed node and the edit is expressed against its spans.
- **A refused edit changes nothing.** The patched text is re-derived; if it no longer loads or `check()` gains a
  problem, the edit is refused with the located message. "Gains" compares the problems' messages with every location
  taken out, COUNTED (`_gained`): comparing whole messages refused an edit that only moved an existing problem from
  `:6:9` to `:9:9`; counting still catches a second copy.
- **`check()` also BUILDS** the document once deriving found nothing: a document that derives but does not build — a
  value the class's own constructor refuses — is ONE located problem, never a clean check followed by a failing run.
  A load problem is located where the error IS (`_load_problem`), never by a pattern matched on the message: a path
  may hold spaces, and a pattern that stops at the first space names another file or no line.
- **Positions never enter the document.** They live in a sidecar `<graph>.layout.yaml` keyed by node NAME, and the
  graph loads and runs with the sidecar deleted.
- **Node names are the engine's** (`recordstream.flow.Tracer`): a `flow:` step by its key, a list member `path[i]`, a
  nested marker by its document path, the contract root by its key.

The model, its check and the edits are recordstream's class `Graph`; `Document` adds what only an editor has ("The
model and the edits are recordstream's").

**Consequences.** Comments, `$VAR` spellings, key order and number formats survive every edit: one line differs per
`set_param`, pinned. Values are keyed by name, so a constructor change moves nothing. A refusal is located. The costs
are the patcher's: a multi-line block VALUE is replaced by one flow-style line, so a comment INSIDE that value is the
one thing a patch may lose; and a node's rename must re-key the sidecar in the same operation, or its entry is
orphaned (`layout.stale_positions` reports what is left). The undo history is a ring of whole texts per document,
shared by canvas edits and agent edits, because both are text patches.

**The first layout stacks a column by each card's height (`layout.card_height`).** `layout.layered_layout`, and
`layout.positions` for a node the sidecar does not name, place the next card of a column at the previous card's y plus
`max(ROW_DY, card_height(previous) + CARD_GAP)`, rounded up to the canvas's 10-px snap grid (`layout.GRID`, React
Flow's `snapGrid`: a corner off it jumps on its first drag). A fixed pitch of `ROW_DY = 200` drew every card taller
than about 180 px over the next one: measured on a pane graph, a 373-px card at (40, 40) left 8 px of the card at
(40, 240) visible, and 8 pairs of cards overlapped over 32 graph levels.

- The server never sees the drawing, so `card_height` ESTIMATES it from what `GenericNode.tsx` draws: 37 for the
  title, 24 per input socket, parameter and output socket, 20 for a note line, 26 for a subgraph's inner-steps bar.
  Calibrated on the page itself (every graph opened headless at 1400x900, each node's measured height beside its row
  counts): over 197 cards the estimate was exact on 195 and 1 px over on two — never under.
- `CARD_GAP = 17` is what `ROW_DY` leaves under the TALLEST card it fits (a five-row subgraph card, 37 + 5 × 24 + 26 =
  183 px), so every card that fitted the fixed pitch keeps its place: 25 of the 32 levels laid out byte-identically,
  the 7 that moved were the ones that overlapped.
- Rejected: the page sending its measured heights back (the graph answer carries positions before the page has drawn,
  and a layout that depends on an open page is no longer a function of the document); placing the unwired root where
  no step can be taller (it fixes one graph, not the other six levels).
- The estimate mirrors the card's CSS: a new row type, a taller widget or a changed font makes it stale, and only the
  browser test sees that, so such a change re-runs the calibration. `layout.py` reads only the model's shape (the
  counts come through `getattr` with a default; a node without them is a title-only card that keeps the fixed pitch).
  The page's *Arrange* (dagre over measured boxes) is separate.

**Example.**

```python
doc = Document.open("pane.yaml")                  # reads the text; parses nothing yet
doc.model.node("size").params["max_band_hz"]      # Param(value=25000000.0, spelled=True, …)
doc.set_param("size", "max_band_hz", 30e6)        # ONE line: '      max_band_hz: 25.0e6' -> '      max_band_hz: 30000000.0'
doc.save()                                        # every comment line still there; '$DATA_ROOT' still spelled
doc.set_param("count", "field", "image")          # ValueError: cannot wire decode.image (Image) into count.label (Label)
                                                  #             at pane.yaml:4:9: the types do not meet   (file untouched)
layout.card_height(model.node("known"))           # 1 input, 10 parameters, 3 outputs, the record in and out on one row: 349 = 37 + 13 × 24
```

**What you may change.** The patcher's spellings (block or flow form, how an inserted step is laid out), which
declaration a socket type is read from as long as it is a recordstream or confluid declaration, the first-layout
algorithm, the part heights and the gap (re-calibrated), the rounding. What must hold:

- the file is never re-emitted from the loaded object graph; a refused edit writes nothing; node names are the
  engine's names; positions stay out of the YAML;
- the height estimate is never below a drawn card; `ROW_DY` stays the MINIMUM pitch; `CARD_GAP` is `ROW_DY` minus the
  tallest card shape that fits it (`::TestTallCards::test_no_card_shape_the_fixed_pitch_fitted_moves_the_next_card`
  enumerates the shapes); `layout.py` imports nothing of this package's document.

Pins: `tests/test_document.py::TestSetParam::test_a_setting_goes_to_the_settings_file_and_a_parameter_patches_one_line`,
`recordstream/tests/test_flow_document_document.py::TestProblems`, `::TestAFolderWithASpaceKeepsTheLine`,
`::TestAMissingIncludedFile`, `tests/test_layout.py` (`::TestCardHeight`, `::TestTallCards`,
`::test_bte_views_first_layout_overlaps_no_two_cards_of_a_column`), `tests/test_canvas.py::TestFirstLayout`.

## The canvas page is a build artifact beside the package, and a drawn wire is the server's to spell (`frontend/`, `streamstudio.app.page_blueprint`)

**Context.** The canvas is a React Flow page over the document routes (`docs/rewrite.md` §2.3). Two things had to be
decided before its first line: how the page is served so one build works standalone and under a host's prefix, and
what a wire the user DRAWS means — a Stream's record wires ARE its `ops:` order, a flow's are `from:` / `bind:`, a
contract's are `!ref:`, so a page that added a wire by a rule of its own would invent semantics the document never
stated. An earlier attempt had gitignored the whole `frontend/` tree, so even the source was invisible to git.

**Decision.**

- **The source is committed** under `frontend/`. Where the BUILD lives is decided by "The built page is committed
  inside the package": `streamstudio/canvas`, which `web_dist()` answers when its `index.html` is there.
- **`page_blueprint(dist)` serves `/` and `/<file>`** from the build, or a placeholder that names the build command
  and lists the API routes; it decides at every request ("The canvas page builds itself at a server's start").
  `create_app(graph_dir, web_dist=…)` takes the directory, so a test asks for either page deterministically.
- **One bundle serves at `/` and under any mount prefix:** the page is built with `base: './'` and reaches the API
  through RELATIVE paths (`api/graphs`).
- **The type test the page applies while dragging is the model's own.** `GET /api/types` serves recordstream's
  `flow.document.supertypes()` — the `_meets` rule as a table — and the page's `compatible(a, b)` is identity, the
  wildcard, or `types[a]` containing `b`. A mismatch never becomes an edge.
- **What a drop whose types meet becomes is the SERVER's to decide.** The drop is sent to `POST …/wires`; the server
  saves it in the document's own spelling or refuses it in one line, and the page draws no edge of its own ("A drawn
  wire is saved in the document's own spelling").

**Consequences.** Every element the page renders is addressable by `data-*` (`data-node`, `data-socket`, `data-type`,
`data-kind`, `data-param`, `data-problem`, `data-toast`, `data-saves`), so the playwright suite reads the SPEC and
never a class name. The server, which reads the document, is the one place a wire is spelled.

**Example.**

```python
app = create_app(graph_dir)                          # web_dist() -> streamstudio/canvas when it holds index.html
client.get("/")                                      # the built index.html, or the placeholder naming the build command
client.get("/api/types").get_json()["Stream"]        # ["Source"]  — the page's compatible("Stream", "Source") is True
```

```
drag decode.image -> count.label  : isValidConnection False -> no edge, no toast, file unchanged
drag decode.image -> boost.image  : POST …/wires -> 400 "The editor can't save wires in this kind of graph yet." — no edge
```

**What you may change.** The toolchain versions, the widget mapping, the toast wording. What must hold: the page is
derived from the model the routes serve and writes only through them; the type test is `supertypes()`, never a table
typed into the page; a wire is spelled by the server or not written; the source is committed, and the build with it.
Pins: `tests/test_canvas.py`, `tests/test_app.py::TestTypes`, `tests/test_app.py::TestMounting`,
`frontend/src/__tests__/model.test.ts`.

## Undo is two histories under one gesture: the document's text history on the server, the layout's on the page (`frontend/src/history.ts`)

**Context.** The canvas changes two different things. A parameter, a step, a rename change the DOCUMENT — the YAML,
which keeps a ring of whole texts per open document (`Document.undo`), shared by every client of the routes, an
agent's tools included. A move, an arrange, a group change the LAYOUT — the sidecar, which the document never sees.
Snapshotting React Flow's two arrays on the page cannot serve both: a page-side copy of the text would restore a
document out of step with the file an agent just edited, and the server cannot undo a move it never recorded as an
edit.

**Decision.** One gesture, two histories.

- A document edit is recorded on the page as a bare MARKER (`{kind: "document"}`); undoing it is `POST …/undo`, which
  answers the text the document's own history holds.
- A layout change is recorded with its before and after (`{kind: "positions" | "groups" | "layout" | "sides" |
  "directions", before, after}`); undoing it is the page writing the before back through the layout's own route
  (`PUT …/positions`, `…/groups`, …).
- The page's `Timeline` orders the two, so Ctrl/Cmd+Z reverses the latest thing the person did, whichever kind. When
  the page holds no entry — after a reload, or for an edit an agent made — undo still asks the server. A new entry
  drops the PAGE's redo side; the server keeps its own until its next edit.
- An operation that changes BOTH is a rename: the server's history entry carries the RENAME an edit made beside the
  texts before it, and undo and redo re-key the CURRENT positions and groups by it. They do not restore a stored
  layout, because the layout is the page's state: restoring would throw away a move made after the rename. (Undoing
  the text only laid the renamed node out afresh and left its group naming a member that no longer existed.) The page
  re-keys its own layout entries on a rename.

**Consequences.** An agent's `set_param` and a canvas edit sit in one text history, and either side's undo reaches
both. A move is undoable without touching the document's history: one Ctrl+Z restores the moved node and leaves the
edit made before it; the next restores the text and moves nothing.

**Example.**

```
set low_level 0.9 (POST …/param)   timeline: [document]
drag stream.ops[2] by (120, 80)    timeline: [document, positions{before (720, 40), after (840, 120)}]
Ctrl+Z                             PUT …/positions {stream.ops[2]: [720, 40]}      text unchanged
Ctrl+Z                             POST …/undo → low_level 0.5                      sidecar unchanged
Shift+Ctrl+Z, Shift+Ctrl+Z         POST …/redo, then PUT …/positions {… [840, 120]}
```

**What you may change.** The page's depth (`HISTORY_DEPTH`), which layout changes are recorded, the shortcuts. What
must hold: the page never restores document text of its own; a layout change never enters the document's history.
Pins: `tests/test_canvas.py::TestUndoRedo`, `::TestArrange`,
`::TestGroups::test_ctrl_z_undoes_a_grouping_on_the_pages_side_and_redo_puts_it_back`,
`tests/test_document.py::TestHistory`, `frontend/src/__tests__/history.test.ts`.

## A group lives in the layout sidecar only, stored as the page spelled it (`streamstudio.layout.Group`, `PUT /api/graphs/<name>/groups`)

**Context.** A group — a titled, coloured box that carries its members when dragged — is how a person arranges a
drawing; the pipeline does nothing different because two nodes are boxed. The document has no spelling for it, and
giving it one would make boxing two nodes a document edit (an undo entry, a re-validation, a diff in a pipeline
file) and make two graphs that RUN identically differ as files.

**Decision.** Groups are the sidecar's `groups:` block, beside its positions. A group is `{id, title, color, nodes}`
plus any key the page adds, written as sent and read back as written (the shape — a list of mappings — is checked by
line, nothing else). The server reads inside a group only to follow a node's name: `layout.rename_member` (a rename
is one operation over every reference to a node, its group membership included) and `layout.map_members` (list
members whose places moved). On the page the box is DERIVED from its members on every draw (`groups.withGroups`:
their absolute positions and measured sizes, the corner on the 10-px grid) and the members are React Flow children
with RELATIVE positions, so dragging the box moves them for free; the sidecar keeps ABSOLUTE positions, so ungrouping
moves nothing.

**Consequences.** A graph runs, exports and diffs the same with or without its groups, and deleting the sidecar
loses the drawing, never the pipeline. A group naming a node the model no longer has is kept and not drawn. Members
are NOT clamped into their box (`extent: "parent"`): measured, the clamp drew members up to 37 px off their saved
place for 0.1–0.8 s after a load, because the box is sized from assumed card heights before React Flow measures
them. The box follows the members instead, and a member dragged past the edge grows it.

**Example.**

```python
layout.write_sidecar(side, {"a": (40.0, 40.0)}, groups=[{"id": "g1", "title": "front end", "color": "#3b82f6", "nodes": ["a"]}])
layout.read_groups(side)                       # the same list, keys and order as written
layout.rename_member(layout.read_groups(side), "a", "z")[0]["nodes"]   # ["z"]
```

**What you may change.** The group's page-side fields, the colours, the padding. What must hold: groups never enter
the document; the server stores them as sent and interprets them only to follow a node's name. Pins:
`tests/test_layout.py::TestGroups`, `tests/test_app.py::TestGroups`, `tests/test_canvas.py::TestGroups`,
`frontend/src/__tests__/groups.test.ts`.

## The canvas is a React Flow page over the document routes, and every editor behaviour is a route call on the document, not a second model (`frontend/`)

**Context.** A canvas library that keeps a graph model of its own — a JSON of its own, values by position — is a
second copy of every graph, to be kept in step with the YAML by converters in both directions ("The graph document
is the truth" lists what that cost). The canvas needs what a node-graph editor is expected to have — typed sockets
refused while dragging, widgets on the node, a search palette, groups, undo/redo, pan/zoom/minimap/snap/multi-select/
copy-paste, auto-layout — WITHOUT a document model of its own. Fourteen libraries were measured (licence, release
and commit activity, framework, nine behaviours one by one; `docs/rewrite.md` §2.3). The ones with the most
behaviours built in are the ones that carry a model:

- **litegraph** had 8 of the 9, but was unmaintained, and its fork is archived and npm-deprecated.
- **Rete v2** keeps its own editor state across 11 separately versioned packages.
- **Baklava** has native subgraphs but is Vue-only in a React toolchain; **reaflow** lets ELK own every position, so
  the sidecar could not.

**Decision.** React Flow (`@xyflow/react` 12, MIT, React 18, built with vite). It is a diagram toolkit, not an
editor: it draws two plain arrays, `nodes` and `edges`, and calls back on every gesture; there is no model inside it
to keep in step. The page REDRAWS those arrays from the model the server answers after every document edit
(`modelToFlow`, node id = the document's node name), and each behaviour is a route call on the document:

| behaviour | how the page does it |
| --- | --- |
| typed sockets | `isValidConnection` over `GET /api/types` (subtypes meet) |
| widgets | `POST …/param` — one located line patch; the widget shows the server's value |
| palette, a wire dropped on nothing | `POST …/steps`, wired by the order the insert creates |
| a drawn wire | `POST …/wires` — the server spells it or refuses it |
| groups | the sidecar's `groups:` block; the box derived from its members every draw |
| undo/redo | the document's text history on the server + the page's layout timeline ("Undo is two histories") |
| copy/paste | the document's text ("Copy and paste carry the document's TEXT") |
| auto-layout | dagre on the page (*arrange*) or the server's layering (*columns*), saved as positions |
| save/load | none of the page's own — the document is saved by `POST …/save` ("Changes stay in the editor until Save") |
| collapse | a subgraph node whose inside the canvas opens in place ("A subgraph is one node outside") |

**Consequences.** Measured on a prototype with a synthetic catalogue: a palette of 400 entries opened in 6.9 ms, dagre
laid out 40 nodes / 39 edges in 9 ms, 60 nodes loaded in 72 ms. What React Flow leaves to the caller — the palette,
the widget mapping, undo, copy/paste — is this package's; React Flow 12 has no double-click event on the pane, so
the page listens itself and zoom-on-double-click is off. The cost of the document: a gesture the document cannot
spell is not available on the canvas. It is refused in one line (a wire in a flow: "The editor can't save wires in
this kind of graph yet."), and each such gap is a missing ROUTE, tracked in `TASKS.md`, never a page-side model.
Every browser test is pinned to zero console errors.

**Example.**

```ts
// the page never edits its arrays itself: it asks the document, then redraws what the server answered
const graph = await setParam(name, "stream.ops[1]", "low_level", 0.9);   // POST …/param → {model, text, positions, …}
const { nodes, edges } = modelToFlow(graph.model, graph.positions);      // node ids are the document's node names
```

**What you may change.** The library version, the widget mapping, the palette's layout, dagre's options, the bundle's
shape. What must hold: the page keeps no document of its own — no serializer, no page-side text history, no wire or
step it invents without a route — and one generic card component (`GenericNode.tsx`) renders every class; a group
and a box are frames around cards. A library that carries its own graph model (LiteGraph, Rete's editor state) is
the rejected alternative, not an upgrade path. Pins: `tests/test_canvas.py`, `frontend/src/__tests__/*.test.ts`.

## Changes stay in the editor until Save, and Save refuses to overwrite a file changed on disk (`Document.save`, `POST /api/graphs/<name>/save`)

**Context.** An editor that writes the file on every accepted edit cannot offer two things the menus need: Move to
its own file… makes a steps file nobody asked to write yet, and Revert needs a saved state to go back to. And a file
can change under the editor — a teammate, a `git pull`, an agent — which an editor that writes on every change
overwrites without a word. User choice: changes stay in the editor until Save, and ● says so.

**Decision.** Every editing route changes the in-memory `Document`; `dirty` says whether any text differs from what
was last written, or the layout was set since. Only `POST …/save` writes. The trace, the check and every derive run
the in-memory text.

- **Save compares first.** `Document.save` compares each file on disk with what the editor last read or wrote; any
  difference refuses the WHOLE save with the path (`CHANGED_ON_DISK`) and writes nothing. For an included steps file
  the message offers Revert only (`CHANGED_ON_DISK_INCLUDED`): a graph written by Save As would include the same file.
- **A Save writes all of its YAML files or none.** `_refuse_unwritable` checks every file before the first write (an
  existing file must be writable, a new one needs a folder that exists and can be written) and refuses in the words a
  failed write gives. The graph's own file is written LAST, so a failure no check can foresee (a full disk) never
  leaves a graph naming a steps file that is not there. Measured without it: Save wrote `run.yaml` saying `steps:
  {include: parts/prep.steps.yaml}`, then failed on the steps file, and `confluid.load(run.yaml)` raised
  `ConfigFileNotFoundError`. Rejected: refusing Move to its own file… in a folder that cannot be written — it takes
  back working in a folder you may only read until you choose to save. The sidecar is written after the YAML files
  and is not in the check (`TASKS.md`).
- **A load writes nothing.** A load hands confluid the graph's PATH and every file the editor holds, the graph's own
  text included, as `texts=` (`confluid.load(path, until="document", texts=…)`): confluid parses a held text in place
  of the file, through the same search, with every `file:line:col` naming the real path. So an `include:` naming a
  steps file that exists only in the editor loads. Rejected, both measured:
  - writing each held text into its place for the length of a load: the steps file sat in the graph folder during
    every check, was left there if the process died, and a read-only folder refused every edit (`PermissionError`);
  - parsing the graph's text in the editor and handing confluid the data: confluid names parsed data
    `<cwd>/string.yaml`, so a missing include was searched for in the editor's working directory and the message
    named no line.
- **One resolver decides every include** — confluid's search tiers, the including file's folder first; the editor
  keeps no second copy of that rule. The location of a missing include is recordstream's `_include_loc`: it matches
  the entry by every name confluid gives it (as written, and as resolved — `~` expanded), because confluid's message
  names what it RESOLVED.
- **One folder for every include read.** confluid names every file by its resolved path and reads a symbolic link's
  includes from the REAL file's folder, so every place the editor reads an include of the graph's own text itself —
  Copy's inlining, Save as template — starts there too (`Graph._folder`, never `self.path.parent`). Measured with the
  link's folder: the canvas showed one `prep.steps.yaml` (`mode: L`), Copy and the template took the other (`mode:
  RGB`). Node locations of a graph opened through a link name the real file; messages keep the path it was opened by.
- **One lock.** Saves, disk reads and loads run under one process-wide lock (`recordstream.flow.document.DISK_LOCK`):
  Flask serves threaded, a save empties a file before it writes the new text, and a load reads the includes the editor
  does NOT hold from disk. Measured: graph A saved a steps file 300 times while graph B, which includes it without
  holding it, was checked 352 times; without the lock 4 of B's loads read the file half-written, with it none.
- **What is held stays consistent.** An included file enters the held texts only when an EDIT changes it (a Copy or a
  template read goes to disk), and when it first enters, every older history entry gets the text it was read as —
  else an undo after Save left an included edit in place and the next Save wrote it. A positions write MERGES over
  what the editor holds (`PUT {prep: …}` then `PUT {mask: …}` used to put `prep` back at its laid-out place). Save As
  rebases relative includes (`rebase_includes`), so the new file names the same steps files.
- **A held file is matched by the path its include resolves to, spelled as written.** An include respelled
  `PREP.steps.yaml` for a held, unsaved `prep.steps.yaml` is refused (`Not found`) before Save puts the file on disk,
  also on a disk that ignores case. Matching held files by their identity on disk would give confluid a second
  identity for a file; the case is a documented limit.

**File ▸ New… writes its file at once.** Explicit Save covers EDITS; making a graph is not an edit. Asked whether a
mistaken New… needed a "clear workspace", the user answered: *"New ... by mistake should not happen. It should ask to
save."* A graph that lives only in the editor is what makes a mistaken New… hard to get rid of: it sits in the list, a
stop keeps it in the recovery file, and nothing on disk shows it. So the dialog asks the name and the folder, and
Create writes the starter at once (`Document.create`: it creates the file or fails, and never opens one that is
there). Every graph the editor shows is a file, so Save has one path and the recovery file holds only changed files.
The cost: a mistaken New… leaves a file, which the person sees and deletes.

**Which stream the trace runs (`app._fed_stream`).** The trace runs the in-memory document, and of several streams
with a source it runs the one no other node reads as its `source`: a pipeline may hold a helper stream that only makes
a source indexable for the split or the range the run stream then reads (such a graph was refused whole: `several
streams draw records`). Several streams that are each an end of the graph are refused by name — nothing says which
one the person means. A graph with no fed stream runs the record a host supplies.

**Consequences.** A teammate's change is found at Save, not while you edit. What the editor holds lives only in the
process; a stop writes it to the recovery file ("Unsaved work is kept in a hidden file of the served folder"). The
editor works in a folder it may only read: with the folder read-only it still checks, edits and traces. Every load
passes `texts=`, so the editor needs a confluid whose `load` takes it (0.4.0 or later).

**Example.**

```
POST /api/graphs/demo/param {node: prep/scaled, param: target_max, value: 2.0}  → dirty: true;  demo.yaml: target_max: 1.0
POST /api/graphs/demo/save                                                       → dirty: false; demo.yaml: target_max: 2.0
(someone appends a line to demo.yaml; the editor holds another edit)
POST /api/graphs/demo/save  → 400 …/demo.yaml changed on disk since the editor read it — Revert to load it, or Save As to keep both
POST /api/graphs {name: demo, kind: flow}   (demo.yaml exists)
                            → 400 …/demo.yaml already exists — pick another name, or open it with File ▸ Open
```

**What you may change.** The shape of the dirty signal, the messages, how Save As asks to overwrite. What must hold:

- no editing route writes to disk, and no load does either — what the editor holds reaches confluid as `texts=`;
- Save never overwrites a file that changed after the editor read it, and writes nothing when one of its files cannot
  be written; the graph's own file is written last;
- the trace runs what the editor shows; saves, disk reads and loads take the lock;
- no graph exists only in the editor; New… never writes over a file; every refusal of New… (the file exists, the
  folder is missing, is not a folder or cannot be written, a bad name) comes before anything is written.

Pins: `tests/test_app_save.py` (`::TestAHeldTextNeverTouchesTheDisk`, `::TestASaveTheDiskRefusesWritesNothing`,
`::TestAnIncludeSpelledInAnotherCase`), `tests/test_document.py::TestEveryLoadHandsConfluidTheGraphsPath`,
`::TestAGraphFileThatIsASymbolicLink`, `tests/test_app_clipboard.py::TestAGraphFileThatIsASymbolicLink`,
`recordstream/tests/test_flow_document_document.py::TestAMissingIncludedFile`, `tests/test_app_files.py::TestNew`,
`tests/test_canvas.py::TestNewAndOpen`, `tests/test_trace_stream.py`,
`tests/test_app.py::TestTrace::test_the_trace_runs_what_the_editor_shows_not_the_file_on_disk`.

## A subgraph is one node outside and a nested model inside, its steps named `prep/grey` (`Model.inside`)

**Context.** The engine has `recordstream.flow.subgraph.Subgraph` — a `flow:` mapping used as one op, written inline
in the step that uses it. Drawn the way every other op is, a subgraph step was ONE opaque node whose `steps`
parameter was a form field, and three things broke, measured:

- a form edit of `steps` replaced the whole block with one flow-style line: 18 → 11 lines, 4 → 3 comments;
- one subgraph step made the whole flow's canvas check answer `[]`: an unbuilt marker switched the check off, so a
  real defect two steps later went unreported;
- renaming an OUTER step `grey` also rewrote an inner `from: grey`, and the saved file failed with
  `flow step 'mask': from: 'mono' does not name an EARLIER step`.

The vocabulary is fixed by `docs/rewrite.md` §6b: the result line is `result:`, inner names are `prep/grey`, and an
outer step may not read a value inside.

**Decision.**

- A `Subgraph` marker — recognised by the engine's class attribute `FLOW_SUBGRAPH` — is one node of kind `subgraph`:
  `record` in and out, plus the entry sockets the engine derives, and ONE parameter, `result`.
- Its inside is a nested `Model` in `model.inside[<node>]`, derived by the same builder, so every inner node carries
  its real `file:line:col` (the steps file's line when the steps are included).
- Inner names are the engine's, qualified (`prep/grey`; a Stream member `stream.ops[1]/grey`, which the trace maps to
  the engine's `ops[1]/grey`), and each inside gains two boundary nodes, `prep/<in>` and `prep/<out>`, where the
  record enters and leaves.
- The deriver BUILDS a subgraph marker, so the chain check stays on.
- A step name is scoped to its own steps mapping: the text patcher follows no `from:` / `merge_from:` / `bind:` into
  a marker's `steps:`, and a rename stays on its level.
- An inner problem is reported once, on its inside and at the top; the engine's refusal of the whole subgraph only
  when the inside derived clean. Every refusal of an inner edit starts with its `file:line:col`, and one defect is
  one message.
- A name the editor gives a new step matches `_STEP_NAME` and is never `include` (the key a steps mapping reads as
  its include).
- The palette, the Nodes sidebar and Add Node ▸ leave the `Subgraph` class out (`sidebar.SUBGRAPH_CLASS`): an empty
  one is refused (`Subgraph: steps is empty`), and a subgraph is made from steps — Convert selection to subgraph,
  Insert template ▸, Insert steps file….

**Consequences.** Editing `target_max` of `prep/scaled` changes one line and keeps every comment (pinned). The defect
after a subgraph is reported at its node. Renaming the outer `grey` changes only its own key line, and the file runs.
The costs: `/` is reserved in step names (the engine refuses it); the patcher tells a subgraph by its `!class:` tag,
so a `_target_:`-spelled Subgraph is not scoped (a documented limit); a subgraph held in another op's slot
(`maybe.op`) is drawn and edited like any other, but the engine does not descend there, so its inside has no trace
rows. Deriving a 25-node graph cost what it did before (27.9 ms → 28.1 ms, best of 7).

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

## Reuse is a copy, a template or an include — never a YAML anchor or a `!ref:`

**Context.** A subgraph may be needed in two places. The YAML has two ways to say "the same thing twice" — anchors
(`&` / `*` / `<<`) and confluid's `!ref:` — and a third exists for files, `include:`. Each was measured on the same
two-step subgraph (mask mean 0.2855 on a test image):

- **A merge key** (`flow: {<<: *prep, mask: …}`) puts the merged steps FIRST whatever line it is written on; a second
  `<<: *prep` in one flow silently vanishes; and a host step that shares a name with an inner step silently REPLACES
  it (`ConnectedComponents expects a 2-D mask; got shape (120, 160, 3)`, while the canvas check said `[]`).
- **`!ref:`** makes both uses ONE object: after a run the first use's `@output` read `0.7145` — the other use's
  value; `!ref:thr {low_level: 0.2}` written on one use set BOTH uses to 0.2.
- **`steps: {include: prep.steps.yaml}`** in two uses built two SEPARATE sets of op objects and ran right (`0.2855`).

User rule: "if a subgraph is needed twice (either copy it, use templates … or use the include construction)".

**Decision.** Three ways, each a text operation:

- **copy** — the clipboard holds the step's own text ("Copy and paste carry the document's TEXT");
- **templates** — a steps file in a templates folder outside every graph, written at once; Insert template adds a
  copy, and nothing links back;
- **include** — Move to its own file… writes the steps to `<name>.steps.yaml` and `steps: {include: …}` in their
  place; Insert steps file… adds another use.

Nothing in the editor writes an anchor or a `!ref:` as a reuse spelling.

**Consequences.** A copy and a template are independent: editing one never changes another. An include is shared on
purpose: an edit through one use lands in the steps file and changes every use — tuning one use alone is what a copy
is for. A steps file is a bare steps mapping, so the graph list leaves `*.steps.yaml` out. A copied included subgraph
pastes its steps INLINE: pasting `steps: {include: prep.steps.yaml}` bound silently to whatever file of that name sat
beside the target graph (measured: the paste read `mode: RGB` where the original was `L`). Anchors and `!ref:` stay
valid in a hand-written file — the editor reads one; it never writes one for reuse.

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

## Copy and paste carry the document's TEXT (`POST …/copy`, `POST …/paste`)

**Context.** Pasting a node as `add_step(class, params)` with the params read off the model's JSON loses what the
text holds: JSON has one number type, so a copied `{gain: 2.0}` pasted as `{gain: 2}`; comments and `$VAR` spellings
were lost; and a subgraph — a whole nested block — cannot be rebuilt from a class and a flat parameter map. The user
asked that copying a subgraph node paste "a full, independent copy of its block".

**Decision.** `POST …/copy {nodes}` answers `{text, kind}`: the copied flow steps' own lines as a steps mapping
(dedented, comments kept), or the copied `ops:` members as a YAML sequence. The page's clipboard holds that text.
`POST …/paste {text, after}` inserts it after `after`, on `after`'s level:

- a taken name is renamed (`grey` → `grey_2`) and references among the pasted steps follow;
- a pasted step that read a step NOT pasted reads the one before it, so the block lands as a chain; the step that
  read `after` reads the last pasted one;
- the paste is ONE undo entry;
- a subgraph whose steps are included is copied with those steps inline ("Reuse is a copy, a template or an
  include"), and a pasted text holding an `include:` key is refused.

**Consequences.** `2.0`, comments and `$VAR` survive; a copy pastes into another graph, and into a Stream as list
members. The clipboard is filled by the server's answer, so a paste pressed before the copy answered waits for it
(measured without the wait: `data-saves` stayed 0 and the paste was dropped).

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

## The CLI serves one editor and refuses an option that reaches nothing (`streamstudio.cli`)

**Context.** `streamstudio` is a liquifai app with four commands: `open` (the default — bare `streamstudio`), `stop`,
`restart` and `list`. It is a launcher, and a launcher has a failure a configuration-driven command does not: it
materializes nothing, so liquifai's usual leniency — a key that matches no parameter is carried on as configuration,
and a warning speaks only when something was materialized from it — would make a mistyped option indistinguishable
from one that worked (`--templates-dri /x` would start the editor on the default templates folder and say nothing).
A second fault of the same family, measured: a folder given relative was handed to the editor as written, so
`streamstudio graphs` listed `graphs/chain.yaml` while the file browser looked in `graphs/graphs`, and `streamstudio
.` opened both dialogs on `/`, where Save As would have written to the filesystem root.

**Decision.**

1. **`strict_flags=True`.** Every command takes PLAIN values and there is no configuration document for an override
   to fall through to, so an option that names no parameter of the command is an error that names it (and the
   nearest declared parameter, when there is one) before anything starts.
2. **The folders are resolved to absolute paths ONCE, before any work** — the graph folder by portail, the templates
   folder in `cli.open_folder` — and before `restart` stops anything: a folder that is not there is refused naming it
   while the running editor is still running. Every graph path the editor then answers is absolute, and a path from
   `GET /api/graphs` can be sent back. liquifai binds CLI values verbatim as strings, so a command body coerces its
   values itself; a default that depends on the home directory is computed where it is used
   (`app.default_templates_dir()`), never in a signature.
3. **`open` also takes a graph's FILE** (an existing `*.yaml`): its folder is served — the workspace stays a folder —
   and one line names the page opened on that graph (`?graph=<stem>`), printed by `cli.create_app` for a server this
   process runs, else by `open_` from the running server's port (`cli._NAMED_GRAPH`). The browser opens on that graph
   (user request): the `Folder` carries portail's optional `page`, and `--browser`, left out, is `always` for a file
   and `never` for a folder — decided in the command's body, so the signature's default is blank and an explicit
   value wins. `restart` opens none. Opening the browser is portail's; the editor has no thread of its own for it.
4. **Serving, stopping and listing are portail's** ("The standalone editor is served by portail"): `stop` and
   `restart` default to the running editor and find a server by what it answers. The way out keeps the person's
   unsaved work ("Unsaved work is kept in a hidden file of the served folder"); the start's line about kept work is
   printed by `cli.create_app`, and after a `--background` start it is asked of the new server.

Rejected: a lenient mode that warns (the warning is the thing a launcher cannot raise, having materialized nothing);
argparse's spellings (liquifai's `strict_flags` gives the same refusal with its own boolean and list spellings).

**Consequences.** A start script that spells an option the command does not declare fails at once — which is the
point. Measured: `streamstudio graphs --templates-dri x` exits 1 with `unknown option 'templates_dri'` and `Did you
mean 'templates_dir'?`, and nothing is served; `streamstudio restart grpahs` says `'grpahs' is not a workspace
folder` and stops nothing (a first version stopped the running editor, THEN reported the folder).

**Example.**

```python
from streamstudio import cli

sorted(cli.app._commands)        # ['list', 'open', 'restart', 'stop']  — liquifai's registry of the commands
cli.EDITOR_PORT                  # 8190                                 — the default port
```

**What you may change.** The port, the option spellings, the wording of the editor's own lines. What must hold: an
option no command declares is refused, never ignored; the folders are resolved once, before any work, and `restart`
checks its folder before it stops anything. Pins: `tests/test_cli_editor.py::TestTheCommands`,
`::TestServingTheCanvas` (`::test_a_graph_file_serves_its_folder_and_names_the_graphs_address`),
`::TestStopAndRestart`, `::TestWhatTheCliSaysAboutItself`.

## Unsaved work is kept in a hidden file of the served folder when the editor stops, and the PAGE asks what to do with it (`Studio.stash`, `GET /api/workspace`)

**Context.** Explicit Save ("Changes stay in the editor until Save") makes the editor hold edits in memory.
`streamstudio stop` and `restart` end the process with SIGTERM, and measured without a way out the editor ended at
once (exit -15): every unsaved edit was gone, without a word. The user: *"streamstudio stop or restart should save
the file to a tmp workspace file (hidden), when opening that same workspace streamstudio should ask to start from the
tmp file or the original"*. That leaves four questions: where the work is kept, when it is written, who asks, and
what may never be lost.

**Decision.**

- **Where: one hidden JSON file in the folder the editor was started on**, `.streamstudio-workspace.json`
  (`app.RECOVERY_FILE`), holding every graph with unsaved work, graphs opened from other folders included. Rejected:
  - *writing the unsaved text into the graph files* (an autosave) undoes Explicit Save: a stop would write what
    nobody chose to save, and "Open the saved files" would have nothing left to open;
  - *a file beside each graph* (`demo.yaml.unsaved`): work from other folders would land where the next start does
    not look, and the graph list and the file browser would need a second hidden kind;
  - *a folder under the home directory*: the work would be cut off from the folder it belongs to, and nobody looking
    at the folder would see that something waits.

  JSON, not YAML: it is editor state (texts, what each file held when read, positions), not a confluid document, and
  nothing should ever load it as a graph.
- **When: only as the process stops, and only when something is unsaved.** The way out — Ctrl+C, SIGTERM, SIGHUP (the
  terminal window closed; user's pick), the page's ⏻ — is portail's, and it calls the editor's `Hooks.leaving`
  (`cli._keep_unsaved_work` → `Studio.stash`). There is no periodic autosave: it was not asked for, and a timer
  writing into a folder under version control makes files nobody asked for.
- **Who asks: the page, not the terminal.** The editor often starts where nobody watches the terminal (in the
  background, from a `restart` another tool ran), and a terminal prompt would block the start. The CLI prints one
  line; the page asks before it opens any graph, because opening one reads the file on disk and the next edit would
  fork from the saved text. The answers are routes of `Studio`, so an agent's tool can answer the same question.
- **What is never lost.**
  - A file nobody answered yet is merged into, never overwritten: a second stop (two editor processes on one folder,
    a restart before anyone answered) keeps the earlier graphs, and one file kept twice is two entries.
  - A file the editor cannot read is moved aside, never deleted.
  - Restore opens a kept version BESIDE a graph that holds other unsaved changes (`demo~2`).
  - The write goes through a temporary file of its own, renamed over the real one under a `flock` on the folder, so
    two stops at once, or a stop cut short, leave a whole file.
  - A browser tab of an earlier editor cannot write into the new one: each editor has a session, and a request from
    another session is refused with `409` before anything changes.
  - `stop` asks every running editor what it holds first (at most `cli.ASK_TIMEOUT`, 5 s) and, afterwards, reads the
    recovery file back before it says the work was kept.

**Consequences.** Measured:

- Two editor processes on one folder, stopped at once: without the merge and the lock, work was lost in 4 of 4 trials
  and one file was not JSON; with them both editors' graphs were kept in 4 of 4.
- A tab left open across a restart: without the session, its next edit went to the new editor's document, read from
  disk, and the kept value was gone for good; with it the edit is refused (`409`, nothing changed) and the tab asks
  the question, whose Restore brings the value back.
- A graph file of the kept work that cannot be read (`chmod 000`, or not UTF-8): the start comes up and the dialog's
  row names the file and the reason, where every start used to die with a `PermissionError`.
- After SIGHUP the terminal is gone and a print fails: `cli._say` then points the output at `/dev/null`, else the
  editor kept the work but exited 120.

The costs: the file lives in the person's folder, so a repository holding editor graphs must ignore
`.streamstudio-workspace*.json`. The undo history is not kept. A listener that never answers HTTP stops up to 5 s
later. A `kill -9` and a crash keep nothing.

**Example.**

```
POST /api/graphs/demo/param {node: stream.ops[2], param: low_level, value: 0.8}   → dirty: true
(the editor stops: stop / restart / Ctrl+C / terminal closed)                     → .streamstudio-workspace.json; demo.yaml unchanged
$ streamstudio stop 8196
Its unsaved work (demo.yaml) is kept in …/graphs/.streamstudio-workspace.json — the next start asks what to do.
$ streamstudio …/graphs --port 8196
Unsaved work from the last session (29 Sep 20:06): demo.yaml — the page asks whether to restore it.
GET  /api/workspace          → {folder, session, recovery: {saved_at, error: null, aside: null,
                                  graphs: [{name: demo, disk: unchanged, changed_on_disk: false, …}]}}
POST /api/workspace/recovery/restore   → [{name: demo, dirty: true, restored: true}, …]
POST /api/workspace/recovery/restore   → 404 no unsaved work of an earlier session in …/graphs
```

**What you may change.** The file's inner layout, the wording of the lines and the dialog, how rows are named.
Adding a periodic autosave is a new decision to put to the user (it writes files unasked). What must hold: a stop
never writes a graph file; the recovery file is written only when something is unsaved and removed only by an
answer; an unanswered or unreadable file is never overwritten or deleted; no graph opens before the question is
answered; a stop never claims work was kept without reading the file back. Pins: `tests/test_recovery.py`,
`tests/test_recovery_process.py`, `tests/test_cli_editor.py::TestWhatStopSays`,
`tests/test_canvas.py::TestUnsavedWorkOfTheLastSession`, `tests/test_canvas.py::TestATabLeftOpenAcrossARestart`.

## An op-list member is named by its place, so an edit re-keys the members after it (`Document._shift_members`, the `shifts` answer)

**Context.** A `flow:` step has a key; a member of a `Stream`'s `ops:` (a `Pipeline`'s `transforms:`) has only its
place, so the canvas names it `stream.ops[2]` — the engine's name. Adding or removing a member (asked for by the
user) changes the place of every member after it. The sidecar keeps positions and groups by name, the page keeps
card sizes and its level by name, and the undo history brings names back. Measured with an incomplete re-key: a
member added between two others was drawn on the sidecar's place of the member it pushed down (both at `(200, 0)`),
the undo of a removal brought the member back outside its group, and Ctrl+Z inside a subgraph member showed another
subgraph under the same breadcrumb.

**Decision.** Names stay positional — no ids are written into the YAML ("The graph document is the truth").

- Every add, remove, undo and redo re-keys what the sidecar holds of the LATER members in the same operation
  (`Document._shift_members`, called through the hook `_members_shifted`).
- The sidecar's positions are merged under the ones the editor holds first, so a missing name means "lay it out
  afresh", never "use what the sidecar kept for that name".
- `POST …/undo` and `…/redo` answer the renames they made, `shifts: [{list, first, by}]`, and the page moves its own
  per-name state through them instead of guessing.
- Which slots are op lists is derived (`recordstream.flow.document.OP_LISTS`, from `_NAMED_SLOTS`), never typed.
- Members are added and removed only through `POST …/steps` and `…/steps/remove`, written in the list's own style
  (block or flow). A comment on its own line directly above a member belongs to that member: it moves and goes with
  it (`Graph._member_start`).

**Consequences.** A later member keeps its place and group across an insert (`stream.ops[3]` → `stream.ops[4]`), and
an undo moves the names back. The cost is one more field in two answers and one rule every per-name map must follow:
a new per-name map on the page must be re-keyed through `shifts`, or it drifts after an undo. A member MOVED inside
its list follows the same idea ("A sequence is a box of runnables chained in list order").

**Example.**

```
POST …/steps/remove {nodes: [stream.ops[2], stream.ops[4]]}   → both lines gone, one undo entry
POST …/undo  → changed: true, shifts: [{list: stream.ops, first: 2, by: 1}, {list: stream.ops, first: 4, by: 1}]
```

**What you may change.** How the page applies `shifts`, the layout of a fresh member. What must hold: member names
are the engine's positional names; every edit that moves a member re-keys what is kept by name in the same
operation; undo and redo say how they renamed. Pins: `tests/test_op_lists.py::TestPositionsFollowTheMembers`,
`tests/test_op_lists.py::TestTheRoutes`, `tests/test_canvas.py::TestAnUndoInsideASubgraphMember`.

## A host mounts the editor through a name and four methods, and the editor follows it (`app.EditorHost`, `editor_blueprint(host=…)`)

**Context.** A host app shows the editor in a panel of its own page, mounted in its own Flask app (no second process,
no second tab). Mounting the blueprint over a fixed folder could not serve it: its graphs sit in a state folder it
moves on its first save, so a folder fixed at registration lists and saves into a folder that no longer exists; its
panes are graphs WITHOUT a source (the record is what the person selected in the host's page, with the window it
shows filled into the ops), which a standalone run refuses; and it re-runs its panes when a Save writes a graph. A
bespoke route per host would spell the same needs differently each time.

**Decision.** The mounting app passes a HOST: a `typing.Protocol`, no base class, with a `name` and four methods.
`editor_blueprint` takes a folder OR a host, never both; `GET /api/workspace` answering `host: {name}` tells the page
it is mounted. How to write one: [`docs/hosting.md`](hosting.md).

- **`folder() -> Path`** is asked at each request, never cached. When the answer changed, every registry entry and
  held document under the old folder is rebased WITH its texts, saved baseline and undo history (`Document.moved`);
  the held texts' relative includes are rewritten the way Save As does (`document.follow_includes`), so the graph is
  then unsaved and its Save writes the corrected include.
- **`record(graph, path) -> HostRecord`** runs a graph with no source of its own, through the texts the editor holds,
  on recordstream's tracer. The host's `fills` are set on every top-level op (a flow's steps, a Stream's `ops`) that
  holds EVERY attribute of a group (`app._fill`), so pause, step and rerun work as for a graph's own record, and the
  run says what it filled. `path` is a file that is there: for a shipped graph the folder holds no file of, the one
  the host ships. A host reads it to say which parameters its window fills; handed the folder's path of such a graph,
  its answer was a `FileNotFoundError`, and Run was refused on every graph nobody had changed.
- **`saved(paths)`** hears every document file a Save or New… wrote (never the sidecar). A host raising on the news
  never turns a written file into a refused Save. Every path handed to a host is spelled under `folder()` as the host
  spelled it (`Studio._spelled`; resolved only for a file outside the folder): measured, `record()` got
  `<folder>/view_x.yaml` and `saved()` the resolved `/private/…/view_x.yaml` of a macOS temporary folder, and a host
  matching the two missed every save.
- **`shipped()`** names graphs shipped outside the folder (a package's templates): listed while the folder holds no
  file of their name, opened with `Document.open_shipped` with their relative includes rebased (`rebase_includes`),
  never written; why is "A graph's settings live in a file of their own".
- **A host writes files too:** a document holding nothing unsaved is read again when its file changed on disk; one
  holding unsaved work keeps it, and its Save refuses. Rejected: a host call "I wrote this file" (a contract to
  forget; the disk is the truth either way).
- **Every failure of the host is words:** `record()` or `folder()` raising, or answering no `HostRecord`, is the
  request's `400` naming the host and the error, never werkzeug's HTML 500. A graph whose own source yields nothing
  (a source the host fills when IT runs the graph) says so.

What a host CALLS is the editor's too, so it is written once in `streamstudio.app`; a host makes these calls and
nothing lower:

| call | replaces in a host |
|---|---|
| `mount_editor(app, host, prefix="/studio")` | registering `editor_blueprint` and `page_blueprint` by hand |
| `editor_link(graph, tab, only, prefix)` | a link built by hand; relative; an unknown `tab` or `only` is a `ValueError` |
| `keep_unsaved_edits(app)` | `studio_of(app).stash()` behind a check that an editor is mounted (none answers `[]`) |
| `Studio.forget(name)` | deleting from `Studio._documents`; answers whether unsaved edits went with it |
| `Studio.settings`, `set_settings`, `reset_settings` | a loop of `set_param` followed by `save` |

`set_settings` is one turn of the editor (`Studio.lock` across read, change and save) and one edit
(`Graph.set_settings`): one derivation of the graph however many settings it names, one undo
(`tests/test_graph_settings.py::TestAHostSetsSeveralSettings`). A refused save undoes the change before it answers, as the page's `POST …/param {save: "settings"}` does. Measured across two
hosts before: each built the link by hand, one imported the other's stop helper, one reached into
`Studio._documents`, and both looped `set_param` + `save` — never one undo, and a save refused as changed on disk
left the edit held, so the next start offered to restore a change the person never saw land.

Rejected:

- **A second editor in the host** (its own copy of each document, or a form, run and save grown over the same YAML).
  Measured: an edit saved in the canvas editor (`fft_size` 1024 → 2048) was not what the pane ran (it read the JSON
  copy the other editor wrote) and was thrown away at the next start. Two editors are two answers to "what does this
  graph run".
- **An iframe-only bridge** (the record, the folder and the Save news through `postMessage`). The record is a
  server-side object (a capture's samples as a numpy array) that every Run would carry through the browser and back;
  the folder would be whatever a page last said; a Save made through the routes by a tool or a second tab would go
  unheard. The page's messages carry only what a page decides ("The page in a host's panel").
- **Re-opening the documents of a moved folder** (loses the undo history of the graphs being edited); **reading the
  record over HTTP** (the host is in-process); **a fill table keyed by class** (a closed list that drifts; "every
  attribute of the group" keeps a window from half-applying to an op with only a `start_s`).
- **A base class to inherit** (a Protocol needs no import to conform); **`forget` refusing while edits are unsaved**
  (the host calls it AFTER it replaced the file; the answer says what was lost); **keeping the helpers in a host**
  (the editor would depend on a package that depends on it).

**Consequences.**

- A standalone editor is unchanged: a graph without a source is refused, "a host supplies the record (mount the
  editor in one) or wire a source".
- `folder()` runs on every request, so it must be cheap.
- Fills reach the graph's own level only; an op inside a subgraph step keeps its values (a documented limit).
- The host's stop calls `keep_unsaved_edits` (`Studio.stash`), the method the CLI's stop calls, so the recovery file
  and the restore question are one mechanism for both.
- Mounting costs an import: `import streamstudio.app` loads no torch and never changes the host's environment (no
  `NO_COLOR`, no colour setting); measured 0.20–0.22 s in three fresh processes.

**Example.**

```python
class Host:
    name = "the workspace"
    def folder(self): return workspace.state_dir()
    def record(self, graph, path):
        return HostRecord({"input": capture, "regions": regions}, fills=({"start_s": 0.001, "stop_s": 0.003},))
    def saved(self, paths): workspace.rerun_panes_reading(paths)
    def shipped(self): return {}

mount_editor(app, Host())
# POST /studio/api/graphs/view_psd/trace {}  ->  record: null,
#      host: {label: "…", filled: {"stream.ops[0]": {start_s: 0.001, stop_s: 0.003}}}, statuses: {… "ok"}
```

**What you may change.** What a host adds beyond the four methods, how a run labels the record, the fill rule's reach
(into subgraphs, once the tracer exposes their ops). What must hold: the host's folder is never cached across
requests; a moved folder keeps the held documents' edits and history; a host's record runs the held texts, never the
files; `saved` hears only document files actually written, every path spelled one way; a clean document never shows
an older text than its file; a shipped file is never written; importing the editor changes nothing in the host. Pins:
`tests/test_host.py`, `tests/test_host.py::TestMountEditor`, `::TestEditorLink`, `::TestKeepUnsavedEdits`,
`::TestForget`, `tests/test_graph_settings.py::TestAHostSetsSeveralSettings`,
`::TestAShippedGraphThatIncludesAFileShippedBesideIt`, `tests/test_lazy_package.py`,
`tests/test_logflow_colorize_default.py::test_a_host_mounting_the_editor_keeps_its_environment_and_its_colors`.

## The page in a host's panel speaks through its link and its messages (`?embed=1`, `frontend/src/host.ts`, `link.ts`)

**Context.** A host app shows the page in an `<iframe>` of its own page. Its buttons must open a graph on a given tab;
before it closes the panel it must know whether the person holds unsaved edits; when a Save writes a graph its own
panes must re-run. Measured before: no link could ask for the settings tab, a `?graph=` the folder did not hold opened
the FIRST graph without a word, and switching by the iframe's `src` reloads a page that may hold unsaved work (the
browser asks "Leave site?").

**Decision.** The link says what to show and follows what the page shows, so a reload opens the same view:
`?graph=`, `?level=`, `?tab=` (one of `app.EDITOR_TABS`), `?only=settings`, and `?embed=1` for the panel (chrome
removed, every function kept). A graph the list does not hold opens NOTHING: the canvas names it and the graphs there
are. The rest is `postMessage`, same origin only, between the page and its OWN parent window (the full list:
[`docs/hosting.md`](hosting.md#the-page-in-the-hosts-panel)):

- the page posts `state` (graph, dirty, every unsaved graph, tab, `asking`) on every change and `saved` (graph,
  path) after a Save;
- the host sends `open` (graph, tab, level), plus `hints` (a line shown under each named setting, `[data-field-hint]`,
  never written), `choices` (values offered under each named setting, `[data-field-choices]`: never written by being
  offered, a pick committed as a typed value) and `style` (`font_size_px`, `font_family` of the settings form:
  `--host-font-size`, `--host-font-family`);
- `commit` / `committed` and `values` are their own records ("A plugin supplies the list beside a field", "A field
  another parameter does not ask for is grayed").

Run on a graph without a source of its own sends no record and the server asks the host; the page's `hasOwnSource`
only words the panel.

**A gesture belongs to the graph it began on.** An `open` arrives with no click inside the panel. Measured before: a
value typed into `gain` and not left was committed into the NEXT graph's `gain` (same React component, its draft
survived), and Set source… stayed up and wrote its source there. So an `open` first blurs the focused field (its
commit goes to the graph shown, through `graphRef`), then closes Set source…, the palette and the context menu; an
answer for a graph no longer shown only marks the list (`accept`); a node's widgets are keyed by the graph. Every
`open` asks the editor's folder afresh (after a host's move, New… named one folder and wrote into another). An `open`
of the graph shown reads it again and presents it when its text OR its model changed (a setting the host saved through
the editor leaves the text as it was). The panel opens a graph's top level fitted: at zoom 1 a 900x700 panel showed 1
of a pane's 30 cards.

**Two signals so a host's veil never hangs.** A host covers its panel until the graph it asked for shows. Measured:
the veil covered the recovery question for good, and covered the not-built page's explanation for good.

- `state.asking` is true while the recovery dialog or its discard question is up (`recovery.waitsForAnswer`); the
  host uncovers the panel while it is.
- When there is no editor to serve (the page is not built, Node was missing, the build failed), `/` answers a short
  page saying which and what to do; under `?embed` it posts `unavailable` (`app._TELL_THE_HOST`), and the host
  uncovers it and reloads the frame to show another graph rather than posting `open`.

Rejected:

- switching graphs by the iframe's `src` ("Leave site?" over unsaved work; the run and the layout's undo lost);
- a JavaScript API the host calls into the iframe (couples the host to the bundle; a cross-origin mount cannot call it);
- the Save news only through `postMessage` (a Save by a tool through the routes would go unheard; the server's
  `EditorHost.saved` is the authoritative one, the message is for the host's PAGE);
- queueing an `open` until the person is done, or refusing it while a dialog is up (the host's page has moved on, and
  cannot see the panel's dialogs);
- uncovering whenever the page shows no graph (a normal first load would flash an empty editor); posting `state` from
  the not-built page (the host would post `open` to a page that cannot take it); the host reading the frame's
  document (couples it to the markup).

**Consequences.** A host needs no code of the editor's: an iframe, a listener and `postMessage` calls. The messages
are a contract with the hosts (an `AGENTS.md` rule, "In a host's panel the page decides nothing the server decides"):
a field renamed here is a host broken there. A message from any window but the parent, or another origin, is ignored.

**Example.**

```js
// the host's page
studio.src = "/studio/?graph=view_bte&tab=settings&embed=1";            // first open
addEventListener("message", (e) => e.data?.type === "saved" && rerunPanes(e.data.path));
studio.contentWindow.postMessage({target: "streamstudio", type: "open", graph: "view_fft", tab: "run"}, location.origin);
// the page posts: {source: "streamstudio", type: "state", graph: "view_fft", dirty: false, unsaved: [], tab: "run",
//                  asking: false}
```

**What you may change.** The panel's styling, what `state` adds (a new field is harmless to a host that ignores it),
further commands. What must hold: the same-origin and own-parent checks; an `open` never reloads the page; an unknown
graph is said, never replaced by another; the server, not the page, decides whose record a Run runs; nothing begun on
one graph lands in another; a page that cannot be the editor says so to its host. Pins:
`tests/test_canvas.py::TestTheHostHearsAndFollows::test_the_hosts_panel_hears_state_and_saved_and_opens_a_graph_by_command`,
`::TestMountedInAHost`, `::TestTheHostsOpenKeepsEachEditInItsGraph`, `::TestTheEmbeddedPanelOpensFitted`,
`::TestTheSettingsOnlyPage::test_the_host_sets_the_font_and_a_line_under_a_setting`,
`frontend/src/__tests__/host.test.ts`, `link.test.ts`.

## A short class name is looked up one entry point at a time, and the page asks for the catalogue on first need (`recordstream.flow.classes`, `frontend/src/catalogue.ts`)

**Context.** A document may name a class by its registry key (`!class:SomeSink`), and a key resolves only once the
module defining it is imported. On a miss the editor imported EVERY `confluid.configurables` entry point (127 on the
development machine, torch and every training backend among them). Measured, the editor mounted in a host over a sink
graph naming one class of a domain package: the first `GET /studio/api/graphs` took 6.0 s on a warm disk cache, all
of it that import. And the page asked `GET api/palette` as it opened, which ran the same full import in another
request thread; the two contend for the import locks (7.2 s for the graph list with only the lookup narrowed).

**Decision.** Two halves, because either alone leaves the wait.

1. **Server.** A short-name miss imports the entry points ONE AT A TIME and stops at the first after which the name
   resolves (`recordstream.flow.classes._import_until`, reached through `resolve_target`). Order: entry points of a
   package already imported first, then the rest; within each tier, the entry points whose module name shares the
   most words with the key (`_shared_words`: the key split at its capitals, the module's last component at `_`, each
   word by its stem), then the listed order. The order is a hint only: nothing is imported that the listed order would
   not reach. An entry point whose module is already imported is loaded all the same: it costs nothing, and it WAITS
   while another thread still runs the module's body (Python lists a module in `sys.modules` before its body runs). A
   failing one is skipped with `confluid.load_configurables`'s warning line. Each entry point is imported at most once
   per process (taken off one shared list, `_pending_entry_points`), so a name nothing defines costs the full import
   once. The walk holds a lock, and a request that waited for it looks the name up again before walking on.
2. **Page.** The catalogue is asked for when something that lists it is first shown: the Nodes sidebar (also when the
   page starts with it open), Add Node ▸, the palette, Set source…; once per page, each showing "loading the
   catalogue…" until it arrives. A failed answer is a toast and the next need asks again. `data-palette-ready` means
   "the catalogue has arrived". The catalogue itself is built by a helper process ("The catalogue is built by a
   helper process").

Rejected: a thread warming the catalogue at the server's start (the same lock contention moved to every session's
first seconds, and paid by a host that never opens the editor); a persisted name → module index (a second source of
truth that goes stale on an install; left open, see below); keeping the page's fetch at open and narrowing only the
lookup (7.2 s, measured).

**Consequences.**

- Measured, warm cache, a fresh host process each: the first graph list 6.0 s → 1.1–1.3 s (15 of 127 entry points);
  the catalogue costs its 6.5–8.4 s only when a list of it is opened. With the module-name hint, a host deriving its
  48 shipped graphs went from 15.2 s and 8 600 imported modules to 1.5 s and 140, to the same nodes and problems.
- **Not fixed:** an editor started on its own whose graphs name a class in a package nothing imported yet; measured
  over a host's 21 panes, the first graph list stayed at 6.1 s, the walk loading 85 entry points before the defining
  one.
- **A short name two installed classes share** resolves to the first one the walk imports, where a full import made it
  ambiguous (resolving to nothing). Measured: 18 shared short names with every package installed, none spelled by a
  shipped graph; after the catalogue has imported everything the same name is "cannot resolve", and a strict run
  raises `AmbiguousClassError`. A documented limit: the dotted path is the spelling that works everywhere. Walking on
  through the rest of the defining package would settle most of them, at 9.5 s on a cold disk for one lookup; not done.
- **Two lookups at once**, measured before the lock with module bodies held half-way: a lookup beside the catalogue's
  import of the defining module skipped it as imported and answered "cannot resolve"; a request that waited for
  another's walk answered "cannot resolve" when nothing was left to walk.
- A test that counts what a document load imports must reset `_pending_entry_points` (and serve its own entry points):
  an earlier walk in the process has consumed part of the list.

**Example.**

```
# a host app, its sink graph spelling !class:SomeSink, first GET /studio/api/graphs
before:  confluid.load_configurables()                         127 entry points imported      6.0 s
after:   recordstream.flow.classes._import_until("SomeSink")   found after 15                 1.1 s

# the page
before:  page open  ->  GET api/graphs, GET api/types, GET api/workspace, GET api/palette
after:   page open  ->  GET api/graphs, GET api/types, GET api/workspace
         N (Nodes sidebar)  ->  GET api/palette   (once; the sidebar, Add Node ▸, the palette and Set source… share it)
```

**What you may change.** The order of the walk (a better guess of which entry point defines a key, a persisted index
say, is the open question for the standalone case), and which surfaces count as a need. What must hold: a miss never
imports an entry point twice in one process; an already-imported module's body never runs again; a lookup never
answers "not found" for a name another request's import is about to register; the page asks for the catalogue at
most once while an answer is on its way or has arrived, and never while it opens. Pins: recordstream's
`tests/test_short_name_lookup.py`,
`::test_a_module_named_with_the_names_words_is_tried_first_within_its_tier`,
`tests/test_canvas.py::TestTheCatalogueIsAskedForOnFirstNeed`, `frontend/src/__tests__/catalogue.test.ts`.

## The canvas page builds itself at a server's start when its source changed (`streamstudio.page.ensure_page_built`)

**Context.** The page is TypeScript/React in `frontend/`, built into `streamstudio/canvas` ("The built page is
committed inside the package"). Nothing rebuilt it but a person: after a `git pull` that changed the page source,
every start on that machine served the page built BEFORE the pull, its routes and its page out of step, and a host's
panel showed the same stale page. `page_blueprint` also decided once, when made, whether a page existed, so a page
built while the server ran was never served.

**Decision.** A server's START builds the page when what the build reads changed since the last build.

1. ONE public function, `ensure_page_built()` (`streamstudio/page.py`, re-exported by `streamstudio.app`), called by
   the CLI's start hook (`cli._page_checked`) and by a host app before it announces its server and before its app is
   made. Never at app or blueprint creation: tests make apps by the hundred and must never run npm.
2. The fingerprint (`page.fingerprint`) is a SHA-256 over every input's relative path and bytes (`page_inputs`):
   `src/` and `public/` minus tests, hidden and `*.local` files, plus `index.html`, `package.json`,
   `package-lock.json`, `vite.config.*`, `tsconfig*.json`, `.env` and `.env.production` (the ones `vite build` loads in
   production mode that a clone carries). It is compared with the record a build left, `streamstudio/canvas/.built-from`
   (`page.STAMP`); a build by hand (`npm run build`) writes it too, through `page.py begin` before and `page.py` after.
3. A start runs `npm run build:page` (`tsc --noEmit && vite build`), never `npm run build`: a start needs Node and
   nothing else. `npm ci` runs first only when `node_modules/.package-lock.json` (npm's record of its last install) is
   missing or older than `package-lock.json`.
4. Nothing about it stops a start: without Node, or when npm fails or outlives its limit (`page.TIMEOUTS`: 300 s for
   `npm ci`, 120 s for the build; npm runs in a session of its own and its whole group is stopped), the start prints
   why and the page at `/`, decided per request (`page.unbuildable`), says the same instead of serving an out-of-date
   page. A page with no record and no Node to rebuild it is served as it is. Ctrl+C during the check stops npm and ends
   the start in one line (exit 130). A folder without page source (an install) is never checked.
5. An answer that did not make the page current is kept per page folder with its fingerprint: a second check in the
   process repeats neither npm nor its lines, and a server process the start launches takes it over from its
   environment (`page_check_environment()`, `STREAMSTUDIO_PAGE_CHECK`).
6. Only a build takes an exclusive `flock` on the page folder (macOS and Linux), so two starts from one checkout build
   once; the second says it waits.

Rejected: building in the workspace's setup command (runs once per machine, not after each pull); building by hand
(the measured stale page); building at app creation (a suite makes hundreds of apps); deciding currency by
modification times (a branch switched away and back changes every time and nothing in the page). The install decision
(item 3) does use times, because npm keeps no fingerprint of the lock it installed from; its cost is an extra `npm ci`
when a lock is rewritten with the same bytes.

**Consequences.** Measured on a copy of the page folder with the real npm: a start after one source file changed
prints two lines and serves 2.0 s later; an unchanged start prints nothing and the check costs 2.1 ms (56 inputs); a
start without Node prints one line and starts at once; two starts at once build once. The first install of the page's
libraries takes about a minute and is said first. A failed build prints its last 20 lines (`page.TAIL_LINES`) and `/`
keeps saying so until the next start. A host must check before it registers its server, or a server still building
looks gone to anything that prunes unanswered servers. Two starts on ONE port still race between the port probe and
the bind; on Windows (no `fcntl`) there is no lock between starts.

**Example.**

```python
import os, subprocess
from streamstudio.app import ensure_page_built, mount_editor, page_check_environment

def serve(app, host):                       # a host app's start
    ensure_page_built()                     # silent when the page is current; before the server is announced
    mount_editor(app, host)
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
```

**What you may change.** The list of inputs (as long as it covers everything the build reads: a missed input is a
stale page that looks current), the time limits, the wording, how many of npm's lines are shown. What must hold: only a
START checks, never the making of an app; a current page costs no process, no lock and prints nothing; a start never
fails because of the page; `/` never shows a page the start knows is out of date; two starts never build in one folder
at once; a folder without page source is never checked; an answer is never repeated in the process that gave it. Pins:
`tests/test_page_build.py`.

## The built page is committed inside the package (`streamstudio/canvas`, user decision B)

**Context.** The page was built into a gitignored folder outside `package-data`, so it existed only where someone had
built it. An install from the git repository (how a host app's CI installs the editor) carried no `frontend/` and no
build, `ensure_page_built()` answered `no-source`, and `GET /` served the "not built" placeholder. Measured in a host
app's CI mirror: `web_dist()` → `None`, and its ten tests that drive the real editor in its panel SKIPPED
(`30 passed, 10 skipped`). The build is small: `index.html` (0.4 KB), one js bundle (511 KB), one css (45 KB); a
source map (1.95 MB) was the bulk.

**Decision.** B (user decision): commit the built page, inside the package.

1. vite writes to `streamstudio/canvas` (`outDir: "../streamstudio/canvas"`, `emptyOutDir: true`; `page.OUT_DIR`,
   `page.built_folder()`). The name collides with nothing: not `page` (the module `page.py`), not `static` (Flask
   serves a `static` folder beside `app.py`), not `dist`/`build` (`.gitignore` drops those as Python's build output).
2. The record `.built-from` (`page.fingerprint` of the source) is committed with the build. A checkout whose committed
   page matches its source is `current`: it starts silently with no Node. A checkout whose page source changed
   rebuilds at its start ("The canvas page builds itself at a server's start"). An install with no page source serves
   the page its package carries.
3. `package-data` carries the page's `index.html`, `.built-from`, js and css. No source map is built (`sourcemap:
   false`): a committed `.js` would point at a map no install carries, and every page change would add ~2 MB to the
   history. A map made by hand is gitignored (`/streamstudio/canvas/**/*.map`).
4. **The guard**, `tests/test_committed_page.py::test_the_committed_editor_page_was_built_from_its_current_source`,
   compares the committed record with `page.fingerprint(page.FRONTEND)` and fails naming the build command and the
   folder to commit. It needs no Node, so it runs in CI. There is ONE fingerprint: the hand build `npm run build` is
   `python3 ../streamstudio/page.py begin && npm run build:page && python3 ../streamstudio/page.py` (`begin_build`,
   `record_build`; `page.py` imports the standard library only). Rejected: a vite plugin hashing in JavaScript (two
   hashes drift, and the guard would compare one with the other).
   - **`begin` takes the fingerprint BEFORE vite reads a file** (into `node_modules/.cache/streamstudio-page-source`);
     the last step records that value and refuses (`SourceChanged`, no record) when the source no longer has it.
     Measured: a record taken after the build vouched for a line saved during its ~3 s; the line was in the source and
     the record, not in the bundle, and the guard passed.
   - **A start runs `npm run build:page`, never `build`** (`page._STEPS`), and writes its own record. Measured: with
     `build`, a machine with Node and no `python3` command (python.org's Windows installer provides `python` and `py`
     only) built the page and was told `exited with code 127`, and `/` served the failure page.
5. The fingerprint is the same on every machine for the same source: relative POSIX paths and bytes, and only files a
   clone carries (`*.local` is `frontend/.gitignore`'s pattern and never an input, `page._read_by_the_build`).
   Measured: a `.env.local` on the developer's machine moved the record, and a fresh clone without it FAILED the guard.
   The page reads no `import.meta.env`; if it ever does, the value comes from the committed `.env` /
   `.env.production`. `frontend/.gitattributes` (`* text=auto eol=lf`) checks the source out with LF everywhere, or a
   Windows checkout with `core.autocrlf` would find the page out of date.
6. `.gitattributes` marks `streamstudio/canvas/**` `binary linguist-generated=true`: no diff of minified bundles, no
   line-ending conversion, and a merge of two page changes is a conflict, resolved by building again.

Rejected: **A**, building only in the release workflow (helps nobody before a release, and a host's CI installs from
the repository's main branch); **C**, building at install (every install, a host's CI included, needs Node and the npm
registry and is about a minute slower); **D**, keeping the placeholder (every install from the repository stays
without an editor).

**Consequences.** Measured: in a copy of the tree with no Node, a start printed nothing about the page and `GET /`
served the committed `index.html` byte for byte; in the host app's CI mirror (installed non-editable) the editor tests
went from `30 passed, 10 skipped` to `40 passed`. Every page change carries a second, generated change (the bundles,
~0.5 MB): the price. The guard turns a forgotten one into a red CI run instead of a page out of step with its routes.
The `AGENTS.md` rule "A page-source change commits its rebuilt `streamstudio/canvas` in the same commit" follows.

**Example.**

```python
from streamstudio import page
from streamstudio.app import web_dist

page.built_folder()                     # <repo>/streamstudio/canvas — in an install: <site-packages>/streamstudio/canvas
web_dist()                              # the same folder: every install serves the page
page.ensure_page_built().state          # "current" in a checkout whose committed page matches its source; no Node needed
assert page._built_from(page.built_folder()) == page.fingerprint(page.FRONTEND)   # the guard
```

**What you may change.** The folder's name (with `OUT_DIR`, vite's `outDir`, `package-data`, `.gitignore`,
`.gitattributes` and the release smoke test together), the guard's wording, the attributes. What must hold: the
committed build matches its committed source (the guard, in CI); ONE fingerprint, in `page.py`, over files a clone
carries; the hand build notes it before vite and records it after; a start rebuilds with `build:page` and so needs no
`python3`; no source map in git or a wheel; every install serves the page without Node. Pins:
`tests/test_committed_page.py`, `tests/test_page_build.py::TestAnInstallWithoutPageSource`, `::TestABuildByHand`,
`::TestWhatTheBuildReads`, `tests/test_packaging.py::test_the_wheel_built_from_a_checkout_serves_the_page`,
`::test_every_file_of_the_built_page_is_shipped_and_no_source_map`.

## A drawn wire is saved in the document's own spelling, and a nested producer moves out to a top-level key (`Document.add_wire`, `POST /api/graphs/<name>/wires`)

**Context.** A wire drawn on the canvas was never written: wiring a host's seeded source graph —
`stream.source.class_names → contract.classes` — gave a dashed edge and a toast, and the graph stayed undeliverable.
Two things stood in the way. A wire is not ONE spelling: into a root's output slot it is a `delivered:` entry, into a
card's slot a `!ref:`, into a record entry of the root a plain key. And a `!ref:` names a TOP-LEVEL key only (confluid
refuses `!ref:stream.source`), while the seed writes its source INSIDE the Stream's slot.

**Decision.** The server spells every wire, as one text patch held until Save (`Graph.add_wire` in
`recordstream.flow.document`, which `Document` inherits):

- into a root's output slot: `delivered: {<slot>: !ref:<P>}` (adding `delivered:` when there is none);
- into any other card's single slot: `<slot>: !ref:<P>` (`YamlText.set_marker_edit`);
- from a record-entry output (a source's `produces`, an op's) into a root's record entry: `delivered: {<entry>: <key>}`.

`P` is the producer's top-level key. A producer written inside another card's slot is MOVED OUT first
(`YamlText.hoist_edits`): its text whole becomes a top-level key above the key that held it, and the slot reads
`!ref:P`. The key is the card's class name in snake case (`_moved_key`, `_snake`: `HuggingFaceSource` →
`hugging_face_source`), then `_2`, `_3` … while the name is taken (`_free_key`). TAKEN is a top-level key, a node, or a
constructor parameter of ANY card, the slot's owner included: confluid hands a top-level key to every same-named
parameter. Measured: a top-level `source:` card was handed to a second Stream that spelled no source. Rejected: the
key named after the slot — every moved source was `source`, `source_2`, and the saved graph read `source: !ref:source`.

The page sends only the two ends and draws the answer; it never draws an edge of its own. Every edit re-derives and
must draw exactly the wire asked for (`_drawn`): a spelling that would draw another wire — a bare `!ref:` is drawn from
P's FIRST fitting output — is refused, never written. Removing is the same patch backwards; the one problem a removal
may gain is the required input it leaves open (`_commit(allow=…)`). What has no spelling is refused in one plain line
(the `WIRE_*` lines of `recordstream.flow.document`): a Stream's record wires ARE its `ops:` order, a flow's wires are
its steps' `from:` / `bind:` / gates.

**Consequences.**

- A card can change its NAME when it is wired (`stream.source` → `hugging_face_source`). The move is a rename in the
  history: its sidecar position and groups follow, a laid-out card keeps the place it was drawn at (`Document._pin`),
  and one undo puts it back in the slot.
- A root card has one input per record entry and a source card one output per entry it declares, read off the BUILT
  source: a source may answer `produces` from its settings.
- A `!ref:` written into a one-line card needs a space before `}` (`{thing: !ref:source }`): PyYAML reads
  `!ref:source}` as one tag.

**Example.**

```yaml
# drawn: stream.source.class_names → contract.classes, then the source's image → contract.input
hugging_face_source: !class:recordstream.sources.huggingface.HuggingFaceSource {path: ylecun/mnist}   # moved out
stream: !class:recordstream.core.stream.Stream
  source: !ref:hugging_face_source
  ops: []
contract: !class:recordstream.ops.contract.GraphContract
  outputs: {"stream": "Stream", "classes": "List[str]"}
  records: {"input": "Image", "target": "Label"}
  delivered:
    stream: !ref:stream
    classes: !ref:hugging_face_source
    input: image
```

```python
document.add_wire("stream.source", "class_names", "contract", "classes")   # → "hugging_face_source"
document.add_wire("stream.ops[0]", "record", "stream.ops[1]", "record")
# ValueError: This wire would change the order of the steps — the editor can't save that yet.
```

**What you may change.** The refusal wording, where a moved-out key is inserted, the suffix rule of a taken name. What
must hold: the server spells a wire, never the page; a patch, never a re-dump; a `!ref:` only to a top-level key; a
moved-out name no card takes as a parameter; a wire edit draws exactly the wire asked for or writes nothing. Spelling
the wires still refused is a new route each, decided with the user (`TASKS.md`). Pins: `tests/test_wires.py`,
`tests/test_app.py::TestWires`, `tests/test_canvas.py::TestWiringTheSourceGraph`,
`frontend/src/__tests__/wires.test.ts`,
`recordstream/tests/test_flow_document_wires.py::TestTheMovedOutCardIsNamedAfterItsClass`.

## The catalogue is built by a helper process, and a class's settings are asked when it is selected (`streamstudio.catalogue`, `GET api/palette/<class>`)

**Context.** The catalogue — every class the page can list — was built inside the editor's process on the first
`GET api/palette`: import every `confluid.configurables` entry point, then describe every class with its settings.
Measured with every backend installed: 21 s at load 23 (12 s of imports, most of it torch and torchmetrics; 6 s
building each class's settings) and an 11.6 MB answer, 94 % of it settings. After it the editor held 1.17 GB.

**Decision.**

1. **A helper process builds it** (`python -P -m streamstudio.catalogue`). It imports every entry point and answers
   twice on its stdout, one JSON line each: first the LIST — every class without its settings (`palette.listed`,
   `describe(settings=False)`) — then every class's full spec. It points its file descriptor 1 at stderr before
   importing anything, so what an imported package prints reaches the editor's log, never an answer; `-P` keeps the
   working directory from shadowing an installed package. Serving the page (`page_blueprint`'s `/`) starts it; a
   catalogue request starts it if nothing has. ONE helper per process (`catalogue.CATALOGUE`): the catalogue describes
   the installed packages, the same for every app the process mounts. `?refresh=1` runs a new helper, which also sees
   packages edited since. A helper that stops before answering is a `503` naming its exit code, and the next request
   runs a new one. The editor adds the classes only ITS registry holds (a host's or a test's), described in its
   process.
2. **A class's settings are asked when it is selected** — picked in Set source…, its card shown in the Nodes sidebar
   (`GET api/palette/<class>`, the page's `api.settingsOf`, once per class for the page's life). The answer is the
   helper's second line, or comes at once from the editor's own process when the class's module is already imported
   there. The list and the full spec must agree on a class's kind, sockets and problem, but the list builds no
   settings — and building them is where a class whose constructor annotations do not resolve fails. So the list makes
   confluid's cheap check (`inspect.signature`, `get_type_hints`) and calls `to_pydantic` only when it fails
   (`palette._check_settings`): measured 1.8 s for 825 classes against 6.5 s for building every model.

Rejected:

- importing the backends lazily: the cost is torch and torchmetrics, which every torch package pays, and TensorFlow and
  Flax classes inherit from their framework's base classes; at most 3 s for a refactor across two projects;
- building the catalogue in a thread of the editor: it contends with the page's own requests for the import locks;
- settings described in the editor on selection, whatever is imported: measured on a first pick in a fresh editor,
  10.8 s for a torch detector and 9.3 s for a TensorFlow segmenter — each such pick loads the framework into the editor;
- the full catalogue kept on disk between runs: 21 s again after any edit to a package that declares classes, and a
  second copy to keep true;
- one helper per editor app: a test session making many apps would run one each.

**Consequences.** Measured, one fresh editor process per line, over six shipped graphs:

```
                                               in the editor              helper process
editor opened, Set source… at once — the list  55.1 s, 11.7 MB            31.0 s, 0.60 MB
the list asked once the helper answered        —                          3 ms
the editor's memory afterwards                 1.17 GB                    0.13 GB
```

Every editor that serves its page runs the helper once — about 20 s of one core — even when nobody opens the
catalogue. A short class name two packages share is not refused by name after the catalogue was opened: the editor
never imports every package, so a card draws the first the lookup imports ("A short class name is looked up one entry
point at a time"), while a run still refuses the name.

**Example.**

```
GET /studio/                                   -> the page; the helper starts
GET /studio/api/palette                        -> [{"class_path": "recordstream.sources.files.FilesSource",
                                                    "kind": "source", "inputs": [...], "outputs": [...], ...}, ...]
                                                  (no "params_schema", no "params_defs")
GET /studio/api/palette/recordstream.sources.files.FilesSource
                                               -> {"class_path": ..., "params_schema": {"files": {...}, ...}, ...}
```

```python
from streamstudio.catalogue import Catalogue

catalogue = Catalogue()          # stores only; the helper runs on the first start() or entries()
catalogue.start()                # what serving the page does
entries = catalogue.entries()    # waits for the helper's first answer
spec = catalogue.spec("recordstream.ops.numpy.Threshold")   # at once: recordstream is imported here
catalogue.stop()
```

**What you may change.** When the helper starts (another trigger than the page), how the answers travel (two lines on
stdout), and which surfaces count as selecting a class. What must hold: the editor's process never imports every entry
point for the catalogue; the list carries no settings; a list entry and its full spec agree on kind, sockets and
problem; a helper never outlives its editor; one helper at a time per process. Pins: `tests/test_catalogue.py`,
`tests/test_app.py::TestPaletteAndForm::test_the_palette_lists_at_least_recordstreams_own_classes`,
`tests/test_canvas.py::TestTheCatalogueIsAskedForOnFirstNeed`, `frontend/src/__tests__/catalogue.test.ts`.

## A graph's settings live in a file of their own, joined to the graph by confluid's `include:` rule (`recordstream.flow.settings`, `EditorHost.shipped`)

**Context.** A host copied every graph it offers into its own folder before the editor opened it. Measured on one
workspace: opening a type copied 19 graphs, and changing one threshold in a settings tab saved the whole 457-line
graph. From then on the workspace ran its frozen copy, and a fix shipped later in the package never reached it. Most
changes are VALUES the graph's `app:` block already names as its settings; very few change the graph itself. The
user's design: a graph and its settings are two files, a graph is copied only when its structure is edited, and the
settings a person made stay in force on the edited copy.

**Decision.** The file's own rules — the key spellings, the refusals, `load_graph`, the list of a graph's nodes
(`setting_nodes`) — are `recordstream.flow.settings`, so a program runs a graph with its settings without the editor.

- **The settings file** sits beside the graph (`view_pane.yaml` → `view_pane.settings.yaml`), one line per setting.
  The editor writes there every value of a field the `app:` block names (`Graph.set_param` → `settings.set_setting`),
  and nothing else; every other edit goes to the graph. Since 2026-12-10 (user decision) the graph NAMES it in its own
  last line, `include: view_pane.settings.yaml`, so the graph file alone is the whole document: the first setting adds
  the line, a settings-only Save adds it to the graph's saved text alone, Save As names the new file. Nothing finds a
  settings file beside a graph by its name any more; the held `include: [<graph>, <settings>]` below is kept for a
  settings file kept ELSEWHERE — a shipped graph's, the host's copy, which never adds a line to the shipped text.
- **One document, by the rule confluid already has.** The two are loaded as the HELD document
  `include: [<graph>, <settings>]` (`settings.composed`, passed with `texts=`, never written): a key below an include
  wins over it, and every location names the real file. Rejected: a `configure()` call on the built objects (it cannot
  address a flow step by name), a settings block inside the workspace file (it travels with no graph), any new confluid
  spelling or precedence.
- **A setting names its node by NAME** (user choice): `flow.<step>.op.<param>` for a flow step, `<key>.<param>` for a
  top-level object; a node with no name (an `ops:` list member) falls back to `<Class>.<param>` only while the class
  is that node's alone. Measured: confluid merges a nested `flow: {first: {op: …}}` block by MOVING the step to the end
  of the flow, and refuses a dotted index into a list — so neither is a spelling. A parameter ONE node of the drawing
  alone has may be written bare (`floor_db: -60.0`, confluid's own broadcast): `Declared.bare` lets it through,
  `Declared.ambiguous` refuses it where two nodes share the parameter, naming the full keys.
- **A line that is none of the graph's settings is refused where it is written.** Confluid alone warns and ignores an
  unknown key: measured, a misspelt `line_dbb` loaded with a warning and the run used the graph's own value. The
  editor's check and `settings.load_graph` (what a host runs) refuse it at its `file:line:col`.
- **The model applies the settings itself** (`flow.document._apply_settings`). A class line reaches its node only at
  confluid's `settled` stage, after the `document` stage the model is derived at: measured, the canvas showed `-90.0`
  while a run used `-60.0`.
- **A host may SHIP a graph** (`EditorHost.shipped()`): listed and opened from the shipped file while the folder holds
  none (`Document.open_shipped`), so a settings change writes only the settings file and the first Save of a change to
  the graph writes the folder's copy.
- **A graph may offer its settings only** (`app: {graph: settings-only}`): every other change is refused first
  (`@_structural`).
- **The form.** `requires` (`GATE_PARAM`) is never a field, but stays in the model: the gate wire and
  `layout.card_height` read it. A problem of the `app:` block is never added to `check()`; a problem of the SETTINGS
  FILE is — it stops a host loading the graph. The page narrows the form to the `app:` fields until *all parameters*
  is ticked.
- **The sheet.** `?only=settings` renders the settings form and nothing else and saves each change at once, the
  settings file ALONE (`Document.save_settings`, two user picks): a change of the graph held in another view stays
  held. The change and its save are one request ("A settings file the editor holds nothing unsaved of follows the
  disk").
- **The reset.** `reset_settings()` empties the settings file as ONE edit and answers whether it held anything. A Save
  of a settings text holding nothing writes the file EMPTY while the graph names it (a missing included file is an
  error), and removes it otherwise (a shipped graph's host copy, `Graph._write`). The page offers no button; a host calls `Studio.reset_settings`.
- **Save As** takes the held settings along (`<new>.settings.yaml`, refused when one is there unasked).

**Consequences.**

- A host that ships its graphs keeps only what a person changed. A package update reaches every graph not copied, the
  settings staying on top; a setting naming a parameter the package renamed is a located refusal.
- The settings file is a second text of every document: undo, the recovery file, a folder move and Save As carry it.
- Removing or renaming a node a setting names is refused while the setting is there.
- The editor reads its node list off the model it draws and recordstream lists the nodes without building them
  (`settings.setting_nodes`); both use recordstream's one rule set and recordstream's own suite pins the two equal,
  or a setting the editor writes is one a host refuses.

**Example.**

```python
from recordstream.flow.settings import load_graph

# view_pane.settings.yaml (in the host's folder):   flow.second.op.level: 0.9
built = load_graph(package / "pane_view.yaml", folder / "view_pane.settings.yaml")
built["flow"]["second"]["op"].level        # 0.9 — the graph spells nothing, the class default is 0.5
```

**What you may change.** How a value is spelled on its line, which edits re-key a setting instead of refusing (a
rename could follow its node). What must hold: a setting never goes into the graph; the composition stays confluid's
`include:` rule; a key that is none of the graph's settings is refused, never ignored; a shipped file is never
written. Pins: `tests/test_graph_settings.py` (`::TestResettingTheSettings`, `::TestAShippedGraph`),
`tests/test_app_form.py`, `tests/test_canvas.py::TestTheSettingsOnlyPage`, `frontend/src/__tests__/settings.test.ts`,
`recordstream/tests/test_flow_settings.py`.

## A contract's `takes` and `gives` are two cards (`frontend/src/contract.ts`, recordstream's `flow/side_cards.py`)

**Context.** A contract of seven maps was drawn as a host card of bare names and a root of sockets; what a person sets
in the app (the method, its parameters, `batch_size`) stood on no card of its own. The user approved the two cards from
a picture.

**Decision.** recordstream derives both cards: the synthetic `<host>` with `side: takes`, the contract with
`side: gives`, every socket with its `section`, and the lines no wire ends at as `rows`. The page draws what it is
told. A row holds no value of its own for a step's parameter: the field reads and sets the step's, so two cards never
disagree. A value at the top of the graph has no card, so its row carries value and schema, and it is set with a blank
node. `layout._layers` puts `gives` past every column, since a training's model and metrics are drawn by no wire.

Rejected: a setting drawn as a wire from the takes card into the step's field — fourteen wires on the WLAN graph, each
saying what the line already says.

**What you may change.** The titles, the marks, the order of the sections. Not: a value kept on the takes card, or a
section worked out on the page. Pins: `tests/test_contract_cards.py`, `tests/test_canvas.py::TestTheCardsOfAContract`,
`frontend/src/__tests__/contract.test.ts`, `recordstream/tests/test_flow_document_sides.py`.

## What a host hands a rooted graph is one HOST card, and where the host puts it is a derived dashed wire (`_Builder.root_host`, `_Builder.host_wires`)

**Context.** The root drew the contract's `inputs` as its OWN outputs. A files graph's root (a `FilesSource` the host
fills with the files a person drops) showed a `files · List[str]` output that nothing in the document wires and
nothing could be wired from, while the host's real rule — it fills a list-valued `files` on an object in the delivered
stream's source chain, BY SHAPE — showed nowhere. The wires a graph's steps read left the root, a card that is
otherwise only wired INTO. The user approved the design below from a picture.

**Decision.** The host's side of a rooted graph is ONE card, the synthetic `<host>` a graph without a root already has
(kind `host`), derived in `recordstream.flow.document`:

- one output per slot the contract's `inputs` declare — an item-typed slot (`input · Image`) is an ENTRY of the record
  the host hands in, any other (`files · List[str]`) an object — and the root has no outputs;
- where the host PUTS an input is a wire of its own kind, `host`: for each host output naming a constructor PARAMETER
  of exactly one card of the delivered stream's source chain (the stream the root delivers, the card in its `source`
  slot, that card's own `source`, …), a wire from the host card into that parameter; none or several such cards, no
  wire;
- the wire is DERIVED from the document's shape and spelled by no text: never saved, its removal refused in one line
  (`WIRE_FROM_THE_HOST`);
- the card is never a node of the document: no parameters, Rename and Delete refused (`HOST_NOT_A_NODE`), never
  written.

The page titles the card after the host it is mounted in (`from <host>`, `from the host` standalone;
`host.hostCardTitle`) and draws the `host` wire dashed (`.wire-host`). A Delete on the wire is sent to the server like
any wire, whose refusal is the toast. Rename and Delete of the card are greyed while it is all that is selected, and
Delete of a mixed selection leaves it (`CommandState.hostSelected`, `levels.withoutHost`); the server's refusal stays
the rule.

**Consequences.**

- Every rooted graph that declares `inputs` gains the card; its other wires are unchanged. A root with no `inputs`
  draws no card, so an entry nothing produces stays the chain check's refusal.
- The chain check starts from the declared inputs (`Derivation.provided`), and `_contract_problems` reads the
  declaration from the root's parameters, not from its sockets.
- An `optional` slot is a root input without the required mark, after the record entries: wired and removed like an
  output slot, never a problem while unwired.
- An `optional_records` entry (a record may lack it) is a record-entry input without the required mark, between the
  record entries and the `optional` slots, its doc `OPTIONAL_RECORD_ENTRY`; wired `delivered: {<entry>: <key>}`.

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
Pins: `recordstream/tests/test_flow_document_wires.py::TestTheFilesGraph`, `::TestAnOptionalSlot`,
`recordstream/tests/test_flow_document_document.py::TestDerive::test_a_rooted_flow_reads_an_item_typed_input_from_the_host_card`,
`tests/test_wires.py::TestTheHostWire`, `tests/test_optional_records.py`,
`frontend/src/__tests__/{host,model,wires}.test.ts`, `tests/test_canvas.py::TestTheFilesGraphsHostCard`.

## A class that is not an op is a card of its own, named like a card moved out of a slot (`Document.add_node`, `POST /api/graphs/<name>/nodes`)

**Context.** Adding a class knew two places: a member of an op list or a flow step. A class that is neither — a value
like `ClassNamesScan`, a source, an engine, a sink — had no place in a Stream document. Measured on a files graph,
right-click ▸ Add Node ▸ ClassNamesScan: with nothing selected the class was pushed into `stream.ops` and refused
(`cannot wire stream.ops[1].object (object) into stream.ops[1] (Op)`); with the host card selected, `a new flow step
needs a name — after '<host>', it has none`.

**Decision.** A class whose node kind is not `op`, `algorithm` or `subgraph` is a CARD of its own (the user's design):
a NEW top-level key `<key>: !class:<path> {<params>}`, ONE edit (`Graph.add_node` in `recordstream.flow.document`).

- The key follows the move-out rule (`_free_key`, shared with `_moved_key`; "A drawn wire is saved in the document's
  own spelling"): a card added on its own and a card moved out of a slot are the same thing in the text.
- The line goes directly above the root and the comment lines written over it (`YamlText.top_key_line`), so the root
  stays last; else at the end.
- A wire dropped on empty canvas is saved to the new card in the SAME edit (`add_wire` inside `_one_edit`), or nothing
  is added. One exception writes the card inside a runnable's slot ("Delete removes a card, and a runnable's slot
  takes the card picked for it").
- Which classes are ops is the DOCUMENT's word (`class_kind`, `_STEP_KINDS`), and the catalogue lists a class by the
  same rule (`palette.kind_of` calls it). `add_step` hands a non-op to `add_node`, and the page sends every add
  through `POST …/steps`, deciding only how to PLACE the answer (`cards.addPlan`).
- The host card and the root are never an anchor. A flow graph and a subgraph's inside refuse a card
  (`CARD_IN_A_FLOW`, `CARD_INSIDE_A_SUBGRAPH`): their top level is steps, and a card there would be drawn on no level
  the person is looking at.

**Consequences.** A non-op class picked with an op's place (`after: stream.ops[0]`) is a card, not a refusal; an op
whose catalogue entry says value still goes into the list. What an EXISTING top-level key hands a new card's
same-named parameter is drawn ("What a top-level key hands a parameter by its name is drawn").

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
`recordstream/tests/test_flow_document_add_node.py`, `tests/test_app.py::TestAddingACard`,
`frontend/src/__tests__/{cards,steps}.test.ts`, `tests/test_canvas.py::TestACardOfItsOwn`.

## A plugin supplies the list beside a field, and a host asks the page to commit before it reads (`streamstudio.lookups`, the widget-kind stamp, `GET /api/lookups/<tag>`, the `commit` command)

**Context.** Some producers integrate with a platform of their own — a dataset picker backed by a credentialed API.
The editor is a generic package and carries none of that knowledge, so a field whose valid values live in a remote
service could only be typed. Separately, a host that runs something with a graph's settings (a run button beside its
settings panel) read the settings file while the field the person had just typed in was still being written: a field
writes when it is LEFT, and pressing the host's button leaves it — measured, the run read the old value.

**Decision.**

1. **The stamp.** A producer stamps a class with `__streamstudio_widget_params__: Mapping[str, str]` (parameter name →
   opaque tag). `palette.picker_of` reads it FIRST — before the HuggingFace conventions and the file/folder name rules
   — and the form schema carries the tag verbatim as `picker`. There is no registry of tags: the page draws the
   pickers it knows and a plain field for any other.
2. **The plugin.** A module an installed package names in the `streamstudio.plugins` entry-point group. One that fails
   to import is skipped with a `warning`: a declared plugin is an explicit opt-in and its failure is actionable. It may
   declare `LOOKUPS = {tag: fn}`, `fn(values) -> (names, reason)`, read once per process; nothing else is read from it.
3. **The list.** The palette marks a stamped field whose tag is listed `lookup: true`; the page draws the
   `LookupPicker` the HuggingFace lists use and asks `GET /api/lookups/<tag>` with the node's current scalar values —
   what a dependent list needs (a version list needs the dataset named beside it). Python, not JS: the editor serves no
   plugin code. `lookups.answer` never raises and bounds a list at `TIMEOUT_S` on a daemon thread: a remote service may
   hang on a login.
4. **Ask again.** A list's answer is kept for the page's life (`pickers.cachedLookup`), and a host re-targets the page
   rather than reloading it, so a list went stale. A plugin's list ends in a "↻ ask again" entry (`pickers.ASK_AGAIN`,
   a NUL-led value no name can be); picking it forgets that one answer (`pickers.forgetLookup`), asks again, and picks
   nothing. The HuggingFace lists keep their answer.
5. **Commit.** On a host's `commit` command the page blurs the active field, waits for every parameter write on its
   way (`commitParam` registers each in `writes`), and posts `committed`.

Rejected:

- a registry of tag kinds: nothing reads kinds centrally;
- a class-NAME gate for a platform's picker: the editor would carry the platform's name, and a class whose name merely
  resembles a convention would get a picker it never asked for;
- asking a list again every time the person reaches for it (a remote service on every hover), or on every panel open
  (stale while the panel stays open) — the user's pick between the three;
- a delay in the host before it reads: the test that measured the race fails with any fixed wait under load;
- reading the page's `state.dirty`: it arrives only after the write's request returns, so the host saw "clean" first.

**Consequences.** Every platform integration is a plugin, not a special case. A dependent list re-asks when any field
of its node changes (the cache key holds every value): a list cheap to ask is assumed. `committed` is part of the host
contract ("The page in a host's panel speaks through its link and its messages"); a host that never sends `commit`
is unaffected. The lists are process-level state like the catalogue (`lookups._FOUND`).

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
plugin lists stays a plain field; no platform name, class-name gate or second discovery mechanism beside the
entry-point group; `committed` is never posted before the writes land; a list is asked again only on the word. Pins:
`tests/test_plugin_lookups.py`,
`tests/test_pickers.py::TestWhichParameterGetsWhichPicker::test_a_producers_stamp_wins`,
`frontend/src/__tests__/{pickers,api,host}.test.ts`,
`tests/test_canvas.py::TestTheHostHearsAndFollows::test_commit_writes_the_field_being_typed_in_and_answers_committed`,
`tests/test_canvas.py::TestAPluginsListIsAskedAgainOnTheWord`.

## A field another parameter does not ask for is grayed, by the value the HOST runs (`settings.offReason`, the `values` command)

**Context.** A class whose parameters belong to one choice among several (a detector's rule: a margin for most rules,
an absolute level for one) showed every field live in the settings form whatever the choice, so a person tuned a value
the run never read (user request: "setting the method must gray out the settings … if not applicable"). And a host may
RUN a graph with values the graph does not spell — knobs on its own pane, applied by name and never written — so the
graph's own value of the choice is not always the one that runs.

**Decision.**

1. The dependency is DECLARED on the parameter, in its schema: `applies_when: {<parameter>: [values]}`, an `Annotated`
   pydantic `Field(json_schema_extra=…)` that `confluid.to_pydantic` already keeps — nothing new in the server or in
   confluid. The form grays the field (a `fieldset disabled`, so every input a widget draws goes with it) while the
   named parameter holds none of the values; its title says which value it waits for.
2. A host's `values` command (`{graph, values}`) says what it runs the graph with; the form compares the host's value
   first, the node's otherwise.

Rejected:

- HIDING the field: switching back to the choice that reads it, the person no longer sees the value that returns;
- refusing a value set on a grayed field: it is a setting the next choice reads;
- a list of dependencies kept by the form or the host: it drifts from the signature, and every other form would need
  its own;
- an expression language in the declaration: a list of values per parameter, all of them holding, is the whole grammar.

**Consequences.** Any form that reads the schema can gray the same way; one that does not shows the field live. A
malformed declaration grays nothing rather than taking a field away. `values` is part of the host contract ("The page
in a host's panel speaks through its link and its messages"); a host that never sends it gets the node's values.
Values are compared as text, because a host sends what its own field holds.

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
(`values`),
`recordstream/tests/test_flow_document_document.py::TestDerive::test_a_params_schema_keeps_which_values_of_another_param_read_it`.

## A value node that IS a number offers a number (`palette._built_socket`, `document._socket_of_built`)

**Context.** A setting a person types with its unit — a rate, `2.5 MSa/s` — is read by a node of its own
(recordstream's `Quantity`, a `float` subclass) wired into the number setting, so a settings form shows the node's
field where the setting was (user request: "only the unit node exposes its settings, make this node generic"). Every
parameter row already took a wire, and `add_wire` already saved `<param>: !ref:<P>` into a parameter whose schema type
the output meets. But a value node offered its instance as `object`, which meets no `number`: measured,
`up_rate.object (object) cannot be wired into upsample_rate.samplerate (number): the types do not meet`.

**Decision.** A value node's `object` output carries the scalar its class IS — `bool`, `int`, `float`, `str`, tried in
that order (a bool is an int) — else `object`. Any node whose result is a number meets a number setting (user pick:
any node, not the one unit node). The output keeps its name, so saved wires and sidecars are untouched; the meet rule
is unchanged (an integer meets a number, a number never an integer). The rule is written twice, each with its own
scalar table: the palette (`streamstudio.palette._built_socket`) and the model (`_socket_of_built` in
`recordstream.flow.document`) — change both.

Rejected: a builder FUNCTION returning the number — the model resolves classes only, so it could neither draw nor set
it; a socket per number setting on every card — the parameter rows already take a wire.

**Consequences.** A graph wires a written unit into any number setting with no change to the class it feeds. A value
node whose class is no scalar offers an `object`.

**Example.**

```yaml
rate: !class:recordstream.quantity.Quantity {value: 2.5 MSa/s, kind: rate}   # its output: object (number)
taker: !class:my_pkg.Taker {rate: !ref:rate}                                   # a wire drawn on `rate` saves this
```

**What you may change.** Which scalars count, the output's doc. What must hold: the type follows what the instance IS,
never a name or a category; the output keeps the name `object`. Pins: `tests/test_number_wires.py`.

## One editor request at a time (`Studio.lock`, `_take_turn`/`_end_turn`)

**Context.** A host serves the editor's panel and its own routes from ONE threaded server, and both reach the one
`Studio`: its graph list (`_paths`, `_shipped`) and its open documents (`_documents`) are plain dicts every request
reads and rebuilds. Measured on a host's page test: about one run in fifteen died in the editor's own scan,
`RuntimeError: dictionary changed size during iteration` at `Studio._scan`, the panel's `GET /api/graphs` rebuilding
the list on another thread. A host's read-change-save (`document()`, `set_param`, `save(only="settings")`) could also
be cut in two by the panel's own save.

**Decision.** One reentrant lock per editor, `Studio.lock`.

- Every editor request holds it from its first hook to its teardown. `_take_turn` is the blueprint's FIRST
  `before_request`, so no other hook reads the editor before it; `_end_turn` lets go in `teardown_request`, which runs
  for a refusal (another session's `409`) and a raise alike, and only for a request whose turn was taken
  (`g.streamstudio_turn`).
- `stash()` takes it, so a stop keeps what a request in flight leaves.
- A host holds the same lock across a read-change-save of its own.
- Reentrant, because a request's save tells the host (`saved`), which may ask the editor again on the same thread.
- **A request that waits outside the editor takes no turn** (`app.TURN_FREE`): the catalogue, a class's settings,
  `types`, plugin lists, the HuggingFace routes, a run's picture, the plan, Run all, the job list and a job's stop. A Run (`trace`,
  `rerun`) is in it too: `Studio.trace` takes the lock itself only to read and build the document and to keep the run,
  never across the host's `record()` or the run. Measured: the catalogue's helper waited forever on a stale lock of an
  imported package, `GET /api/palette` waited for it HOLDING the editor's lock, and every other request hung behind it.

Rejected: a lock inside `_scan` and `document()` only — the crash goes, but a host's read-change-save and the panel's
save still interleave; a lock per document — the graph list is shared by all of them, and the order between two locks
is one more thing to get wrong.

**Consequences.** Requests that read the graph list or a document are served one after another; a Run's long part, the
catalogue and the lookups run beside them. The lock order is always the editor's first, then whatever the host takes
inside `saved` or `folder`: a host never calls into the editor while holding a lock of its own that those callbacks
take. The page blueprint (static files) takes no lock.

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

## The file browser's shortcut buttons and New folder are the server's (`Studio.places`, `Studio.new_folder`)

**Context.** The file browser browses the machine the EDITOR runs on, starting in the graph folder; reaching a data
or model folder meant typing its path. A run's outputs need a folder that is often not there yet, and the browser
could only pick an existing one (user request: shortcut buttons to `HOME`, `PROJECT_ROOT`, `DATA_ROOT`, `MODEL_ROOT`,
… and a new folder for outputs).

**Decision.** Every listing (`GET /api/files`) carries `places`: the graph folder as `Graphs`, then each of
`PLACE_VARIABLES` — `HOME`, `PROJECT_ROOT`, `DATA_ROOT`, `MODEL_ROOT`, `RUN_DIR` — that the editor's environment sets
to an absolute folder, resolved. The server decides because the folders are the editor's machine's, not the
browser's; resolved so the page marks the button whose path equals the listing's `dir`. An unset, empty, relative or
non-folder value is left out, never an error: a published editor runs where none is set. Riding on the listing costs
a handful of `stat`s and no second request. `POST /api/files/folder {dir, name}` makes one folder (no parents) and
answers its listing, so the page enters it with the answer it already draws. It is the third gesture that writes
without Save — a folder holds no unsaved state.

Rejected: a fixed list in the page (the variables are the server's); a `STREAMSTUDIO_PLACES` override (user choice: a
fixed list); every `*_ROOT`/`*_DIR` variable (it would offer `TMPDIR`-like folders nobody asked for).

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

## A card's sockets follow the drawing: top and bottom on a level whose wires run down (`layout.runsDown`, `DownContext`)

**Context.** The page arranges a level three ways — left to right, diagonally, top to bottom (dagre over the measured
cards, `layout.arrange`). A card drew its input sockets on its left and its outputs on its right, so after *Arrange
top to bottom* every wire left one card sideways and curled back into the side of the card below it. The user asked
for the sockets to move to the top and bottom edges there.

**Decision.** A LEVEL's direction is READ from the drawing, never stored. `layout.runsDown` calls a level down when
more of its wires run down than across; a wire runs down when its target starts below its source's bottom by more than
the two cards' horizontal gap (negative when they overlap). The canvas works it out from the sidecar's positions and
the measured sizes (not the drag in progress, so the sockets turn on release) and hands it to every card through
`DownContext`. A card then draws its input and output sockets on its top and bottom edges, spread in row order, and
asks React Flow to measure its handles again only when the direction TURNS: re-measuring every card as it mounts held
back the first fit of a host's panel and of a subgraph's inside. A parameter's small handle stays on its row.

Rejected: a level's direction stored in the sidecar, set by the arrange that last ran — it needs a route, the recovery
file and an undo entry kind for state the positions already imply, and it would be wrong after the person drags the
cards into another shape.

**Consequences.**

- A reload, an undo and the next arrange turn the sockets with the cards for free; dragging most cards of a level into
  a column turns them too.
- The diagonal stays across because its step (`DIAGONAL_GAP`, 20 px) is smaller than a column's gap (dagre's
  `ranksep`, 80 px): keep it smaller, or diagonal levels draw down.
- A wide fan-out can tie (its outer children sit beside the parent rather than under it); a tie is across.
- What a person CHOSE is stored and wins over the level: a node's sides ("A node's connectors can be put on any
  side") and a box's direction ("A box runs left to right or top to bottom").

**Example.**

```
Arrange ▸ top to bottom   → the level's wires run down → every card: inputs on its top edge, outputs on its bottom
Undo                      → the positions go back      → the sockets are left and right again; no direction was saved
```

**What you may change.** The rule's threshold, the spread of the sockets on an edge. What must hold: a level's
direction is never stored; *Arrange top to bottom* yields a down level and the other two arranges an across one. Pins:
`frontend/src/__tests__/layout.test.ts` (`runsDown`),
`tests/test_canvas.py::TestArrange::test_top_to_bottom_moves_the_sockets_to_the_top_and_bottom_edges_and_undo_moves_them_back`.

## A settings file the editor holds nothing unsaved of follows the disk (`Document.follow_settings`)

**Context.** A host's settings panel showed a margin of 0 dB while the settings file said 16 dB. The editor held the
graph with a node moved on its canvas: unsaved LAYOUT, so the document was dirty, and `Studio.document` re-reads only a
document holding nothing unsaved. Its settings text and the baseline Save compares to stayed at what the file said
hours earlier, while other programs wrote the file. A change from the settings sheet then started from the old text
and its save was refused as changed on disk; a reset refused the same way held an EMPTY settings text, the next change
wrote one line over it, and the stop kept that as unsaved work. Its restore showed every other setting at the graph's
default.

**Decision.**

- **The settings file is the one text of a document that follows the disk on its own.** Whenever the editor holds
  nothing unsaved of it (not held, or held as its baseline) and the disk says otherwise, `follow_settings` takes the
  disk's text as both the held text and the baseline (a file gone is held no more). Every undo/redo entry that held
  the old text holds the new one, so an undo never brings old settings back.
- It runs at every `Studio.document` (each request, a restored document included) and before `set_param` of a setting
  and `reset_settings` (the `_fresh_settings` hook), for a host holding the document between requests.
- An unsaved settings edit is never replaced: Save's changed-on-disk refusal stays the answer to two writers.
- **A change saved at once is one request.** `POST …/param {save: "settings"}` (`Studio.set_param`) sets and saves in
  the same turn of `Studio.lock`, and a refused save undoes the change before it raises. In two requests, a refused
  save showed an error and kept the change, for the stop to keep as unsaved work.

Rejected:

- re-reading the whole dirty document: it would drop the moved node and the history;
- a per-line three-way merge of the settings at Save: right in most cases, but it decides a conflict for the person;
- the page sending Undo after a refused save: a third request, and another view's edit landing between the save and the
  Undo would be the one undone.

**Consequences.** A setting another program wrote is shown and built on at the next request, whatever else of the
document is unsaved. The one refusal left is an unsaved settings edit of another view against a file written since.

**Example.**

```
PUT  /api/graphs/pane/positions {"first": [40, 300]}   -> the document is dirty: unsaved layout
     (another program writes pane.settings.yaml:  flow.second.op.floor_db: -40.0)
GET  /api/graphs/pane                                  -> second's floor_db is -40.0; "dirty": true, the node still moved
POST /api/graphs/pane/param {"node": "third", "param": "level", "value": 0.6, "save": "settings"}
                                                       -> the file gains one line and keeps the other program's
```

**What you may change.** When the file is looked at again beside these calls. What must hold: an unsaved settings edit
is never replaced by the disk's text; a refused save of a change made at once leaves no change held. Pins:
`tests/test_graph_settings.py::TestTheSettingsFollowTheDisk`, `::TestASettingSavedAtOnce`,
`tests/test_canvas.py::TestTheSettingsOnlyPage::test_a_change_whose_save_is_refused_is_not_kept_and_the_form_shows_what_is`.

## A reference to a top-level plain value is that value (`_Builder.value_references`, `Param.ref`)

**Context.** A graph keeps its knobs at the top (`limit: 3`, `split_name: train`) and hands each to the parameters
that use it (`stop: !ref:limit`), so a scope replaces one key. The model knew a `!ref:` only as a wire from a card:
any reference made its parameter a slot, a marker holding one was never built, and the target was reported as no
node. Measured on a conversion graph with nine such references: nine problems (`source.stop: !ref:limit names no
node`), nine open `*` sockets where fields belong, and no card holding one built. With the nine values written in
place the same graph derived ten nodes and no problem.

**Decision.** In `recordstream.flow.document`, before a marker is described:

- A parameter filled by `!ref:<key>`, where `<key>` is a top-level key holding a plain value (nothing of a class
  inside; never `flow`, `outputs`, `app`, `include`, …), is described and built with that value
  (`_Builder.value_references`). It is a parameter of the node again, carrying `Param.ref`, the key. Every level reads
  the root's keys.
- A plain value fills a list member or a map entry without a wire or a problem (`read_as_value`: `sets:
  [!ref:folder]`, `train_config: {lr: !ref:learning_rate}`) — only where the socket is not one a class declares for a
  card.
- A top-level key that is itself a reference to a plain value is that value (`chain_values`: `label_names:
  !ref:standards_names`); a circle or a reference to a card is not. Measured: `recordstream run --dry_run` accepts four
  shipped graphs of these two shapes for which the editor reported 1, 4, 1 and 4 problems — confluid hands the value
  over wherever the reference stands.
- `set_param` of such a field is refused, naming the key: the key may feed several parameters (one split name fed a
  view and a sink), and replacing one reference by a literal would silently cut that parameter loose.
- The page shows `limit = 3` in place of a box (`model.refLabel`), with the reason as its title. The value is the
  document's own, before any scope; under a scope see "The canvas shows the graph under the ticked scope".

Rejected: a card per referenced key, wired to its users (shown to the user as a drawing) — nine more cards on a graph
of ten, and add, rename, delete and wiring rules for a card that is no object; editing the key from the field — one
field would change another card's setting. A top-level MAPPING of plain values does get a card ("A top-level mapping
of plain values is one card").

**Consequences.** A reference to a key that is not there says `names no node and no top-level value`; a plain value
named where a card is wired (a slot by name or by annotation) says `names the top-level value <key>, and a card is
wired here`. A root's `delivered:` and a subgraph marker's parameters are not read this way.

**Example.**

```yaml
limit: 3
source: !class:my_pkg.Reader {stop: !ref:limit}
# the card `source` shows the field `stop` as `limit = 3`, read-only; no socket, no wire, no card for `limit`
```

**What you may change.** The label's wording. What must hold: the parameter stays a field and is never drawn as a
wire; the editor never replaces the reference by a literal. Pins: `tests/test_value_references.py`,
`recordstream/tests/test_flow_document_value_references.py::TestAReferenceInsideAListOrAMapOrAChain`,
`tests/test_canvas.py::TestAValueReadFromATopLevelKey`.

## A container of plain values has a field, decided from the parameter's schema (`frontend/src/pickers.ts`, `ParamWidget`)

**Context.** A parameter holding a list or a map had no field of its own in a card or the settings form. A field
chosen per class or per parameter name would be a table in the page that drifts from the classes.

**Decision.** Four containers have a field, each decided from the parameter's SCHEMA in `pickers.ts`, never from a
class or a name (user picks):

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

**Example.**

```
classes: List[str]          → one box:  cat, dog          → ["cat", "dog"]
size: Tuple[int, int]       → two boxes: 224 | 224
weights: Dict[str, float]   → one row per name in the settings form; read-only on a card
callbacks: List[Any]        → no field
```

**What you may change.** The separators, the wording of a read-only field. What must hold: the schema decides, never
a class or a name; nothing is sent for text the field cannot read; a map keeps its order. Pins:
`frontend/src/__tests__/pickers.test.ts`, `tests/test_canvas.py::TestContainersOfPlainValues`,
`tests/test_host.py::TestTheMount::test_a_map_set_through_the_mounted_editor_keeps_the_order_it_was_sent_in`,
`recordstream/tests/test_flow_document_add_node.py::TestTheWireDroppedOnEmptyCanvas::test_the_names_typed_into_the_new_card_are_written_as_a_list`.

## A sidebar's width is the person's, never the graph's (`frontend/src/widths.ts`, `panels/SizeEdge.tsx`)

**Context.** The Nodes sidebar and the side panel had fixed widths (user request: make them sizable).

**Decision.** Each sidebar's edge facing the canvas is dragged (`panels/SizeEdge.tsx`). The rule is `widths.ts`:
`MIN_WIDTH`, `MIN_CANVAS`, and the dragged sidebar gives way to the other. The width is kept in the browser's
`localStorage` and handed to the layout as `--nodes-width` / `--side-width` on `.app`. `--side-width` is set ONLY
once its edge was dragged: until then the stylesheet's value stands (a host's panel has its own), so a page nobody
dragged is laid out by the stylesheet alone. A double click forgets the width. The width never goes into the layout
sidecar or the graph's file: it is the person's, kept by the browser like the Nodes sidebar's open state.

**Consequences.** The width belongs to the browser, not to a graph or a machine: every graph opened in that browser
shares it (`streamstudio.nodes.width`, `streamstudio.side.width`), and another browser starts at the stylesheet's.
Dragging never shrinks the canvas below `MIN_CANVAS`.

**Example.** Drag the side panel's left edge to 520 px: the browser keeps the width and `.app` gets
`--side-width` set to it; `<graph>.layout.yaml` is not written. Another person opening the same graph sees the
stylesheet's width.

**What you may change.** The limits, where the width is remembered on the person's side. What must hold: nothing of
it reaches the sidecar or a graph's file. Pins: `frontend/src/__tests__/widths.test.ts`,
`tests/test_canvas.py::TestTheSidebarsAreSizable`.

## A full run is one of portail's jobs over recordstream's own hooks (`Studio.plan`, `Studio.run_all`)

**Context.** The run panel traces ONE record. A graph that holds a `runnable:` — a conversion, a dataset build — is
also run whole, over every record, which `recordstream run` does from a terminal. The editor starts, counts and
stops that run, and shows first what it would do (user approvals).

**Decision.** Two `Studio` methods and their routes, `plan` (`POST …/plan`) and `run_all` (`POST …/run-all`); the
jobs' two routes are portail's, the same in every app (`portail.web.mount_jobs`: `GET api/jobs`, `DELETE
api/jobs/<id>`).

- The graph's `runnable:` is built from the SAVED texts — `Document.unsaved_text` refuses, and positions do not
  count — under the asked scopes (`Graph.load(scopes)`, `declared_scopes()`; an undeclared scope is refused by
  name). A run that is not the file's would be a run nobody can repeat from the command line.
- `plan` answers `recordstream.workflow.plan_of`: the same plan `recordstream run --dry_run` prints.
- `run_all` starts `runnable.run()` as `Studio.jobs.start("run:<graph>", …)` — portail's jobs. One per graph: a
  second start answers the first. The count is the runnable's `set_progress_callback`; the stop is
  `set_stop_request(lambda: job.stop)`, read between two records, so what was written is kept.
- All four routes are in `TURN_FREE` ("One editor request at a time"); `Studio._runnable` takes the editor's lock
  itself to read and build the document. `recordstream.workflow` is imported at the call, so `import streamstudio.app`
  stays light.

On the page (`panels/RunAll.tsx` in the run tab, the strip `JobBar` under the bar) both buttons are greyed, with the
reason, on a graph with no `runnable` node. The page asks `api/jobs` once at its start and then only while a job runs
(`runall.POLL_MS`); a host's panel, `?embed` and the settings sheet never ask and show no button (`fullRuns`). The
plan's `delete …` actions (`runall.deleteLines`) are repeated in amber above Start run (`data-plan-deletes`): said,
never a second confirm, and never computed by the editor — a sink says them (`planned_changes()`).

Rejected: raising out of the progress callback to stop (recordstream swallows it), killing the thread, a subprocess
or a second runner of the editor's own (a second way to run a graph beside the engine's).

**Consequences.** A run is a daemon thread of the editor's process (portail's `Jobs`), and the job list lives in its
memory: stopping or restarting the editor ends a running job and forgets the ended ones. A graph with unsaved text
is refused before anything runs ("save the graph first: a full run reads the saved file").

**Example.**

```
POST /api/graphs/convert/plan     {"scopes": ["quick"]}  -> the plan `recordstream run convert.yaml --scope quick --dry_run` prints
POST /api/graphs/convert/run-all  {"scopes": ["quick"]}  -> the job "run:convert"; a second POST answers the same job
DELETE /api/jobs/<job>                                   -> the run ends between two records; what was written stays
```

**What you may change.** The poll interval, where the buttons sit, what a job's line shows. What must hold: a full
run reads the saved graph; one job per graph; the count and the stop are recordstream's hooks; the editor computes
no part of the plan. Pins: `tests/test_run_all.py`, `tests/test_canvas.py::TestTheFullRun`,
`frontend/src/__tests__/runall.test.ts`.

## A traced entry's picture is recordstream's, shown in the run tab (`Studio.picture`, `GET /api/runs/<run>/picture`)

**Context.** The run tab showed each traced entry as a summary line; an image, a mask or a 2-D array of numbers
is better judged as a picture.

**Decision.** The picture is the engine's (`Tracer.picture`; user pick): `Studio.picture` names the node as the
document does and answers the PNG (`GET /api/runs/<run>/picture`, in `TURN_FREE`, `no-store`). The editor never
renders one and imports neither numpy nor Pillow for it. The page shows it in the run tab only (`RunPanel`'s
`SummaryTable`), never on a card: open for what the node MADE (`run.pictureOpen`), behind "show" for the rest. The
toggle sits in the entry's empty value cell, so the table gains no column; the address carries the node's
generation, so a rerun asks again (`run.pictureHref`); the enlarged one asks for no width.

A ROW of the run table opens its step's entry (`RunPanel`'s `onInspect` → the app's `inspected` name) — never
through the selection, which is where the next run pauses. A traced step with no card (`findNode` answers none: a
subgraph whose `steps` are a `!ref:`) gets its entries and pictures and no `RerunForm`.

**Consequences.** What can be drawn is recordstream's decision: an entry whose summary carries no `picture`, or a side
the run has not made yet, is a refusal in words (`ValueError`), and a new kind of picture is added in recordstream,
never here.

**Example.**

```python
png = studio.picture(run_id, "stream.ops[1]", "image")          # the op's output entry, as recordstream draws it
png = studio.picture(run_id, "stream.ops[1]", "image", side="input", width=320)
```

**What you may change.** Which entries open by default, the sizes. What must hold: the editor draws nothing itself;
inspecting a step never moves the selection. Pins: `tests/test_run_picture.py`,
`tests/test_canvas.py::TestThePicturesOfATracedNode`, `::TestARowOfTheRunTableInspectsItsStep`,
`frontend/src/__tests__/run.test.ts`.

## A traced entry a view draws is drawn by recordstream, in a popup that stays from run to run (`views.py`, `Popups.tsx`)

**Context (2026-12-08).** A signal traced through a graph had a summary and no picture: `Tracer.picture` draws a
raster only, and a signal's samples are complex numbers in one dimension. Its package's drawing view (registered under
the category `view`) draws it as a spectrogram, with its regions and masks on it — rederai's data page showed it so,
the run tab did not. Mappings (a capture's setup, its settings) showed as one cut-off line of JSON.

**Decision.** `GET /api/runs/<run>/views` lists, per entry of a traced snapshot, the views recordstream's
`views_for` offers; `POST /api/runs/<run>/view` draws one entry by one, at the size asked, with its settings — the PNG
is recordstream's (`views.drawn_png`: `render`, `rgb`, `tinted`, `outlined`), read from the whole snapshot
(`Tracer.snapshot`), so the editor still renders nothing and imports neither numpy nor Pillow for it. The views are
the installed packages': the catalogue's list names each class under `view`, imported here by its path
(`views.import_views`), never `load_configurables()`. A layer not switched is drawn as rederai draws it: a set of
boxes on, a mask off (it covers the picture). The page opens an entry in a POPUP named by node, side and entry — never
by a run — that lives outside the side panel and asks again when the run, the node's generation, a setting, a layer
or its size changes (`popups.drawnKey`); a mapping or a list opens as a tree of the trace's own summary.

**What you may change.** The popup's look, its default size, where it opens, what the tree folds. What must hold: the
drawing is recordstream's; a popup follows the run shown and is never closed by a new run; a view setting typed in a
popup is a trial, never written. Pins: `tests/test_run_views.py`, `frontend/src/__tests__/popups.test.ts`,
recordstream's `tests/test_views.py::TestARecordDrawnAsAPng`, `tests/test_trace.py::TestSnapshots`.

**Plots beside the drawing (2026-12-08).** A signal's PSD, power over time, constellation and I/Q trace are plotted in
curaitor and annotaide by GRAPHS (annotaide's pane graphs, curaitor's record views), not by drawing views: each runs
one Stream over the record and writes one recordstream payload (`Series`, `Scatter`) that portail's drawer draws by
the word it carries. The popup shows them by the same graphs (user decision: "option 1, if it also allows turning
on/off the layers"): an item type declares its plot graphs (`plots`; no plugin names them), the popup
is offered those recordstream's `views_of(record).plots` answers for the entry (`plots.plots_of`), and `POST /api/runs/<run>/plot` runs it over the traced snapshot with the entry in the input's
place, every other entry of that type left out — the editor runs the package's graph, it plots nothing itself. The page
draws the answer with portail's `payloads.js`, served beside the editor's routes (`GET /api/plots/drawer.js`): a host
that mounts the editor serves no portail file under the editor's address; the page gives the script the `escape` it
reads from portail's shell when no shell is loaded, and styles what it writes in its own colours. The **plots** row
switches each plot (`popups.layerOn`), a plot's lines are switched under it (`popups.withLines`, a line switched off
drawn as gaps so the others keep their colours); a switch is the page's alone and asks nothing again. The drawing's own
picture is a LAYER of it, listed first (`picture`, kind `base`) beside its boxes and masks, as rederai's data page
lists it (user report: "I can't hide the picture"): switched off, recordstream draws the layers shown on black
(`drawn_png(picture=False)`), the axes and range unchanged; with every layer off the drawing is hidden and asked for no
more (`popups.drawingShown`). The list is recordstream's (`views.layers`), the one rederai answers too: a drawing with no
box or mask on it lists no layer at all.

**What you may change.** Which plots start switched on, how they are laid out. What must hold: a plot is the package's
graph run over the entry, drawn by portail's drawer from its JSON form — never a plot of the editor's own, never drawn by
the shapes of its arrays. Pins: `tests/test_run_plots.py`, `frontend/src/__tests__/popups.test.ts`.

## The user documentation is a short README and topic pages, and names only this package

**Context.** The README is the page the package index shows. It had grown with every feature to about 1,700 lines,
with installation at line 1,627 (user correction). And the package is published: its user documentation is read where
the workspace it was developed in means nothing (user instructions).

**Decision.** The README is the short page: the pitch, installation, a quick start that runs, what it does, the
editor at a glance, mounting, plugins, the command line, the documentation index, development. The depth is in the
topic pages `docs/editor.md`, `docs/settings.md`, `docs/hosting.md`, `docs/api.md` and `docs/development.md`. A new
feature adds its full description to its topic page and at most a line to the README. The user documentation — the
README, the CHANGELOG (shipped in the sdist) and the topic pages — and the package description name neither the
workspace the package is developed in nor its setup tool, nor a project that depends on this one, nor an editor
removed before the first release. User pages carry no dated measurement, no test reference (`docs/development.md`
excepted) and no history: the reasons and the numbers are this file's.

**Consequences.** Every example in the user pages runs as written.

**Example.** A new picker: its fields, its plugin contract and its example go to `docs/settings.md`; the README gains
at most one line under "what it does"; the measurement that decided it is a record of this file.

**What you may change.** The README's sections and their order. What must hold: installation stays near the top;
the depth stays out of the README; the published text names only this package and its dependencies. Pins:
`tests/test_packaging.py::test_the_published_text_names_no_workspace_no_dependent_and_no_removed_editor`,
`tests/test_no_private_names.py`.

## A top-level mapping of plain values is one card, wired to its readers (`values` kind, `_Builder.add_block`)

**Context.** A graph keeps related knobs in ONE top-level mapping and hands each key on: `standardize: {only: [],
workers: auto, folder: …, min_free_gb: 180}` read as `only: !ref:standardize.only` and as `"${standardize.workers}"`
inside a `RunConfig`'s `settings`. Only a reference to a WHOLE top-level key was read ("A reference to a top-level
plain value is that value"), so every `!ref:<key>.<sub>` became an open socket and a problem. Measured on the 33
graphs of one workspace that spell such a reference: 176 problems `!ref:<key>.<sub> names no node and no top-level
value`, no card for any mapping, no wire. The mapping, the one place the run's knobs are set, showed nowhere on the
canvas.

**Decision** (chosen over extending the read-only field to dotted keys with no card). In `recordstream.flow.document`:

- **The card.** A top-level mapping that holds nothing of a class, is not empty and is no loader key (`flow`, `app`,
  …) is ONE node of kind `values` (no class path, no inputs): a field (`Param`) and an output (`Socket`) per key, its
  location the mapping's first key (`_block_locs`, read from the main file's text).
- **A reader's field.** A parameter reading `!ref:<card>.<key>[.<deeper>]` is described and built with the value,
  carries `Param.ref = "<card>.<key>"`, AND gets a `ref` wire from the card's output `<key>` (`block_wires`; no meet
  test: the constructor took the value).
- **A reader that is no field** (an entry of a mapping, a slot) is wired from the card into that socket
  (`read_from_card`).
- **A text.** A value spelling `${<card>.<key>}` inside a top-level card's parameter is a `text` wire
  (`_interpolation_wires`, read from the TEXT: the document stage has already put the value in).
- **Edits.** The card's field patches the key (`set_param` at the card's location), so every reader follows; a
  reader's field is refused naming the card. `add_wire` from the card writes `<param>: !ref:<card>.<key>`
  (`_wire_from_card`); a wire into the card is refused. Removing a `ref` wire cuts the pair, or the entry of a map
  setting (`_map_entry`, `cut_entry_edit`). Removing a `text` wire writes the key's value in place of
  `${<card>.<key>}` (`_unspell_interpolation`), so the setting keeps what it ran with. A rename rewrites every
  `!ref:<card>.…` and `${<card>.…}` (`YamlText.rename_edits`).
- **A map setting is edited by entry as the TEXT spells it** (`map_entries`, `set_map`: a value is YAML text). A
  `${…}` or a `!ref:` in one entry survives an edit of another, which a value round-tripped through the model would
  not.

Rejected: a card for a top-level SCALAR (`limit: 3`) — it stays a field showing `limit = 3`; wires from a card into a
subgraph's inside — a card is a top-level key, so a reader inside a subgraph keeps its field and draws no wire across
the level.

**Consequences.** Measured after, on the same 33 graphs: 176 → 6 such problems (the six name a function, not a
mapping), 38 cards, 343 → 716 wires.

**Example.**

```yaml
standardize: {scopes: [], workers: auto, min_free_gb: 180}      # one `values` card: three fields, three outputs
runnable: !class:recordstream.workflow.Sequence
  steps:
    - !class:recordstream.workflow.RunConfig
      config: dataset_a.yaml
      scopes: !ref:standardize.scopes                           # a `ref` wire from the card's `scopes`
      settings: {runnable.workers: "${standardize.workers}"}    # a `text` wire from the card's `workers`
```

**What you may change.** The card's look. What must hold: the card is derived from the mapping, never written; a
reader's parameter stays a field; the editor never replaces a reference by a literal. Pins:
`tests/test_values_cards.py`, `tests/test_canvas.py::TestAValuesCard`, `frontend/src/__tests__/model.test.ts`.

## A step that runs a config opens it, and the bar holds the scope (`Studio.config_of`, `passed_over`, `scopes.ts`)

**Context.** A workflow graph (`standardize.yaml`) runs one config per dataset through `RunConfig` steps, each handing
its config `scopes: !ref:standardize.scopes` and `settings` (`runnable.workers`, `standard_folder`). The editor drew
the step as a card and nothing more: its config could only be opened by path, and then ran with none of what the step
hands it — a Run of the config was not the run the workflow makes. A scope could be ticked only in Run all's plan; Run
(one record) ran under none. User request: the step opens its config, the config runs there with the settings passed
on from the main graph, and the scope is set in the editor — one chooser in the bar, which can be changed for an
opened config.

**Decision.**

- **Which card opens.** A class an installed package registers under liquifai's `liquifai.config_refs` entry points
  (recordstream registers `RunConfig.config`) marks its card `opens: <parameter>` (`config_parameter` in
  `recordstream.flow.document`). No class is named in the editor.
- **Opening.** `POST …/config-of {node, scopes, passed}` (`Studio.config_of`) builds the graph under the bar's scopes
  with its own passed settings, reads the step (`config`, `scopes`, `settings`, `label`), resolves the config as
  confluid does (`pkg://` the distribution's file, a relative path from the graph's folder), opens it like File ▸ Open
  and answers it with what the step hands it.
- **The chain.** The page keeps it (`scopes.ts`'s `Origin`), shows it in a strip over the canvas, starts the config's
  chooser at the scopes the step passes on that it declares, and sends the step's settings as `passed` with every Run,
  plan and Run all of it. Showing any other graph forgets the chain.
- **The precedence.** `Graph.load(scopes, passed)` lays `passed` over the graph and its settings file as a HELD text
  included last (`passed_over`, each value spelled as JSON) — the precedence of `recordstream run <config> key=value`.
  Measured on a dataset config opened from `standardize.yaml` at `quick`: the editor's plan and the step's own
  `recordstream run … --scope quick runnable.workers=auto standard_folder=… --dry_run` both said 101 records, and the
  passed `standard_folder` won over the config's `quick` scope both ways.
- **Run all of an opened config** is an editor job like any full run (count, Stop), not the step's own subprocess: the
  one-record Run needs the overlay anyway, so both agree.
- **The scope choice** is per graph for the tab's life, kept with the chain in `sessionStorage`
  (`scopes.REMEMBERED_KEY`), so a reload carries both; never another tab or a file.

Rejected: running the step's own command (`RunConfig.run`) for Run all — no count, no Stop between records, and a Run
of one record could not share it; re-reading the step at each run instead of sending its settings — the strip shows
what is sent, and a parent edited meanwhile is read again by opening the step again.

**Consequences.** The model stays the document's own, before any scope; what a scope and a step's settings change is
a second drawing ("The canvas shows the graph under the ticked scope", "A config a step opened is drawn with the
step's settings").

**Example.**

```
POST /api/graphs/standardize/config-of {"node": "runnable.steps[2]", "scopes": ["quick"], "passed": {}}
  -> the graph dataset_b, with the step's scopes ["quick"] and settings
     {"runnable.workers": "auto", "standard_folder": "…/1.0"}
POST /api/graphs/dataset_b/plan {"scopes": ["quick"], "passed": {"runnable.workers": "auto", "standard_folder": "…/1.0"}}
  -> the plan the workflow's step makes: the passed folder, not the `quick` scope's
```

**What you may change.** The strip's wording and look. What must hold: no class is named by the editor (the entry point
decides); a passed setting wins over the config's own and over its scope; the chain is forgotten when any other graph is
shown. Pins: `tests/test_run_config.py`, `frontend/src/__tests__/scopes.test.ts`.

## The canvas shows the graph under the ticked scope, and edits stay the graph's own (`Document.under`)

**Context.** The bar's scope chooser reached Run, the plan and Run all, while the canvas kept drawing the document
before any scope: `standardize.yaml` at `quick` still showed `min_free_gb: 180` and `scopes: []` on every step. User
request: when a scope is selected the editor must reflect the changes of the scope applied.

**Decision.** `Graph.under(scopes)` (in `recordstream.flow.document`, inherited by `Document`) derives the drawing
from the same held texts loaded with the scopes, and `GET …/scoped` answers it beside what differs from the drawing
without them.

- The document stage alone does not show everything a scope changes: a top-level key it sets reaches a same-named
  parameter only at confluid's broadcast. Measured on a render config: `quick: {max_files_per_folder: 20}` left the
  file selection card at 0 while a run read 20. So both readings are also loaded to the `settled` stage and every plain
  value that differs there is shown on its card (`_deliver`) — confluid's own delivery, no rule of the editor's.
- Top-level values no card draws are listed in the strip, so a scope that sets something never looks like one that
  sets nothing.
- The page draws the answer in place of the graph's model and keeps the graph's own answer for every write
  (`scopes.drawnGraph`).
- A value the scope sets is read-only, and so is a card the scope writes — another class, kind or place in the text
  under that name (`scopes.paramLock`).
- Cards and wires are not added, removed, renamed or rewired while a scope is drawn (`App`'s `structureRefused`; a new
  such gesture calls it). A node is addressed by its name, and a scope that replaces a list renumbers its members: an
  edit by a name read off the scoped drawing could land on another card of the graph.

Rejected: writing an edit made under a scope into the scope's block — the block may sit in an included file, merge
into a mapping, or apply with a second scope, so which line an edit means would be the editor's guess; a read-only
canvas — the values a scope leaves alone are the graph's own lines, and editing them is safe.

**Consequences.** A card only the scope draws can still be moved, but its place is the page's alone, never saved
(`scopes.drawnGraph`, `splitMoves`); a box turned under a scope moves nothing out of its way ("A box runs left to
right or top to bottom").

**Example.**

```yaml
standardize: {min_free_gb: 180, scopes: []}
quick: {standardize: {min_free_gb: 20, scopes: [quick]}}
# no scope ticked: the card `standardize` shows 180, editable
# `quick` ticked:  it shows 20, marked and read-only; the fields the scope leaves alone still write the graph's lines
```

**What you may change.** The marks' look and the strip's wording; allowing structural edits under a scope that writes
and leaves out no card. What must hold: the drawing under a scope is confluid's reading, never the editor's own merge;
an edit is a patch of the graph without a scope and never changes a value the person sees as the scope's. Pins:
`tests/test_scoped.py`, `tests/test_canvas.py::TestTheCanvasUnderAScope`, `frontend/src/__tests__/scopes.test.ts`.

## A config a step opened is drawn with the step's settings (`_under_step`)

**Context.** **open ▸** on a `RunConfig` card listed the step's settings in the strip and sent them with every run,
while the cards kept showing the config's own values: a dataset's conversion opened from the graph that runs them all,
at `quick`, showed its writer's folder as the config's own `…/quick`, and a run from there was handed the step's
`…/1.0`. User request: show on the cards the settings a step passes in.

**Decision.** `GET …/scoped` also takes `passed`, and `Graph.under(scopes, passed)` loads the same held include a run
from the editor does (`passed_over`; "A step that runs a config opens it"). The drawing under the scopes alone is the
base: what differs from it is the step's. Difference is not enough — a step handing `runnable.workers: auto` to a file
that spells `auto` still decides what a run gets, and an edit of that field would silently do nothing from here. So
the settings are loaded once more with each value replaced by a mark of its own (`_under_step`), and every parameter
the settled document hands a mark is the step's.

- A value the step sets is read-only; a wire into it is refused (`App`'s `valueRefused`; a new gesture that
  overwrites a value asks it).
- Without a scope, and while the settings only set values, the drawn cards are the graph's own by name, so adding,
  removing and wiring stay open (`scopes.structureLocked`). Where the settings write or leave out a card, structure is
  closed as under a scope.
- **without the step** forgets the chain, so the file's own value can always be reached.

Rejected: leaving the fields editable with a note — the typed value would show nowhere and reach no run from this
view; reading what a setting reaches from its key (`runnable.workers` → card `runnable`) — a top-level key reaches
parameters by reference, interpolation and broadcast, which is confluid's rule, not one to rebuild here.

**Consequences.** Finding the reach costs one more load of the config per drawing with a step's settings. A field
the step sets cannot be edited from the opened config at all; to change the file's own value, use **without the step**
first.

**Example.**

```
the step passes   {"runnable.workers": "auto", "standard_folder": "…/1.0"}
dataset_b.yaml    workers: auto                 → marked the step's and read-only, though the value is the file's own
                  folder: "${standard_folder}/b" → shows …/1.0/b, marked and read-only
                  compression: gzip             → the file's own line, editable
```

**What you may change.** The colour and wording; how a reach is found, as long as a value equal to the file's still
shows as the step's. Pins: `tests/test_scoped.py::TestTheDrawingWithAStepsSettings`,
`tests/test_canvas.py::TestTheCanvasOfAConfigAStepOpened`, `frontend/src/__tests__/scopes.test.ts`.

## A node's connectors can be put on any side (`layout.Sides`, `sides.ts`, `PUT /api/graphs/<name>/sides`)

**Context.** Where sockets sat was read from the drawing alone, a whole level at a time ("A card's sockets follow the
drawing", `layout.runsDown`). User request: "it must be possible to put the connectors to the top/bottom/left/right of
an individual node".

**Decision.**

- A node holds a side for its inputs and one for its outputs, each optional, one of `layout.SIDES`, chosen from its
  right-click menu. It is how a person arranged the drawing, so it lives in the layout sidecar's `sides:` block
  (`Studio.set_sides`, written by Save), never in the YAML. A node without an entry follows the drawing
  (`sides.drawnSides`).
- A parameter's socket stays on its row: spread along an edge, a card's many parameters would be unlabelled dots.
- Whatever re-keys positions re-keys the sides: a rename, a list's member shifts and reorders, and their undo.
- A subgraph's `<in>` / `<out>` is no step and gets none of a card's commands, but it has connectors: its menu offers
  the one kind it has, and a selected pill moves with the selection (`App`'s `wired`, never `selectedNow`, which
  leaves pills out).

Rejected: one orientation per node (four presets) cannot say "in from the top, out to the right", which a chain that
turns a corner needs; a side per socket is a menu per dot, for a need nobody named.

**Consequences.** A sidecar with a `sides:` block is refused by a streamstudio older than the block, which knows no
such block (`layout.BLOCKS`). How to use it: [`docs/editor.md`](editor.md#which-side-a-cards-connectors-are-on).

**Example.**

```yaml
# demo.layout.yaml
sides:
  files: {outputs: bottom}
  stream: {inputs: top, outputs: right}
```

```
PUT /api/graphs/demo/sides {sides: {files: {outputs: bottom}}}   → {sides: {files: {outputs: bottom}}, dirty: true}
PUT /api/graphs/demo/sides {sides: {files: {outputs: middle}}}   → 400 demo.yaml: 'sides' must map a node to {inputs?, outputs?}, …
```

**What you may change.** The menu's wording, how sockets share an edge. What must hold: a side is the sidecar's,
never the YAML's; a node without an entry follows the drawing; the sides follow every re-keying of positions. Pins:
`tests/test_connector_sides.py`, `tests/test_canvas.py::TestConnectorSides`, `frontend/src/__tests__/sides.test.ts`,
`menus.test.ts`.

## The record is a card's top row, and a wire goes around the cards in its way (`GenericNode`, `routes.ts`)

**Context.** User request: graphs did not show which data a node needs and which it produces, and "keep the order clear
(record always at the top or bottom)". The record came in on the first row and left on one further down, so its line
zigzagged; the source's entries were not wired at all; and a wire from the source to the third op ran behind the two
between, indistinguishable from a wire into one of them.

**Decision.**

- A card with a `record` input on its left and a `record` output on its right draws both on ONE row, the first
  (`through`); a card with only the output draws that row first. `layout.card_height` counts the row once.
- recordstream's document wires a stream's source to the ops that read its entries (`stream_entry_wires`).
- Every wire is the edge type `wire` (`canvas/WireEdge.tsx`): React Flow's curve, unless that curve passes behind a
  card, then `routes.wayAround`'s line: down beside the first card, along under the cards in between, up to the socket.
  Over them only when the way under is 300 px longer. `EdgeData.lane` (one per output) keeps lines apart.

Rejected: a layout library's edge routing (elk) computes the cards' places with the wires, and the places are the
person's. Wires drawn over the cards hide the rows they cross.

**Consequences.** A wire that runs right to left, or out of a top or bottom connector, is drawn as before. Two outputs
five lanes apart share a lane.

**Example.** `source → Spectrogram → ConvertToImage → RegionsToDetectionBoxes`, the last reading the source's
`annotations`: `wayAround(from, to, [spectrogram, image], 0)` answers six corners, the lane 18 px under the taller card.

**What you may change.** The distances, the corner's radius, the colours. What must hold: the record is the top row; a
wire never runs behind a card it does not end at, left to right. Pins: `frontend/src/__tests__/routes.test.ts`,
`tests/test_canvas.py::TestTheRecordIsTheTopRow`.

## VS Code shows the files, the editor reads them back (`vscode.py`, `Studio.open_in_vscode`, `App.followDisk`)

**Context.** User request: launch VS Code from the editor and view or edit a graph's YAML there. VS Code then is a
second editor of the same files. Measured before: `changed_on_disk` compared only the texts the editor HOLDS, and a
file an `include:` brings is held only once an edit touched it, so a graph including `prep.steps.yaml` showed
`mode: L` after the file said `mode: RGB`, with Revert greyed.

**Decision.**

- **The server starts VS Code, on a file of the graph.** `POST …/vscode {node}` → `Studio.open_in_vscode` →
  `vscode.open_file` (`code --goto file:line:col`, else a macOS installation's command line, `vscode.APP_COMMAND`):
  the file that spells the node at its line, else the graph's own file (a shipped graph's shipped file). It changes
  nothing; a body without `node` starts nothing (what another site can post unasked).
- **The editor's existing rule decides who wins** ("Changes stay in the editor until Save"): a document holding
  nothing unsaved is read again, one holding unsaved work is kept and its Save refused.
- **The page asks before opening unsaved work** (`vscode.saveFirstQuestion`) and reads the graph again when it gets
  the focus back (`App`'s `followDisk`): drawn when it differs; under unsaved work only SAID (`disk_changed`), never
  taken.
- **`Document.changed_on_disk` covers every file the drawing read**: the drawing keeps what each included file it
  does not hold read as (`_note_spanned`), and a shipped graph's own. Keeping it holds nothing, so Copy and the other
  read-only operations behave as before.

Rejected: a `vscode://file/…` link the browser opens (it names a path of the SERVER's machine to the browser's, and
needs no answer, so a missing VS Code is silence); a text editor inside the page (VS Code is what was asked for, and a
second YAML editor would need the document's refusals while typing); polling the disk while VS Code is open (the focus
coming back is when the person looks); saving unasked before opening (Save is the person's gesture).

**Consequences.** VS Code must be on the editor's machine; a missing one is a refusal in words (`vscode.NOT_FOUND`), a
command line that does not return within `vscode.LAUNCH_TIMEOUT` likewise. No test starts VS Code.

**Example.**

```
POST /api/graphs/demo/vscode {node: "stream.ops[1]"}
  → code --goto /…/graphs/prep.steps.yaml:4:5          (the node an include brought: its own file and line)
  → {file: "/…/graphs/prep.steps.yaml", line: 4, column: 5, shipped: false}
# mode: L → RGB saved in VS Code; the editor's window gets the focus back
GET /api/graphs/demo   → the drawing shows mode: RGB  (nothing unsaved; with unsaved work: disk_changed: true, kept)
```

**What you may change.** The command line's search, the question's words, a poll beside the focus. What must hold:
the page never names a file or a command; unsaved work is never replaced by a file read from disk. Pins:
`tests/test_vscode.py`, `tests/test_canvas.py::TestOpenInVsCode`, `frontend/src/__tests__/vscode.test.ts`.

## A sequence is a box of runnables chained in list order, and a drag in it moves the member in the list (`RunnableList`, `Document.move_member`, `sequences.ts`, `POST /api/graphs/<name>/steps/move`)

**Context.** A workflow is a `Sequence` whose `steps` are runnables run in list order. Measured on a workflow of two
`Require` and four `RunConfig`: the `Sequence` card had six inputs `steps[0]` … `steps[5]`, each step a card wired into
one by a `list` wire and placed wherever the sidecar put it; the run order showed only in the input names, and adding a
runnable with a step selected wrote a new top-level card instead of a step. The user asked for "a group … the
runnables connected to each other, a bit like the ops connect".

**Decision** (the user approved the drawn proposal). In `recordstream.flow.document`, which `Document` inherits:

- **What a sequence is.** A list kwarg of a runnable whose every item is a runnable WRITTEN IN PLACE
  (`RunnableList(holder, slot, members)`, `Model.sequences`, an inner one listed before the one holding it). An empty
  or unwritten `steps` is one too ("An empty `steps` list is a sequence with no member").
- **The order is the list.** Consecutive members are joined by a derived `then` wire (`then` output → `after` input,
  type `Run`); it is never saved, and removing or drawing one is refused (`WIRE_IS_THE_ORDER`).
- **A sequence is an op list for every edit** (`_op_member`, `_op_list`): an add after a member or into the list writes
  a member in the list's own style, a removal takes the comment above with it, later members shift. An op added to a
  sequence, or a runnable to an op list, is refused naming both (`_refuse_misfit`).
- **A move is one edit.** `move_member` (several: `move_members`, "Several members dragged together move as one
  group") cuts a member's lines, comments above included, and writes them before the member at the target place
  (moving up) or after it (moving down); every other line stays byte for byte. A member's name is its place, so what
  the sidecar holds under it (a box's direction, connector sides, groups, a place) is re-keyed in the new order, all
  names at once (`Document._reorder_members`), and the history entry keeps the order (`_Entry.orders`) so undo and redo
  walk it. Measured before: a turned box dragged to the second place ran left to right again, its direction left on
  the step that took its name.
- **The page** draws each outer sequence as a React Flow parent node (`sequence`, `sequences.ts`): the holder's card
  first, each member's column left to right, cards written in a member below it, a member holding a sequence a box in
  its column. Children are placed RELATIVE to their box from measured sizes (`refitSequences`), so the sidecar keeps
  only the outer holder's place, the box's corner `HOLDER_OFFSET` up-left of it. A member dropped in its box asks for
  the place counted by the other members whose centre is left of its own (`dropIndex`), then snaps to the answer.

Rejected: a subgraph (a sequence's members are not a flow's steps, and a box drawn round them changes no text);
`then` wires as the editable order (a drawn wire would have to express insert-and-shift, an undrawn one would leave a
member nowhere); a sidecar place per member (the order would be two truths).

**Consequences.** A list holding a `!ref:` to a runnable defined elsewhere, or anything but runnables, is drawn as
before: one card per item, wired into the holder's `steps[i]`. A list written on one line cannot be moved in
(refused). The gestures: [`docs/editor.md`](editor.md#sequences--a-box-of-runnables-run-in-order).

**Example.**

```yaml
runnable: !class:recordstream.workflow.Sequence
  steps:
    - !class:recordstream.workflow.Require
      title: home is set
      condition: !class:recordstream.workflow.EnvSet {name: HOME}
    - !class:recordstream.workflow.Require
      title: path is set
      condition: !class:recordstream.workflow.EnvSet {name: PATH}
```

```
POST /api/graphs/workflow/steps/move {node: "runnable.steps[1]", index: 0}
  → the `path is set` lines move above `home is set`, one edit; moved: "runnable.steps[0]"
POST /api/graphs/workflow/wires/remove   (the `then` wire runnable.steps[0] → runnable.steps[1])
  → 400 This wire is the order of the sequence — drag a runnable to another place in its box to change it.
```

**What you may change.** The box's look, gaps and title. What must hold: a sequence is derived from the text, never
written; a `then` wire is never saved; a move is one edit that leaves every other line byte for byte, and what the
sidecar holds of a member moves with it; a list holding anything but runnables written in place is drawn as before.
Pins: `tests/test_sequences.py`, `tests/test_box_directions.py`, `frontend/src/__tests__/sequences.test.ts`.

## A stream is a box from source to sink, and the sink is no input of the runnable (`StreamBox`, the `feed` wire, `sequences.boxShape`)

**Context.** Measured on a `DatasetProcessor` holding a `Stream` (a `FilesSource`, three ops) and an `HDF5Sink`: 7
cards and 8 wires. Every wire but two pointed into a holder (the source into `stream.source`, each op into
`stream.ops[i]`, the Stream and the sink into the runnable's `stream` and `sink`), and nothing joined the source to the
first op or the last op to the sink. The user asked for "something similar for a stream" as the sequence box, and found
it "weird for a runnable to have the sink as an input since it consumes the records".

**Decision** (the user approved the drawn proposal). In `recordstream.flow.document`:

- **What a stream box is.** A Stream whose `ops` items are all ops written in place, and that holds an op or a source
  written in place, is a STREAM BOX (`StreamBox(holder, stream, slot, members, source, sink)`, `Model.streams`;
  `stream_candidate`, `stream_boxes`). A Stream whose `ops` is empty or not written is a box with no op once a runnable
  holds it, never on its own (a new `DatasetProcessor`'s Stream, its first op still to come).
- **Its holder.** A runnable holding ONE such Stream and at most one sink, each written in place or read by
  `!ref:<card>`, and no sequence, is the box's holder, and the sink ends it (`hold_stream`, `stream_holders`). A Stream
  two runnables read, or of a runnable holding several streams or sinks, is its own holder with no sink. A Stream read
  in another node's `source` slot is no box: it stays a card in that stream's source column.
- **The records' wires.** Derived `feed` wires (type `Record`) join the source to the first op and the last op to the
  sink (the source straight to the sink without ops), on a `record` output added to the source and a `record` input
  added to the sink (`feed_chain`). They are never saved; removing or drawing one is refused (`WIRE_IS_THE_STREAM`).
- **The page** draws the box with the sequence box's machinery (`sequences.ts`: a stream box is one more list,
  `isStream`): the holder's column holds the holder and the Stream's card, then the source, the ops (moved by a drag
  through `move_member`, as a sequence's members are) and the sink. The wires from the box's parts into its holder or
  its Stream, and the sockets only they use, are left out on the page (`boxShape`), but the Stream's `source` row
  stays, for its set… button. The model keeps every wire, so every route, trace and wire edit reads the document as
  before.

Rejected: moving the sink into the stream's `ops` in the text (a `RecordSinkOp`): it changes what runs, and the YAML is
the truth. Turning the runnable's `sink` wire round (sink as a reader of the runnable): the wire would no longer be the
`sink:` line it stands for. A new socket kind for the sink: sockets come from recordstream, and `Record` is what flows.

**Consequences.** A Stream that spells no `ops:` list (a `Pipeline`'s `transforms`) or holds an op by `!ref:` is drawn
as before. A runnable that is a step of a sequence and holds a stream is a stream box inside the sequence's box. The
first op of a Stream written on one line opens its braces as a sequence's first step does (`_op_list`). The gestures:
[`docs/editor.md`](editor.md#streams--a-box-from-source-to-sink).

**Example.**

```yaml
runnable: !class:recordstream.processing.DatasetProcessor
  stream: !class:recordstream.core.stream.Stream
    source: !class:recordstream.sources.files.FilesSource {root: /data/captures}
    ops:
      - !class:recordstream.ops.numpy.Scale {}
      - !class:recordstream.ops.numpy.Threshold {}
  sink: !class:recordstream.storage.hdf5.HDF5Sink {path: out.h5}
# drawn: one box `runnable · DatasetProcessor · 2 ops`
#   runnable.stream.source --feed--> runnable.stream.ops[0] --record--> runnable.stream.ops[1] --feed--> runnable.sink
```

**What you may change.** The box's colour and its badges. What must hold: a box is derived from the text, never
written; a `feed` wire is never saved; the holding wires stay in the model; an op's move is one edit that leaves every
other line byte for byte; a stream that holds an op by `!ref:` is drawn as before. Pins: `tests/test_stream_boxes.py`,
`::TestAStreamWrittenIntoItsRunnable`, `frontend/src/__tests__/streamboxes.test.ts`,
`tests/test_canvas.py::TestLoading::test_every_wire_of_the_model_is_an_edge_but_what_a_stream_box_holds`.

## A box runs left to right or top to bottom, chosen per box (`directions.ts`, `sequences.placeDown`, `PUT /api/graphs/<name>/directions`)

**Context.** A sequence's box ran left to right only: three steps with a condition each were 1,300 px wide, and the
wire from a condition under its step looped round both cards. With connector sides chosen per node ("A node's
connectors can be put on any side") the `then` sockets still sat left and right of the title.

**Decision** (the user approved the drawn proposal: "Build it now").

- **Per box, in the sidecar.** Each box, a sequence's or a stream's, holds a direction in the layout sidecar
  (`directions: {holder: top-to-bottom}`, one of `layout.DIRECTIONS`; left to right is no entry), chosen from the
  holder's menu, which the title bar opens. Never in the YAML. Which cards a box places never depends on it. Whatever
  re-keys positions re-keys the directions.
- **The drawing** (`sequences.placeDown`). Top to bottom keeps the holder's column at the left and makes every further
  column a row: its head in one column, the cards written inside it beside it, one place further right per level of
  nesting (a member's box stands in the head column and sets no column's width). The `then` wires leave a card's bottom
  and arrive at the next one's top, `SEQ_RUN_X` in from the left edge, so they run straight whatever the widths; a
  stream box's `record` and `feed` sockets move there too, and a wire from a card beside a row leaves its left and
  enters the right of its reader (`boxFaces`). A side the person chose wins. Cards in such a box ignore the level's
  direction. The server's first layout stacks a turned box's rows (`layout._rows_down`), so a card nobody placed lands
  under the box, not in it.
- **A turned box makes room for itself** (`clearance.clearTurned`). A box keeps its corner when it turns, so it changes
  shape where it stands. What it would newly cover (a card, another box by its holder's place, a group by its members'
  places and its bounds when sized) moves down when the box grew taller, right when it grew wider, to `CLEAR_GAP` past
  the box, and so does everything beyond it that overlaps across that way, so nothing moved lands on anything else.
  The places are written with the direction in the SAME timeline entry (`moved`): one undo takes both back. Under a
  scope a turn moves nothing: that drawing is not the graph's alone.

Rejected: moving only the `then` sockets to the top and bottom (the steps still side by side, each wire loops); the
cards of a step under it, as left to right (the order wire would cross them); one direction per level or per graph (the
box is what the person looks at, and a nested box often wants the other way); following *Arrange top to bottom*
(arrange never places what a box holds). For the room: drawing the covered cards elsewhere without writing their places
(the drawing would no longer be the sidecar's); moving the box instead (its corner is where the person put it);
pushing only the covered card (the one under it would then be covered).

**Consequences.** A sidecar with a `directions:` block is refused by a streamstudio older than the block. How to use it:
[`docs/editor.md`](editor.md#a-box-that-runs-top-to-bottom).

**Example.**

```yaml
# workflow.layout.yaml
directions:
  runnable: top-to-bottom
```

```
PUT /api/graphs/workflow/directions {directions: {runnable: top-to-bottom}}
  → {directions: {runnable: top-to-bottom}, positions: {…}, dirty: true}
```

**What you may change.** The gaps, where the cards beside a row stand, the menu's words. What must hold: the direction
is never written into the YAML; the order stays the list; a box without an entry is drawn left to right; a turn and
the room it makes are one undo. Pins: `tests/test_box_directions.py`, `tests/test_canvas.py::TestBoxDirections`,
`frontend/src/__tests__/boxdirections.test.ts`, `clearance.test.ts`.

## What a top-level key hands a parameter by its name is drawn (`_handed_by_name`, `Param.by_name`, the `named` wire)

**Context.** confluid hands a top-level key to every same-named constructor parameter its card spells nothing for, a
config's file-selection settings among them (`sets: [!class:…]`, `pattern: [...]` beside a `FileSelection`). The model
is derived at confluid's `document` stage, before that hand-over, so the canvas drew none of it. Measured on a
dataset-standardization config: the selection card showed `pattern = **/*` (the class default) and an unwired `sets`
while a run read four globs and a dataset, and the user read the top-level `sets` as unused. User request: the editor
draws the link, also under a scope that sets it to something else.

**Decision.** In `recordstream.flow.document`, after deriving (and after a settings file is applied):

- **Read from confluid, never inferred.** `derive` loads the same texts and scopes to confluid's `settled` stage and
  walks its markers (`_handed_by_name`), matching each to its card by location. A parameter a card does not spell (not
  `spelled`, no `ref`, no wire the text draws into it) that the settled reading fills with the TOP-LEVEL key of its
  name is the key's. What confluid does not hand over (a single top-level card beside another card's slot of its name)
  draws nothing.
- **A value** equal to the key's settled value is laid on the card with `Param.by_name = <key>`.
- **A card** is the key's only when it is the key's very marker (confluid hands over the same objects; a list is a copy
  whose members are the key's markers). Each such card gets a `named` wire into the parameter (`Param.by_name_cards`)
  or into a named slot's member sockets (`sources[0]`, `sources[1]`, as a `list` wire is drawn).
- **Not editable on the card.** `set_param` and the map editor refuse a by-name field (`BY_NAME_FIELD`), `remove_wires`
  a `named` wire (`WIRE_BY_NAME`): the key may reach several cards, and a value written on one card would leave it,
  and every scope setting the key, behind. A field the graph's `app:` block names stays a setting.
- **Under a scope** `Document.under` derives the scoped texts the same way, so the scope's value is handed over and
  `_deliver` marks it. A scope that replaces the key by a reference to another key (`sets: [!ref:folder]`) shows the
  value AND the key's spelling (`Param.by_name_spelled`, `_reference_spelling`; the page shows
  `[!ref:folder] = [""]`, since the value alone hid that `folder` is what to change), and the card it replaced is in
  `removed`.

Measured cost on three configs: 4 to 17 ms more per derive (14 → 31 ms on the largest).

Rejected: writing `sets: !ref:sets` into the card for the person (the file stays as written, and a reference is the
editor choosing a spelling); a card per by-name key wired to its readers (the key is already drawn, a card or a value
no card draws; the wire or the value on the reader is what was missing); allowing a by-name field to be typed in
(confluid would take the card's value over the key's, silently cutting the card loose from the key and every scope).

**Consequences.** A card added beside a top-level key of one of its parameters' names is drawn receiving it, so the
hand-over is visible rather than refused or merely documented. The gestures:
[`docs/editor.md`](editor.md#a-top-level-key-a-card-does-not-spell--handed-over-by-its-name).

**Example.**

```yaml
sets:
  - !class:my_package.DatasetFolder
    dataset: images
pattern: ["**/*.png"]

files: !class:recordstream.sources.selection.FileSelection
  formats: []
# drawn: a `named` wire sets[0] → files.sets (the field reads `← sets[0]`);
#        files.pattern reads ["**/*.png"], by_name: pattern
# POST /api/graphs/demo/param {node: files, param: pattern, value: ["*"]}
#   → 400 files.pattern is handed the top-level key pattern by its name — change pattern in the text tab
```

**What you may change.** The wire's and the field's colour, the label (`← sets[0]`, the value) and the title. What must
hold: the hand-over is read from confluid's settled reading, never inferred from names alone; the drawing writes
nothing; a declared setting stays settable. Pins: `tests/test_by_name.py`, `frontend/src/__tests__/model.test.ts`.

## An empty `steps` list is a sequence with no member, by the parameter's name (`RUNNABLE_LISTS`, `_open_for_steps`)

**Context.** The sequence box ("A sequence is a box of runnables chained in list order") recognised a sequence only by
its members. Measured on `runnable: !class:…Sequence {}` and on `steps: []`: the card showed a `steps` field of type
`object` (`null` / `[]`) and no socket, and a runnable added with the `Sequence` selected, or nothing selected, was
written as a new top-level card beside it. The user: "how do I draw an empty sequence? this does not seem to work".

**Decision.** In `recordstream.flow.document`:

- **The name is the signal.** `Sequence.steps` is annotated `Optional[List[Any]]` (an item may be a deferred marker),
  so the type says nothing about runnables; as for the engine slots (`_NAMED_SLOTS`), the NAME is the honest signal. A
  runnable's parameter named in `RUNNABLE_LISTS` (`steps`) and annotated as a list is a `RunnableList` with no member
  when its value is not written, `None` or empty: its field goes, and the page draws the box with the holder alone and
  a dashed place for the first step.
- **The first add.** The op-list path takes it as any sequence (`_op_list` skips the "takes no list" socket check for a
  sequence); the first member is written in a block list (`steps: []` and a bare `steps:` become one, a missing key is
  added). A holder written in braces on ONE line is opened into a block mapping in the SAME edit (`_open_for_steps`:
  each pair as written, one per line, a comment after the braces kept on the holder's line), because steps on one line
  would grow to the right with every step. A holder in braces over several lines is left as it is.

Rejected: every runnable's `List[Any]` parameter as a sequence (a trainer's `callbacks: Optional[List[Any]]` would be
drawn as an empty box); keeping the braces and writing `{steps: [!class:… {}]}` (correct YAML, one line per graph).

**Consequences.** Deleting a sequence's last step leaves `steps: []` and the empty box. A runnable whose list of
runnables has another name is not a box until its name joins `RUNNABLE_LISTS`.

**Example.**

```yaml
# before: the Sequence added from the Nodes sidebar
sequence: !class:recordstream.workflow.Sequence {title: t}
# after selecting it and clicking Require — ONE edit, one Ctrl+Z puts the line back:
sequence: !class:recordstream.workflow.Sequence
  title: t
  steps:
    - !class:recordstream.workflow.Require {}
```

**What you may change.** The list of names; the hint's words. What must hold: a written list is a sequence only when
its items are runnables written in place; the first add and the opening of a one-line holder are one edit, one undo.
Pins: `tests/test_sequences.py::TestAnEmptySequence`, `frontend/src/__tests__/sequences.test.ts` ("a sequence with no
step yet").

## Several members dragged together move as one group (`Document.move_members`, `sequences.groupDrop`)

**Context.** A box's member dropped at another place moves there in the list ("A sequence is a box of runnables
chained in list order"); several selected members dragged together snapped back and changed nothing. The user picked
it from the open actions.

**Decision.**

- **Where they land.** Members of ONE list dragged together go side by side, in list order, the first of them at the
  place counted by the other members whose centre is left of the middle of the dragged ones (`groupDrop`; `dropIndex`
  is its one-member case).
- **One edit.** The server rewrites the list's run of member blocks in the new order (`move_members`, in
  `recordstream.flow.document`): each block is a member's lines with the comments above it (`_member_start`,
  `_member_stop`), so the list's own comment above its first member stays first; every other line stays byte for byte.
  `move_member` is its one-member case; an order that does not change writes nothing. What the sidecar holds of each
  member moves with it, as for one.
- `POST …/steps/move` takes `{nodes, index}` beside `{node, index}`.
- Members of two lists (a box and a box inside it) say no one place: refused, and the page snaps them back. A card that
  is no member (a condition card) dragged along snaps back while the members move.

**Consequences.** The gesture: [`docs/editor.md`](editor.md#sequences--a-box-of-runnables-run-in-order).

**Example.**

```
# runnable.steps: [home, path, shell]
POST /api/graphs/workflow/steps/move {nodes: ["runnable.steps[0]", "runnable.steps[2]"], index: 1}
  → steps read [path, home, shell]; one edit, each step's comment with it;
    moved: ["runnable.steps[1]", "runnable.steps[2]"]
```

**What you may change.** Where the group lands (the middle of it). What must hold: one edit, one undo; members keep
their list order among themselves. Pins: `tests/test_sequences.py::TestMoveSeveralMembers`,
`frontend/src/__tests__/sequences.test.ts` ("members dragged together").

## Delete removes a card, and a runnable's slot takes the card picked for it (`_remove_card`, `_add_in_slot`)

**Context.** Measured on a graph of the user's: a `DatasetProcessor` and a `Stream` added from the canvas were written
`dataset_processor: !class:…DatasetProcessor {stream: !ref:stream_2 , show_progress: true}` and
`stream_2: !class:…Stream {}`. Delete refused both (`'stream_2' is not a flow step (the steps are: [])`): removing knew
flow steps and list members only, so a card the editor could add, it could not remove. And the Stream, a card of its
own read by `!ref:`, was never the runnable's stream box, which needed the Stream written inside the runnable, and no
gesture wrote that. The user asked to fix both.

**Decision** (user request). In `recordstream.flow.document`:

1. **Delete removes a card.** `remove_step` hands a CARD (a top-level key, or a card written in a slot of another card
   on the main level, `_is_card`) to `_remove_card`: its lines (or its pair) go, and every `!ref:<card>` that reads it
   whole goes with it, its pair or its list item, in ONE edit; the required inputs it fed are left open on purpose
   (`_commit(allow=…)`). Refused, unwritten: the graph's root, a card of another file, a card a text reads another way
   (`"${ref:files}"` inside a value, `_ref_:`): that line is the person's to change first.
2. **A runnable's slot takes the card picked for it.** A wire dragged out of a RUNNABLE's single slot and dropped on
   empty canvas writes the card INSIDE the runnable, in that slot (`_runnable_slot`, `_add_in_slot`), a one-line holder
   opened into a block first (`_open_for_steps`), the slot's old value replaced; `verify` refuses a card whose output
   does not fit. The one exception to "A class that is not an op is a card of its own".
3. **The box follows.** A Stream whose `ops` is empty or not written is a box with no op once a runnable holds it, and a
   runnable reading its Stream and sink by `!ref:<card>` holds their box as one holding them in place does ("A stream is
   a box from source to sink"). Measured before: the user's graph drew the Stream as a box of its own and refused a
   wire from its last op to the sink (no `record` input).

Rejected: writing every new card in place (a card of its own is the user's design for values, sources and other cards;
only a runnable's slot, where the box is, takes the card); a "Move into…" gesture that inlines a card read by `!ref:`
(two gestures for one result; Delete plus a drag out of the slot does it); removing a card some text reads inside a
value by rewriting that text (the line is the person's; refused, located). confluid reads no key of a card, so no
`!ref:<card>.<key>` exists to handle.

**Consequences.** What read the removed card is left unwired, its input open: a problem the person sees, never a
silent default.

**Example.**

```yaml
dataset_processor: !class:recordstream.processing.DatasetProcessor {stream: !ref:stream_2 , show_progress: true}
stream_2: !class:recordstream.core.stream.Stream {}
# Delete on stream_2 — ONE edit:
dataset_processor: !class:recordstream.processing.DatasetProcessor {show_progress: true}
# then a wire out of dataset_processor.stream, dropped on empty canvas, Stream picked — ONE edit:
dataset_processor: !class:recordstream.processing.DatasetProcessor
  show_progress: true
  stream: !class:recordstream.core.stream.Stream {}
```

**What you may change.** The refusal lines. What must hold: a removal is one edit and one undo; a `!ref:` that reads
the removed card never survives it; a card dropped from a runnable's slot is written in that slot or nothing is
written; an empty Stream of its own stays a card. Pins: `tests/test_removing_a_card.py`,
`tests/test_stream_boxes.py::TestAStreamWrittenIntoItsRunnable`, `::TestARunnableReadingItsStreamByRef`.

## The strip takes a row of its own, and a cut-off value is shown on hover (`.canvas-stage`, `scopes.fullValue`)

**Context.** The strip of a scope or of a step lay over the canvas: with a step's settings in it (long paths) it wrapped
to three lines and more and covered the cards under it. And a marked row showed about 15 characters of a path in its
96 px box, which, being disabled, cannot be scrolled: the one value the person looks for after opening a step.

**Decision.**

- The strip (`.origin-strip`) is a flex row of the canvas above `.canvas-stage` (React Flow and the breadcrumb),
  capped at 30% of the canvas's height and scrolling beyond; a long setting wraps inside its chip. It covers no card.
- A read-only row whose value is longer than the row shows (`ROW_SHOWS` characters) carries it in a box that appears on
  hover above the row (`scopes.fullValue`, `.full-value`); the row's native title, saying why it is read-only, opens
  below the pointer. The hovered card is raised over its neighbours.

Rejected: a taller row showing the whole value (`layout.card_height` is an upper bound the first layout stacks by); a
wider card (columns are placed for the card's width, and the next one would be covered); the value in the row's title
alone (a native tooltip waits, and mixes the value into the sentence about the lock); moving the cards down by the
strip's height under an overlaid strip (the strip's height changes with the page's width).

**Consequences.** Ticking the first scope shifts the drawing down by the strip's height.

**Example.**

```
step `convert` opened, its settings in the strip:  store_root: /data/store/converted/2024 · runnable.workers: auto
the card's marked row `store_root` shows  /data/store/co…
hover it  →  a box above the row:  /data/store/converted/2024
```

**What you may change.** The cap, the length from which the box appears (`ROW_SHOWS`), its looks. What must hold: the
strip covers no card; a card keeps its size, so `layout.card_height` stands. Pins:
`tests/test_canvas.py::TestTheCanvasOfAConfigAStepOpened`, `frontend/src/__tests__/scopes.test.ts`.

## The model and the edits are recordstream's; the editor's document adds history, Save and layout (`Document(Graph)`)

**Context.** `Document` held three things in one class: the model derived from the YAML, the edits that patch it, and
the editor's own state (undo, the saved baseline, the layout file). A script or a tool that changes a graph (add a
step, move a wire) needed the editor installed to reach the first two.

**Decision.**

- The model, its check and every edit are `recordstream.flow.document.Graph`.
- `streamstudio.document.Document(Graph)` keeps what only an editor has: `undo` / `redo`, `dirty`, `save` / `save_as` /
  `save_settings`, `changed_on_disk`, `follow_settings`, `open_shipped`, `moved`, `held` / `from_held`, and the
  positions, groups, sides and directions.
- `Graph._commit` checks an edit and then calls hooks that do nothing there; `Document` overrides them: `_accepted`
  adds the history entry and the first-held baseline, `_renamed` re-keys and pins the layout, `_members_shifted` /
  `_members_reordered` move a list member's places, `_fresh_settings` follows the settings file on disk, `_derived`
  notes the included files, and `_one_edit` joins several edits into one history entry. `replace_text` clears the
  history after the base accepted the text.

**Rejected.** Moving the edits only the editor calls (copy, paste, templates, cutting steps into a subgraph or a file
and back) into this package. Measured over `Graph`: those 8 methods are 670 lines, and moved they would still reach
21 private members of the document's derivation (where a step lives, its level, its list, the commit) — 5 to 8 each.
An edit that needs the derivation is an edit of the document: recordstream's `Graph` holds every edit, text ones
included, and this package owns the page and when to call them.

**Consequences.** A rule of the model or of an edit is changed in recordstream, where its test is (the `AGENTS.md`
structure table says the same). The tests that need only a `Graph` live there (`recordstream/tests/test_flow_document_*.py`);
the ones here use the history, Save, the layout or the routes. The other records name a model or edit function without
saying which package holds it: it is recordstream's.

**Example.**

```python
from recordstream.flow.document import Graph          # no editor installed
graph = Graph.open("demo.yaml")
graph.set_param("stream.ops[0]", "gain", 2.0)          # checked, patched in the text; no history, no Save

from streamstudio.document import Document             # the editor's: the same edit, plus undo and Save
document = Document.open("demo.yaml")
document.set_param("stream.ops[0]", "gain", 2.0)
document.undo(); document.redo(); document.save()
```

**What you may change.** What `Document` keeps around an edit. Not: a rule of the model or of an edit in this package.
Pins: `tests/test_document.py::TestHistory`, `tests/test_layout.py`, `recordstream/tests/test_flow_graph.py::TestHooks`.
