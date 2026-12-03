# StreamStudio Mandates

Rules only. The reasons are in [`docs/architecture.md`](docs/architecture.md) (cited as *arch: "record title"*), the
rewrite's scope and decisions in [`docs/rewrite.md`](docs/rewrite.md) (§N), usage in the [README](README.md) and the topic
pages `docs/editor.md`, `docs/settings.md`, `docs/hosting.md`, `docs/api.md`, `docs/development.md`. Root
`AGENTS.md` rules are not repeated here.

## Current state

A graph editor for recordstream pipelines written as confluid YAML (bare `streamstudio <folder>`, port 8190): a Flask
app (`app.py`) with a React Flow page (`frontend/`) over the YAML document (`document.py`, `_yamltext.py`), the class
catalogue (`palette.py`, `catalogue.py`), the layout sidecar (`layout.py`), a graph's settings file (`settings.py`),
plugin lists (`lookups.py`) and the page build (`page.py`). A host app can mount it (`editor_blueprint(host=…)`).

Landed: phases 0–4 (`docs/rewrite.md`); the ComfyUI editor was deleted 2026-10-14, before the first release (user
decision) — no module, test, command or document of it remains. Next: phase 5 (agent tools; root `TASKS.md`). Version
`0.1.0aN` (the version in `pyproject.toml`), on PyPI since 2026-10-15 (`pip install streamstudio`); the repository is
public (user decision 2026-11-26).

Invariants:
- **The YAML document is the only truth** (§0); the canvas is a drawing of it.
- **The class-vocabulary slot is `classes`** (§6, decision A): a typed list, or a wired producer that declares its
  class names; the contract refuses a slot named after a parameter of any class the graph uses. (recordstream
  `tests/test_graph_contract.py::TestTheClassVocabulary`, `::TestSlotNamesAreNotParameters`;
  `tests/test_document.py::TestDerive::test_a_contract_root_has_an_input_per_output_slot_and_the_delivered_wires`)

## The document

- **Never re-dump a document.** `Document` derives its model from `confluid.load(path, until="document",
  texts=…)`; every edit is a TEXT patch at the marker's location through `_yamltext.YamlText`. An edit that stops the
  document loading, or adds a problem to `check()`, is refused with the located message and changes nothing.
  (`tests/test_document.py::TestSetParam::test_a_setting_goes_to_the_settings_file_and_a_parameter_patches_one_line`)
  arch: "The graph document is the truth".
- `check()` also BUILDS the document once deriving found nothing; a document that derives but does not build is ONE
  located problem. (`tests/test_document.py::TestProblems::test_a_document_that_derives_but_does_not_build_is_one_located_problem`)
- A load problem is located where the error IS (`document._load_problem`), never by a pattern alone: a path may hold
  spaces. (`::TestAFolderWithASpaceKeepsTheLine`, `::TestAMissingIncludedFile`)
- **Node names are one scheme** — `recordstream.flow.Tracer`'s: a step by its key, a list member `stream.ops[1]`, a
  nested marker by its path, `contract`, `<host>`, inside a subgraph `prep/grey`. The sidecar, routes, engine and
  tools all use it; no ids go into the YAML. A rename re-keys the sidecar (positions, groups and sides) in the same
  operation, and its undo/redo re-keys the CURRENT positions back. (`tests/test_document.py::TestHistory`)
- **Sockets come from recordstream and confluid only** (`algorithm_spec`, an op's
  `consumes`/`produces`/`flags`/`reports`, `confluid.input_specs`/`output_specs`/`to_pydantic`, `GraphContract`, the
  `recordstream.items` registry).
- **A value node's `object` output carries the scalar its class IS** (`bool`, `int`, `float`, `str`, in that order —
  a bool is an int), else `object` (`palette._built_socket`, `document._socket_of_built`: one rule, two tables, change
  both); so a number node (recordstream's `Quantity`) is wired into a number setting and saved `<param>: !ref:<P>`
  (user pick 2026-10-09: any node whose result is a number). The output keeps the name `object`. (`tests/test_number_wires.py`)
  arch: "A value node that IS a number offers a number".
- **A `!ref:` to a top-level PLAIN value is that value** (`stop: !ref:limit` under `limit: 3`; user pick A
  2026-11-25): `_Builder.value_references` describes and builds the card with the value, and the parameter is a FIELD
  carrying `Param.ref` (the key) — never a socket, never a wire, never a card for the key. `set_param` of such a field
  is refused naming the key (the key may feed several parameters); the page shows `limit = 3` read-only
  (`model.refLabel`). A root's and a subgraph marker's parameters are not read this way. **Other places a plain
  value is a value, never a problem** (measured 2026-12-03 on four shipped graphs `recordstream run` accepts): a
  reference inside a list or a map (`sets: [!ref:folder]`, `train_config: {lr: !ref:learning_rate}` —
  `_Builder.read_as_value`: no wire, the parameter as before) and a top-level key that is itself a `!ref:` to a plain
  value (`label_names: !ref:standards_names`, `_Builder.chain_values`); a slot a class declares for a card still says
  `a card is wired here`. A key that is not there stays a located problem. (`tests/test_value_references.py`,
  `tests/test_canvas.py::TestAValueReadFromATopLevelKey`, `frontend/src/__tests__/model.test.ts`) arch: "A
  reference to a top-level plain value is that value".
- Parameter help comes from the class's docstring `Args:`, choices from a `Literal`, bounds from an `Interval` mark —
  never restated in the editor. (`tests/test_palette.py::TestAlgorithm::test_interval_and_literal_marks_reach_the_schema`)
- **A short class name resolves one entry point at a time** (`document._import_until`). Never call
  `load_configurables()` from a document path, and never `palette(scan=True)` in the server — only the catalogue's
  helper process (`python -P -m streamstudio.catalogue`) imports everything. Never skip an entry point because its
  module is in `sys.modules` (it may be half-imported by another thread). A test that counts imports resets
  `_pending_entry_points`. (`tests/test_short_name_lookup.py`) arch: "A short class name is looked up one entry point
  at a time".

## Save, New, recovery

- **Explicit Save:** every editing route changes the in-memory `Document`; only `POST …/save` writes. Save refuses,
  writing nothing, when a file changed on disk since the editor read it (`CHANGED_ON_DISK`;
  `CHANGED_ON_DISK_INCLUDED` offers Revert only). arch: "Changes stay in the editor until Save". Five rules, each from
  a measured break:
  1. The trace runs the in-memory document, never `confluid.load(path)`. Of several streams with a source it runs
     the one no other node reads as its `source` (`app._fed_stream`: a helper stream feeding a split or a range is
     not the run); several ends are refused by name. (`tests/test_trace_stream.py`)
     (`tests/test_app.py::TestTrace::test_the_trace_runs_what_the_editor_shows_not_the_file_on_disk`)
  2. A read-only operation (Copy, Save as template) never holds an included file; when an edit first holds one,
     every older history entry gets the text it was read as.
  3. `PUT …/positions` MERGES over what the editor holds.
  4. **A load writes nothing:** it hands confluid the graph's path and every held text (`texts=`); the editor never
     parses the graph itself or rewrites an include for confluid. Every helper that reads an include of the graph's
     own text starts from `Document._folder`, never `self.path.parent`.
     (`tests/test_app_save.py::TestAHeldTextNeverTouchesTheDisk`, `tests/test_document.py::TestEveryLoadHandsConfluidTheGraphsPath`,
     `::TestAGraphFileThatIsASymbolicLink`)
  5. Every save, disk read and load runs under the process-wide `document._DISK_LOCK`.
- A Save writes all of its YAML files or none (`Document._refuse_unwritable`), the graph's own file LAST; a file it
  cannot read is refused (`CANNOT_READ`); any `OSError` a route meets is a `400 {error}` naming the file.
  (`tests/test_app_save.py::TestASaveTheDiskRefusesWritesNothing`) The sidecar is not in the check yet (`TASKS.md`).
- Only three gestures write without Save: File ▸ New…, Save as template… and the file browser's New folder (a folder,
  never a document; `Studio.new_folder`, user request 2026-10-28). The browser's shortcut buttons are the server's
  (`Studio.places`, `PLACE_VARIABLES`); the page keeps no list of its own. (`tests/test_app_files.py::TestPlaces`,
  `::TestNewFolder`, `tests/test_canvas.py::TestFileDialogPlacesAndNewFolder`)
- **No graph exists only in the editor:** New… writes its starter at once through `Document.create` (`open(path,
  "x")`, never over an existing file), and every refusal comes before anything is written. Do not reintroduce a
  graph held only in memory, a first-write case in Save, or a "clear workspace" command. The page keeps no copy of the
  file-name rule. (`tests/test_app_files.py::TestNew`, `tests/test_canvas.py::TestNewAndOpen`) arch: "Changes stay
  in the editor until Save", update 2026-09-29.
- **The recovery file** (`<started folder>/.streamstudio-workspace.json`) is written only as the process stops
  (SIGTERM, SIGHUP, Ctrl+C) and only when something is unsaved; it is merged into, never overwritten; an unreadable
  one is moved aside, never deleted; it is removed only by an answer (restore or discard). No graph opens before the
  question is answered; a tab of an earlier editor is refused `409` before anything changes; `GET /api/workspace`
  never raises. `stop` asks every running editor first (at most `cli.ASK_TIMEOUT`) and never claims work was kept
  without reading the recovery file back. There is no periodic
  autosave — adding one is a decision for the user. (`tests/test_recovery.py`, `tests/test_recovery_process.py`,
  `tests/test_cli_editor.py::TestWhatStopSays`, `tests/test_canvas.py::TestUnsavedWorkOfTheLastSession`,
  `::TestATabLeftOpenAcrossARestart`) arch: "Unsaved work is kept in a hidden file".
- Every file name the editor writes into a served folder matches `.streamstudio-workspace*.json`, which every project
  holding editor graphs ignores.
  (`tests/test_recovery.py::TestWhatAStopKeeps::test_the_file_names_are_the_ones_git_ignores`)
- **Agents and tests: never run `streamstudio stop` / `restart` without naming a port or a folder** — a bare one
  stops the person's own editor. The suite never reaches, starts or stops an editor of the operator's
  (`tests/conftest.py::_no_live_server`, `::home`: no live request, no detached start, no look at port 8190, the state
  folder under the test's tmp dir); a test that starts a real editor gives it a free port and a `HOME` of its own and
  stops only the pid it started; recovery tests use temporary folders.

- **VS Code is started on the editor's machine, never named by the page** (user request 2026-12-03): `POST …/vscode
  {node}` → `Studio.open_in_vscode` → `vscode.open_file` (`code --goto`, else a macOS installation's command line) on
  a file of the graph only — the node's `loc`, else the graph's own. It changes nothing; a body without `node` starts
  nothing (what another site can post unasked). The page asks before opening unsaved work (`vscode.saveFirstQuestion`)
  and reads the graph again when it gets the focus back (`App.followDisk`): drawn when it differs, and under unsaved
  work only SAID (`disk_changed`), never taken. `Document.changed_on_disk` covers every file the drawing read — an
  included file the editor does not hold (`_note_spanned`) and a shipped graph's own: measured before, a saved
  include was never read again. No test starts VS Code. (`tests/test_vscode.py`, `tests/test_canvas.py::TestOpenInVsCode`,
  `frontend/src/__tests__/vscode.test.ts`) arch: "VS Code shows the files, the editor reads them back".

## Subgraphs, reuse, op lists

- A `Subgraph` marker is one node of kind `subgraph` whose only parameter is `result`; **`steps` is never a form
  field.** The deriver BUILDS a subgraph marker so the chain check stays on. A step name is scoped to its own steps
  mapping (a rename never follows `from:`/`bind:` into one), and `/` is reserved in step names. One defect, one
  message. An edit inside an included subgraph edits that file. Every refusal starts with its `file:line:col`. A
  name the editor gives a new step matches `document._STEP_NAME` and is never `include`. The palette, the sidebar
  and Add Node ▸ leave the `Subgraph` class out (`sidebar.SUBGRAPH_CLASS`).
  (`tests/test_subgraph_model.py`, `tests/test_subgraph_edits.py`, `tests/test_app_subgraph.py`) arch: "A subgraph
  is one node outside"; §6b.
- **Reuse is copy, template or include — nothing else** (user instruction 2026-09-29). Copy/paste carry the
  document's TEXT; a copied included subgraph pastes inline. The editor never writes a YAML anchor or a `!ref:` for
  reuse. A test that saves a template passes a temporary `templates_dir` — never `~/.streamstudio/templates`.
  (`tests/test_app_clipboard.py`, `tests/test_app_templates.py`,
  `tests/test_subgraph_model.py::TestUsingOneStepsFileTwice`) arch: "Reuse is a copy, a template or an include".
- **Op lists** (`document.OP_LISTS`, derived from `_NAMED_SLOTS`, never typed): members are added and removed only
  through `POST …/steps` / `…/steps/remove`, in the list's own style. A comment on its own line directly above a
  member belongs to that member. Every add, remove, undo and redo re-keys the LATER members' positions and groups,
  and undo/redo answer `shifts`; a new per-name map on the page must follow `shifts`. (`tests/test_op_lists.py`,
  `tests/test_canvas.py::TestOpListsAreEditable`, `::TestAnUndoInsideASubgraphMember`) arch: "An op-list member is
  named by its place".
- **Sequences** (`document.RunnableList`, `Model.sequences`, derived — a list kwarg of a runnable whose every item is
  a runnable written in place, or a `document.RUNNABLE_LISTS` parameter (`steps`) that is empty or not written): drawn
  as a box, members joined by `then` wires that are never saved — removing or drawing one is refused
  (`WIRE_IS_THE_ORDER`). Members are added and removed as op-list members are, and MOVED only through `POST
  …/steps/move` (`Document.move_member`, several together `move_members`); the canvas places everything in a box
  itself, and the sidecar keeps only the outer holder's position. What the sidecar holds of a moved member (its box's
  direction, connector sides, groups, a place) moves with it, and back on undo (`Document._reorder_members`,
  `_Entry.orders`): a member's name is its place. (`tests/test_sequences.py`, `tests/test_box_directions.py`,
  `frontend/src/__tests__/sequences.test.ts`) arch: "A sequence is a box".
- **Stream boxes** (`document.StreamBox`, `Model.streams`, derived — a Stream that spells an `ops` list, all written in
  place, and holds an op or a source in place; its holder is the runnable holding it — written in place or read by `!ref:<card>` — with at most
  one sink beside it, unless two runnables read it; else the Stream): drawn as a box source → ops → sink, joined by the ops' `record` wires and derived `feed` wires (source
  → first op, last op → sink; a `record` output on the source and input on the sink) that are never saved —
  removing one is refused (`WIRE_IS_THE_STREAM`). The page leaves out the wires that only say what holds what and the
  sockets only they use (`sequences.boxShape`) — but the Stream's `source` row, for its set… button; the document
  keeps them. Ops move through `POST …/steps/move` as a
  sequence's members do. (`tests/test_stream_boxes.py`, `frontend/src/__tests__/streamboxes.test.ts`,
  `tests/test_canvas.py::TestLoading::test_every_wire_of_the_model_is_an_edge_but_what_a_stream_box_holds`) arch: "A
  stream is a box from source to sink". A Stream whose `ops` is empty or not written is a box with no op once a
  runnable holds it, never on its own (`stream_candidate`, `stream_boxes`); its first op opens its braces as a
  sequence's first step does (`_op_list`). (`tests/test_stream_boxes.py::TestAStreamWrittenIntoItsRunnable`)
- **Delete removes a CARD** (`Document._remove_card`, via `remove_step` for whatever `_is_card` names: a top-level key
  or a card in a slot of the main level): its lines and every `!ref:` reading it WHOLE (pair or list item) in one
  edit, the inputs it fed left open (`allow`). Refused unwritten: the root, another file's card, a card read inside a
  text (`${ref:…}`) or by `_ref_:`. (`tests/test_removing_a_card.py`) arch: "Delete removes a card, and a runnable's
  slot takes the card picked for it".

## The app and its routes

- **No logic in the routes:** each `/api` route parses its request and calls ONE `Studio` method, so phase 5's tools
  cannot drift from the page. All state lives on `app.extensions["streamstudio"]` (`studio_of(app)`), never at module
  level — the catalogue (`catalogue.CATALOGUE`, see "The canvas page") is the one exception.
- The graph list leaves out hidden files, `*.layout.yaml`, `*.steps.yaml` and `*.settings.yaml` (File ▸ Open refuses
  a settings file); a file is read before it enters the registry. (`tests/test_app_files.py`,
  `tests/test_graph_settings.py::TestTheSettingsFile`)
- **The settings form:** `requires` (`document.GATE_PARAM`) is never a field, but stays in the MODEL (the gate wire
  and `card_height` read it). `GET …/app` problems are never added to `Document.check()` — a SETTINGS FILE's problem
  is (it stops a host loading the graph; next section). The page narrows to the
  `app:` fields — a graph without an `app:` block shows none and says so — until *all parameters* is ticked.
  (`tests/test_app_form.py`, `frontend/src/__tests__/settings.test.ts`)
- **Pickers are derived in `palette.picker_of`** (a stamp — the class attribute `__streamstudio_widget_params__`,
  `palette._WIDGET_STAMP` — then the HuggingFace names, then file/folder names). No workspace or old project name in the
  package (`tests/test_packaging.py::test_no_superseded_project_name_in_shipped_code`). The
  HuggingFace lookups are called through the package at call time so tests patch them; no test touches the network.
  (`tests/test_pickers.py`)
- **A plugin's LIST beside a stamped field** (`lookups.py`, 2026-10-08): a `streamstudio.plugins` module's `LOOKUPS =
  {tag: fn(values) -> (names, reason)}`; the palette marks a stamped field whose tag a plugin lists `lookup: true`
  beside its `picker` (a built-in picker kind never), and `GET /api/lookups/<tag>` answers `lookups.answer` — NEVER an
  error: no plugin, a raise and a list slower than `TIMEOUT_S` (a daemon thread) each answer `[]` with the reason. The
  table is read once per process (`_FOUND`) — like `catalogue.CATALOGUE`, it describes the installed packages, the same
  for every app a process mounts; tests replace `_FOUND`. A plugin that fails to import is a `warning`. The page sends
  the node's text/number/switch values and keys its cache on all of them (`pickers.pluginLookupKey`); the answer is
  kept for the page's life and a plugin's list ends in "↻ ask again" (`pickers.ASK_AGAIN` → `forgetLookup`, user pick C
  2026-10-16), never asked again unbidden — not on hover, not on a panel's open
  (`tests/test_canvas.py::TestAPluginsListIsAskedAgainOnTheWord`). The canvas
  modules still name no vendor. (`tests/test_plugin_lookups.py`, `frontend/src/__tests__/{pickers,api}.test.ts`)
  arch: "A plugin supplies the list beside a field".
- `POST …/slot` replaces one slot's value as one edit; a list slot or a typed parameter is refused.
  (`tests/test_app_slot.py`)
- The package imports neither navigaitor nor annotaide nor any domain package. Its tests use synthetic documents
  only — a graph SHAPED like a domain's (`test_canvas.py`'s `PANE_SHAPED_TEXT`), never the domain's file; a domain's
  shipped graphs are pinned in that domain's own suite (user ruling 2026-10-08).

## A graph's settings file (`settings.py`, user design 2026-10-05)

arch: "A graph's settings live in a file of their own"; pins `tests/test_graph_settings.py`.

- **A SETTING (a field the `app:` block names) never goes into the graph:** `Document.set_param` writes it into
  `<graph>.settings.yaml` (`settings.set_setting`: its line replaced, else appended; comments kept); every other
  parameter is a graph edit. The model shows each setting on its node (`document._apply_settings` — confluid delivers
  a class line only at its `settled` stage, after the `document` stage the model is derived at); the text tab shows
  the graph.
- **Composition is confluid's `include:` rule and nothing else** — the held, never-written document
  `include: [<graph>, <settings>]` (`settings.composed`), loaded with `texts=`.
- **A setting names its node:** a flow step `flow.<step>.op.<param>`, a top-level object `<key>.<param>`, any other
  node `<Class>.<param>` only while that class is the node's alone (user pick); and a parameter ONE node of the whole
  drawing has may be written BARE (`floor_db: -60.0`, user question 2026-10-14) — confluid's own broadcast of a bare
  key reaches exactly that node (measured on two review graphs), so `Declared.bare` maps it to its field and the
  editor sets a bare line in place. A declared parameter two or more nodes have is refused bare, naming the full keys
  (`Declared.ambiguous`). Everything else is REFUSED at its `file:line:col` (`settings.read_settings`): a key that is
  none of the graph's settings, a class two unnamed nodes share, a `flow:` block (confluid moves the step to the end of
  the flow). Never fall back to confluid's warn-and-ignore. `settings.load_graph` is what a host runs: `SettingsError`
  for the settings file's problems only.
  (`tests/test_graph_settings.py::TestLoadingAGraphWithItsSettings::test_a_parameter_one_node_alone_has_may_be_written_bare`)
- **`app: {graph: settings-only}`** refuses every change but a setting: `@_structural` on each structural `Document`
  method refuses FIRST (before its own checks); `_commit` / `replace_text` refuse any other change of the graph
  (`_refuse_locked`). A new structural method gets `@_structural`. `GET …/app` answers `graph`.
- **`Document.reset_settings()`** (2026-11-19) empties the settings file as ONE edit (undone like any) and answers
  whether it held anything; a Save of a settings text holding nothing REMOVES the file (`Document._write`) — no file
  is "no setting changed" on disk, for a host reading the folder too. The page offers no button of its own yet; a host
  calls it under `Studio.lock`. (`tests/test_graph_settings.py::TestResettingTheSettings`,
  `::TestAShippedGraph::test_a_reset_removes_the_folders_settings_file_and_tells_the_host`)
- **Save As takes the held settings along** (`<new>.settings.yaml`, refused when one is there unasked); the old
  settings file stays. Removing or renaming a node a setting names is refused while the setting is there.

## Mounted in a host

arch: "A host mounts the editor through three methods"; pins `tests/test_host.py`.

- `editor_blueprint` takes exactly one of `graph_dir` and `host`. `EditorHost` is a Protocol (`name`, `folder()`,
  `record()`, `saved()`, `shipped()`), no base class.
- **`shipped()`** names graphs the host ships from OUTSIDE its folder: listed under their name while the folder holds no
  file of it (`Studio._scan`), opened with `Document.open_shipped` (the shipped text, nothing unsaved). A settings
  change writes only the settings file into the folder; the first Save of a graph change writes the copy, which wins
  from then on. The shipped file is NEVER written; Revert reads it again. Answers carry `shipped`.
  (`tests/test_graph_settings.py::TestAShippedGraph`) Its relative `include:` entries are rebased from the shipped
  file's folder to the host's (`rebase_includes` in `open_shipped`), so a shipped graph including a file shipped beside
  it loads there and its saved copy keeps reaching it — never a second include search path
  (`::TestAShippedGraphThatIncludesAFileShippedBesideIt`; measured before 2026-10-27: no node, every `app:` entry
  refused).
- **`folder()` is asked at EACH request** — never cache it. A moved folder rebases every held document WITH its
  unsaved texts and history (`Document.moved`); never re-open documents on a move. Relative includes follow the move
  (`document.follow_includes`).
- `record()` runs only a graph with no source of its own, through the texts the editor holds; fills reach top-level
  ops only (`TASKS.md`). Any host failure is a `400` in words naming the host, never an HTML 500.
- `saved()` hears only document files actually written (never the sidecar), New… included. A host that raises does
  not undo the write. Every path handed to the host is spelled under `folder()` as the host spelled it
  (`Studio._spelled`).
- A document holding nothing unsaved is re-read when its file changed on disk; a dirty one never is — but its
  SETTINGS file is, while the editor holds nothing unsaved of THAT file (`Document.follow_settings`, called by
  `Studio.document`, `set_param` of a setting and `reset_settings`): the text and its saved baseline become the
  disk's, every undo/redo entry holding the old text holds the new one, and an unsaved settings edit is never
  replaced (Save refuses then). Measured before 2026-11-19: a node moved on the canvas kept a settings text hours old,
  the settings sheet's change was refused as changed on disk and kept, and its restore showed settings the file did
  not hold. (`tests/test_graph_settings.py::TestTheSettingsFollowTheDisk`) arch: "A settings file the editor holds
  nothing unsaved of follows the disk".
- **The standalone page's ↻ and ⏻ are portail's shell, never buttons of the page's own** (`frontend/src/shell.ts`):
  the page loads `portail/shell.js` from BESIDE itself (relative — a path proxy) and hands it the bar's
  `[data-server-buttons]`; only a page that knows its workspace, is not `?embed`ded and has no host gets the slot
  (`wantsServerButtons`). A shell that is not served leaves the bar without them. Never a stop or restart route of
  the editor's own. (`frontend/src/__tests__/shell.test.ts`,
  `tests/test_built_on_portail.py::TestTheStandaloneApp::test_the_pages_stop_and_restart_buttons_find_their_shell`)
- **A `List[str]` setting is ONE text box of names separated by commas** (`ParamWidget`'s `TextListField`,
  `pickers.parseTextList` / `textListEditable`): an emptied box is `[]`, a box left empty on a list the document
  never set commits nothing, and a list the box cannot spell back (a name with a comma or outer spaces, numbers,
  nested lists, a non-list value) stays read-only. **Three more containers of plain values have a field (user picks
  2026-11-25), each decided from the parameter's SCHEMA in `pickers.ts`, never from a class or a name:** a list of
  numbers ONE text box (`numberList` / `parseNumberList`; text that is no list of numbers goes back, nothing sent); a
  fixed count of numbers that many boxes (`tupleEnds` — the `(min, max)` pair is the count of two, `PairWidget` draws
  any count); names with a number or text each one ROW per name (`scalarMap` / `parseMapRows`, `MapField`), sent only
  while the rows ARE a map — a half-typed row waits (`data-map-waits`). A map's rows need more than one line, so a
  card passes `oneRow` and shows it read-only: never draw a field taller than one row on a card (`layout.card_height`).
  A map's names stay in the order typed: `_yamltext.spell` and the routes' own `jsonify` (`app.py`) never sort —
  Flask's `jsonify` would, by a setting that is the host's when the editor is mounted, so no route answers through it
  (`tests/test_host.py::TestTheMount::test_a_map_set_through_the_mounted_editor_keeps_the_order_it_was_sent_in`). No other container gets a field. The palette's search
  (`steps.searchMatches`) matches every word of the query. (`frontend/src/__tests__/pickers.test.ts`, `tests/test_canvas.py::TestContainersOfPlainValues`,
  `steps.test.ts`, `tests/test_add_node.py::TestTheWireDroppedOnEmptyCanvas::test_the_names_typed_into_the_new_card_are_written_as_a_list`)
- **A host's four calls are `streamstudio.app`'s** — `mount_editor(app, host, prefix)`, `editor_link(graph, tab, only,
  prefix)` (relative; an unknown `tab` / `only` is a `ValueError` naming the known ones), `keep_unsaved_edits(app)` on
  its stop (`studio_of(app).stash()`; no editor mounted answers `[]`, never an error) and `Studio.forget(name)` after
  it replaced or removed a graph itself (unsaved edits go with it; the answer says so). A host never touches
  `Studio._documents`. **A host's gesture that changes settings goes through `Studio.set_settings` /
  `reset_settings`** (keys, one turn, saved-or-undone), never its own `set_param` loop plus `save`: two hosts'
  loops had no undo, and a refused save left their edit held for the stop to keep
  (`tests/test_graph_settings.py::TestAHostSetsSeveralSettings`). (`tests/test_host.py::TestMountEditor`, `::TestEditorLink`, `::TestKeepUnsavedEdits`,
  `::TestForget`)
- **One request at a time** (2026-10-13): every editor request holds `Studio.lock` (an `RLock`) — `_take_turn`, the
  blueprint's FIRST `before_request`, takes it and `_end_turn` (teardown) lets go, a refusal or a raise included;
  `stash()` takes it. A host that reads, changes and saves a document from its own route holds it across all three.
  Never take it in `page_blueprint`, and never hold it while waiting on the page. A route that waits on something
  OUTSIDE the editor and reads none of its graphs is in `app.TURN_FREE` (the catalogue, a class's settings, `types`,
  plugin lists, the HuggingFace routes); `trace`/`rerun` are too, and `Studio.trace` takes the lock itself only to read
  the document and to keep the run — never across the host's `record()` or the run. A new route that reads the graph
  list or a document never joins `TURN_FREE`. (`tests/test_studio_threads.py`)
  arch: "One editor request at a time".
- Importing `streamstudio.app` never changes the host's environment.
  (`tests/test_logflow_colorize_default.py::test_a_host_mounting_the_editor_keeps_its_environment_and_its_colors`)

## The canvas page (`frontend/`)

- `frontend/` is the page's source; its BUILD is committed inside the package, `streamstudio/canvas`
  (`page.OUT_DIR` = vite's `outDir`), with its record `.built-from`, and `package-data` ships it — every install
  serves the page, Node is for editing it. **A change to the page's source commits its rebuilt `streamstudio/canvas`
  in the same commit** (a start rebuilds it, or `cd frontend && npm run build`). The guard fails otherwise — never
  loosen it, never edit the record or the bundles by hand; a merge conflict in the folder is resolved by building
  again. ONE fingerprint (`page.fingerprint`): `npm run build` is `python3 ../streamstudio/page.py begin && npm run
  build:page && python3 ../streamstudio/page.py` — `begin` notes the fingerprint BEFORE vite reads a file, the last step
  records it and REFUSES when a file changed meanwhile (`SourceChanged`; stdlib only — it needs a `python3` command on
  PATH, 3.8+), never a second implementation in the page's tooling. **A server's start runs `npm run build:page`, never
  `build`: a start needs Node and nothing else** (a machine with Node and no `python3` command must still rebuild).
  **Every fingerprint input is a file a clone carries:** `*.local` (`.env.local`, `.env.production.local`) is
  git-ignored and never an input — add an input a clone would not have and CI fails the guard where the developer's
  machine passes it. No source map is built, committed or shipped. (`tests/test_committed_page.py`) arch: "The built
  page is committed inside the package".
- **The page keeps no document of its own.** ONE node component (`src/canvas/GenericNode.tsx`) renders every class
  from the model and `GET …/form`; never a per-class component or a widget table in the page. arch: "The canvas is a
  React Flow page over the document routes".
- The meet rule is the server's (`GET /api/types` = `document.supertypes()`), applied while dragging.
  (`tests/test_app.py::TestTypes::test_the_route_agrees_with_the_documents_own_meet_rule`)
- **A drawn wire is saved by the SERVER, in the document's own spelling, or refused in one plain line** — the page
  sends the two ends (`POST …/wires`, `…/wires/remove`) and draws the answer; it never draws an edge of its own and
  never chooses a spelling. `Document.add_wire` writes `delivered: {<slot>: !ref:<P>}` into a root's output slot,
  `<slot>: !ref:<P>` into any other card's single slot, `delivered: {<entry>: <key>}` from a record-entry output into a
  root's record entry; a record or op-list wire, a flow's, one inside a subgraph is refused (`document.WIRE_*`, the
  verbatim lines). `P` is a TOP-LEVEL key (a `!ref:` names nothing else): a producer inside a slot is moved out to
  `_moved_key` — its CLASS name in snake case (`_snake`: `hugging_face_source`), never the slot's, and never a name that
  is a top-level key, a node or a constructor parameter of ANY card, the slot's owner included (confluid hands a
  top-level key to every same-named parameter) — and its sidecar entries follow (`_rekey` + `_pin`). Every wire edit
  re-derives and must draw exactly the wire asked for (`_drawn`), and a removal may gain only its own open required
  input (`_commit(allow=…)`). A card's record-entry outputs are its built instance's `produces` (a source's, an op's —
  `ReadImage` follows its `output`); the root card draws no parameter rows. (`tests/test_wires.py`,
  `tests/test_app.py::TestWires`, `frontend/src/__tests__/wires.test.ts`, `tests/test_canvas.py::TestDrawingWires`,
  `::TestWiringTheSourceGraph`) arch: "A drawn wire is saved in the document's own spelling", update 2026-10-05.
- **A rooted graph's `inputs` are the HOST card's, never the root's** (user approval 2026-10-05): `_Builder.root_host`
  draws ONE `<host>` card (kind `host`) with an output per declared input — an item-typed one is an entry
  (`entry=<slot>`) a step's read is wired from — and the root has NO outputs; `_Derivation.provided` and
  `_contract_problems` read the declaration from the root's parameters (`_contract_slots`). A root without `inputs`
  draws no card. The card is never a document node: Rename and Delete are refused (`HOST_NOT_A_NODE`) — on the page
  they are GREYED while it is all that is selected, and Delete of a mixed selection leaves it
  (`CommandState.hostSelected`, `levels.withoutHost`) — and a wire from it is not saved (`WIRE_NOT_YET`). **A `host`
  wire** (`_Builder.host_wires`) runs from it into the parameter of that name on EXACTLY ONE card of the delivered
  stream's source chain (`_source_chain`) — the host's own fill-by-shape rule —
  and is never saved; its removal is refused verbatim (`WIRE_FROM_THE_HOST`); the page draws it dashed (`.wire-host`)
  and titles the card `host.hostCardTitle` (`from <host>`, `from the host`). A root's `optional` slots are inputs
  without the required mark, after its record entries, wired and removed like an output, never a problem unwired;
  its `optional_records` entries are record-entry inputs without the mark, between the two (`OPTIONAL_RECORD_ENTRY`).
  (`tests/test_optional_records.py`, `tests/test_wires.py::TestTheFilesGraph`, `::TestTheHostWire`, `::TestAnOptionalSlot`,
  `tests/test_document.py::TestDerive`, `frontend/src/__tests__/{host,model,wires}.test.ts`,
  `tests/test_canvas.py::TestTheFilesGraphsHostCard`) arch: "What a host hands a rooted graph is one HOST card".
- **A class that is not an op is a CARD of its own** (user's design 2026-10-05): `Document.add_node` writes
  `<key>: !class:<path> {<params>}` as ONE edit — the key by the move-out rule (`_free_key`, shared with `_moved_key`;
  never a name a card takes as a parameter), the line above the root and its comment lines (`YamlText.top_key_line`),
  else at the end — and saves a dropped `wire` (one end given, the card the other) in the SAME edit via `add_wire`, or
  adds nothing. **A wire dragged out of a RUNNABLE's single slot writes the card INSIDE the runnable** (`_runnable_slot`,
  `_add_in_slot`: a one-line holder opened first, the slot's old value replaced, `verify` refuses a card that does not
  fit) — the one exception to a card of its own. `add_step` hands every class whose DOCUMENT kind (`_kind_of`) is not in `_STEP_KINDS` to it: the
  catalogue's kind is never the decider (35 classes it lists as values are ops to the document — `FilterOp`); the page
  sends every add to `POST …/steps` and only places a card (`cards.addPlan`, at the gesture's point by `added`). The host
  card and the root are never an anchor (`add_step` reads such an `after` as none; the page's `steps.selectedAnchor`). A
  flow graph and a subgraph's inside refuse a card verbatim (`CARD_IN_A_FLOW`, `CARD_INSIDE_A_SUBGRAPH`; the user's
  line). `add_node` is `@_structural`. (`tests/test_add_node.py`, `tests/test_app.py::TestAddingACard`,
  `frontend/src/__tests__/{cards,steps}.test.ts`, `tests/test_canvas.py::TestACardOfItsOwn`) arch: "A class that is not
  an op is a card of its own".
- A refusal's or a warning's toast has a **copy** button (`Toasts.tsx`, `toast.copyText`) OUTSIDE the `[data-toast]`
  box: that box's text stays the message alone, which the canvas tests read. (`frontend/src/__tests__/toast.test.ts`)
- A test that derives a graph holding a HuggingFace source never asks the Hub: `tests/conftest.py::no_hub` answers its
  description with nothing; a test needing a dataset's columns patches `described_columns` itself.
- **Undo is two histories:** a document edit is undone by `POST …/undo` — the page never restores text of its own; a
  move, arrange or group is page state with before/after and never enters the document's history. arch: "Undo is two
  histories".
- **Groups live in the sidecar's `groups:` block only**, stored as the page spelled them; the server reads inside
  one only to follow a rename. arch: "A group lives in the layout sidecar only".
- **A box's direction lives in the sidecar's `directions:` block** (user request 2026-12-03): `{holder:
  top-to-bottom}` for a sequence's or a stream's box; left to right is no entry. Which cards a box places never depends
  on it; the page draws a turned box (`sequences.placeDown`, `boxFaces`) and the server's first layout stacks its rows
  (`layout._rows_down`). Whatever re-keys positions re-keys the directions. A turn keeps the box's corner and moves
  what the box would newly cover — and what lies beyond it — out of its way in the SAME timeline entry
  (`clearance.clearTurned`, the entry's `moved`); under a scope it moves nothing. (`tests/test_box_directions.py`,
  `tests/test_canvas.py::TestBoxDirections`, `frontend/src/__tests__/{boxdirections,clearance}.test.ts`) arch: "A box
  runs left to right or top to bottom".
- **A node's connector sides live in the sidecar's `sides:` block** (user request 2026-12-03): `{node: {inputs?,
  outputs?}}`, one of `layout.SIDES`; a node without an entry follows the drawing (`sides.drawnSides`). Whatever
  re-keys positions re-keys the sides (a rename, a list's member shifts and reorders, and their undo). A subgraph's
  `<in>` / `<out>` takes a side though no command acts on it: its menu offers the connectors it has, and a selected
  pill's move with the selection (`App`'s `wired` — never `selectedNow`, which leaves pills out).
  (`tests/test_connector_sides.py`, `tests/test_canvas.py::TestConnectorSides`, `frontend/src/__tests__/sides.test.ts`,
  `menus.test.ts`) arch: "A node's connectors can be put on any side".
- A gesture reads the selection from React Flow AT the gesture (`App.selectedNow`): the selection listener arrives one
  effect late.
- ONE command table (`frontend/src/commands.ts`) drives the menu bar, the right-click menus and the keys.
- **A sidebar's width is the person's, never the graph's** (user request 2026-11-26): the edge facing the canvas
  (`panels/SizeEdge.tsx`) is dragged, the rule is `widths.ts` (`MIN_WIDTH`, `MIN_CANVAS`, the dragged sidebar gives
  way to the other), the width is kept in `localStorage` and handed to the layout as `--nodes-width` /
  `--side-width` on `.app`. `--side-width` is set ONLY once its edge was dragged — until then the stylesheet's value
  stands (a host's panel has its own), so an undragged page is laid out as before. A double click forgets the width.
  Nothing of it goes into the sidecar or a graph's file. (`frontend/src/__tests__/widths.test.ts`,
  `tests/test_canvas.py::TestTheSidebarsAreSizable`)
- **The side panel collapses** (View ▸ Side panel, `P`): remembered the same way, hidden and never unmounted, and
  whatever shows the person a tab goes through `App.showTab`, which opens it; `?only=settings` is the panel and never
  collapses. (`tests/test_canvas.py::TestTheSidePanelCollapses`)
- Shift+click ADDS a card to the selection (user answer "match", §6c), handled by a capture listener in
  `Canvas.tsx`. (`tests/test_canvas.py::TestShiftClickAdds`, `::TestShiftHeldWhileDragging`)
- **A FULL run is one of the serving framework's jobs over recordstream's own hooks** (user approvals 2026-11-26):
  `Studio.plan` / `run_all` / `job_list` / `stop_job` (`POST …/plan`, `…/run-all`, `GET api/jobs`, `POST
  api/jobs/<job>/stop`; all in `TURN_FREE`, `_runnable` takes the lock itself to read and build). It builds the
  graph's `runnable:` from the SAVED texts (`Document.unsaved_text` refuses — positions do not count) under the asked
  scopes (`Document.load(scopes)`, `declared_scopes()`; an undeclared one is refused by name), answers
  `recordstream.workflow.plan_of`, and starts `runnable.run()` as `Studio.jobs.start("run:<graph>", …)` — one per
  graph, a second start answers the first. The count is `set_progress_callback`, the stop is `set_stop_request(lambda:
  job.stop)`: never raise out of the progress callback (recordstream swallows it), never a thread kill, never a
  subprocess or a second runner here. The page polls `api/jobs` once at its start and then only while a job runs
  (`runall.POLL_MS`); a host's panel, `?embed` and the settings sheet never ask and show no button (`fullRuns`). The
  run tab's part is `panels/RunAll.tsx`, the strip `JobBar` under the bar (`.app.with-strip` adds its row); both
  buttons are greyed with the reason on a graph with no `runnable` node. The plan's `delete …` actions
  (`runall.deleteLines`, the plan's and its steps') are repeated in amber above Start run (`data-plan-deletes`):
  said, never a second confirm, and never computed by the editor — a sink says them (`planned_changes()`). `recordstream.workflow` is imported at the
  call, so `import streamstudio.app` stays light. (`tests/test_run_all.py`, `tests/test_canvas.py::TestTheFullRun`,
  `frontend/src/__tests__/runall.test.ts`)
- **The scope is the bar's; a step that runs a config opens it** (user request 2026-12-02): ONE chooser in the bar
  (`panels/ScopeChooser.tsx`) holds a graph's scopes for the tab's life — and the chain of opened configs with them, in
  `sessionStorage` (`scopes.REMEMBERED_KEY`), so a reload keeps both, never another tab or a file; Run, the plan and Run all send them (Run all's
  tick boxes are the same choice), and the graph answer carries `scopes` (`declared_scopes`). A card whose class an
  installed package registers under `liquifai.config_refs` has `opens` (`document.config_parameter`) — never a class
  named here — and opens its config through `POST …/config-of` (`Studio.config_of`: the step BUILT under the bar's
  scopes and the graph's own `passed`). The page keeps the chain (`scopes.ts`, `Origin`), starts the config's chooser at
  the scopes the step passes on that it declares, and sends the step's settings as `passed` with every run of it;
  showing any other graph forgets the chain. `Document.load(scopes, passed)` lays `passed` over the graph and its
  settings as a HELD text included last (`passed_over`) — the precedence of `recordstream run <config> key=value`: a
  passed value wins over the config's own and its scope's. Never a subprocess for it. (`tests/test_run_config.py`,
  `frontend/src/__tests__/scopes.test.ts`) arch: "A step that runs a config opens it, and the bar holds the scope".
- **A ticked scope is DRAWN** (user request 2026-12-03): `GET …/scoped` (`Document.under`) is the graph as confluid
  reads it under the scopes — the `document` stage's drawing, with every plain value the `settled` stage delivers
  differently laid on its card (`_deliver`: a top-level key a scope sets) — never a merge of the editor's own. The page
  draws that model in place of the graph's (`scopes.drawnGraph`) and keeps the graph's answer for every write. **An edit
  under a scope is the graph's own line or nothing:** a value the scope sets and a card it writes are read-only
  (`paramLock`), every gesture that adds, removes, renames or rewires is refused in words (`structureRefused` — a new
  such gesture calls it), and a move of a card only the scope draws is the page's alone. (`tests/test_scoped.py`,
  `tests/test_canvas.py::TestTheCanvasUnderAScope`, `frontend/src/__tests__/scopes.test.ts`) arch: "The canvas shows
  the graph under the ticked scope".
- **A step's settings are drawn too** (user request 2026-12-03): `under(scopes, passed)` lays them as a run does
  (`passed_over`) and marks every parameter they REACH — found by loading once with each value replaced by a mark
  (`_under_step`), never by comparing values alone: a step that hands the file's own value still sets it. Those values
  are read-only; structural gestures stay open without a scope while the settings write or leave out no card
  (`scopes.structureLocked`), and a new gesture that overwrites a value asks `valueRefused`. (`tests/test_scoped.py`,
  `tests/test_canvas.py::TestTheCanvasOfAConfigAStepOpened`, `frontend/src/__tests__/scopes.test.ts`)
- **The strip above the drawing is a row of its own and covers no card** (`.canvas-stage` holds React Flow and the
  breadcrumb under it). A read-only value its row cuts off is shown in a hover box (`scopes.fullValue`,
  `.full-value`), so the card keeps its size and `layout.card_height` stands.
  (`tests/test_canvas.py::TestTheCanvasOfAConfigAStepOpened`, `frontend/src/__tests__/scopes.test.ts`) arch: "The
  strip takes a row of its own, and a cut-off value is shown on hover".
- **A traced entry's picture is recordstream's** (`Tracer.picture`; user pick A 2026-11-25): `Studio.picture` names the
  node as the document does and answers the PNG (`GET /api/runs/<run>/picture`, in `TURN_FREE`, `no-store`); the
  editor never renders or imports numpy / Pillow for it. The page shows it in the run tab only (`RunPanel`'s
  `SummaryTable`), never on a card: open for what the node made (`run.pictureOpen`), behind "show" for the rest; the
  toggle sits in the entry's empty value cell, so the table gains no column; the address carries the node's
  generation so a rerun asks again (`run.pictureHref`); the enlarged one asks for no width. A ROW of the run table
  opens its step's entry (`RunPanel`'s `onInspect` → the app's `inspected` name): never the selection, which is
  where the next run pauses; a traced step with no card (`findNode` answers none — a subgraph whose `steps` are a
  `!ref:`) gets its entries and pictures and no `RerunForm`. (`tests/test_canvas.py::TestARowOfTheRunTableInspectsItsStep`)
  (`tests/test_run_picture.py`, `tests/test_canvas.py::TestThePicturesOfATracedNode`, `frontend/src/__tests__/run.test.ts`)
- The page sends only what the person changed: a rerun sends only values that differ from the run's recorded params
  (`run.changedParams`), Set source… only values changed from the constructor's defaults.
- **The first layout** stacks a column by `layout.card_height`, which must stay an UPPER bound of the drawn card;
  `ROW_DY` stays the minimum pitch and `CARD_GAP` is derived from the tallest shape that fits it. A change to the
  card's rows or CSS re-runs the calibration and updates the constants in the same change. `layout.py` imports no
  document code. (`tests/test_layout.py::TestCardHeight`, `::TestTallCards`, `tests/test_canvas.py::TestFirstLayout`)
  arch: "The graph document is the truth", update 2026-10-01.
- **A card's sockets follow the drawing** (`layout.runsDown` → `DownContext`): top and bottom on a level whose wires
  mostly run down, the sides otherwise — read from the positions, never a stored direction; a card re-measures its
  handles only when the direction turns, never on mount. (`frontend/src/__tests__/layout.test.ts`,
  `tests/test_canvas.py::TestArrange::test_top_to_bottom_moves_the_sockets_to_the_top_and_bottom_edges_and_undo_moves_them_back`)
  arch: "A card's sockets follow the drawing".
- **The page is built at a server's START** (`streamstudio.page.ensure_page_built()`), by the CLI and by a host
  before it announces its server — **never from `create_app`, `editor_blueprint` or `page_blueprint`**. Tests replace
  it (`tests/conftest.py::page_checks`) and never run npm. npm, Node and the disk never stop a start.
  `page_blueprint` decides per request. (`tests/test_page_build.py`) arch: "The canvas page builds itself".
- **The catalogue is asked for on first need** (`frontend/src/catalogue.ts`); the page's mount effect must not call
  `getPalette`. (`tests/test_canvas.py::TestTheCatalogueIsAskedForOnFirstNeed`)
- **The catalogue is built by a helper process, never in the server** (`streamstudio/catalogue.py`): serving the page
  (`page_blueprint`'s `/`) starts it, and nothing else does but a catalogue request. Its list carries no settings
  (`palette.listed`); a class's settings are asked when it is SELECTED (`GET api/palette/<class>`, the page's
  `api.settingsOf`, once per class) — never put them back into the list. A list entry and the full spec agree on kind,
  sockets and problem (`palette._check_settings`). `catalogue.CATALOGUE` is the one piece of module-level state: it
  describes the installed packages, the same for every app a process mounts — one helper per process, stopped at exit.
  A test runs its own helper script (`tests/test_catalogue.py::Helper`) and stops every catalogue it makes.
  (`tests/test_catalogue.py`) arch: "The catalogue is built by a helper process".
- **In a host's panel the page decides nothing the server decides.** Run with no source of its own asks the server,
  which asks the host; pickers come from `schema.picker`; HuggingFace lists are asked only when the person reaches
  for one. `?embed=1` removes chrome, never a function. The `state`/`saved`/`open`/`unavailable` messages are a
  contract with the hosts — change them only together. A host switches graphs with `open`, never by setting the
  iframe's `src`. A gesture belongs to the graph it began on. An unknown `?graph=` opens nothing. **`state`'s
  `asking`** (2026-11-10) is true while the recovery question waits for the person (`recovery.waitsForAnswer`): no
  graph opens until it is answered, so a host covering its panel while a graph loads uncovers it then
  (`tests/test_canvas.py::TestTheHostHearsAndFollows::test_the_host_hears_while_the_page_asks_about_kept_work_and_the_graph_once_answered`).
  **`commit`** (2026-10-08) is the host's second command: the page blurs the field being typed in (which writes it;
  on `?only=settings` saves it), waits for every write on its way (`writes`, filled by `commitParam`), and posts
  `committed` — a host READING what the page writes (a tool's run beside a settings panel) asks it first; never answer
  before the writes land. (`tests/test_canvas.py::TestTheHostHearsAndFollows::test_commit_writes_the_field_being_typed_in_and_answers_committed`)
  **`hints`** and **`style`** (2026-10-28): `{graph, hints: {param: line}}` shows each line under the setting of that
  name (`[data-field-hint]`), never written, the last sent standing; `{font_size_px?, font_family?}` sets the settings
  form's font (`--host-font-size` / `--host-font-family`, `.app.settings-only .settings`), so a host's panel reads at
  the host's size. (`frontend/src/__tests__/host.test.ts`, `tests/test_canvas.py::TestTheSettingsOnlyPage::test_the_host_sets_the_font_and_a_line_under_a_setting`)
  **`values`** (2026-10-08) is the third: `{graph, values}`, what the host RUNS that graph with over its settings (a
  pane's knobs, applied by name, never written) — the page keeps the last per graph and the settings form grays by it
  (`settings.offReason`); it never writes, saves or marks anything dirty. A field whose schema carries
  `applies_when: {param: [values]}` is grayed (a `fieldset disabled`, `data-param-off`, its title saying why) while
  `param` — the host's value, else the node's, compared as text — holds none of them; never hidden, never refused; a
  malformed declaration grays nothing. An `open` of the graph already shown re-presents it when its TEXT or its MODEL
  changed — a host saving a setting through the editor (`Studio.document(...).set_param` + `Studio.save(only=
  "settings")`) leaves the text as it was (`tests/test_canvas.py::TestTheHostHearsAndFollows::test_a_setting_the_host_saved_through_the_editor_is_shown_when_the_host_opens_it`).
  (`frontend/src/__tests__/{settings,host}.test.ts`,
  `tests/test_document.py::TestDerive::test_a_params_schema_keeps_which_values_of_another_param_read_it`)
  (`tests/test_canvas.py::TestMountedInAHost`, `::TestSetSourceInAHost`, `::TestTheHostHearsAndFollows`,
  `frontend/src/__tests__/{host,link,pickers,slots}.test.ts`) arch: "The page in a host's panel".
- **`?only=settings`** (a host's settings sheet, `link.onlyFromSearch`) renders the settings form and nothing else —
  no bar, canvas, Nodes sidebar, tabs or *all parameters* box (`SettingsForm fixed`) — and SAVES each change at once
  (`App.commitParam`; user pick 2026-10-05), the settings file ALONE (`Document.save_settings`): a change of the graph
  itself held in another view stays held (user pick 2026-10-05). The change and its save are ONE request (`POST
  …/param {save: "settings"}`, `Studio.set_param`), and a refused save UNDOES the change before the answer, so nothing
  of it stays held for a stop to keep — never a second request for the save (measured before 2026-11-21: a save
  refused as changed on disk left the change held). Dialogs and toasts stay. (`tests/test_canvas.py::TestTheSettingsOnlyPage`,
  `tests/test_graph_settings.py::TestASettingSavedAtOnce`, `frontend/src/__tests__/{api,link,settings}.test.ts`)
- Dialogs take the keyboard and give it back (`Modal`).

### Testing the page

- `tests/test_canvas.py` drives the BUILT page (`streamstudio/canvas`) and SKIPS only without it or headless
  chromium. After a page-source change, rebuild (`cd frontend && npm run build`) before claiming the change works, and
  report the passed line, not the skip.
- **Zero console errors is a gate.** The one allowed line is Chrome's `400` in a test that provokes a refusal
  (`REFUSED_400`); a new console error is a failing test, never a new allowed line.
- Tests wait on state, never on time (`data-saves`, `data-answers`, `wait_for_function`). A test that reads the
  catalogue waits on `data-palette-ready` after the gesture that shows it.

## The CLI

- **The standalone editor is served by portail** (`cli.SPEC`, `workspace="folder"`): serving, `stop` / `restart` /
  `list`, `--background`, the port probe, the pids of a stop and the signal handling are portail's — `cli.py` defines
  none of them again and imports neither `psutil`, `socket` nor `signal`. A host mounting the editor gets no shell
  route. (`tests/test_built_on_portail.py`) arch: "The standalone editor is served by portail".
- Four commands — `open` (the default), `stop`, `restart`, `list` — and one default port, `EDITOR_PORT` 8190. `open`
  and `restart` are the editor's own (they carry `--templates-dir`, which rides `Folder.options` into a background
  start and a restart); `list` is registered by portail; `stop` wraps portail's to say what was kept. There is no
  `--editor` and no second editor (deleted 2026-10-14): do not add a launcher, a converter command or a second
  server to this CLI. Folders are resolved to absolute paths once; `restart` checks the folder before it stops
  anything. `open` also takes a graph's FILE (an existing `*.yaml`): its folder is served — the workspace stays a
  folder, portail is handed nothing else — and one line names the page opened on that graph (`?graph=<stem>`), printed
  by `cli.create_app` for a server this process runs, else by `open_` from the running server's port
  (`cli._NAMED_GRAPH`). The browser opens on that graph (user request 2026-11-25): the `Folder` carries portail's
  optional `page` (`?graph=<stem>`) and `open`'s `--browser`, left out, is `always` for a file and `never` for a
  folder — decided in the body, the signature's default is blank; an explicit value wins. Never a wait-and-open
  thread of the editor's own.
  (`tests/test_cli_editor.py::TestServingTheCanvas::test_a_graph_file_serves_its_folder_and_names_the_graphs_address`)
  No help text names the removed editor or the workspace. A start over a FOLDER opens no browser unless asked,
  and `restart` none (`--browser never`). (`tests/test_cli_editor.py::TestTheCommands`, `::TestStopAndRestart`,
  `::TestWhatTheCliSaysAboutItself`)
- **`stop`/`restart` find a server by what it ANSWERS** (`/api/meta` names `streamstudio`), by its port or its
  folder; a listener that does not answer as the editor is refused and never signalled.
  (`tests/test_cli_restart.py`, real listeners)
- `/api/workspace` stays the EDITOR's route (folder, session, recovery, host): portail's shell is mounted after the
  editor's routes and leaves it. Its answer's `shell` says whether the shell is served, which is what the page's ⏻ / ↻ wait for.
- The unsaved work is kept by `Hooks.leaving` (`cli._keep_unsaved_work`); the start's line about kept work is printed
  by `cli.create_app`, and after a `--background` start it is asked of the new server.
- The CLI is a liquifai app (`streamstudio.cli:app`, `strict_flags=True` — every command takes plain values, so a
  flag that reaches nothing is an error, refused before anything runs or stops). Do not restore argparse spellings:
  `-c`/`-s`/`-d`/`-h` are liquifai's, `-p` is `--port`. Command bodies coerce the string values themselves, and a
  default that depends on the home directory is computed in the body (`app.default_templates_dir()`), never in the
  signature. (`tests/test_cli_editor.py::TestTheCommands::test_an_option_no_command_has_is_refused_before_anything_is_served`)
- `python -m streamstudio.cli` does not start from the workspace root (the `liquifai/` folder shadows the package);
  root `TASKS.md`.

## Packaging and discovery

- **Never hand-define an op, a source or a visualizer here.** A missing one goes to recordstream or the domain package
  that owns it; the editor shows what the installed packages declare.
- Discovery reads INSTALLED entry-point metadata: after changing a `confluid.configurables` (or `streamstudio.*`)
  entry point, reinstall that editable (`uv pip install -e ./<pkg> --no-deps`, or `aisland setup`) — never
  `--reinstall`/`--force-reinstall`.
- A module-scope `import X` (outside `try:`, `TYPE_CHECKING` or a function) means `X` is a declared dependency; a
  guarded import stays undeclared. (`tests/test_packaging.py::test_module_scope_imports_are_declared_dependencies`)
- No requirement, extras included, carries a URL — PyPI refuses it.
  (`tests/test_packaging.py::test_no_requirement_is_a_direct_url`)
- Each release raises every workspace floor to the newest release and runs the suite there, and a dependent's next
  release raises its `streamstudio>=` the same way (user choice 2026-11-26).
- **No package that depends on streamstudio is one of its dependencies** — not even in an extra, not through another
  package (user ruling 2026-10-08: a domain depends on the editor, never the reverse). The walk reads INSTALLED
  metadata: reinstall a stale editable before trusting a pass. (`tests/test_dependencies.py`)
- Every file of the built page `canvas/` (never a `.map`) and `py.typed` are in `package-data`; `MANIFEST.in` ships the
  CHANGELOG. (`tests/test_packaging.py::test_every_file_of_the_built_page_is_shipped_and_no_source_map`,
  `::test_the_wheel_built_from_a_checkout_serves_the_page`, `::test_the_declared_package_data_files_exist`,
  `::test_the_changelog_is_shipped_in_the_sdist`)
- The package speaks its own name only. (`tests/test_packaging.py::test_no_superseded_project_name_in_shipped_code`)
- **One editor, no torch** (user decision 2026-10-14): no ComfyUI module, `web/` folder, custom-node entry point, or
  torch/numpy dependency comes back; `import streamstudio.app` imports no torch.
  (`tests/test_packaging.py::test_the_package_carries_one_editor_and_no_torch`, `tests/test_lazy_package.py`)
- **The user documentation — README (the PyPI page), CHANGELOG (in the sdist), the topic pages `docs/{editor,settings,
  hosting,api,development}.md` — and the package description name neither the private workspace nor its setup tool,
  nor a project that depends on this one, nor the removed editor** (user instructions 2026-10-14).
  (`tests/test_packaging.py::test_the_published_text_names_no_workspace_no_dependent_and_no_removed_editor`)
- **The README is the short PyPI page; the depth is in the topic pages** (user correction 2026-10-15: the 1,700-line
  README put installation at line 1,627): pitch, installation, a quick start that runs, what it does, the editor at a
  glance, mounting, plugins, the command line, the documentation index, development. A new feature adds its full
  description to its topic page and at most a line to the README. User docs carry no dated measurement, no test
  reference (but `docs/development.md`), no history ("before, …"): the rationale and the numbers go to
  `docs/architecture.md`. Every example in them runs as written (`docs/hosting.md`'s smallest host was run 2026-10-15).
