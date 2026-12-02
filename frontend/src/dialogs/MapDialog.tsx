/**
 * The map editor: the entries of a map parameter (a `RunConfig`'s `settings`, an `environment`) as rows of a name and
 * a value, the value as the graph's text spells it (`"${standardize.workers}"`, `!ref:knobs.stop`, `auto`). Add, change
 * and remove rows; OK writes them as ONE edit (`POST …/map`), and a refusal stays in the dialog. A value written over
 * several lines is shown and kept, never edited here. Escape cancels.
 */
import { useEffect, useState } from "react";
import { rowsProblem, rowsToSend, type MapRow } from "../maps";
import { Modal } from "./Modal";

export interface MapAsk {
  node: string;
  param: string;
}

interface MapDialogProps {
  ask: MapAsk;
  /** The entries as the graph's text spells them (`GET …/map`). */
  load: () => Promise<MapRow[]>;
  /** Write the rows; the refusal's message, or `null` once written. */
  save: (rows: { key: string; text: string }[]) => Promise<string | null>;
  onClose: () => void;
}

export function MapDialog({ ask, load, save, onClose }: MapDialogProps) {
  const [rows, setRows] = useState<MapRow[] | null>(null);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    load().then(
      (loaded) => live && setRows(loaded),
      (exc: unknown) => live && (setRows([]), setProblem(exc instanceof Error ? exc.message : String(exc))),
    );
    return () => {
      live = false;
    };
  }, [load]);
  const change = (index: number, part: Partial<MapRow>) =>
    setRows((all) => (all ?? []).map((row, at) => (at === index ? { ...row, ...part } : row)));
  const ok = async () => {
    if (rows === null) return;
    const sent = rowsToSend(rows);
    const local = rowsProblem(sent);
    if (local) return setProblem(local);
    setSaving(true);
    const refused = await save(sent);
    setSaving(false);
    if (refused === null) onClose();
    else setProblem(refused);
  };
  return (
    <Modal
      title={`${ask.node}.${ask.param}`}
      kind="map"
      wide
      onCancel={onClose}
      footer={
        <>
          <button type="button" className="button" data-map-cancel onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="button primary" data-map-ok disabled={rows === null || saving} onClick={() => void ok()}>
            OK
          </button>
        </>
      }
    >
      <p className="modal-message">
        A name and a value per row; the value is YAML — a word, a number, <code>"$&#123;card.key&#125;"</code>,{" "}
        <code>!ref:card.key</code>.
      </p>
      {rows === null ? (
        <p className="modal-message">loading…</p>
      ) : (
        <div className="map-rows" data-map-rows={rows.length}>
          {rows.map((row, index) => (
            <div className="map-row" key={index} data-map-row={index}>
              <input
                className="map-key"
                data-map-key={index}
                value={row.key}
                placeholder="name"
                autoFocus={index === rows.length - 1 && row.key === ""}
                onChange={(event) => change(index, { key: event.target.value })}
              />
              {row.lines ? (
                <pre className="map-value ro" data-map-value={index} title="written over several lines — change it in the text tab">
                  {row.text}
                </pre>
              ) : (
                <input
                  className="map-value"
                  data-map-value={index}
                  value={row.text}
                  placeholder="value"
                  onChange={(event) => change(index, { text: event.target.value })}
                  onKeyDown={(event) => event.key === "Enter" && void ok()}
                />
              )}
              <button
                type="button"
                className="map-remove"
                data-map-remove={index}
                title="take this entry out"
                onClick={() => setRows((all) => (all ?? []).filter((_row, at) => at !== index))}
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            className="button map-add"
            data-map-add
            onClick={() => setRows((all) => [...(all ?? []), { key: "", text: "", lines: false }])}
          >
            + add an entry
          </button>
        </div>
      )}
      {problem && (
        <p className="modal-problem" data-map-problem>
          {problem}
        </p>
      )}
    </Modal>
  );
}
