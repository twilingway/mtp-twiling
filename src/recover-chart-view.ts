import { installTerminalViewport } from "./browser/terminal-viewport.js";
import { mountCameraRecovery } from "./browser/chart-camera-recovery-entry.js";

const root = document.getElementById("root");
if (!root) throw new Error("Application root is missing");
installTerminalViewport();
mountCameraRecovery(root);
