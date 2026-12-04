/**
 * The bar's scope chooser: the scopes the shown graph is drawn and run under, one tick box per scope it declares
 * (`scopes.ts`). A config opened from a workflow step starts under the scopes the step passes on; ticking here changes
 * them for that config alone. A graph that declares no scope shows no chooser.
 *
 * Hooks: `data-scope-chooser` (its button, `data-scopes` = the ticked ones joined by `,`), `data-scope-option=<name>`.
 */
import { useEffect, useRef, useState } from "react";
import { scopeLabel, toggled } from "../scopes";

type Props = {
  declared: string[];
  scopes: string[];
  onScopes: (scopes: string[]) => void;
  /** The scopes the workflow step the graph was opened from passes on — marked in the list. */
  passed?: string[];
};

export function ScopeChooser({ declared, scopes, onScopes, passed }: Props): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event: MouseEvent): void => {
      if (box.current !== null && !box.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", away);
    return () => window.removeEventListener("mousedown", away);
  }, [open]);
  if (declared.length === 0) return null;
  return (
    <span className="scope-chooser" ref={box}>
      <button
        type="button"
        className={`bar-button${scopes.length > 0 ? " on" : ""}`}
        data-scope-chooser
        data-scopes={scopes.join(",")}
        aria-expanded={open}
        title="the scopes this graph is drawn and run under"
        onClick={() => setOpen((was) => !was)}
      >
        scope: {scopeLabel(scopes)} ▾
      </button>
      {open && (
        <span className="scope-list" role="menu">
          {declared.map((scope) => (
            <label key={scope} className="scope-option">
              <input
                type="checkbox"
                data-scope-option={scope}
                checked={scopes.includes(scope)}
                onChange={(event) => onScopes(toggled(scopes, scope, event.target.checked, declared))}
              />
              {scope}
              {passed?.includes(scope) && <span className="dim"> · passed on</span>}
            </label>
          ))}
        </span>
      )}
    </span>
  );
}
