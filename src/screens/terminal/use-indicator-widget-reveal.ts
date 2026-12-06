import { useEffect } from "react";
import type { RefObject } from "react";

/** Keep touch activation separate from hover/focus so hidden controls cannot intercept taps. */
export function trackIndicatorWidgetReveal(layer: HTMLElement): () => void {
  const subscription = new AbortController(),
    options = { capture: true, signal: subscription.signal },
    document = layer.ownerDocument;
  let touched: HTMLElement | undefined;
  let pending: { row: HTMLElement; id: number; x: number; y: number; title: boolean } | undefined;
  let consumeTitleClick: HTMLElement | undefined;
  const rowAt = (target: EventTarget | null) => {
    const row = target instanceof Element ? target.closest<HTMLElement>(".indicator-widget") : null;
    return row && layer.contains(row) ? row : undefined;
  };
  const setTouched = (row: HTMLElement | undefined, releaseFocus = false) => {
    if (touched === row) return;
    const focused = document.activeElement;
    if (
      releaseFocus &&
      touched &&
      focused &&
      focused instanceof HTMLElement &&
      touched.contains(focused)
    )
      focused.blur();
    touched?.removeAttribute("data-widget-touch");
    touched = row;
    touched?.setAttribute("data-widget-touch", "true");
  };
  const ownedMenuTarget = (target: EventTarget | null) =>
    touched &&
    target instanceof Element &&
    Array.from(touched.querySelectorAll<HTMLElement>('[aria-expanded="true"][aria-controls]')).some(
      (trigger) => {
        const id = trigger.getAttribute("aria-controls");
        return id !== null && document.getElementById(id)?.contains(target);
      }
    );
  const cancel = () => {
    pending = undefined;
    consumeTitleClick = undefined;
  };
  document.addEventListener(
    "pointerdown",
    (event: PointerEvent) => {
      cancel();
      const row = rowAt(event.target);
      if (event.pointerType !== "touch") {
        setTouched(undefined);
        return;
      }
      if ((!row || touched !== row) && !ownedMenuTarget(event.target)) setTouched(undefined, true);
      if (!row || !event.isPrimary) return;
      pending = {
        row,
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        title:
          touched !== row &&
          event.target instanceof Element &&
          !!event.target.closest(".technical-indicator-title")
      };
    },
    options
  );
  document.addEventListener(
    "pointermove",
    (event: PointerEvent) => {
      if (
        pending?.id === event.pointerId &&
        Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > 8
      ) {
        setTouched(undefined, true);
        cancel();
      }
    },
    options
  );
  document.addEventListener(
    "pointerup",
    (event: PointerEvent) => {
      if (pending?.id !== event.pointerId) return;
      const tap = pending;
      pending = undefined;
      if (
        rowAt(event.target) !== tap.row ||
        Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 8
      ) {
        setTouched(undefined, true);
        return;
      }
      setTouched(tap.row);
      consumeTitleClick = tap.title ? tap.row : undefined;
    },
    options
  );
  document.addEventListener(
    "pointercancel",
    () => {
      setTouched(undefined, true);
      cancel();
    },
    options
  );
  document.addEventListener(
    "click",
    (event: MouseEvent) => {
      const row = consumeTitleClick;
      consumeTitleClick = undefined;
      if (
        event.detail !== 0 &&
        row &&
        rowAt(event.target) === row &&
        event.target instanceof Element &&
        event.target.closest(".technical-indicator-title")
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    options
  );
  document.addEventListener(
    "scroll",
    () => {
      setTouched(undefined, true);
      cancel();
    },
    options
  );
  document.defaultView?.addEventListener(
    "blur",
    () => {
      setTouched(undefined, true);
      cancel();
    },
    options
  );
  return () => {
    subscription.abort();
    setTouched(undefined);
    cancel();
  };
}

export function useIndicatorWidgetReveal(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const layer = root.current;
    return layer ? trackIndicatorWidgetReveal(layer) : undefined;
  }, [root]);
}
