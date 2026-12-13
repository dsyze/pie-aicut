import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { RecorderCapsuleBar } from "./components/RecorderCapsuleBar";
import { RenderWorkerView } from "./components/RenderWorkerView";
import { LocaleProvider } from "./i18n";
import "./index.css";

const urlMode =
  typeof window !== "undefined"
    ? new URLSearchParams(window.location.search).get("mode")
    : null;
const isRecorderBarMode = urlMode === "recorder-bar";
const isRenderWorkerMode = urlMode === "render-worker";

if (isRecorderBarMode && typeof document !== "undefined") {
  document.documentElement.classList.add("recorder-bar-mode");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LocaleProvider>
      {isRenderWorkerMode ? (
        <RenderWorkerView />
      ) : isRecorderBarMode ? (
        <RecorderCapsuleBar />
      ) : (
        <App />
      )}
    </LocaleProvider>
  </React.StrictMode>,
);
