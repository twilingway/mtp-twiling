import { useSyncExternalStore } from "react";
import type { TerminalController } from "./controller.js";

/** Formula caches settle after the state render; notify readers without publishing market state. */
class ChartValuesObserver {
  private revision = 0;
  private readonly listeners = new Set<() => void>();
  getSnapshot = (): number => this.revision;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  notify(): void {
    this.revision++;
    for (const listener of [...this.listeners]) listener();
  }
}

const observers = new WeakMap<TerminalController, ChartValuesObserver>();
function observerFor(controller: TerminalController): ChartValuesObserver {
  let observer = observers.get(controller);
  if (!observer) {
    observer = new ChartValuesObserver();
    observers.set(controller, observer);
  }
  return observer;
}

export function notifyChartValues(controller: TerminalController): void {
  observerFor(controller).notify();
}

/** Derived readers can publish only meaningful changes instead of every calculation revision. */
export function subscribeChartValues(
  controller: TerminalController,
  listener: () => void
): () => void {
  return observerFor(controller).subscribe(listener);
}

export function useChartValuesRevision(controller: TerminalController): number {
  const observer = observerFor(controller);
  return useSyncExternalStore(observer.subscribe, observer.getSnapshot, observer.getSnapshot);
}
