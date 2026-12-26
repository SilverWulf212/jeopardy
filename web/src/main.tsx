import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { HostKeyPage } from "./components/HostKey";
import "./styles/globals.css";

// Umami analytics (self-hosted): set VITE_UMAMI_URL + VITE_UMAMI_WEBSITE_ID to enable.
const umamiUrl = import.meta.env.VITE_UMAMI_URL as string | undefined;
const umamiId = import.meta.env.VITE_UMAMI_WEBSITE_ID as string | undefined;
if (umamiUrl && umamiId && !document.querySelector('script[data-website-id]')) {
  const s = document.createElement("script");
  s.defer = true;
  s.src = `${umamiUrl.replace(/\/$/, "")}/script.js`;
  s.dataset.websiteId = umamiId;
  document.head.appendChild(s);
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error("[app] render error", error);
  }
  resetSavedData = () => {
    try {
      localStorage.removeItem("j-players");
      localStorage.removeItem("j-board-id");
    } catch {}
    window.location.reload();
  };
  render() {
    if (this.state.error) {
      return (
        <div className="min-h-full flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-white/15 bg-stage-ink p-6 text-center">
            <div className="font-value tracking-[0.3em] text-gold text-sm">STAGE INTERRUPTION</div>
            <h1 className="font-display text-2xl font-bold mt-2">Something went wrong.</h1>
            <p className="text-white/75 text-sm mt-2">
              Reload to keep playing. If it keeps happening, reset the saved setup data.
            </p>
            <div className="flex justify-center gap-2 mt-5 flex-wrap">
              <button
                onClick={() => window.location.reload()}
                className="px-5 py-2.5 rounded-xl bg-gold text-black font-bold min-h-11"
              >
                Reload
              </button>
              <button
                onClick={this.resetSavedData}
                className="px-5 py-2.5 rounded-xl bg-white/10 border border-white/20 font-semibold min-h-11"
              >
                Reset saved data
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const hostParam = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("host") : null;
const hostBoardId = hostParam && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(hostParam) ? hostParam : null;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {hostBoardId ? <HostKeyPage boardId={hostBoardId} /> : <App />}
    </ErrorBoundary>
  </React.StrictMode>
);
