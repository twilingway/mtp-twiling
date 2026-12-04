import { createRoot } from "react-dom/client";
import { App } from "./App.js";

export function startApp(root: HTMLElement): void {
  createRoot(root).render(<App />);
}
