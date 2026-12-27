import { Component, type ReactNode } from "react";
import i18n from "../i18n";
import { LoadTimeoutError } from "../lib/loadTimeout";

interface Props {
  children: ReactNode;
  inline?: boolean;
  onDismiss?: () => void;
}

// React.lazy caches rejected imports. Reloading on demand also fetches the
// current entry point after a deployment that removed the old chunks.
export default class AppErrorBoundary extends Component<Props> {
  state = { failed: false, timedOut: false };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, timedOut: error instanceof LoadTimeoutError };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { inline, onDismiss } = this.props;
    const t = i18n.getFixedT(document.documentElement.lang);
    const message = (
      <div className="app-load-error" role="alert">
        {t(this.state.timedOut ? "state.loadTimeout" : "state.pageError")}
        <div className="flex justify-center">
          <button type="button" onClick={() => window.location.reload()}>
            {t("state.retry")}
          </button>
          {onDismiss && <button type="button" onClick={onDismiss}>{t("common.cancel")}</button>}
        </div>
      </div>
    );
    if (onDismiss) {
      return <div className="fixed inset-x-0 top-1/3 z-[60] grid justify-center drop-shadow-xl">{message}</div>;
    }
    return inline ? (
      <div className="app-page grid place-items-center">{message}</div>
    ) : (
      <main className="app-bg grid min-h-screen place-items-center">{message}</main>
    );
  }
}
