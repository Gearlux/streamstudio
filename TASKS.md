# streamstudio — backlog

Open work for this project. Work that spans projects — agent tools for graphs and nodes, the rewrite's phase 5 — is
in the workspace root's `TASKS.md`. Finished items are deleted; git history is the record.

## What the check misses

- [ ] **A `Pipeline` flow step switches off the whole flow's canvas check** @medium @bug — the deriver builds a
  `Subgraph` marker so the chain check stays on, but leaves a `recordstream.transform.Pipeline` marker unbuilt, and
  `document._chain_problems` skips a flow in which any step has no instance: a defect behind a Pipeline step gives
  `check() == []`. Done: the defect is reported at its node. Decide first how the Pipeline's members are named on
  the canvas.
- [ ] **A flow step whose op holds nested markers switches off the whole flow's canvas check** @medium @bug —
  `document._build` builds nothing whose settings hold markers (`ConfigureOp(ops: […], target: …)`), so the same
  skip applies: a step reading an entry nothing produces is accepted on a rooted graph holding such a step. Done:
  the chain check runs on that flow and refuses the step. The `Subgraph` builder is the precedent.
- [ ] **A `contract:` root's `records` are never checked** @low @bug — `records: {nonsense: Imagee}` gives
  `Document.check() == []`, while the same typo in `inputs` is refused naming the type. `document.py` hands
  `records` only to recordstream's `GraphContract.check_declaration()`, which checks the kinds of `inputs` and
  `outputs`, and nothing holds `records` against what the chain's last step hands back. Done: an unknown type and
  an entry the chain does not deliver are located problems.
- [ ] **A `contract:` root that differs from what the host supplies goes unnoticed** @low @decision — an input no
  step reads gets no note (the root card grows an output wired to nothing, and a step reading it by name is then
  accepted although the host never supplies it), and an input taken out of `inputs` is not missed when the steps
  find their item by TYPE and declare no read by name. The editor trusts the root over the host. Decide what the
  check says; a note on an unread input fires on every graph whose steps read by type.
- [ ] **A saved `!ref:` is drawn without its types meeting** @low @bug — `_Builder.resolve_references` draws the
  wire of a `<param>: !ref:<P>` without the meet check `add_wire` applies to the same wire when it is drawn, so a
  mismatch is a problem only when the built class refuses the value (`check()`'s build). Decide with the user
  whether a saved mismatch is a located problem of its own.
- [ ] **A card beside a top-level key named like one of its parameters receives that key at load, drawn as no
  wire** @low @bug — confluid hands a top-level key to every same-named parameter: a card added with
  `Document.add_node` beside a top-level `source:` loads with its own `source` set to that object, the canvas
  draws no wire and `check()` finds nothing. `Document._free_key` guards the card's NAME, not its parameters.
  Options for the user: refuse the add naming the key, draw the hand-over as a wire, or a documented limit.
- [ ] **A declared contract held in another document is checked as a node** @small @decision — `Document.check()`
  reports `contract.sink (Sink) is required and nothing is wired into it` on annotaide's two sink templates
  (`annotaide/annotaide/workspaces/{classification,detection}/sink.yaml`, which leave the sink for the person to
  wire), and three problems on `annotaide/annotaide/workspaces/classification.yaml`, whose `graphs:` hold a
  `GraphContract` that DECLARES what another graph must deliver. Decide: the editor stops listing a declared
  contract's open slots as problems, an open template slot gets a name of its own, or both are accepted.
- [ ] **On a gated chain an entry wire is drawn from only the LAST producer that may write it** @low @ui — with
  two gated steps writing one entry (one runs OR the other), `model.wires` holds the entry wire from the second
  only. Done: both gated producers are drawn as possible sources, or the wire leaves where the decision closes.

## Edits

- [ ] **`set_param` on a value written over several lines takes the comment line below it** @low @bug —
  recordstream's `flow.yamltext.YamlText.set_kwarg` replaces the block value up to the next token, so an own-line
  comment that belongs to the NEXT key goes with it; `set_marker` stops at the value's last line of content
  (`_last_content_line`). Done: `set_kwarg` stops there too, pinned in recordstream.
- [ ] **Removing a flow step takes the comment written above the NEXT step** @low @bug — `Document.remove_steps`
  ends the step's lines at the next step's key (`pair_stop_line`). Done: an own-line comment directly above a step
  belongs to that step, the rule op-list members follow (`Document._member_start`).
- [ ] **Renaming a step that a QUOTED flow-style `bind:` names is refused** @low @bug — with
  `bind: {label: 'b[label]'}`, renaming `b` makes `replace_scalar_edit` drop the quotes; the text stops loading and
  the rename is refused. Done: the patch keeps the scalar's quoting style and the rename lands.
- [ ] **Rename accepts YAML-special names and writes them unquoted** @low @bug — `Document.rename_node("a", "~")`
  answers the node `None` (likewise `true`, a quoted name). `rename_node` does not apply the new-step rule
  (`document._STEP_NAME`). Done: such a name is refused like a new step's, or the key is quoted.
- [ ] **Renaming a node after a PARTIAL move loses its saved position** @medium @bug — with a sidecar holding
  `a` and `b`, `set_positions({a: …})` then renaming `b` lays the renamed node out afresh: `Document._rekey`
  renames only the HELD positions and does not merge the sidecar's first, as `_shift_members` does. Done: the
  renamed node keeps the sidecar's place.
- [ ] **Two refusals name no `file:line:col`** @low @bug — a rename to a taken name (`'b' is already a node (the
  nodes are: […])`, `Document.rename_node`) and a refused `POST /api/runs/<run>/rerun` (a path and a node, no
  line). Done: both start with the node's location, which the model holds.
- [ ] **Renaming or removing a node a setting names is refused instead of following it** @low @feature — pinned
  by `tests/test_graph_settings.py::TestTheEditorHoldsTheSettings::test_a_node_a_setting_names_is_not_removed_or_renamed_from_under_it`.
  A rename could re-key the line (`flow.head.op.level`) in the same edit, and a removal drop it; decide with the
  user.
- [ ] **No gesture drops one setting back to the graph's own value** @low @feature — a setting stays in
  `<graph>.settings.yaml` until its line is removed by hand (`Document.reset_settings` empties the whole file).
  Done: a route removing one line (the sibling of recordstream's `flow.settings.set_setting`) and a gesture on the
  settings field.
- [ ] **A node inside a subgraph is set through its class, never its name** @low @feature — a setting names a
  top-level flow step (`flow.<step>.op.<param>`) or a top-level key; an inner node (`prep/grey`) falls back to its
  class, refused when the class is used twice. Done: a key that is the path into the subgraph's `steps:`, in
  `recordstream.flow.settings` and the editor's node list together.

## Op lists, paste, wires

- [ ] **Save the wires still refused: a Stream's record wires and a flow's** @medium @feature —
  `Document.add_wire` refuses a record wire or a wire into an `ops[i]` member (`WIRE_CHANGES_ORDER`: saving one is
  a REORDER of `ops:`), every wire of a `flow:` (`WIRE_IN_A_FLOW`: a step's `from:` / `bind:` / gate), a wire
  inside a subgraph (`WIRE_INSIDE_A_SUBGRAPH`) and one from a card inside a list member. Each is a located text
  patch; decide the gesture for a reorder with the user first.
- [ ] **No gesture adds a member at the START of an op list** @low @feature — `POST …/steps` takes `after` (a
  member) or `list` (append), so index 0 is reached only by deleting the members before it, and the page says
  `nothing feeds stream.ops[0] — a step can only be inserted after another one` (`frontend/src/App.tsx`). Done: a
  `before` field (or `list` + an index), and member wording in that line.
- [ ] **Paste, Insert template and Insert steps file choose their place by the flow rule on a Pipeline** @low
  @feature — `Studio.paste`, `insert_template` and `include_steps` take only `after`, so into an empty `ops: []`
  with nothing selected they are refused. Done: the `{after} | {list}` choice `POST …/steps` has
  (`frontend/src/oplists.ts::insertTarget` already computes it).
- [ ] **Adding to or removing from an op list written in an INCLUDED steps file is refused** @low @feature —
  `… comes from <file>; edit that list there` (`document.py`); flow steps in an included file can be edited. Done:
  the included file's text is patched, as `set_param` does.
- [ ] **The palette's meta line says only where an op goes** @low @ui — opened by a wire dragged out of the root's
  `classes`, it reads `nothing feeds contract — a step can only be inserted after another one`, while a class
  picked there becomes a card and is wired (`cards.ts`); the Nodes sidebar's footer says the same. Done: both say
  where an op goes and that any other class is a card of its own.

## Save and files

- [ ] **A Save refused for the positions sidecar has already written the graph** @low @bug — in a folder that
  cannot be written, holding a writable graph, Save answers `…layout.yaml: Permission denied` with the graph file
  already rewritten: `Document._refuse_unwritable` checks the YAML files only. Decide whether the sidecar joins the
  check (its message then becomes `… cannot be written: Permission denied`).
- [ ] **Save As cannot rescue a graph out of a read-only folder once a steps file was moved out and not saved**
  @medium @bug — `Document.save_as` writes every held steps file back to its OLD path (`_save_as_write`), so Save
  As into a writable folder is refused for the read-only one. Decide whether Save As carries a never-saved steps
  file beside the new graph (its `include:` then names the file beside it).
- [ ] **Move to its own file… on a graph that is a symbolic link puts the steps file beside the LINK** @low
  @question — `Studio.extract_steps` defaults to `document.path.parent`, while every include is read beside the
  REAL file (`Document._folder`); the real graph then includes `../<served>/…`. Decide whether the default is the
  real file's folder.
- [ ] **One non-UTF-8 `*.yaml` in the graph folder breaks the whole graph list** @medium @bug — `GET /api/graphs`
  answers `400 'utf-8' codec can't decode byte …`, naming no file, because `Studio.graphs` derives every file to
  answer `kind`. The recovery dialog's **Open the saved files** fails the same way for a kept graph whose file is
  not UTF-8, after the recovery file is removed. Done: the list answers every readable graph and names the bad
  file with its problem.
- [ ] **`Studio.graphs()` derives every listed document to answer `kind`** @low @perf — every opened file makes
  each `GET /api/graphs` dearer, and `streamstudio stop` asks that route with `cli.ASK_TIMEOUT`: on a large folder
  the question can time out and the stop line leaves out where the unsaved work went (the work is still kept).
  Done: `kind` read from the root keys without a derive, or kept per text.

## Class lookup

- [ ] **HuggingFace pickers are a class-name gate** @medium — `palette.py` offers a picker when a class name starts
  with `HuggingFace` (`_HF_CLASS_PREFIX`, `_HF_PICKERS`), which is why the editor depends on `datasets`. The
  generic way exists beside it: the `__streamstudio_widget_params__` stamp and a plugin's `LOOKUPS`
  (`lookups.py`). Done: recordstream stamps `HuggingFaceSource` and ships its lookups as a `streamstudio.plugins`
  module; the gate and the `datasets` dependency leave the editor.
- [ ] **An editor started on its own waits seconds for its first graph list when its graphs spell short class
  names** @small @perf — nothing has imported the defining package, so recordstream's `flow.classes._import_until`
  walks the entry points in listed order; `_shared_words` puts a module named with the name's words first, which
  does not help a class in a module named otherwise. Lever: rank the not-yet-imported entry points by a cheap
  static hint (a `class <Name>` match in the entry point's own source), the import staying the only proof. Done:
  the first `GET /api/graphs` over such a folder costs what the defining package's import costs.
- [ ] **A short class name two installed classes share is drawn as the first one the lookup imports, while a run
  refuses it** @low @bug — the lookup stops at the first entry point that registers the name; a run raises
  `AmbiguousClassError`. The dotted spelling is the workaround (`docs/editor.md` → What is not there yet). Done:
  the card says the name is shared (the catalogue's list names every class that shares it), or the lookup imports
  the rest of the defining package before it answers.

## In a host

- [ ] **Run of a files graph in a mounted editor cannot use the files the host holds** @low @feature — a
  `FilesSource` the host fills when IT runs the graph is empty in the editor, so Run is refused in words. Done
  needs a host contract for a SOURCE (a `HostRecord` fill reaching `stream.source`, or the host answering a record
  for a graph whose own source yields nothing); decide with the user.
- [ ] **A host's fills do not reach an op inside a subgraph step** @low @feature — `app._fill` sets a
  `HostRecord.fills` group on the top-level ops only (`app._top_ops`). Done: the subgraph's built inner ops
  (`recordstream.flow.subgraph`) are filled under their document names (`prep/grey`).
- [ ] **In a host's panel the side panel cannot be folded away** @low @feature — its width is dragged
  (`panels/SizeEdge.tsx`, never below `widths.MIN_WIDTH`), but nothing hides it, so a narrow panel leaves little
  canvas. Done: a fold button on its tab strip, kept in the link like `?tab=`.

## The page

- [ ] **A graph with no sidecar opens at zoom 1 with cards behind the side panel** @low @ui — only a host's panel
  opens a graph's top level fitted (`fitOnOpen={embed}`, `frontend/src/App.tsx`). Done: the standalone page fits,
  or lays out inside the visible canvas, on the first open of a graph with no saved positions.
- [ ] **Right-click ▸ Add Group drops the box exactly where you clicked, even over cards** @low @ui — Graph ▸ Add
  group searches for free canvas (`groups.placeBox`); the right-click item passes the click point and skips the
  search (`addGroup`, `frontend/src/App.tsx`). Done: the same search, started from the click.
- [ ] **The page's bundle crosses vite's 500 kB warning** @low @chore — `streamstudio/canvas/assets/index-*.js` is
  one script past the limit. Done: React Flow and React in chunks of their own
  (`build.rollupOptions.output.manualChunks` in `frontend/vite.config.ts`), never a raised
  `chunkSizeWarningLimit`;
  `tests/test_host.py::TestTheMount::test_the_checkouts_built_page_and_every_asset_it_names_answer_under_the_prefix`
  then pins every chunk under a mount prefix.

## Command line and build

- [ ] **A closed terminal sometimes still ends the editor with exit code 120** @medium @bug —
  `tests/test_recovery_process.py::test_a_closed_terminal_window_keeps_the_work_although_nothing_can_be_printed`
  failed once with `assert 120 == 0` (Python's exit code when its final flush fails, the case `cli._terminal_gone`
  exists to prevent) and did not come back in 92 runs. The test's child traces every write (`TRACED_EDITOR_CLI`)
  and a failing exit prints the trace from the moment the terminal closed: when it fails again, read that output
  for the write. The other lever — fds 1 and 2 to `/dev/null` at once on SIGHUP — changes behaviour; decide with
  the user.
- [ ] **Two editors started on the SAME port at the same moment: the loser dies with werkzeug's error** @low @bug
  — both starts pass the port check and the second exits with `Address already in use` instead of the "already
  running" line. Serving and the port probe are portail's (`cli.py` holds neither), so the fix — hold the port
  from the first probe until the server binds — is portail's. Not measured since portail serves the editor.
- [ ] **`npm run build` needs a `python3` command, which python.org's Windows installer does not provide** @low
  @chore — `frontend/package.json`'s `build` calls `python3 ../streamstudio/page.py` twice; a server's start runs
  `build:page` and is not affected. Done: the two steps run through a `node` script that picks `python3`, `python`
  or `py`.
- [ ] **Whether `npm ci` runs is decided by file times** @low @perf — `page.py` compares `package-lock.json` with
  `node_modules/.package-lock.json` by time, so a lock rewritten with the same bytes costs one unneeded install.
  Done: the lock's content hash is recorded at install time and compared; `docs/development.md` and the
  architecture record state the new rule.

## Tests

- [ ] **A second Set source… after Escape did not open once in a full run under load** @low @test —
  `tests/test_canvas.py::TestTheCatalogueIsAskedForOnFirstNeed::test_nothing_asks_while_the_page_opens_and_the_first_surface_asks_once[set-source]`
  timed out waiting for `[data-dialog="set-slot"]` at its second show; it passes alone and the cause is not known.
  Reproduce it under load (the test repeated beside a CPU hog) before changing anything.
