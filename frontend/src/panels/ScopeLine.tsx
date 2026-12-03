/**
 * What the strip over the canvas says while the graph is drawn under a ticked scope, with the settings of the step it
 * was opened from, or both: what the drawing differs in (`changeSummary`), the top-level values the scopes set that no
 * card draws, and — when cards and wires are not the graph's to change here (`structureLocked`) — how to change them.
 *
 * Hooks: `data-scope-line` (the scopes joined by `,`), `data-scope-step` (drawn with a step's settings),
 * `data-scope-read` (present once the drawing is theirs), `data-scope-value=<key>` per value no card draws.
 */
import type { ScopedGraph } from "../api";
import { changeSummary, scopeLabel, settingLine, structureLocked } from "../scopes";

export function ScopeLine({ scopes, step, view }: { scopes: string[]; step: boolean; view: ScopedGraph | null }): JSX.Element {
  const scoped = scopes.length > 0;
  return (
    <span
      className="scope-line"
      data-scope-line={scopes.join(",")}
      data-scope-step={step ? "" : undefined}
      data-scope-read={view === null ? undefined : ""}
    >
      <span>
        drawn
        {scoped && (
          <>
            {" "}
            under scope <b>{scopeLabel(scopes)}</b>
          </>
        )}
        {step && `${scoped ? " and" : ""} with the step's settings`}: {view === null ? "reading…" : changeSummary(view)}
      </span>
      {Object.entries(view?.values ?? {}).map(([key, value]) => (
        <code key={key} data-scope-value={key}>
          {settingLine(key, value)}
        </code>
      ))}
      {structureLocked(scopes, view) && (
        <span className="dim">add, remove and wire cards {scoped ? "with scope: none" : "without the step"}</span>
      )}
    </span>
  );
}
