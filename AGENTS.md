# StreamStudio Mandates

Rules only. The reasons, measurements and examples are the records of [`docs/architecture.md`](docs/architecture.md)
(cited as *arch: "the record's first words"*); the rewrite's scope and its decisions are
[`docs/rewrite.md`](docs/rewrite.md) (§N); usage is the [README](README.md) and the topic pages; open work is
[`TASKS.md`](TASKS.md). Workspace rules are not repeated here.

## What it is

A graph editor for recordstream pipelines written as confluid YAML: package `streamstudio`, version `0.1.0a2`, on
PyPI, the repository public. Entry points: the command `streamstudio <folder | graph.yaml>` (port 8190;
`streamstudio.cli:main`, liquifai app `streamstudio.cli:app`, portail spec `streamstudio.cli:SPEC`) and, for a host
app, `streamstudio.app` (`mount_editor`, `editor_blueprint`, `page_blueprint`). Depends on recordstream, confluid
(`[pydantic]`), portail, liquifai, loggair, flask, pyyaml and `datasets`.

## Structure

| where | what |
| --- | --- |
| `streamstudio/document.py` | `Document`, a subclass of `recordstream.flow.document.Graph` (the YAML text, the derived `Model`, every edit as a text patch — recordstream's): it adds the undo history, the saved baseline and Save, changed-on-disk, the shipped graph, the moved folder and the layout file, through the hooks `Graph` calls after an accepted edit (`_accepted`, `_renamed`, `_members_shifted`, `_members_reordered`). A rule of the model or of an edit is changed in recordstream, with its test there |
| `streamstudio/app.py` | `Studio` (the graph list, open documents, runs, jobs, recovery), the `/api` routes, `EditorHost`, the host's calls, `page_blueprint` |
| `streamstudio/palette.py` | a class's node spec: kind, sockets, settings schema, pickers |
| `streamstudio/catalogue.py` | the helper process that lists every installed class (`python -P -m streamstudio.catalogue`) |
| `streamstudio/layout.py` | the sidecar `<graph>.layout.yaml` (positions, groups, directions, sides) and the first layout |
| `streamstudio/views.py` | a traced entry drawn by an installed drawing view: which views draw each entry, the drawing (recordstream's PNG), its axes and layers |
| `streamstudio/plots.py` | a traced entry plotted by a plot graph its item type declares (`views_of(...).plots`): which plots each entry has, the plot run over it (`payload_json`), portail's drawer served |
| `streamstudio/resolved.py` | a node as confluid delivers it: the node tab's text |
| `streamstudio/vscode.py` | a file of the graph opened in VS Code on the editor's machine |
| `streamstudio/lookups.py` | plugin lists (`streamstudio.plugins` entry points) |
| `streamstudio/page.py` | the page's fingerprint and its build at a server's start (standard library only) |
| `streamstudio/cli.py` | the commands, on portail |
| `streamstudio/__init__.py` | `__version__` and the HuggingFace lookups the pickers call |
| `streamstudio/canvas/` | the BUILT page, committed, with its record `.built-from` |
| `frontend/` | the page's source (vite, React Flow, TypeScript): `src/App.tsx`, `src/canvas/`, `src/panels/`, `src/dialogs/`, `src/menu/`, one pure module per concern (`pickers.ts`, `wires.ts`, `host.ts` …), `src/__tests__/` |
| `tests/` | `test_<topic>.py`; `test_canvas.py` drives the built page in headless chromium |
| `examples/01_edit_a_graph.py` | an edit through the routes, run by CI |

The YAML text patcher, a graph's settings file and the short-class-name lookup are recordstream's
(`recordstream.flow.yamltext`, `recordstream.flow.settings`, `recordstream.flow.classes`).

Docs: `docs/editor.md` (every gesture), `docs/settings.md` (the `app:` fields, the settings file, pickers, plugin
lists), `docs/hosting.md` (mounting, the host's methods, the page's messages), `docs/api.md` (the model, node names,
every route), `docs/development.md` (building the page, the tests), `docs/architecture.md`, `docs/rewrite.md`.

## Architecture decisions

Each is a record of `docs/architecture.md`; its heading starts with the words quoted here.

- **The document:** "The graph document is the truth" · "A subgraph is one node outside" · "An op-list member is
  named by its place" · "A reference to a top-level plain value is that value" · "A value node that IS a number
  offers a number" · "A short class name is looked up one entry point at a time".
- **Saving and reuse:** "Changes stay in the editor until Save" · "Unsaved work is kept in a hidden file" · "Reuse
  is a copy, a template or an include" · "Copy and paste carry the document's TEXT" · "The file browser's shortcut
  buttons and New folder are the server's".
- **Wires and cards:** "A drawn wire is saved in the document's own spelling" · "What a host hands a rooted graph
  is one HOST card" · "A class that is not an op is a card of its own".
- **Settings:** "A graph's settings live in a file of their own" · "A settings file the editor holds nothing
  unsaved of follows the disk" · "A field another parameter does not ask for is grayed" · "A plugin supplies the
  list beside a field" · "A container of plain values has a field".
- **In a host:** "A host mounts the editor through a name and four methods" · "The page in a host's panel" · "One editor
  request at a time".
- **The page:** "The canvas is a React Flow page over the document routes" · "The canvas page is a build artifact
  beside the package" · "The canvas page builds itself at a server's start" · "The built page is committed inside
  the package" · "Undo is two histories" · "A group lives in the layout sidecar only" · "A card's sockets follow
  the drawing" · "A sidebar's width is the person's" · "The catalogue is built by a helper process".
- **Runs:** "A full run is one of portail's jobs" · "A traced entry's picture is recordstream's" · "A traced entry a
  view draws is drawn by recordstream, in a popup".
- **Scopes and opened configs:** "A top-level mapping of plain values is one card" · "A step that runs a config
  opens it, and the bar holds the scope" · "The canvas shows the graph under the ticked scope" · "A config a step
  opened is drawn with the step's settings" · "The strip takes a row of its own".
- **Boxes, sides and cards:** "A sequence is a box of runnables chained in list order" · "A stream is a box from
  source to sink" · "A box runs left to right or top to bottom" · "A node's connectors can be put on any side" · "The record is a card's top row" ·
  "What a top-level key hands a parameter by its name is drawn" · "An empty `steps` list is a sequence with no
  member" · "Several members dragged together move as one group" · "Delete removes a card" · "VS Code shows the
  files, the editor reads them back".
- **Command line and docs:** "The standalone editor is served by portail" · "The CLI serves one editor and refuses
  an option that reaches nothing" · "The user documentation is a short README and topic pages".

## Rules

### The document

- **The YAML document is the only truth; the canvas is a drawing of it** (§0). Never re-dump a document: `Document`
  derives its model from `confluid.load(path, until="document", texts=…)`, and every edit is a TEXT patch at the
  marker's location through recordstream's `flow.yamltext.YamlText`. An edit that stops the document loading, or
  adds a problem to `check()`, is refused with the located message and changes nothing. (`tests/test_document.py`)
- **`check()` also builds:** a document that derives but does not build is ONE located problem, and a load problem
  is located where the error is (`document._load_problem`), never by a pattern on the message.
  (`recordstream/tests/test_flow_document_document.py::TestProblems`, `::TestAFolderWithASpaceKeepsTheLine`, `::TestAMissingIncludedFile`)
- **Node names are one scheme, `recordstream.flow.Tracer`'s:** a step by its key, a list member `stream.ops[1]`, a
  nested marker by its path, `contract`, `<host>`, inside a subgraph `prep/grey`. The sidecar, the routes, the
  engine and the tools use it; no ids go into the YAML. A rename re-keys the sidecar (positions, groups and sides) in the same operation, and its
  undo/redo re-keys the CURRENT positions back. (`tests/test_document.py::TestHistory`)
- **Sockets, help, choices and bounds come from the declarations, never from the editor:** `algorithm_spec`, an
  op's `consumes`/`produces`/`flags`/`reports`, `confluid.input_specs`/`output_specs`/`to_pydantic`,
  `GraphContract`, the `recordstream.items` registry; help from the docstring's `Args:`, choices from a `Literal`,
  bounds from an `Interval` mark. (`tests/test_palette.py`)
- **The class-vocabulary slot is `classes`** (§6): a typed list, or a wired producer that declares its class names;
  the contract refuses a slot named after a parameter of any class the graph uses. (recordstream's
  `tests/test_graph_contract.py`; `recordstream/tests/test_flow_document_document.py::TestDerive`)
- **A contract's `takes` and `gives` are two cards the server describes** (`Node.side`, `Socket.section`, `Node.rows`);
  the page works out no section and keeps no value: a row sets the step's own parameter, a blank node a value at the top
  of the graph. (`tests/test_contract_cards.py`, `tests/test_canvas.py::TestTheCardsOfAContract`,
  `frontend/src/__tests__/contract.test.ts`) arch: "A contract's `takes` and `gives` are two cards".
- **A value node's `object` output carries the scalar its class IS** (`bool`, `int`, `float`, `str`, in that
  order), else `object`; the output keeps the name `object`. One rule in two tables, `palette._built_socket` and
  `document._socket_of_built`: change both. (`tests/test_number_wires.py`)
- **A `!ref:` to a top-level PLAIN value is that value:** the parameter is a field carrying `Param.ref`, never a
  socket, a wire or a card; `set_param` of it is refused naming the key, because the key may feed several
  parameters. A root's and a subgraph marker's parameters are not read this way. **Other places a plain value is a
  value, never a problem** (measured on four shipped graphs `recordstream run` accepts): a reference
  inside a list or a map (`sets: [!ref:folder]`, `train_config: {lr: !ref:learning_rate}` —
  `_Builder.read_as_value`: no wire, the parameter as before) and a top-level key that is itself a `!ref:` to a plain
  value (`label_names: !ref:standards_names`, `_Builder.chain_values`); a slot a class declares for a card still says
  `a card is wired here`. A key that is not there stays a located problem. (`tests/test_value_references.py`, `tests/test_canvas.py::TestAValueReadFromATopLevelKey`)
- **A short class name resolves one entry point at a time** (`document._resolve` is recordstream's
  `flow.classes.resolve_target`). Never call `load_configurables()` from a document path, and never
  `palette(scan=True)` in the server: only the catalogue's helper process imports everything. (recordstream's
  `tests/test_short_name_lookup.py`)

### Save, New, recovery

- **Explicit Save:** every editing route changes the in-memory `Document`; only `POST …/save` writes. Save refuses,
  writing nothing, when a file changed on disk since the editor read it (`CHANGED_ON_DISK`;
  `CHANGED_ON_DISK_INCLUDED` offers Revert only). (`tests/test_app_save.py`)
- **A load writes nothing:** it hands confluid the graph's path and every held text (`texts=`); the editor never
  parses the graph itself or rewrites an include for confluid. A helper that reads an include of the graph's own
  text starts from `Document._folder`, never `self.path.parent`. Every save, disk read and load runs under
  `document._DISK_LOCK`. (`tests/test_app_save.py::TestAHeldTextNeverTouchesTheDisk`,
  `tests/test_document.py::TestEveryLoadHandsConfluidTheGraphsPath`, `::TestAGraphFileThatIsASymbolicLink`)
- **What is held stays consistent:** a read-only operation (Copy, Save as template) never holds an included file;
  when an edit first holds one, every older history entry gets the text it was read as; `PUT …/positions` MERGES
  over what the editor holds.
- **A Save writes all of its YAML files or none** (`Document._refuse_unwritable`), the graph's own file LAST; a
  file it cannot read is refused (`CANNOT_READ`); an `OSError` a route meets is a `400 {error}` naming the file.
  The sidecar is not in the check (`TASKS.md`). (`tests/test_app_save.py::TestASaveTheDiskRefusesWritesNothing`)
- **The trace runs the in-memory document, never `confluid.load(path)`;** of several streams with a source it runs
  the one no other node reads as its `source` (`app._fed_stream`), and several ends are refused by name.
  (`tests/test_trace_stream.py`, `tests/test_app.py::TestTrace`)
- **Three gestures write without Save:** File ▸ New…, Save as template… and the file browser's New folder
  (`Studio.new_folder`). The browser's shortcut buttons are the server's (`Studio.places`, `PLACE_VARIABLES`); the
  page keeps no list of its own. (`tests/test_app_files.py::TestPlaces`, `::TestNewFolder`)
- **No graph exists only in the editor:** New… writes its starter at once through `Document.create` (never over an
  existing file), and every refusal comes before anything is written. No graph held only in memory, no first-write
  case in Save, no "clear workspace" command; the page keeps no copy of the file-name rule.
  (`tests/test_app_files.py::TestNew`, `tests/test_canvas.py::TestNewAndOpen`)
- **The recovery file** (`app.RECOVERY_FILE` in the started folder) is written only as the process stops and only
  when something is unsaved; it is merged into, never overwritten; an unreadable one is moved aside, never deleted;
  only an answer (restore or discard) removes it. No graph opens before the question is answered; a tab of an
  earlier editor is refused `409` before anything changes; `GET /api/workspace` never raises. `stop` asks every
  running editor first (at most `cli.ASK_TIMEOUT`) and never claims work was kept without reading the file back.
  There is no periodic autosave. (`tests/test_recovery.py`, `tests/test_recovery_process.py`,
  `tests/test_cli_editor.py::TestWhatStopSays`)
- **Every file name the editor writes into a served folder matches `.streamstudio-workspace*.json`,** the one line
  a project holding editor graphs ignores.
  (`tests/test_recovery.py::TestWhatAStopKeeps::test_the_file_names_are_the_ones_git_ignores`)

### Subgraphs, reuse, op lists

- **A `Subgraph` marker is one node of kind `subgraph` whose only parameter is `result`; `steps` is never a form
  field.** The deriver BUILDS the marker so the chain check stays on. A step name is scoped to its own steps mapping
  (a rename never follows `from:`/`bind:` into one); `/` is reserved in step names; a name the editor gives a new
  step matches `document._STEP_NAME` and is never `include`. An edit inside an included subgraph edits that file.
  Every refusal starts with its `file:line:col`, one message per defect. The palette, the sidebar and Add Node ▸
  leave the class out (`sidebar.SUBGRAPH_CLASS`). (`tests/test_subgraph_model.py`, `tests/test_subgraph_edits.py`,
  `tests/test_app_subgraph.py`; §6b)
- **Reuse is copy, template or include, nothing else.** Copy and paste carry the document's TEXT; a copied included
  subgraph pastes inline; the editor never writes a YAML anchor or a `!ref:` for reuse.
  (`tests/test_app_clipboard.py`, `tests/test_app_templates.py`,
  `tests/test_subgraph_model.py::TestUsingOneStepsFileTwice`)
- **Op lists** (`document.OP_LISTS`, derived from `_NAMED_SLOTS`, never typed): members are added and removed only
  through `POST …/steps` / `…/steps/remove`, in the list's own style; a comment on its own line directly above a
  member belongs to it. Every add, remove, undo and redo re-keys the LATER members' positions and groups, and
  undo/redo answer `shifts`: a new per-name map on the page follows `shifts`. (`tests/test_op_lists.py`,
  `tests/test_canvas.py::TestOpListsAreEditable`, `::TestAnUndoInsideASubgraphMember`)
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

### Wires and cards

- **A drawn wire is saved by the SERVER, in the document's own spelling, or refused in one plain line**
  (`Document.add_wire`, the `document.WIRE_*` lines). The page sends the two ends and draws the answer; it never
  draws an edge of its own or chooses a spelling. A `!ref:` names a TOP-LEVEL key only, so a producer inside a slot
  is moved out to `_moved_key`: its class name in snake case, never a name that is a top-level key, a node or a
  constructor parameter of ANY card (confluid hands a top-level key to every same-named parameter). Every wire edit
  re-derives and must draw exactly the wire asked for (`_drawn`). (`tests/test_wires.py`,
  `tests/test_app.py::TestWires`, `tests/test_canvas.py::TestDrawingWires`, `::TestWiringTheSourceGraph`)
- **A rooted graph's `inputs` are the HOST card's, never the root's:** one `<host>` card (kind `host`) with an
  output per declared input, and a root with no outputs; a root without `inputs` draws no card. The card is never a
  document node (`HOST_NOT_A_NODE`), a wire from it is not saved (`WIRE_NOT_YET`), and a `host` wire into the one
  card of the delivered stream's source chain that takes the input is derived, never saved, its removal refused
  (`WIRE_FROM_THE_HOST`). A root's `optional` slots are inputs without the required mark; its
  `optional_records` entries are record-entry inputs without the mark, between the two (`OPTIONAL_RECORD_ENTRY`).
  (`tests/test_optional_records.py`, `recordstream/tests/test_flow_document_wires.py::TestTheFilesGraph`, `tests/test_wires.py::TestTheHostWire`, `recordstream/tests/test_flow_document_wires.py::TestAnOptionalSlot`,
  `tests/test_canvas.py::TestTheFilesGraphsHostCard`)
- **A class that is not an op is a CARD of its own:** `Document.add_node` writes `<key>: !class:<path> {…}` as ONE
  edit, the key by the move-out rule (`_free_key`), above the root, and saves a dropped wire in the SAME edit or
  adds nothing. **A wire dragged out of a RUNNABLE's single slot writes the card INSIDE the runnable**
  (`_runnable_slot`, `_add_in_slot`: a one-line holder opened first, the slot's old value replaced, `verify` refuses
  a card that does not fit) — the one exception to a card of its own. The kind is recordstream's `class_kind` (not in `_STEP_KINDS`), the one rule the catalogue lists a class by too (`palette.kind_of`); the page sends
  every add to `POST …/steps` and only places the card (`cards.addPlan`). The host card and the root are never an
  anchor; a flow graph and a subgraph's inside refuse a card (`CARD_IN_A_FLOW`, `CARD_INSIDE_A_SUBGRAPH`).
  (`tests/test_add_node.py`, `tests/test_app.py::TestAddingACard`, `tests/test_canvas.py::TestACardOfItsOwn`)
- **Delete removes a CARD** (`Document._remove_card`, via `remove_step` for whatever `_is_card` names: a top-level key
  or a card in a slot of the main level): its lines and every `!ref:` reading it WHOLE (pair or list item) in one
  edit, the inputs it fed left open (`allow`). Refused unwritten: the root, another file's card, a card read inside a
  text (`${ref:…}`) or by `_ref_:`. (`tests/test_removing_a_card.py`) arch: "Delete removes a card, and a runnable's
  slot takes the card picked for it".

### The app and its routes

- **No logic in the routes:** each `/api` route parses its request and calls ONE `Studio` method, so agent tools
  (the rewrite's phase 5, root `TASKS.md`) cannot drift from the page. All state lives on
  `app.extensions["streamstudio"]` (`studio_of(app)`), never at module level; the two exceptions,
  `catalogue.CATALOGUE` and `lookups._FOUND`, describe the installed packages.
- **No route answers through Flask's `jsonify`:** the editor's own (`app.jsonify`) keeps every mapping's order.
  (`tests/test_host.py::TestTheMount::test_a_map_set_through_the_mounted_editor_keeps_the_order_it_was_sent_in`)
- **The graph list** leaves out hidden files, `*.layout.yaml`, `*.steps.yaml` and `*.settings.yaml` (Open refuses
  a settings file); a file is read before it enters the registry. `POST …/slot` replaces one slot's value as one
  edit; a list slot or a typed parameter is refused. (`tests/test_app_files.py`, `tests/test_app_slot.py`,
  `tests/test_graph_settings.py::TestTheSettingsFile`)
- **Pickers are derived in `palette.picker_of`:** the stamp `__streamstudio_widget_params__`
  (`palette._WIDGET_STAMP`) first, then the HuggingFace names, then file and folder names; never a class-name gate.
  The HuggingFace lookups are called through the package at call time, so a test patches them there.
  (`tests/test_pickers.py`)
- **A plugin's list never fails a request** (`lookups.answer`): no plugin, a raise and a list slower than
  `TIMEOUT_S` each answer `[]` with the reason; a plugin that fails to import is a `warning`. The page keeps an
  answer for its life and asks again only on "↻ ask again" (`pickers.ASK_AGAIN`), never on hover or on a panel's
  open. (`tests/test_plugin_lookups.py`, `tests/test_canvas.py::TestAPluginsListIsAskedAgainOnTheWord`)
- **One request at a time:** every editor request holds `Studio.lock` from `_take_turn` (the blueprint's FIRST
  `before_request`) to `_end_turn`; `stash()` takes it. A route that waits on something OUTSIDE the editor and
  reads none of its graphs is in `app.TURN_FREE`; a run takes the lock only to read the document and to keep the
  run. A new route that reads the graph list or a document never joins `TURN_FREE`; `page_blueprint` never takes
  the lock. (`tests/test_studio_threads.py`)
- **VS Code is started on the editor's machine, never named by the page** (user request): `POST …/vscode
  {node}` → `Studio.open_in_vscode` → `vscode.open_file` (`code --goto`, else a macOS installation's command line) on
  a file of the graph only — the node's `loc`, else the graph's own. It changes nothing; a body without `node` starts
  nothing (what another site can post unasked). The page asks before opening unsaved work (`vscode.saveFirstQuestion`)
  and reads the graph again when it gets the focus back (`App.followDisk`): drawn when it differs, and under unsaved
  work only SAID (`disk_changed`), never taken. `Document.changed_on_disk` covers every file the drawing read — an
  included file the editor does not hold (`_note_spanned`) and a shipped graph's own: measured before, a saved
  include was never read again. No test starts VS Code. (`tests/test_vscode.py`, `tests/test_canvas.py::TestOpenInVsCode`,
  `frontend/src/__tests__/vscode.test.ts`) arch: "VS Code shows the files, the editor reads them back".

### A graph's settings file

The file's own rules — the key spellings, the refusals, `load_graph` — are `recordstream.flow.settings` and pinned
there. The editor's part (`tests/test_graph_settings.py`):

- **The editor's node list is recordstream's:** the drawn model's nodes and `recordstream.flow.settings.setting_nodes`
  share one rule set and recordstream pins them equal (its `tests/test_flow_settings.py`); a change to how a node
  is named or to which parameters are fields is made there.
- **A setting (a field the `app:` block names) never goes into the graph:** `Document.set_param` writes it into
  the settings file; every other parameter is a graph edit. The model shows each setting on its node
  (`document._apply_settings`); the text tab shows the graph.
- **The graph NAMES its settings file in its own last line, `include: <graph>.settings.yaml` (user decision
  2026-12-10):** the first setting adds the line, a settings Save writes it into the graph's saved text alone, Save As
  points it at the new file. Nothing finds a settings file beside a graph by its name. The one exception is a
  SHIPPED graph: its settings are the host's copy beside where its own file would go, laid over it explicitly
  (`include: [<graph>, <settings>]`, held, loaded with `texts=`), and never added to the shipped text; the copy a Save
  writes names them. A line that is none of the graph's settings is refused at its `file:line:col`, never warned
  about and ignored.
- **`app: {graph: settings-only}` refuses every change but a setting:** `@_structural` on each structural
  `Document` method refuses FIRST (a new structural method gets it), and `_commit` / `replace_text` refuse any
  other change of the graph (`_refuse_locked`).
- **The settings form:** `requires` (`document.GATE_PARAM`) is never a field but stays in the model; a problem of
  the `app:` block is never added to `Document.check()`, a problem of the settings file is. (`tests/test_app_form.py`)
- **The settings file follows the disk** while the editor holds nothing unsaved of it (`Document.follow_settings`);
  an unsaved settings edit is never replaced. (`tests/test_graph_settings.py::TestTheSettingsFollowTheDisk`)
- **A change saved at once is one request** (`POST …/param {save: "settings"}`, `Studio.set_param`): a refused
  save UNDOES the change before the answer, never a second request for the save. `?only=settings` saves the
  settings file ALONE (`Document.save_settings`). (`tests/test_graph_settings.py::TestASettingSavedAtOnce`,
  `tests/test_canvas.py::TestTheSettingsOnlyPage`)
- **`Document.reset_settings()` is one edit;** a Save of a settings text holding nothing writes the file EMPTY while
  the graph names it (a file it names must be there). Save As takes the held settings along. Removing or renaming a node a setting names is refused.
  (`tests/test_graph_settings.py::TestResettingTheSettings`)

### Mounted in a host

- **`EditorHost` is a Protocol** (`name`, `folder()`, `record()`, `saved()`, `shipped()`), no base class;
  `editor_blueprint` takes exactly one of `graph_dir` and `host`. (`tests/test_host.py`)
- **`folder()` is asked at EACH request,** never cached. A moved folder rebases every held document WITH its
  unsaved texts and history (`Document.moved`, `document.follow_includes`); documents are never re-opened on a move.
- **`record()`** runs only a graph with no source of its own, through the texts the editor holds. Its `path` is the
  file the graph is read from — the shipped one while the folder holds none — never a file that is not there. Any host
  failure is a `400` in words naming the host, never an HTML 500. (`tests/test_host.py::TestTheHostsRecord`)
- **`saved()`** hears only document files actually written (never the sidecar), New… included; a host that raises
  does not undo the write. Every path handed to the host is spelled under `folder()` as the host spelled it
  (`Studio._spelled`). A document holding nothing unsaved is re-read when its file changed on disk; a dirty one never.
- **`shipped()`** graphs are listed while the folder holds no file of that name and opened with
  `Document.open_shipped`, their relative includes rebased. The shipped file is NEVER written.
  (`tests/test_graph_settings.py::TestAShippedGraph`, `::TestAShippedGraphThatIncludesAFileShippedBesideIt`)
- **A host's `read_only`** (an optional text attribute, not part of the Protocol's methods) makes every graph it serves
  READ-ONLY: `Graph.read_only` refuses every edit, `Studio.save` / `save_as` refuse in those words, the graph answer
  carries `read_only` and the page draws it as a strip. A level read from a pipeline file (`model.read_only`, a
  `PipelineFile` step's inside) is drawn with the same strip; recordstream refuses its edits.
  (`tests/test_host.py::TestReadOnly`)
- **A host calls `streamstudio.app` and nothing lower:** `mount_editor`, `editor_link`, `keep_unsaved_edits`,
  `Studio.forget`, and `Studio.set_settings` / `reset_settings` for a gesture that changes settings, never its own
  `set_param` loop plus `save`, never `Studio._documents`. A host's own read-change-save holds `Studio.lock`.
  (`tests/test_host.py::TestMountEditor`, `::TestEditorLink`, `::TestKeepUnsavedEdits`, `::TestForget`,
  `tests/test_graph_settings.py::TestAHostSetsSeveralSettings`)
- **Importing `streamstudio.app` never changes the host's environment and imports no torch.**
  (`tests/test_logflow_colorize_default.py`, `tests/test_lazy_package.py`)
- **In a host's panel the page decides nothing the server decides.** `?embed=1` removes chrome, never a function.
  The messages (`state` with `asking`, `saved`, `unavailable`, `committed`; the commands `open`, `commit`,
  `values`, `hints`, `choices`, `style`) are a contract with the hosts: change them only together. A host switches
  graphs with `open`, never by the iframe's `src`; a gesture belongs to the graph it began on; an unknown `?graph=`
  opens nothing; `committed` is never posted before the writes land; `values` writes nothing, and a field it turns
  off is grayed, never hidden or refused; `choices` writes nothing, a pick is the value typed, and the field keeps
  its free text and its picker. (`tests/test_canvas.py::TestMountedInAHost`, `::TestTheHostHearsAndFollows`,
  `::TestTheSettingsOnlyPage`, `::TestSetSourceInAHost`, `frontend/src/__tests__/host.test.ts`)

### The canvas page

- **The page keeps no document of its own.** ONE node component (`src/canvas/GenericNode.tsx`) renders every class
  from the model and `GET …/form`: no per-class component, no widget table, no serializer, no page-side text
  history. The meet rule is the server's (`GET /api/types` = `document.supertypes()`). (`tests/test_app.py::TestTypes`)
- **A page-source change commits its rebuilt `streamstudio/canvas` in the same commit.** The guard
  (`tests/test_committed_page.py`) is never loosened; the record and the bundles are never edited by hand; a merge
  conflict in the folder is resolved by building again. ONE fingerprint (`page.fingerprint`), over files a clone
  carries (never a `*.local` file); no source map is built, committed or shipped.
- **A server's start runs `npm run build:page`, never `build`:** a start needs Node and nothing else. The page is
  built at a START (`page.ensure_page_built()`), by the CLI and by a host before it announces its server, never
  from `create_app`, `editor_blueprint` or `page_blueprint`; npm, Node and the disk never stop a start.
  (`tests/test_page_build.py`)
- **The catalogue is built by a helper process, never in the server,** and asked for on first need: the page's
  mount effect never calls `getPalette`. Its list carries no settings (`palette.listed`); a class's settings are
  asked when it is selected (`api.settingsOf`). A list entry and the full spec agree on kind, sockets and problem
  (`palette._check_settings`). (`tests/test_catalogue.py`,
  `tests/test_canvas.py::TestTheCatalogueIsAskedForOnFirstNeed`)
- **Undo is two histories:** a document edit is undone by `POST …/undo`, and the page never restores text of its
  own; a move, arrange or group is page state and never enters the document's history.
  (`tests/test_canvas.py::TestUndoRedo`)
- **Groups live in the sidecar's `groups:` block only,** stored as the page spelled them; the server reads inside
  one only to follow a rename. (`tests/test_layout.py::TestGroups`)
- **A box's direction lives in the sidecar's `directions:` block** (user request): `{holder:
  top-to-bottom}` for a sequence's or a stream's box; left to right is no entry. Which cards a box places never depends
  on it; the page draws a turned box (`sequences.placeDown`, `boxFaces`) and the server's first layout stacks its rows
  (`layout._rows_down`). Whatever re-keys positions re-keys the directions. A turn keeps the box's corner and moves
  what the box would newly cover — and what lies beyond it — out of its way in the SAME timeline entry
  (`clearance.clearTurned`, the entry's `moved`); under a scope it moves nothing. (`tests/test_box_directions.py`,
  `tests/test_canvas.py::TestBoxDirections`, `frontend/src/__tests__/{boxdirections,clearance}.test.ts`) arch: "A box
  runs left to right or top to bottom".
- **A node's connector sides live in the sidecar's `sides:` block** (user request): `{node: {inputs?,
  outputs?}}`, one of `layout.SIDES`; a node without an entry follows the drawing (`sides.drawnSides`). Whatever
  re-keys positions re-keys the sides (a rename, a list's member shifts and reorders, and their undo). A subgraph's
  `<in>` / `<out>` takes a side though no command acts on it: its menu offers the connectors it has, and a selected
  pill's move with the selection (`App`'s `wired` — never `selectedNow`, which leaves pills out).
  (`tests/test_connector_sides.py`, `tests/test_canvas.py::TestConnectorSides`, `frontend/src/__tests__/sides.test.ts`,
  `menus.test.ts`) arch: "A node's connectors can be put on any side".
- **The first layout:** `layout.card_height` stays an UPPER bound of the drawn card, `ROW_DY` the minimum pitch,
  `CARD_GAP` derived from the tallest shape that fits it. A change to a card's rows or CSS re-runs the calibration
  and updates the constants in the same change; no field on a card is taller than one row. `layout.py` imports no
  document code. (`tests/test_layout.py::TestCardHeight`, `::TestTallCards`, `tests/test_canvas.py::TestFirstLayout`)
- **A card's sockets follow the drawing** (`layout.runsDown`), read from the positions, never a stored direction.
  (`frontend/src/__tests__/layout.test.ts`)
- **A container field is decided from the parameter's SCHEMA in `pickers.ts`,** never from a class or a name; no
  container beyond the four of its record gets a field. (`frontend/src/__tests__/pickers.test.ts`,
  `tests/test_canvas.py::TestContainersOfPlainValues`)
- **Page state that is the person's stays out of the graph's files:** a sidebar's width is the browser's
  (`widths.ts`). (`tests/test_canvas.py::TestTheSidebarsAreSizable`)
- **ONE command table** (`frontend/src/commands.ts`) drives the menu bar, the right-click menus and the keys. A
  gesture reads the selection from React Flow AT the gesture (`App.selectedNow`): the selection listener arrives
  one effect late. Shift+click ADDS a card to the selection (§6c; `tests/test_canvas.py::TestShiftClickAdds`).
- **The page sends only what the person changed:** a rerun only the values that differ from the run's recorded
  params (`run.changedParams`), Set source… only values changed from the constructor's defaults. The palette's
  search matches every word of the query (`steps.searchMatches`; `frontend/src/__tests__/steps.test.ts`).
- **A toast's copy button sits OUTSIDE the `[data-toast]` box,** whose text is the message alone: the canvas tests
  read it. Dialogs take the keyboard and give it back (`Modal`).
- **The standalone page's ↻ and ⏻ are portail's shell** (`frontend/src/shell.ts`, `wantsServerButtons`), never
  buttons or routes of the editor's own. (`frontend/src/__tests__/shell.test.ts`, `tests/test_built_on_portail.py`)
- **The side panel collapses** (View ▸ Side panel, `P`): remembered the same way, hidden and never unmounted, and
  whatever shows the person a tab goes through `App.showTab`, which opens it; `?only=settings` is the panel and never
  collapses. (`tests/test_canvas.py::TestTheSidePanelCollapses`)

### Scopes and opened configs

- **The scope is the bar's; a step that runs a config opens it** (user request): ONE chooser in the bar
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
- **A ticked scope is DRAWN** (user request): `GET …/scoped` (`Document.under`) is the graph as confluid
  reads it under the scopes — the `document` stage's drawing, with every plain value the `settled` stage delivers
  differently laid on its card (`_deliver`: a top-level key a scope sets) — never a merge of the editor's own. The page
  draws that model in place of the graph's (`scopes.drawnGraph`) and keeps the graph's answer for every write. **An edit
  under a scope is the graph's own line or nothing:** a value the scope sets and a card it writes are read-only
  (`paramLock`), every gesture that adds, removes, renames or rewires is refused in words (`structureRefused` — a new
  such gesture calls it), and a move of a card only the scope draws is the page's alone. (`tests/test_scoped.py`,
  `tests/test_canvas.py::TestTheCanvasUnderAScope`, `frontend/src/__tests__/scopes.test.ts`) arch: "The canvas shows
  the graph under the ticked scope".
- **A step's settings are drawn too** (user request): `under(scopes, passed)` lays them as a run does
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

### Runs

- **A full run is a portail job over recordstream's hooks** (`Studio.plan`, `run_all`; the jobs' routes are portail's `mount_jobs`): it
  builds the `runnable:` from the SAVED texts, one job per graph. Never raise out of the progress callback, never
  kill a thread, never a subprocess or a second runner here; the plan's `delete …` lines are the sink's, never
  computed by the editor. (`tests/test_run_all.py`, `tests/test_canvas.py::TestTheFullRun`)
- **A traced entry's picture is recordstream's** (`Tracer.picture` through `Studio.picture`): the editor never
  renders one or imports numpy or Pillow for it. It is shown in the run tab, never on a card; inspecting a row
  never moves the selection. (`tests/test_run_picture.py`, `tests/test_canvas.py::TestThePicturesOfATracedNode`)
- **A traced entry a view draws is recordstream's drawing too** (`views.drawn` → recordstream's `views.drawn_png`
  over `Tracer.snapshot`): the views are those `views_for` offers, the catalogue's `view` classes imported by their path
  (`views.import_views`), never `load_configurables()`. Its popup is named by node, side and entry, never by a run: a
  new run, a step or a rerun redraws it, never closes it (`popups.drawnKey`); a view setting typed there is never
  written. (`tests/test_run_views.py`, `frontend/src/__tests__/popups.test.ts`)
- **A traced entry's plots are its item type's plot graphs** (`plots.plotted`, user decision 2026-12-08; read from
  recordstream's `views_of(record).plots` since 2026-12-11, no plugin names a plot): an item type declares them
  (`plots`); one is offered for an entry whose type declares it and runs its ONE Stream over the snapshot, the entry in the input's place — the editor plots nothing of its own. The
  page draws the answer with portail's `payloads.js` (`GET /api/plots/drawer.js`), never by the shapes of its arrays;
  each plot and each line are switched on the page alone. The drawing's own picture is its first layer (`picture`):
  switched off, recordstream draws its boxes and masks on black (`drawn_png(picture=False)`; a drawing with no box or mask on it is always drawn with its picture). Each box is drawn in its
  TYPE's colour (recordstream's `Raster.box_colours`), and each layer's `colours` are recordstream's `Raster.legend` —
  the editor keeps no palette — shown as a legend BESIDE the drawing, never among the layers' switches (`popups.legendOf`). (`tests/test_run_plots.py`,
  `frontend/src/__tests__/popups.test.ts`) arch: "A traced entry a view draws is drawn by recordstream, in a popup".

### The command line

- **The standalone editor is served by portail** (`cli.SPEC`, `workspace="folder"`): serving, `stop`, `restart`,
  `list`, `--background`, the port probe and the signal handling are portail's. `cli.py` defines none of them
  again and imports neither `psutil`, `socket` nor `signal`; a host mounting the editor gets no shell route.
  (`tests/test_built_on_portail.py`)
- **Four commands** — `open` (the default), `stop`, `restart`, `list` — and one default port, `cli.EDITOR_PORT`.
  No launcher, converter command or second server joins this CLI. Folders are resolved to absolute paths once;
  `restart` checks the folder before it stops anything. (`tests/test_cli_editor.py`)
- **`stop` and `restart` find a server by what it ANSWERS** (`/api/meta` names `streamstudio`); a listener that
  does not answer as the editor is refused and never signalled. (`tests/test_cli_restart.py`)
- **`/api/workspace` stays the EDITOR's route:** portail's shell is mounted after the editor's routes and leaves
  it; its answer's `shell` says whether the shell is served.
- **A liquifai app with `strict_flags=True`:** an option that reaches nothing is refused before anything runs or
  stops. No argparse spellings (`-c`/`-s`/`-d`/`-h` are liquifai's, `-p` is `--port`); a command body coerces its
  string values and computes a default that depends on the home directory (`app.default_templates_dir()`).
  (`tests/test_cli_editor.py::TestTheCommands`, `::TestWhatTheCliSaysAboutItself`)

### Packaging

- **Never hand-define an op, a source or a visualizer here:** a missing one goes to recordstream or the domain
  package that owns it; the editor shows what the installed packages declare.
- **The package imports no package that depends on it, and none is among its dependencies,** an extra or a
  transitive one included. (`tests/test_dependencies.py`)
- **A module-scope import is a declared dependency; no requirement carries a URL; every file of the built page
  (never a `.map`) and `py.typed` are in `package-data`; `MANIFEST.in` ships the CHANGELOG.**
  (`tests/test_packaging.py`)
- **One editor, no torch:** no second editor module, custom-node entry point, or torch/numpy dependency.
  (`tests/test_packaging.py::test_the_package_carries_one_editor_and_no_torch`)
- **The package and its docs speak its own name only:** no workspace name, no superseded project name, no
  dependent, no vendor. (`tests/test_packaging.py::test_no_superseded_project_name_in_shipped_code`,
  `::test_the_published_text_names_no_workspace_no_dependent_and_no_removed_editor`, `tests/test_no_private_names.py`)
- **The README is the short PyPI page:** a feature goes to its topic page, at most a line to the README.

## Standing user rulings

- The class-vocabulary slot is `classes` (§6, decision A); changes stay in the editor until Save; New… writes its file
  at once; reuse is copy, template or include; Shift+click adds to the selection; the built page is committed inside the
  package (decision B).
- A graph and its settings are two files, and a setting names its node; `?only=settings` saves each change at once, the
  settings file alone; a rooted graph's inputs are one HOST card; a class that is not an op is a card of its own.
- A domain package depends on the editor, never the reverse; the tests use synthetic documents only — a graph SHAPED
  like a domain's, never the domain's file, whose shipped graphs are pinned in its own suite.
- Any node whose result is a number meets a number setting; the README is the short PyPI page, the depth in the topic
  pages; a plugin's list is asked again only on "↻ ask again".
- One editor — the older one was deleted before the first release and does not come back; a parameter ONE node of the
  drawing has may be written bare in the settings file; the user documentation names neither the workspace nor a
  dependent.
- The file browser's shortcut list is fixed (`PLACE_VARIABLES`), with no override variable; a `!ref:` to a top-level
  plain value is a read-only field, not a card; a traced entry's picture is recordstream's; `open` on a graph's file
  opens the browser on that graph.
- The repository is public; each release raises every workspace floor to the newest release and runs the suite there,
  and a dependent's next release raises its `streamstudio>=` the same way; a sidebar's width is the person's; a full run
  is a job of the editor.
- A periodic autosave, and saving the wires still refused (a Stream's record wires, a flow's), are the user's call.

## Working on it

- **Never run `streamstudio stop` / `restart` without naming a port or a folder:** a bare one stops the person's
  own editor. The suite never reaches, starts or stops one of the operator's (`tests/conftest.py::_no_live_server`,
  `::home`): a test that starts a real editor gives it a free port and a `HOME` of its own and stops only the pid
  it started; recovery tests use temporary folders; a test that saves a template passes a temporary
  `templates_dir`, never `~/.streamstudio/templates`.
- **No test touches the network or runs npm:** `tests/conftest.py::no_hub` answers a HuggingFace source's
  description with nothing (a test needing a dataset's columns patches `described_columns`), and
  `::page_checks` replaces the page build. A test of the catalogue runs its own helper script
  (`tests/test_catalogue.py::Helper`) and stops every catalogue it makes; a test of plugin lists replaces
  `lookups._FOUND`.
- **Gates:** plain `pytest` is the fast run, `pytest -m slow` the tests that import every installed package. The
  page: `cd frontend && npm test` (vitest), `npm run build` (needs a `python3` command), commit `streamstudio/canvas`.
- **`tests/test_canvas.py` drives the BUILT page** and skips only without it or without headless chromium: after
  a page-source change, rebuild before claiming it works, and report the passed line, not the skip.
- **Zero console errors is a gate.** The one allowed line is Chrome's `400` in a test that provokes a refusal
  (`REFUSED_400`); a new console error is a failing test, never a new allowed line. Browser tests wait on state,
  never on time (`data-saves`, `data-answers`, `wait_for_function`; the catalogue: `data-palette-ready`).
- **Discovery reads INSTALLED entry-point metadata:** after changing a `confluid.configurables` or
  `streamstudio.*` entry point, reinstall that editable (`uv pip install -e ./<pkg> --no-deps`, or `aisland
  setup`), never `--reinstall` / `--force-reinstall`. `tests/test_dependencies.py` reads the same metadata.
- **`python -m streamstudio.cli` does not start from the workspace root** (the `liquifai/` folder shadows the
  package; root `TASKS.md`): use the `streamstudio` command.
