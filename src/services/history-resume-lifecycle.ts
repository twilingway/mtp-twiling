export interface HistoryResumeCallbacks {
  readonly background?: () => void;
  readonly suspend: () => void;
  readonly resume: () => void;
}
export interface HistoryResumeEnvironment {
  readonly window: EventTarget;
  readonly document: EventTarget & { readonly visibilityState?: string };
}

/** One session owns all return signals. Transport state does not establish historical completeness. */
export function observeHistoryResumeLifecycle(
  callbacks: HistoryResumeCallbacks,
  environment?: HistoryResumeEnvironment
): () => void {
  const context =
    environment ??
    (typeof window !== "undefined" && typeof document !== "undefined"
      ? { window, document }
      : undefined);
  if (!context) return () => {};
  const visible = () => context.document.visibilityState !== "hidden";
  const resume = () => callbacks.resume();
  const background = () => callbacks.background?.();
  const suspend = () => callbacks.suspend();
  const visibility = () => (visible() ? resume() : background());
  const bindings: readonly [EventTarget, string, EventListener][] = [
    [context.document, "visibilitychange", visibility],
    [context.document, "freeze", suspend],
    [context.document, "resume", resume],
    [context.window, "pagehide", suspend],
    [context.window, "pageshow", resume],
    [context.window, "focus", resume],
    [context.window, "online", resume]
  ];
  for (const [target, event, listener] of bindings) target.addEventListener(event, listener);
  return () => {
    for (const [target, event, listener] of bindings) target.removeEventListener(event, listener);
  };
}
