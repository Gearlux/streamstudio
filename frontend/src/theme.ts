/**
 * The page's theme: dark, light, or automatic — the browser's own (`prefers-color-scheme`), followed as it changes.
 *
 * The theme in force is `<html data-theme="dark|light">`, which `styles.css` reads (a palette per theme). It is decided
 * in this order:
 *
 * 1. a page shown in a frame of a page of the SAME origin that has a theme — the editor mounted in a host's app, in its
 *    tab or its settings panel — follows THAT page's `<html data-theme>`, as it changes: the host's switch decides;
 * 2. otherwise the person's choice on this browser (`localStorage`, {@link THEME_KEY}): auto, light or dark — the
 *    standalone editor's switch in the bar sets it;
 * 3. `auto` when nothing is kept: the browser's own.
 *
 * These are the rules of the serving framework's `theme.js`, which the host pages load; the editor's page carries its
 * own copy because a host serves the framework's files beside ITS page, never beside the editor's.
 */
import { useSyncExternalStore } from "react";

export type ThemeChoice = "auto" | "light" | "dark";
export type Theme = "light" | "dark";

export const THEME_KEY = "streamstudio:theme";
export const THEME_CHOICES: readonly ThemeChoice[] = ["auto", "light", "dark"];

/** The theme a host page's root says it is in, or `null` (no host, another origin, a host without a theme). */
export function hostTheme(win: Window): Theme | null {
  try {
    if (!win.frameElement) return null;
    const theme = win.parent.document.documentElement.dataset.theme;
    return theme === "light" || theme === "dark" ? theme : null;
  } catch {
    return null;  // another origin's frame: its page cannot be read
  }
}

/** The choice kept in `storage`, `auto` when none (or none that reads as one). */
export function keptChoice(storage: Pick<Storage, "getItem"> | null): ThemeChoice {
  try {
    const kept = storage?.getItem(THEME_KEY);
    return THEME_CHOICES.includes(kept as ThemeChoice) ? (kept as ThemeChoice) : "auto";
  } catch {
    return "auto";
  }
}

/** The theme in force: the host's, else the choice, `auto` meaning the browser's own. */
export function themeInForce(host: Theme | null, choice: ThemeChoice, prefersLight: boolean): Theme {
  if (host) return host;
  if (choice === "auto") return prefersLight ? "light" : "dark";
  return choice;
}

export interface ThemeState {
  /** The person's choice (what the switch shows lit). */
  choice: ThemeChoice;
  /** The theme in force. */
  theme: Theme;
  /** Whether a host page decides (the switch is then not shown). */
  hosted: boolean;
}

let state: ThemeState = { choice: "auto", theme: "dark", hosted: false };
let picked: ThemeChoice | null = null;  // held here too: a browser that keeps nothing still shows the choice
const listeners = new Set<() => void>();
let started = false;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function apply(): void {
  const host = hostTheme(window);
  const choice = picked ?? keptChoice(storage());
  const theme = themeInForce(host, choice, window.matchMedia("(prefers-color-scheme: light)").matches);
  const root = document.documentElement;
  root.dataset.theme = theme;
  if (host) root.dataset.themeHost = "";
  else delete root.dataset.themeHost;
  if (state.choice !== choice || state.theme !== theme || state.hosted !== (host !== null)) {
    state = { choice, theme, hosted: host !== null };
    listeners.forEach((listener) => listener());
  }
}

/** Decide the theme now and follow every change: the browser's, another tab's choice, the host page's. Once. */
export function startTheme(): void {
  if (started) return;
  started = true;
  window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", apply);
  window.addEventListener("storage", (event) => {
    if (event.key !== THEME_KEY) return;
    picked = null;
    apply();
  });
  try {
    if (window.frameElement) {
      new MutationObserver(apply).observe(window.parent.document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme"],
      });
    }
  } catch {
    /* another origin's frame: nothing to follow */
  }
  apply();
}

/** The switch's choice: kept in the browser and applied at once. */
export function chooseTheme(choice: ThemeChoice): void {
  picked = choice;
  try {
    storage()?.setItem(THEME_KEY, choice);
  } catch {
    /* a full or blocked storage: held until a reload */
  }
  apply();
}

/** The theme, for a component: drawn again when it changes. */
export function useTheme(): ThemeState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
