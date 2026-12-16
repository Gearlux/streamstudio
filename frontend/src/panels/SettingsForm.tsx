/**
 * The settings form — the face a host's "settings" button opens (`?tab=settings`, `link.ts`): the parameters a person
 * tunes without the canvas, each through the SAME widget the node on the canvas draws (`ParamWidget`, its pickers
 * included) and the SAME write (`setParam` → `POST …/param`). Both read the value from the model the server answers, so
 * an edit made in one shows in the other on the next answer; neither holds a value of its own.
 *
 * What it lists (`settings.ts`): a graph with an `app:` block (`GET …/app`, asked again whenever the document's text
 * changes — a rename moves a field to its node's new name) shows THOSE fields — the Bluetooth pane's 30 of its 247 — in
 * the block's order, one section per node — and, where the graph's contract says so, one for its model and one per method
 * with the parameters of that method — with a tick box "all parameters"; ticked it shows every parameter of every
 * node of the LEVEL the canvas shows (the top, or the inside of a subgraph: `prep/grey`, `prep/scaled`), in the model's
 * order. A graph WITHOUT an `app:` block names no settings: the tab says so, with the same tick box. The tick is the
 * page's, per graph (`all` / `onAll`): it stays while the person looks at another tab. A step's gate (`requires`) is
 * never a field. An `app:` entry that names nothing is listed under the fields in the server's located words, never
 * dropped silently.
 *
 * Hooks: `data-settings` — present once the first `app:` answer is in, so a test waiting on it reads the fields the tab
 * settled on — with `data-settings-mode` (`app` | `all`) and `data-settings-fields` (the number of fields drawn);
 * `data-settings-all` (the tick box, present once the `app:` answer is in), `data-settings-none` (the sentence of a
 * graph without an `app:` block), `data-form-node` per section (its first node), `data-form-title` on a model's or a
 * method's, `data-param` per field (`ParamWidget`),
 * `data-settings-problem` per `app:` entry that names nothing.
 *
 * `fixed` (the page opened with `?only=settings`, a host's settings sheet): the `app:` fields and nothing else — no
 * "all parameters" box, so the sheet never offers a value that would change the graph itself.
 *
 * The host may OFFER values at a setting (the `choices` host message, by parameter name): a row of them under the field,
 * the one the setting holds pressed (`aria-pressed`); a pick is the value typed into the field and committed through the
 * same write, an offer itself is never written. The field stays free text and keeps its picker. Hooks:
 * `data-field-choices` (the row, its parameter's name) and `data-field-choice` (each value).
 *
 * A field whose schema says which values of another parameter read it (`applies_when`) is GRAYED while that parameter
 * holds another — the host's value when it sends one (`hostValues`, what a pane runs), else the node's — and says why in
 * its title (`settings.offReason`); hook `data-param-off`. It keeps its value and can still be read; it is never hidden.
 */
import { useEffect, useState } from "react";
import { errorMessage, getApp, type AppForm } from "../api";
import { useEditor } from "../context";
import { isSideCard } from "../contract";
import type { Graph, Json } from "../model";
import { shortClass } from "../model";
import { paramLock, setBy } from "../scopes";
import { fieldCount, offReason, settingsEmpty, settingsMode, settingsSections } from "../settings";
import { ParamWidget, valuesOf } from "../canvas/ParamWidget";
import type { HostChoice } from "../host";

export interface SettingsFormProps {
  graph: Graph;
  level?: string;
  /** "all parameters" is ticked — the page's, per graph, so it stays when another tab is looked at. */
  all: boolean;
  onAll: (all: boolean) => void;
  /** The settings and nothing else: no "all parameters" box (`?only=settings`). */
  fixed?: boolean;
  /** What the host runs this graph with over its settings, by parameter name (a pane's knobs) — grays by it. */
  hostValues?: Record<string, Json>;
  /** A line under a setting, by parameter name — what the host measured for it (the `hints` host message). */
  hints?: Record<string, string>;
  /** The values the host offers under a setting, by parameter name (the `choices` host message) — a pick is typed. */
  choices?: Record<string, HostChoice[]>;
}

export function SettingsForm({
  graph,
  level = "",
  all: allTicked,
  onAll,
  fixed = false,
  hostValues,
  hints = {},
  choices = {},
}: SettingsFormProps) {
  const { form, scoped, setParam } = useEditor();
  /** The graph's `app:` answer (or why there is none); `undefined` until the first one arrives. */
  const [app, setApp] = useState<{ app: AppForm | null; error: string | null } | undefined>(undefined);
  useEffect(() => {
    let live = true;
    getApp(graph.name).then(
      (answer) => live && setApp({ app: answer, error: null }),
      // without the answer the tab lists every parameter, and says why it could not narrow them
      (exc: unknown) => live && setApp({ app: null, error: errorMessage(exc) }),
    );
    return () => {
      live = false;
    };
  }, [graph.name, graph.text]); // asked again for every text: an edit or a rename may move a field
  // the last answer is drawn while a newer one is on its way; only the first is waited for
  if (app === undefined)
    return (
      <div className="settings">
        <p className="dim">reading the graph's settings…</p>
      </div>
    );
  const declared = app.app;
  const mode = settingsMode(declared, allTicked && !fixed);
  const sections = settingsSections(graph.model, form, declared, mode, level);
  const where = level === "" ? "of this graph" : `inside ${level}`;
  const empty = settingsEmpty(declared, mode, fieldCount(sections), where, fixed);
  const named = declared?.declared ? `${fieldCount(sections)} settings the graph names` : "the graph has no app: block";
  return (
    <div className="settings" data-settings data-settings-mode={mode} data-settings-fields={fieldCount(sections)}>
      {declared !== null && !fixed && (
        <label className="settings-mode" title="the graph names the settings shown, in its contract or its app: block; tick to list every parameter">
          <input type="checkbox" data-settings-all checked={allTicked} onChange={(event) => onAll(event.target.checked)} />
          all parameters
          <span className="dim">{mode === "app" ? named : `every parameter ${where}`}</span>
        </label>
      )}
      {app.error && <p className="settings-problem">{`the app: fields could not be read — every parameter is listed: ${app.error}`}</p>}
      {empty !== "" && (
        <p className="dim" data-settings-none={declared !== null && !declared.declared && mode === "app" ? "" : undefined}>
          {empty}
        </p>
      )}
      {sections.map(({ node: first, fields, top, title }) => {
        const classes = [...new Set(fields.map(({ node }) => shortClass(node.class_path)))].join(", ");
        return (
          <section
            key={title ?? first.name}
            className="form-node"
            data-form-node={top ? "" : first.name}
            data-form-title={title}
          >
            <h3>
              {title ?? (top ? "the graph" : first.name)} <small>{classes}</small>
            </h3>
            {fields.map(({ name, param, schema, node }) => {
              const values = valuesOf(node.params);
              const owner = isSideCard(node) ? "" : node.name;
              const off = offReason(schema, values, hostValues);
              const set = setBy(scoped, node.name, name);
              const lock = paramLock(scoped, node.name, name);
              const description = typeof schema.description === "string" ? schema.description : "";
              return (
                <label
                  className={`field${off === "" ? "" : " off"}${set ? " scope-set" : ""}${set === "step" ? " step-set" : ""}`}
                  key={`${owner}.${name}`}
                  title={[off, lock, description].filter(Boolean).join("\n")}
                  data-param-off={off === "" ? undefined : off}
                  data-scope-set={set ? name : undefined}
                  data-set-by={set || undefined}
                >
                  <span>{name}</span>
                  {param ? (
                    <fieldset className="field-widget" disabled={off !== "" || lock !== ""}>
                      <ParamWidget param={param} schema={schema} values={values} onCommit={(value) => setParam(owner, name, value)} />
                    </fieldset>
                  ) : (
                    <code className="ro">not in the model</code>
                  )}
                  {param && (choices[name] ?? []).length > 0 && (
                    <span className="field-choices" role="group" aria-label={`values offered for ${name}`} data-field-choices={name}>
                      {(choices[name] ?? []).map((choice) => (
                        <button
                          type="button"
                          key={choice.value}
                          className="field-choice"
                          title={choice.value}
                          aria-pressed={values[name] === choice.value}
                          disabled={off !== "" || lock !== ""}
                          data-field-choice={choice.value}
                          onClick={(event) => {
                            event.preventDefault(); // inside the field's label: the click is the pick, nothing else
                            void setParam(owner, name, choice.value);
                          }}
                        >
                          {choice.label}
                        </button>
                      ))}
                    </span>
                  )}
                  {hints[name] !== undefined && (
                    <small className="field-hint" data-field-hint={name}>
                      {hints[name]}
                    </small>
                  )}
                </label>
              );
            })}
          </section>
        );
      })}
      {mode === "app" &&
        (declared?.problems ?? []).map((problem) => (
          <p key={`${problem.loc}\u0000${problem.message}`} className="settings-problem" data-settings-problem title={problem.loc}>
            {problem.message}
          </p>
        ))}
    </div>
  );
}
