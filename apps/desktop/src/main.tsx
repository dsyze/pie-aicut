import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { RecorderCapsuleBar } from "./components/RecorderCapsuleBar";
import { LocaleProvider } from "./i18n";
import "./index.css";

const isRecorderBarMode =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("mode") === "recorder-bar";

if (isRecorderBarMode && typeof document !== "undefined") {
  document.documentElement.classList.add("recorder-bar-mode");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LocaleProvider>
      {isRecorderBarMode ? <RecorderCapsuleBar /> : <App />}
    </LocaleProvider>
  </React.StrictMode>,
);
