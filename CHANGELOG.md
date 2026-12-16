# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the versioning is
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **What a graph takes and what it gives are two cards.** A contract written as `takes` / `gives` is drawn with section
  titles (dataset, method, parameters, plot, …), open sockets for what is optional, and a field for every value a person
  sets in the app. Wires drawn into the cards are saved as names, and a value at the top of the file (`batch_size`) can be
  set there and in the settings tab. **New ▸ Source graph** starts with the two blocks
  ([docs/editor.md](docs/editor.md)).
- **The settings tab groups a graph's fields as its contract does.** A contract with `takes` gives one section per
  method, with that method's own parameters, and one for the model.
- **A step written as a typed function shows one record output per outcome it declares** (`flags`), as any other step does.
- **The wheel on PyPI tells a coding agent how to use streamstudio.** It carries the README and the docs pages as an agent
  skill, at `streamstudio/.agents/skills/streamstudio/` in the installed package.
- **Popups in the run tab that stay open from run to run**: an entry an installed drawing view draws (a signal) has
  **view** — a window drawing it by the view at the window's size, with its axes, its layers and the view's settings
  as a trial — and a mapping or a list has **⤢**, a window showing it as a folding tree. Each shows its entry of
  every later run: the next record, a step, a rerun. Routes `GET /api/runs/<run>/views` and
  `POST /api/runs/<run>/view` ([docs/editor.md](docs/editor.md), [docs/api.md](docs/api.md)).
- **Plots in the view popup**: an item type declares its plot graphs (`plots`, read by recordstream's `views_of`; no
  plugin names them), and an entry of that type shows each of them under its drawing (a signal's PSD, power,
  constellation, I/Q trace), run over the traced entry and drawn by portail's drawer (needs portail 0.1.0a4, the first
  with `payloads.js`). The drawing the type names is offered first in the view list. The **plots** row switches each
  plot on and off, and a plot's lines under it; the drawing's own **picture** is a layer beside its boxes and masks,
  and unticked the boxes lie on black. Routes `POST /api/runs/<run>/plot`, `GET /api/plots/drawer.js`
  ([docs/settings.md](docs/settings.md)).
- **next record in the run tab**: runs the record after the one in the record box, the box following, pausing where
  Run would. Not offered where the host's record runs.
- **A light theme, and auto**: the menu bar's switch picks auto (the browser's own), light or dark, kept in the browser
  (`streamstudio:theme`). In a host's panel or tab the page follows the host page's `<html data-theme>` as it changes
  and shows no switch.
- **A host offers values under a setting**: the host message `choices` (`{graph, choices: {<parameter>: [{value,
  label}]}}`) lists them under the field, the one the setting holds pressed. A pick is the value typed and committed
  as any other; nothing is written by the offer. The field keeps its free text and its folder or file chooser.
- **A graph run from the editor follows its compute track**: the document's `compute:` key is handed to the engine
  with its flow (recordstream's compute backends).

### Changed
- **A card shows its record on the top row**, in on the left and out on the right, so the records' line runs straight
  through a chain and the entries each card reads and writes stand below it.
- **A source's entries are wired to the ops that read them**, and a wire that would pass behind a card goes around it.
- **An input that takes any array says so in the node list** (`NDArrayItem`), as its card does, where it said `*`.
- **A step is never offered for a `source` slot**: one whose result may be of any type was.
- **A subgraph's card is as wide as any other**: its list of steps is cut off, and whole in its tooltip.
- **A view's settings come from recordstream's `describe_views`**: the popup lists them as before.
- **Which plot draws which entry is recordstream's** (`views.plots_for`, off each plot graph's contract): the view
  popup offers the same plots as before.
- **The jobs' routes are portail's** (`mount_jobs`, the same in every app): `GET api/jobs` answers `{jobs: [...]}`,
  and a run is stopped with `DELETE api/jobs/<job>`, answering `{job: state}` ([docs/api.md](docs/api.md)).
- **The editor's run is recordstream's `GraphRun`.** `Run` adds only its id, record and host; the names, the
  prefix and the trace's JSON are recordstream's. A run's answer no longer renames the tracer's own check rows, so
  asking a run twice answers the same.
- **A plot is recordstream's `plot_of`, a layer switch `views.layer_shown`.** The node lists of the editor and the
  settings are pinned equal in recordstream, not here.
- **A graph names its settings file** (`include: <graph>.settings.yaml`, its last line; user decision 2026-12-10): the
  first setting adds the line, a settings-only Save writes it into the graph's saved text alone, Save As names the new
  file, a reset's Save writes the file empty. A settings file beside a graph that it does not name is no part of it.
  A shipped graph's settings stay the host's copy, laid over it; the copy a Save writes names them.
- **The view popup draws each box in its type's colour** (recordstream's), the same in every set and every record,
  and a legend beside the drawing names each type of each layer drawn — a mask's classes too — apart from the layers'
  switches; the answer's `layers` carry `colours` ([docs/api.md](docs/api.md)).
- **The graph model and its edits are recordstream's**: `streamstudio.document` keeps `Document` only, now a
  subclass of `recordstream.flow.document.Graph`. `derive`, `check`, `Model`, `Node`, `Wire`, `Problem` and the other
  model names are imported from `recordstream.flow.document`; `layout.rename_key` is `rename_key` there. `Document`
  adds the undo history, Save, changed-on-disk, the shipped graph and the layout file. The editor's behaviour is
  unchanged.
- **A graph's settings file is read by recordstream**: `streamstudio.settings` is gone; `load_graph`,
  `settings_path`, `SettingsError` and the rest are imported from `recordstream.flow.settings`, so a program runs a
  graph with its settings without installing the editor. The editor's behaviour is unchanged. Needs
  `recordstream>=0.1.0a5`.
- **A node tab in the side panel.** It shows the selected card with the values a run is handed: every reference and
  `${…}` resolved, a card wired in written out in full, the settings and the ticked scopes applied, and every
  parameter written — a default marked `# default`. `editor_link(tab="node")` and `?tab=node` open it. New route:
  `POST /api/graphs/<name>/resolved`.
- **Delete removes a card of its own.** A top-level card the editor added (or any written in another card's slot)
  is removed with every `!ref:` that reads it whole — its pair, or its list item — in one edit. Before, Delete refused
  every card that was neither a flow step nor a list member.
- **A card picked from a wire dragged out of a runnable's slot goes inside the runnable.** Drag out of a
  `DatasetProcessor`'s `stream` input and pick `Stream`: it is written under the runnable and drawn as its stream box —
  a box with no op yet, the first op added out of the Stream's `ops[0]` input.
- **A sequence's or a stream's box can run top to bottom.** Right-click its title bar ▸ **Box runs ▸** *Top to
  bottom*: the steps (or ops) stack under one another with the wires running down, and the cards written inside a step
  stand beside it. The box keeps its corner, and cards, boxes and groups it would cover move out of its way in the
  same gesture. Chosen per box, saved in the layout sidecar's new `directions:` block (an earlier streamstudio
  refuses a sidecar that has one) and undone like a move. New route: `PUT /api/graphs/<name>/directions`; the graph
  answer carries `directions`.
- **The side panel on the right collapses.** View ▸ Side panel, `P`, the bar's **Panel** button or the **»** beside
  its tabs hide it and give the canvas its room; the browser remembers it. Run, Step, Run to here, Run all… and a
  host's request for a tab open it again.
- **A stream is drawn as a box from source to sink.** A `Stream` is one box, left to right the way its records flow:
  the runnable holding it (a `DatasetProcessor`) with the Stream's card under it, then the source, each op in list
  order (badged `op 1`, `op 2`, …) and the sink, joined by the records' wires. The sink is no longer drawn as an input
  of the runnable, nor the ops as inputs of the Stream. Drag an op to another place in the box to move it in `ops:`.
  The model lists the boxes (`streams`), and its wires carry a new kind, `feed` (source → first op, last op → sink),
  which is never saved: removing one is refused.
- **What a top-level key hands a setting by its name is drawn.** A card at the top of the graph that reaches a
  same-named setting its card leaves out (`sets: [...]` beside a file selection) is wired into it, dashed; a value that
  does (`pattern: [...]`) is shown on the card in place of the class's default, under a ticked scope too. Both are
  read-only there and changed at the key; removing such a wire is refused. A key that reads another one
  (`sets: [!ref:folder]`, a scope's spelling) is shown with the value: `[!ref:folder] = [""]`. The model's parameters
  carry `by_name`, `by_name_cards` and `by_name_spelled`, and its wires a new kind, `named`.
- **A node's connectors can be put on any side of its card.** Right-click a node ▸ **Inputs on ▸** / **Outputs on ▸**:
  Left, Right, Top, Bottom or Automatic; on a selection, every selected node moves. A subgraph's `<in>` and `<out>`
  pills take a side the same way. Saved in the layout sidecar's new `sides:` block (an earlier streamstudio refuses a
  sidecar that has one). New route: `PUT /api/graphs/<name>/sides`; the graph answer carries `sides`.
- **Open in VS Code** — view or edit a graph's YAML there: File ▸ Open in VS Code and the button on the text tab open
  the graph's file; a card's right-click menu opens the file that spells it, at its line. Unsaved changes are asked
  about first, and coming back to the page reads a graph whose files changed again. VS Code starts on the editor's
  machine (`code` on the `PATH`, or a macOS installation). New route: `POST /api/graphs/<name>/vscode`; the graph
  answer carries `disk_changed` while a file changed under unsaved work.
- **A config opened from a workflow step shows the step's settings on its cards.** Every value they set is marked in
  its own colour, with the settings tab, and is read-only there — over a ticked scope too, where the step's value wins
  as in a run. **without the step** in the strip draws and runs the file alone. `GET /api/graphs/<name>/scoped` takes
  `passed`.
- **A read-only value its card cuts off is shown whole while the pointer is on its row** — a long path a scope or a
  step sets, say.
- **The canvas shows the graph under the ticked scope.** The values a scope sets are marked on their cards and in the
  settings tab (read-only there), the cards it adds or replaces are dashed, those it leaves out are named in a strip
  above the canvas, which covers no card, with the top-level values no card shows; the other values are edited as usual, and cards and wires
  are changed with **scope: none**. New route: `GET /api/graphs/<name>/scoped`.
- **A block of values at the top of the graph is a card.** A top-level mapping of plain values (`standardize: {only:
  [], workers: auto}`) is drawn as ONE card with a row per key: the key's field and, on the right, its output. Every
  setting that reads a key (`only: !ref:standardize.only`) is wired from that output and shows
  `standardize.only = []`; a value that spells the key inside it (`"${standardize.workers}"`) is wired dotted. Such a
  reference was a problem before (`names no node`). Changing a field on the card changes the key for every setting
  that reads it; a wire drawn from the card is saved as `!ref:<card>.<key>` — onto a map setting (`settings`) it asks for the entry's name and writes
  `<entry>: "${<card>.<key>}"` in the map, drawn dotted; renaming the card renames every
  `!ref:<card>.…` and `${<card>.…}`. A single value at the top (`limit: 3`) stays a field, as before.
- **A right-click on a wire opens its menu:** Delete wire, and Edit <map>… for a wire into a map setting. A dotted
  `${…}` wire can be deleted too: the value it read is written in its place.
- **The map editor.** A map setting (a `RunConfig`'s `settings`) shows **edit…** on its card: its entries as rows of a
  name and a value as the graph spells it, added, changed and removed as one edit. New routes:
  `GET /api/graphs/<name>/map`, `POST /api/graphs/<name>/map`.

### Removed
- `palette.types_meet`, which nothing called.

### Fixed
- **A host's change of many settings is fast, and one undo.** `Studio.set_settings` derived the whole graph once per
  setting: a saved set of 36 settings took 4 s, and one undo took back one of them. It is one edit now
  (recordstream's `Graph.set_settings`).
- **Run works on a graph the host ships that nobody has changed.** The host was handed the path of a file its folder
  does not hold, and a host reading that file answered *could not give a record: FileNotFoundError*. `record(graph,
  path)` now names the file the graph is read from.
- **An unset `(min, max)` pair can be filled in**: leaving one box while the other is empty writes nothing and keeps
  what was typed (`pickers.pairEntry`); before, the box went back to the value held, so an optional range left at
  `null` could never be entered.
- **A runnable that reads its Stream and sink by `!ref:` holds their stream box.** `{stream: !ref:stream_2 , sink:
  !ref:sink}` — the shape a graph built on the canvas had — drew the Stream as a box of its own with no sink, and the
  sink had no `record` input, so a wire from the last op to it was refused. The runnable now holds the box and the
  sink ends it, as when both are written inside it.
- **What you chose for a step moves with it when you reorder.** A turned box dragged to another place inside its
  box ran left to right again, and a step's connector sides and groups stayed with the place it left. They now
  move with the step, and undo moves them back.
- **A steps file saved in another editor is read again.** A graph holding nothing unsaved is re-read when an included
  file it had not edited changed on disk — as it already was for the graph's own file.
- **A plain value read from a list, a map or a chain of keys is no problem.** `sets: [!ref:folder]`,
  `lr: !ref:learning_rate` inside a settings map, and `class_names: !ref:label_names` where `label_names:` is itself a
  `!ref:` to a list were reported as "names the top-level value … and a card is wired here" (or "names no node") on
  graphs that run; they are values, as they are in a run.

## [0.1.0a2] — 2026-11-27

### Added
- **A graph is run whole from the editor.** A graph that holds a `runnable:` gets **run all…** in the run tab and
  **Run all…** in the bar: the plan is shown first (what `recordstream run --dry_run` prints, under the scopes you
  tick), **Start run** runs every record of the saved graph as one job, and its count and **Stop** show in the run
  tab and in a strip under the bar in every tab. Stop ends the run after the record in hand; what was written is
  kept. New routes: `POST /api/graphs/<name>/plan`, `POST /api/graphs/<name>/run-all`, `GET /api/jobs`,
  `POST /api/jobs/<job>/stop`. What the run deletes when it starts — the plan's `delete …` lines — is shown in amber
  directly above **Start run**.
- **The sidebars are sizable.** The edge of the Nodes sidebar and of the side panel that faces the canvas is dragged
  to change that sidebar's width, no narrower than 200 px and leaving the canvas 240 px; a double click on the edge
  puts the width back. The widths are remembered in the browser.
- **A step's entries are shown as pictures in the run tab.** After a run, an image, a mask or a 2-D array of numbers
  (a spectrogram) of the selected step is drawn under its line — what the step made at once, the rest behind
  **show** — with the record's boxes outlined; a click opens every pixel of it in a dialog that scrolls. A click on
  a row of the run table opens that step, also a step the canvas draws no card for.
- **A setting read from a key at the top of the graph is a field** — `stop: !ref:limit` under `limit: 3` shows
  `limit = 3` on the card and in the settings tab, and the card is checked with that value. It was an open socket,
  and each such reference was listed as a problem (`names no node`). The field is not typed in: the key is changed in
  the text tab.
- **`streamstudio path/to/demo.yaml` serves the graph's folder** and opens the browser on that graph
  (`http://127.0.0.1:8190/?graph=demo`, also printed), in a running editor of that folder too; `--browser never` keeps
  it closed. A file name was refused as a folder that does not exist.
- **Lists of numbers, fixed counts of numbers and maps of names are typed in the editor.** A `List[float]` or
  `List[int]` setting is ONE text box, the numbers separated by commas; a `Tuple[int, int, int]` (any fixed count of
  numbers) is that many boxes; a `Dict[str, int]`, `Dict[str, float]` or `Dict[str, str]` setting is one row per
  name in the settings tab, with ✕ to remove a name and **+ add a name**; the names are written in the order of the
  rows. Deeper containers stay shown, not typed.
- **The standalone editor's page has ↻ and ⏻** at the end of its bar: ↻ restarts the server with the code on disk
  now and reloads the tab, ⏻ stops it and closes the tab, keeping unsaved work as `streamstudio stop` does. Every
  open tab is told when its server goes. A page in a host's panel or mounted in a host's app has neither: that
  server is the host's.
- **A host sets a graph's settings in one call** — `Studio.settings(graph)` reads them by key,
  `Studio.set_settings(graph, values)` sets several and saves the settings file in one turn, and
  `Studio.reset_settings(graph)` puts every one back. A save the editor refuses undoes what the call set: saved, or
  nothing left held (`docs/hosting.md`).
- **A list of text is typed in the editor** — a `List[str]` setting (a class-names card's `names`, a source's
  `files`) is ONE text box on its card and in the settings tab, the names separated by commas: `cat, dog` writes
  `names: [cat, dog]`. It showed `∅` and could be set nowhere in the page. A list the box cannot spell back (a name
  holding a comma, a list of numbers) stays shown, not typed.
- **A host's calls in one place** (`streamstudio.app`): `mount_editor(app, host, prefix="/studio")` registers the API
  and the page under one prefix; `editor_link(graph, tab="", only="", prefix="/studio")` is the relative link a host's
  page frames the editor by; `keep_unsaved_edits(app)` keeps the unsaved work on the host's way out; and
  `Studio.forget(name)` lets go of a graph the host replaced or removed itself (`docs/hosting.md`).
- `streamstudio list` (every running editor: port, folder, address), `--background` / `-b` (serve detached),
  `--auto-port`, `--browser always|new|never` and `streamstudio stop --all`.
- The file browser has a row of buttons that jump to a folder — the graph folder, then `HOME`, `PROJECT_ROOT`,
  `DATA_ROOT`, `MODEL_ROOT`, `RUN_DIR` when set — and, in Save As and the folder browsers, **New folder**
  (`POST /api/files/folder`).
- A host shows a line under a setting (`hints`: what it measured for it) and hands the settings form its own font
  (`style`) — two more host messages.
- A plugin's list ends in **↻ ask again**: it asks the plugin again, so what changed while the page was open (a model
  packaged since the list was first opened) shows without reloading the page.
- **View ▸ Arrange diagonally** and **View ▸ Arrange top to bottom** lay the graph out by the cards' sizes beside
  **Arrange left to right** (the former *Arrange*): diagonally, each column of steps starts below the tallest card of
  the column before, so a chain runs from the top left to the bottom right. All three are on the empty canvas's
  right-click menu too.
- On a level whose wires mostly run down (after *Arrange top to bottom*), each card's input sockets sit on its top edge
  and its output sockets on its bottom edge, so a wire runs straight from one card to the card below it.
- The page's `state` message to its host carries `asking`: true while the page asks about the last session's unsaved
  work, when no graph opens until the person answers — a host that covers its panel while a graph loads uncovers it.

### Changed
- **StreamStudio requires the newest releases of its own dependencies** — confluid 0.5.0 (was `>=0.4.0`),
  liquifai 0.4.0 (was `>=0.3.0`), loggair 0.3.0 (was `>=0.2.0`) and recordstream 0.1.0a4 (was `>=0.1.0a3`); the
  suite is tested against them. The full run and a step's pictures need this recordstream.
- **The licence is now the PolyForm Noncommercial License 1.0.0** (`LICENSE`, `pyproject.toml`): free for personal, academic and other noncommercial use; commercial use needs a separate licence from the author. It was MIT; the versions released under MIT keep that licence.
- **The search palette looks for every word** — the palette a double-click or a dropped wire opens matched the
  query as one piece, so `class names` found nothing; it now finds `ClassNamesOutput`, the words in any order, as
  the Nodes sidebar's search does.
- **The command line.** The standalone editor is served by portail. `streamstudio stop` and `restart` name a server
  by its port or its folder (`streamstudio stop 8191`, `streamstudio stop path/to/graphs`) instead of `--port`, and
  only ever touch a StreamStudio server: a port another program holds is refused, never stopped. A folder already
  being served is not started twice. The default command is `open` (a bare `streamstudio [folder]` as before; the
  `run` spelling is gone). `psutil` is no longer a dependency.
- A class names its parameters' picker tags in the class attribute `__streamstudio_widget_params__`
  (`{"dataset": "SHOP_DATASET"}`): the pickers and a plugin's lists read it.

### Fixed
- A YAML text holding no document (empty, or comments only) has no nodes, and a place looked up in it is
  refused like any place no node starts at (`no YAML node starts at 1:1`); it raised an `AttributeError`.
- **Run works on a pipeline that holds a helper stream.** A graph whose run stream draws from a split or a range
  over a second, indexable stream was refused (`several streams draw records`); Run now traces the stream no
  other node draws its records from.
- `streamstudio restart` of a running editor serves with the templates folder that editor was started with.
- A graph's settings file another program wrote is read again even while the graph holds other unsaved work (a
  moved node): a setting changed in the settings sheet, or a reset, no longer starts from the old text, is no
  longer refused as changed on disk, and is no longer kept as unsaved work that a restore shows with the other
  settings at their defaults.
- A change in the settings sheet whose save is refused — another program wrote the settings file while another
  view held an unsaved setting — is no longer kept as unsaved work: the change and its save go in one request
  (`POST …/param {save: "settings"}`), and a refused save undoes the change, so the sheet shows what the editor
  holds.
- A setting that takes a number or text (a number written with its unit, `2.5 MSa/s`) is a text box: a number box
  dropped the unit, so `200 kSa/s` was saved as `200`. A plain number typed there is still saved as a number.
- A graph a host ships that `include:`s a file shipped beside it opens with that file's nodes: its relative includes
  are rewritten to reach the shipped file from the host's folder. Before, it loaded no node and every `app:` entry
  was refused.

## [0.1.0a1] — 2026-10-15

First public pre-release: a graph editor for [RecordStream](https://github.com/Gearlux/recordstream) pipelines written
as [confluid](https://github.com/Gearlux/confluid) YAML documents. The YAML file is the graph — the editor draws it,
and every change is a patch of the line it is about. It runs on its own (`streamstudio <folder>`, port 8190) or
mounted in a host Flask app's page.

### The document is the graph
- The editor derives its model with `confluid.load` and checks it; every problem names its `file:line:col`. An edit
  that would stop the document loading, or add a problem, is refused in one line and changes nothing.
- **Explicit Save**, Save As and Revert: every edit stays in the editor until Save. Save writes all of a graph's files
  or none, and refuses to overwrite a file that changed on disk since the editor read it.
- **Undo and redo**: a document edit on the server's text history, a move, arrange or group on the page's.
- **New…** writes the starter file at once; **Open** and a file browser reach a graph anywhere.
- **Unsaved work survives a stop** — Ctrl+C, `streamstudio stop`/`restart` (SIGTERM) or a closed terminal (SIGHUP): it
  is kept in the folder's hidden `.streamstudio-workspace.json`, and the next start asks whether to restore it.
- One naming scheme for every node: a step by its key, a list member `stream.ops[1]`, inside a subgraph `prep/grey`.

### The canvas
- A React Flow page, shipped BUILT inside the package (`streamstudio/canvas`): every install serves it, and Node is
  needed only to change it. A checkout whose page source changed rebuilds it at the server's start.
- A menu bar, right-click menus and one keyboard map; a **Nodes sidebar** folding by package, kind and group, with
  search. The catalogue of installed classes is built by a helper process; a class's settings arrive when it is
  selected.
- **A drawn wire is saved** in the document's own spelling (`thing: !ref:hugging_face_source`, `delivered: {classes:
  !ref:…}`), or refused in one plain line; a nested producer moves out to a top-level key first.
- **A class that is not an op is a card of its own**, written as a new top-level key above the graph's root.
- **Op lists** (`ops:`): members added and removed in the list's own style, comments kept with their member.
- **Subgraphs**: one node outside, a nested level inside; Move to its own file…, includes, **templates**, and copy and
  paste that carry the document's text.
- **Groups** kept in the layout sidecar beside the graph (`<graph>.layout.yaml`), with the positions; a first layout
  that stacks a column by the cards' heights.
- **Set source…** puts a source into a `Stream`; **pickers** fill a field: a file or folder, a HuggingFace dataset,
  its columns and splits, or the list a plugin supplies for a tag a class stamps on a parameter.
- **Run**: run, step through, inspect and re-run a graph from the run panel, with the values held unsaved.
- A value node that IS a number (`2.5 MSa/s`) wires into a number setting.

### Settings
- A graph's `app:` block names its settings; the settings tab shows those fields, *all parameters* the rest, and
  `?only=settings` the settings alone, each change saved at once.
- **Settings live in `<graph>.settings.yaml`**, one line per setting naming its node (`flow.second.op.level: 0.9`); a
  line naming nothing is refused at its `file:line:col`. `app: {graph: settings-only}` offers a graph's settings and
  refuses every other change.
- A field whose schema says `applies_when: {<parameter>: [values]}` is grayed while that parameter holds another value.
- A setting may be written by its bare parameter name (`floor_db: -60.0`) when exactly one node of the graph has that
  parameter; a parameter two or more nodes have is refused bare, naming the full keys to write (`level is a
  parameter of 2 nodes (first, third) — a bare line would set them all; write flow.first.op.level or
  flow.third.op.level`).

### Mounted in a host app
- `editor_blueprint(host=…)` with a host's `name` and `folder()`, `record()`, `saved()`, `shipped()`;
  `page_blueprint()` serves the page; `studio_of(app).stash()` keeps the unsaved work across the host's stop.
- A rooted graph's inputs are drawn as the host's card, with a dashed wire to where the host fills each one.
- In a host's panel: `?embed=1`, `?tab=`, the `state`/`saved`/`open`/`unavailable` messages, and the host's `commit`
  and `values` commands. One editor request runs at a time.
- `import streamstudio.app` takes 0.2 s and imports no torch.

### Plugins
- A module named in the `streamstudio.plugins` entry-point group may declare `LOOKUPS = {"<TAG>": fn}`: the list
  beside a field its class stamps with that tag, asked with the node's current values (`GET /api/lookups/<tag>`),
  never failing a request.

### The command line
- `streamstudio [folder] [--port 8190] [--templates-dir DIR]`, `streamstudio stop`, `streamstudio restart` (which
  serves the folder the running editor served). A taken port is refused before any work, with a clickable URL and a
  command one port up that the CLI accepts; an option a command does not have is refused by name.
- Shell completion through `liquifai-install-completions`; `streamstudio.__version__` is read from the installed
  distribution.
