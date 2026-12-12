import { applyNativeChromeFlag } from "./lib/platform";
import { initTheme, startThemeSync } from "./lib/theme";
import { observeTimelinePointers } from "./lib/timelineDiagnostics";
import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "motion/react";
import App from "./App";
import "./styles.css";

// Resolve the stored appearance before anything paints, so the first frame
// already uses the right palette instead of flashing the light one.
initTheme();
startThemeSync();

// Suppress WebView navigation menus while keeping native editing actions.
// Run after React handlers so custom task menus keep their normal behavior.
document.addEventListener("contextmenu", (event) => {
  const target = event.target;
  const element = target instanceof Element ? target : null;
  if (element?.closest("input, textarea") ||
      (element instanceof HTMLElement && element.isContentEditable) ||
      element?.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')) return;
  event.preventDefault();
});

// The dev mock has to be installed before the app renders. Otherwise the
// first queries can reach a window without `__TAURI_INTERNALS__`, and effects
// that check for it (such as the initial sync request) would silently decide
// they are not running inside Tauri.
async function bootstrap() {
  if (import.meta.env.DEV && !(window as any).__TAURI_INTERNALS__) {
    const { installTauriMock } = await import("./mockTauri");
    installTauriMock();
  }

  const TodayWindow = new URLSearchParams(window.location.search).get("window") === "today"
    ? (await import("./components/TodayWindow")).default : null;
  if (TodayWindow) document.documentElement.dataset.window = "today";
  else observeTimelinePointers();
  applyNativeChromeFlag();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <MotionConfig reducedMotion="user">
        {TodayWindow ? <TodayWindow /> : <App />}
      </MotionConfig>
    </React.StrictMode>,
  );
}

void bootstrap();
