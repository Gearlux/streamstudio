/**
 * Open in VS Code, and reading the graph again once the person is back at the page — the words and the one rule. The
 * server starts VS Code on its own machine (`POST …/vscode`); the page only asks, and reads what the editor holds when
 * it gets the focus back (the server reads a file saved in another editor again while nothing is unsaved).
 */
import type { OpenedInVsCode } from "./api";
import type { AskRequest } from "./dialogs/AskDialog";
import type { Graph } from "./model";

/** Asked before opening a graph that holds unsaved changes: VS Code shows the file on disk. */
export function saveFirstQuestion(file: string): AskRequest {
  return {
    title: `Save ${file} first?`,
    message:
      "VS Code opens the file on disk, which does not hold the unsaved changes. While anything is unsaved the editor " +
      "keeps its own copy: what you save in VS Code shows here only once nothing is unsaved.",
    confirm: "Save and open",
    other: "Open without saving",
  };
}

/** What opened where — and, for a graph the folder holds no copy of, that it is the host's own file. */
export function openedMessage(opened: OpenedInVsCode): string {
  const where = opened.line > 0 ? `${opened.file}:${opened.line}` : opened.file;
  const said = `opened ${where} in VS Code`;
  return opened.shipped ? `${said} — the file the host ships: an edit there changes that file` : said;
}

export const readAgainMessage = (file: string): string => `${file} changed — read again`;

export const changedUnderUnsavedMessage = (file: string): string =>
  `${file} changed on disk while the editor holds unsaved changes of it — Revert to load the file`;

/** Whether `fresh` draws or reads differently from `shown`: its text, or the model (an included file, a setting). */
export const differs = (shown: Graph, fresh: Graph): boolean =>
  fresh.text !== shown.text || JSON.stringify(fresh.model) !== JSON.stringify(shown.model);
