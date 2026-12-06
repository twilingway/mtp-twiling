import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { KeyboardEvent } from "react";
import {
  nextTechnicalPlotStyleIndex,
  technicalPlotStyleOptions,
  technicalPlotStylePopupPosition
} from "./technical-plot-style-options.js";
import type { TechnicalPlotStyle } from "./technical-plot-style-options.js";

export function TechnicalPlotStyleIcon({ value }: { value: TechnicalPlotStyle }) {
  const option = technicalPlotStyleOptions.find((item) => item.value === value)!;
  return (
    <svg viewBox="0 0 32 22" aria-hidden="true" focusable="false">
      <path
        d={option.path}
        fill={option.fill ? "currentColor" : "none"}
        fillOpacity={option.fill ? 0.2 : undefined}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function TechnicalPlotStyleSelect({
  value,
  onChange,
  english,
  disabled = false,
  label
}: {
  value: TechnicalPlotStyle;
  onChange: (value: TechnicalPlotStyle) => void;
  english: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [active, setActive] = useState(0);
  const selected = Math.max(
    0,
    technicalPlotStyleOptions.findIndex((item) => item.value === value)
  );
  const current = technicalPlotStyleOptions[selected]!;
  const title = english ? current.en : current.ru;
  const name = label ?? (english ? "Plot style" : "Отображение");
  const close = (restore = false) => {
    setTarget(null);
    if (restore) trigger.current?.focus({ preventScroll: true });
  };
  const open = () => {
    if (disabled || !trigger.current) return;
    setActive(selected);
    // A portal outside a modal dialog is inert and below its top layer.
    setTarget(trigger.current.closest("dialog") ?? trigger.current.ownerDocument.body);
  };
  useLayoutEffect(() => {
    if (disabled) setTarget(null);
  }, [disabled]);
  useLayoutEffect(() => {
    if (!target || disabled) return;
    const element = popup.current;
    const button = trigger.current;
    if (!element || !button) return;
    const position = () => {
      const viewport = window.visualViewport;
      const result = technicalPlotStylePopupPosition(button.getBoundingClientRect(), {
        left: viewport?.offsetLeft ?? 0,
        top: viewport?.offsetTop ?? 0,
        width: viewport?.width ?? window.innerWidth,
        height: viewport?.height ?? window.innerHeight
      });
      Object.assign(element.style, {
        left: `${result.left}px`,
        top: `${result.top}px`,
        width: `${result.width}px`,
        maxHeight: `${result.maxHeight}px`
      });
    };
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !element.contains(event.target) &&
        !button.contains(event.target)
      ) {
        const clicked = event.target instanceof Element ? event.target : event.target.parentElement;
        const focusable = clicked?.closest(
          'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],area[href],[tabindex],[contenteditable]:not([contenteditable="false"])'
        );
        setTarget(null);
        if (!focusable) button.focus({ preventScroll: true });
      }
    };
    position();
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
    };
  }, [target, disabled]);
  useLayoutEffect(() => {
    if (!target || disabled) return;
    const item = popup.current?.querySelector<HTMLButtonElement>(
      `[data-plot-style-index="${active}"]`
    );
    item?.focus({ preventScroll: true });
    const list = popup.current;
    if (item && list) {
      if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop;
      else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)
        list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight;
    }
  }, [target, active, disabled]);
  const choose = (index: number) => {
    if (disabled) return;
    onChange(technicalPlotStyleOptions[index]!.value);
    close(true);
  };
  const keyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      setActive(nextTechnicalPlotStyleIndex(active, event.key));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Tab") close(true);
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="technical-plot-style-trigger"
        disabled={disabled}
        aria-label={`${name}: ${title}`}
        title={`${name}: ${title}`}
        aria-haspopup="listbox"
        aria-expanded={target !== null && !disabled}
        aria-controls={target && !disabled ? id : undefined}
        data-plot-style={value}
        onClick={() => (target ? close(true) : open())}
        onKeyDown={(event) => {
          if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
            event.preventDefault();
            open();
            if (event.key === "Home" || event.key === "End")
              setActive(nextTechnicalPlotStyleIndex(selected, event.key));
          }
        }}
      >
        <TechnicalPlotStyleIcon value={value} />
        <span aria-hidden="true">⌄</span>
      </button>
      {target &&
        !disabled &&
        createPortal(
          <div
            ref={popup}
            id={id}
            className="technical-plot-style-popup"
            role="listbox"
            aria-label={name}
            onKeyDown={keyDown}
          >
            {technicalPlotStyleOptions.map((option, index) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={value === option.value}
                tabIndex={active === index ? 0 : -1}
                data-plot-style-option={option.value}
                data-plot-style-index={index}
                onFocus={() => setActive(index)}
                onClick={() => choose(index)}
              >
                <TechnicalPlotStyleIcon value={option.value} />
                <span>{english ? option.en : option.ru}</span>
                <span className="technical-plot-style-check" aria-hidden="true">
                  {value === option.value ? "✓" : ""}
                </span>
              </button>
            ))}
          </div>,
          target
        )}
    </>
  );
}
