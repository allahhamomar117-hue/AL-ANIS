import { Component, type ReactNode } from "react";
import i18n from "../i18n";
import { LoadTimeoutError } from "../lib/loadTimeout";

// React.lazy caches rejected imports. Reloading on demand also fetches the
// current entry point after a deployment that removed the old chunks.
export default class AppErrorBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false, timedOut: false };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, timedOut: error instanceof LoadTimeoutError };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const t = i18n.getFixedT(document.documentElement.lang);
    return (
      <main className="app-bg grid min-h-screen place-items-center">
        <div className="app-load-error" role="alert">
          {t(this.state.timedOut ? "state.loadTimeout" : "state.pageError")}
          <button type="button" onClick={() => window.location.reload()}>
            {t("state.retry")}
          </button>
        </div>
      </main>
    );
  }
}
