import { installTerminalViewport } from "./browser/terminal-viewport.js";
import { mountCameraRecovery, showStartupFailure } from "./browser/chart-camera-recovery-entry.js";
const root = document.getElementById("root");
if (!root) throw new Error("Application root is missing");
installTerminalViewport();
if (new URL(location.href).searchParams.get("recoverChartView") === "1") mountCameraRecovery(root);
else
  void import("./start-app.js")
    .then(({ startApp }) => startApp(root))
    .catch(() => showStartupFailure(root));
