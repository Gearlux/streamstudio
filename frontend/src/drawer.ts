/**
 * portail's DRAWER of plots — `Portail.drawPayload`, the script every page built on portail draws a payload with (a
 * series as lines, a scatter as points, a table), loaded once, from beside the editor's routes (`GET
 * api/plots/drawer.js`): a host that mounts the editor serves no portail file of its own under the editor's address.
 *
 * The script reads `Portail.escape` from portail's page shell, which a page in a host has not loaded: the page gives
 * it one first when there is none.
 */
import type { Json } from "./model";

/** The drawer's address, RELATIVE to the page (a path proxy serves the page under a prefix). */
export const DRAWER_SCRIPT = "api/plots/drawer.js";

type DrawPayload = (payload: Json, options?: Record<string, unknown>) => string;

interface PortailGlobal {
  escape?: (text: unknown) => string;
  drawPayload?: DrawPayload;
}

/** Text written into HTML as text: what portail's shell answers as `Portail.escape`. */
export const escapeHtml = (text: unknown): string =>
  String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

let loading: Promise<DrawPayload> | null = null;

/** portail's `drawPayload`, the script loaded on first need; a script that cannot be loaded is asked again next time. */
export function payloadDrawer(): Promise<DrawPayload> {
  const portail = ((window as unknown as { Portail?: PortailGlobal }).Portail ??= {});
  portail.escape ??= escapeHtml;
  if (portail.drawPayload !== undefined) return Promise.resolve(portail.drawPayload);
  loading ??= new Promise<DrawPayload>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = DRAWER_SCRIPT;
    script.dataset.drawer = "payloads";
    script.onload = () =>
      portail.drawPayload !== undefined ? resolve(portail.drawPayload) : reject(new Error(`${DRAWER_SCRIPT} defined no drawPayload`));
    script.onerror = () => reject(new Error(`the plot drawer ${DRAWER_SCRIPT} could not be loaded`));
    document.head.appendChild(script);
  }).catch((exc: unknown) => {
    loading = null;
    document.querySelector("script[data-drawer=payloads]")?.remove();
    throw exc;
  });
  return loading;
}
