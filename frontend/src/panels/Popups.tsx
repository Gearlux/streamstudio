/**
 * The run panel's popups — floating windows over the canvas, each showing ONE entry of ONE traced node, that STAY
 * open while the person runs the next record, steps or reruns a node, and show that run's entry each time (`popups.ts`).
 *
 * - A VIEW popup (`data-popup-kind="view"`) draws the entry by an installed drawing view — a signal as its
 *   spectrogram, its regions and masks on it: recordstream's PNG (`POST api/runs/<run>/view`), at the popup's own
 *   size, with the axes it lies on, its layers to switch (boxes on, masks off until asked), and the view's settings
 *   (a trial: never written). It
 *   asks again whenever the run, the node's generation, a setting, a layer or its size changes (`drawnKey`). Under
 *   the drawing it shows the entry's PLOTS — the plot graphs an installed package offers for its type, run over the
 *   entry (`POST api/runs/<run>/plot`) and drawn by portail's drawer — each asked again for each run (`plotKey`).
 *   The drawing's `layers` switch its picture (a spectrogram: off, its boxes lie on black), its boxes and its
 *   masks; the `plots` row switches each plot on and off (`data-popup-show`), and a plot's lines under it.
 * - A TREE popup (`data-popup-kind="tree"`) opens a mapping or a list — the trace's own summary of it, arrays
 *   summarised — as a tree whose branches fold.
 *
 * A popup is dragged by its title, resized by its corner, closed by ×; a click brings it to the front. It lives
 * outside the side panel, so switching the panel's tab leaves it open.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { drawPlot, drawView, viewsOf, type DrawnView, type PlotOffer, type PlottedEntry, type Run, type ViewOffer } from "../api";
import { payloadDrawer } from "../drawer";
import { ranOn } from "../host";
import type { Json } from "../model";
import {
  axisLine,
  drawingShown,
  drawnKey,
  isTree,
  layerOn,
  legendOf,
  plotKey,
  settingValue,
  startingPlace,
  summaryIn,
  swatchName,
  switchableLines,
  withLines,
  withPrefix,
  type Popup,
} from "../popups";

export interface PopupsProps {
  run: Run | null;
  popups: Popup[];
  onClose: (id: string) => void;
  onFront: (id: string) => void;
}

export function Popups({ run, popups, onClose, onFront }: PopupsProps) {
  // where each popup was first opened: kept by id, so the order changing (a click bringing one forward) moves none
  const places = useRef(new Map<string, { x: number; y: number }>());
  return (
    <>
      {popups.map((popup, index) => {
        if (!places.current.has(popup.id)) {
          places.current.set(popup.id, startingPlace(places.current.size, { width: window.innerWidth, height: window.innerHeight }));
        }
        const place = places.current.get(popup.id)!;
        return (
          <Floating
            key={popup.id}
            popup={popup}
            run={run}
            z={100 + index}
            start={place}
            onMoved={(at) => places.current.set(popup.id, at)}
            onClose={() => {
              places.current.delete(popup.id);
              onClose(popup.id);
            }}
            onFront={() => onFront(popup.id)}
          >
            {popup.kind === "view" ? <ViewBody popup={popup} run={run} /> : <TreeBody popup={popup} run={run} />}
          </Floating>
        );
      })}
    </>
  );
}

function Floating({
  popup,
  run,
  z,
  start,
  onMoved,
  onClose,
  onFront,
  children,
}: {
  popup: Popup;
  run: Run | null;
  z: number;
  start: { x: number; y: number };
  onMoved: (at: { x: number; y: number }) => void;
  onClose: () => void;
  onFront: () => void;
  children: ReactNode;
}) {
  const [at, setAt] = useState(start);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const grab = (event: ReactPointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    drag.current = { dx: event.clientX - at.x, dy: event.clientY - at.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    if (drag.current === null) return;
    const next = {
      x: Math.min(Math.max(0, event.clientX - drag.current.dx), window.innerWidth - 80),
      y: Math.min(Math.max(0, event.clientY - drag.current.dy), window.innerHeight - 30),
    };
    setAt(next);
    onMoved(next);
  };
  const what = popup.kind === "view" ? popup.view ?? "view" : "tree";
  return (
    <div
      className="popup"
      data-popup={popup.id}
      data-popup-kind={popup.kind}
      data-popup-entry={popup.entry}
      style={{ left: at.x, top: at.y, zIndex: z }}
      onPointerDown={onFront}
      role="dialog"
      aria-label={`${popup.entry} of ${popup.node}`}
    >
      <header
        className="popup-title"
        onPointerDown={grab}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        title="drag to move"
      >
        <span className="popup-name">
          {popup.node} · {popup.side} · <b>{popup.entry}</b> <span className="dim">{what}</span>
        </span>
        <span className="popup-record" data-popup-record>
          {run ? ranOn(run) : "no run"}
        </span>
        <button className="popup-close" data-action="close-popup" title="close" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="popup-body">{children}</div>
    </div>
  );
}

// ---- the view popup -----------------------------------------------------------------------------------------------

/** The size the drawing is asked at: the box it is drawn in, kept to whole tens so a drag asks again only now and then. */
function useBoxSize(box: React.RefObject<HTMLDivElement | null>): [number, number] {
  const [size, setSize] = useState<[number, number]>([520, 360]);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    let timer: number | undefined;
    const observer = new ResizeObserver(([seen]) => {
      if (seen.contentRect.width === 0 || seen.contentRect.height === 0) return; // hidden: the drawing is switched off
      const width = Math.max(40, Math.round(seen.contentRect.width / 10) * 10);
      const height = Math.max(40, Math.round(seen.contentRect.height / 10) * 10);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setSize((was) => (was[0] === width && was[1] === height ? was : [width, height])), 150);
    });
    observer.observe(element);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [box]);
  return size;
}

function ViewBody({ popup, run }: { popup: Popup; run: Run | null }) {
  const [offers, setOffers] = useState<ViewOffer[] | null>(null);
  const [plots, setPlots] = useState<PlotOffer[]>([]);
  /** The plots the person switched on or off (`layerOn`: the rest are shown). */
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [view, setView] = useState(popup.view ?? "");
  const [typed, setTyped] = useState<Record<string, string>>({});
  /** The layers the person switched on or off; the rest are as the server draws them (boxes on, masks off). */
  const [layers, setLayers] = useState<Record<string, boolean>>({});
  const [drawn, setDrawn] = useState<DrawnView | null>(null);
  /** The `drawnKey` the drawing shown answers: equal to the current one once the popup has caught up. */
  const [drawnFor, setDrawnFor] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const size = useBoxSize(box);
  const present = run !== null && summaryIn(run, popup.node, popup.side, popup.entry) !== undefined;

  // the views that draw the entry in THIS run (the list may differ from one run to the next: another node, a rerun)
  const runId = run?.run ?? "";
  useEffect(() => {
    if (!present) return;
    let live = true;
    viewsOf(runId, popup.node, popup.side)
      .then((answer) => {
        if (!live) return;
        setOffers(answer.entries[popup.entry] ?? []);
        setPlots(answer.plots?.[popup.entry] ?? []);
      })
      .catch((exc: unknown) => live && setError(exc instanceof Error ? exc.message : String(exc)));
    return () => {
      live = false;
    };
  }, [runId, present, popup.node, popup.side, popup.entry]);

  const offer = offers?.find((one) => one.name === view) ?? offers?.[0];
  const settings = useMemo(() => {
    const sent: Record<string, Json> = {};
    for (const setting of offer?.settings ?? []) {
      const value = settingValue(typed[setting.name] ?? "", setting.type);
      if (value !== undefined) sent[setting.name] = value;
    }
    return sent;
  }, [offer, typed]);
  // the drawing is asked for while one of its layers is on: the picture, a set of boxes, a mask
  const pictured = offer !== undefined && drawingShown(drawn?.layers, layers);
  const legend = legendOf(drawn?.layers, layers);
  const key = offer && present && pictured ? drawnKey(run, popup.node, offer.name, settings, layers, size) : "";

  useEffect(() => {
    if (key === "" || run === null || offer === undefined) return;
    let live = true;
    const asked = key;
    setBusy(true);
    drawView(run.run, {
      node: popup.node,
      entry: popup.entry,
      view: offer.name,
      side: popup.side,
      settings,
      width: size[0],
      height: size[1],
      layers,
    })
      .then((answer) => {
        if (!live) return;
        setDrawn(answer);
        setDrawnFor(asked);
        setError(null);
      })
      .catch((exc: unknown) => {
        if (!live) return;
        setError(exc instanceof Error ? exc.message : String(exc));
        setDrawnFor(asked);
      })
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
    // `key` holds everything the drawing depends on
  }, [key]);

  return (
    <div className="popup-view" data-busy={busy ? "true" : undefined} data-drawn={drawnFor !== "" && drawnFor === key ? "current" : "stale"} data-run={runId}>
      {offers !== null && offers.length > 1 && (
        <label className="popup-row">
          view
          <select data-popup-view value={offer?.name ?? ""} onChange={(event) => setView(event.target.value)}>
            {offers.map((one) => (
              <option key={one.name} value={one.name} title={one.doc}>
                {one.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {present && plots.length > 0 && (
        <div className="popup-row popup-shown" data-popup-shown>
          plots
          {plots.map(
            (layer) => (
              <button
                key={layer.name}
                className="popup-chip"
                data-popup-show={layer.name}
                aria-pressed={layerOn(shown, layer.name)}
                title={layer.title}
                onClick={() => setShown((was) => ({ ...was, [layer.name]: !layerOn(was, layer.name) }))}
              >
                {layer.name}
              </button>
            ),
          )}
        </div>
      )}
      <div className="popup-stage" hidden={present && offers !== null && !pictured}>
        <div className="popup-picture" ref={box}>
          {!present ? (
            <p className="dim">
              {run === null ? "Run a record to draw it." : `This run has no ${popup.side} entry ${popup.entry} at ${popup.node}.`}
            </p>
          ) : offers !== null && offers.length === 0 ? (
            <p className="dim">No installed view draws {popup.entry} in this run.</p>
          ) : drawn !== null ? (
            <img data-popup-picture alt={`${popup.entry} drawn by ${drawn.view}`} src={drawn.png} />
          ) : (
            <p className="dim">drawing…</p>
          )}
        </div>
        {drawn !== null && present && legend.length > 0 && (
          <aside className="popup-legend" data-popup-legend title="what each colour on the drawing stands for">
            {legend.map((one) => (
              <div key={one.name} className="popup-legend-layer" data-popup-legend-layer={one.name}>
                <div className="popup-legend-name">{one.name}</div>
                {one.rows.map((row) => (
                  <div
                    key={String(row.value ?? row.label)}
                    className="popup-legend-row"
                    data-popup-legend-row={swatchName(row.label)}
                    style={{ "--swatch": row.colour } as CSSProperties}
                    title={`${swatchName(row.label)} in ${one.name}: drawn in ${row.colour}`}
                  >
                    {swatchName(row.label)}
                  </div>
                ))}
              </div>
            ))}
          </aside>
        )}
      </div>
      {error && present && <pre className="run-error">{error}</pre>}
      {drawn !== null && present && pictured && (
        <div className="popup-axes" data-popup-axes>
          <span title="across">→ {axisLine(drawn.x)}</span>
          <span title="down">↓ {axisLine(drawn.y)}</span>
          {drawn.low !== null && drawn.high !== null && (
            <span title="the range its colours span">
              {withPrefix(drawn.low, "")} … {withPrefix(drawn.high, "")}
            </span>
          )}
        </div>
      )}
      {drawn !== null && present && drawn.layers.length > 0 && (
        <div className="popup-row popup-layers" data-popup-layers>
          layers
          {drawn.layers.map((layer) => (
            <label key={layer.name} title={layer.kind}>
              <input
                type="checkbox"
                data-popup-layer={layer.name}
                checked={layers[layer.name] ?? layer.shown}
                onChange={(event) => {
                  const shown = event.target.checked;
                  setLayers((was) => ({ ...was, [layer.name]: shown }));
                }}
              />
              {layer.name}
            </label>
          ))}
        </div>
      )}
      {present && plots.some((plot) => layerOn(shown, plot.name)) && (
        <div className="popup-plots" data-popup-plots>
          {plots
            .filter((plot) => layerOn(shown, plot.name))
            .map((plot) => (
              <PlotPane key={plot.name} popup={popup} run={run} plot={plot} />
            ))}
        </div>
      )}
      {offer !== undefined && pictured && offer.settings.length > 0 && (
        <details className="popup-settings">
          <summary>{offer.name} settings — tried here, never written</summary>
          {offer.settings.map((setting) => (
            <label className="popup-row" key={setting.name} title={setting.doc}>
              <span>{setting.name}</span>
              {setting.choices !== null ? (
                <select
                  data-popup-setting={setting.name}
                  value={typed[setting.name] ?? String(setting.default ?? "")}
                  onChange={(event) => setTyped((was) => ({ ...was, [setting.name]: event.target.value }))}
                >
                  {setting.choices.map((choice) => (
                    <option key={String(choice)} value={String(choice)}>
                      {String(choice)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  data-popup-setting={setting.name}
                  placeholder={setting.default === null ? "" : String(setting.default)}
                  defaultValue={typed[setting.name] ?? ""}
                  onKeyDown={(event) => {
                    event.stopPropagation(); // the canvas's keys (Delete, P …) are not this field's
                    if (event.key === "Enter") {
                      const text = event.currentTarget.value;
                      setTyped((was) => ({ ...was, [setting.name]: text }));
                    }
                  }}
                  onBlur={(event) => {
                    const text = event.currentTarget.value;
                    setTyped((was) => (was[setting.name] === text ? was : { ...was, [setting.name]: text }));
                  }}
                />
              )}
            </label>
          ))}
        </details>
      )}
    </div>
  );
}

// ---- a plot under the drawing ------------------------------------------------------------------------------------

/** One plot of the entry: the plot graph run over this run's entry, drawn by portail's drawer, its lines switched here. */
function PlotPane({ popup, run, plot }: { popup: Popup; run: Run | null; plot: PlotOffer }) {
  const [answer, setAnswer] = useState<PlottedEntry | null>(null);
  const [answeredFor, setAnsweredFor] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [draw, setDraw] = useState<((payload: Json) => string) | null>(null);
  /** The lines the person switched off, kept from run to run. */
  const [off, setOff] = useState<string[]>([]);
  const key = plotKey(run, popup.node, plot.name);

  useEffect(() => {
    let live = true;
    payloadDrawer().then(
      (drawer) => live && setDraw(() => drawer),
      (exc: unknown) => live && setError(exc instanceof Error ? exc.message : String(exc)),
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (key === "" || run === null) return;
    let live = true;
    drawPlot(run.run, { node: popup.node, entry: popup.entry, plot: plot.name, side: popup.side })
      .then((plotted) => {
        if (!live) return;
        setAnswer(plotted);
        setError(null);
        setAnsweredFor(key);
      })
      .catch((exc: unknown) => {
        if (!live) return;
        setError(exc instanceof Error ? exc.message : String(exc));
        setAnsweredFor(key);
      });
    return () => {
      live = false;
    };
    // `key` holds everything the plot depends on
  }, [key]);

  const lines = answer === null ? [] : switchableLines(answer.payload);
  const kept = answer === null ? null : withLines(answer.payload, off);
  const html = useMemo(() => (draw !== null && kept !== null ? draw(kept) : ""), [draw, kept]);
  return (
    <section
      className="popup-plot"
      data-popup-plot={plot.name}
      data-drawn={answeredFor !== "" && answeredFor === key ? "current" : "stale"}
      title={plot.title}
    >
      <header className="popup-plot-name">{plot.name}</header>
      {error !== null ? (
        <pre className="run-error">{error}</pre>
      ) : answer === null || draw === null ? (
        <p className="dim">plotting…</p>
      ) : kept === null ? (
        <p className="dim">every line is switched off</p>
      ) : (
        <div className="popup-plot-drawing" dangerouslySetInnerHTML={{ __html: html }} />
      )}
      {lines.length > 0 && (
        <div className="popup-row popup-lines">
          {lines.map((line) => (
            <button
              key={line}
              className="popup-chip"
              data-popup-line={line}
              aria-pressed={!off.includes(line)}
              onClick={() => setOff((was) => (was.includes(line) ? was.filter((one) => one !== line) : [...was, line]))}
            >
              {line}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

// ---- the tree popup -----------------------------------------------------------------------------------------------

function TreeBody({ popup, run }: { popup: Popup; run: Run | null }) {
  const summary = summaryIn(run, popup.node, popup.side, popup.entry);
  if (summary === undefined || !isTree(summary)) {
    return (
      <p className="dim">
        {run === null ? "Run a record to show it." : `This run has no ${popup.side} entry ${popup.entry} at ${popup.node}.`}
      </p>
    );
  }
  return (
    <div className="popup-tree" data-popup-tree>
      <Branch name={popup.entry} value={summary.value as Json} depth={0} />
    </div>
  );
}

/** An array the trace summarised (`{shape, dtype, …}`): one line, never a branch of numbers. */
const isArraySummary = (value: Json): boolean =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Array.isArray(value.shape) && typeof value.dtype === "string";

function arrayLine(value: Record<string, Json>): string {
  const shape = (value.shape as Json[]).join("×");
  const range =
    value.min !== undefined ? ` ${value.min} … ${value.max}` : value.abs_min !== undefined ? ` |${value.abs_min} … ${value.abs_max}|` : "";
  return `array ${shape} ${value.dtype}${range}`;
}

function Leaf({ value }: { value: Json }) {
  const kind = value === null ? "null" : typeof value;
  return <span className={`tree-leaf tree-${kind}`}>{typeof value === "string" ? JSON.stringify(value) : String(value)}</span>;
}

function Branch({ name, value, depth }: { name: string; value: Json; depth: number }) {
  const [open, setOpen] = useState(depth < 2);
  const label = <span className="tree-key">{name}</span>;
  if (value === null || typeof value !== "object") {
    return (
      <div className="tree-row" data-tree-key={name}>
        {label}: <Leaf value={value} />
      </div>
    );
  }
  if (isArraySummary(value)) {
    return (
      <div className="tree-row" data-tree-key={name}>
        {label}: <span className="tree-array">{arrayLine(value as Record<string, Json>)}</span>
      </div>
    );
  }
  const children: [string, Json][] = Array.isArray(value)
    ? value.map((child, index) => [String(index), child])
    : Object.entries(value as Record<string, Json>);
  const count = Array.isArray(value) ? `[${children.length}]` : `{${children.length}}`;
  return (
    <div className="tree-branch" data-tree-key={name} data-open={open ? "true" : "false"}>
      <button className="tree-toggle" onClick={() => setOpen((was) => !was)} aria-expanded={open}>
        {open ? "▾" : "▸"}
      </button>
      {label} <span className="dim">{count}</span>
      {open && (
        <div className="tree-children">
          {children.map(([key, child]) => (
            <Branch key={key} name={key} value={child} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}
