import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { startTheme } from "./theme";

// The theme before the first draw, so the page never shows the other one first.
startTheme();

/** Tell the server's log what the page failed at, and show it in the page: a page that fails to draw is white. */
function report(kind: string, exc: unknown): void {
  const error = exc instanceof Error ? exc : new Error(String(exc));
  const text = `${error.name}: ${error.message}`;
  console.error(`streamstudio: ${kind}`, exc);
  try {
    void fetch("api/client-log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, message: text, stack: error.stack ?? "", page: location.href }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* the log is best effort */
  }
}

/** Draws the failure instead of nothing when a render throws. */
class FailedPage extends React.Component<{ children: React.ReactNode }, { failure: Error | null }> {
  state = { failure: null as Error | null };
  static getDerivedStateFromError(failure: Error) {
    return { failure };
  }
  componentDidCatch(failure: Error) {
    report("render", failure);
  }
  render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    return (
      <div role="alert" style={{ padding: 16, fontFamily: "monospace", whiteSpace: "pre-wrap" }}>
        <b>The editor's page failed to draw.</b>
        {`\n${failure.name}: ${failure.message}\n\n${failure.stack ?? ""}\n\nThe server's log has it too.`}
      </div>
    );
  }
}

window.addEventListener("error", (event) => report("error", event.error ?? event.message));
window.addEventListener("unhandledrejection", (event) => report("rejection", event.reason));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <FailedPage>
      <App />
    </FailedPage>
  </React.StrictMode>,
);
