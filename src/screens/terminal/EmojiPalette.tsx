import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { currentDisplayPreferences } from "../../i18n/preferences.js";
import {
  EMOJI_CATEGORIES,
  EMOJI_ENTRIES,
  addRecentEmoji,
  emojiEntry,
  emojiRecentKey,
  parseRecentEmoji,
  type EmojiCategory
} from "../../model/emoji-catalog.js";
import { DrawingToolIcon } from "./DrawingToolIcon.js";

const label = (ru: string, en: string) => (currentDisplayPreferences().locale === "en" ? en : ru);
function readRecent(owner: string): string[] {
  try {
    return parseRecentEmoji(localStorage.getItem(emojiRecentKey(owner)));
  } catch {
    return [];
  }
}
interface Props {
  owner: string;
  anchor: HTMLElement;
  mobile: boolean;
  onChoose: (glyph: string, signal: AbortSignal) => Promise<void>;
  onClose: (restoreFocus?: boolean) => void;
  onError: (message: string) => void;
}

export function EmojiPalette({ owner, anchor, mobile, onChoose, onClose, onError }: Props) {
  const root = useRef<HTMLDivElement>(null),
    search = useRef<HTMLInputElement>(null);
  const lifetime = useRef<AbortController | null>(null);
  const [category, setCategory] = useState<EmojiCategory>("people");
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState(() => readRecent(owner));
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const title = EMOJI_CATEGORIES.find((item) => item.id === category)!;
  const entries = useMemo(() => {
    const source =
      category === "recent"
        ? recent.flatMap((glyph) => {
            const entry = emojiEntry(glyph);
            return entry ? [entry] : [];
          })
        : EMOJI_ENTRIES.filter((entry) => entry.category === category);
    const needle = query.trim().toLocaleLowerCase();
    return needle
      ? source.filter((entry) =>
          `${entry.glyph} ${entry.name} ${entry.english}`.toLocaleLowerCase().includes(needle)
        )
      : source;
  }, [category, query, recent]);

  useLayoutEffect(() => {
    const abort = new AbortController();
    lifetime.current = abort;
    const position = () => {
      const panel = root.current;
      if (!panel) return;
      const bounds = anchor.getBoundingClientRect();
      panel.style.maxHeight = `${Math.max(180, window.innerHeight - (mobile ? 110 : 16))}px`;
      panel.style.left = `${mobile ? 8 : Math.max(8, Math.min(bounds.right + 8, window.innerWidth - panel.offsetWidth - 8))}px`;
      panel.style.top = `${Math.max(mobile ? 96 : 8, Math.min(bounds.top, window.innerHeight - panel.offsetHeight - 8))}px`;
    };
    position();
    search.current?.focus();
    window.addEventListener("resize", position);
    const observer = new ResizeObserver(position);
    if (root.current) observer.observe(root.current);
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !root.current?.contains(event.target) &&
        !anchor.contains(event.target)
      )
        onClose();
    };
    document.addEventListener("pointerdown", outside);
    return () => {
      abort.abort();
      observer.disconnect();
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", outside);
    };
  }, [anchor, mobile, onClose]);

  const changeCategory = (next: EmojiCategory) => {
    setCategory(next);
    setFocused(null);
    root.current?.querySelector(".emoji-palette-grid")?.scrollTo({ top: 0 });
  };
  const choose = async (glyph: string) => {
    if (busy) return;
    setBusy(true);
    const next = addRecentEmoji(recent, glyph);
    setRecent(next);
    try {
      localStorage.setItem(emojiRecentKey(owner), JSON.stringify(next));
    } catch {
      /* Optional local history. */
    }
    try {
      const signal = lifetime.current?.signal;
      if (!signal || signal.aborted) return;
      await onChoose(glyph, signal);
    } catch (error) {
      if (lifetime.current?.signal.aborted) return;
      setBusy(false);
      onError(
        error instanceof Error
          ? error.message
          : label("Не удалось выбрать эмодзи.", "Could not select emoji.")
      );
    }
  };
  const gridKeys = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const offset = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8 }[event.key];
    if (offset === undefined && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? entries.length - 1
          : Math.max(0, Math.min(entries.length - 1, index + offset!));
    const entry = entries[next];
    if (!entry) return;
    setFocused(entry.glyph);
    const button = root.current?.querySelectorAll<HTMLButtonElement>("[data-emoji]")[next];
    button?.focus();
    button?.scrollIntoView({ block: "nearest" });
  };

  return createPortal(
    <div
      ref={root}
      id="drawing-toolbar-menu"
      className="emoji-palette"
      role="dialog"
      aria-label={label("Эмодзи", "Emoji")}
      data-mobile={mobile || undefined}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose(true);
        }
      }}
    >
      <header>
        <span>{label("Эмодзи", "Emoji")}</span>
        <button
          type="button"
          className="emoji-palette-close"
          aria-label={label("Закрыть", "Close")}
          onClick={() => onClose(true)}
        >
          <DrawingToolIcon name="close" />
        </button>
      </header>
      <div
        className="emoji-palette-tabs"
        role="tablist"
        aria-label={label("Категории эмодзи", "Emoji categories")}
      >
        {EMOJI_CATEGORIES.map((item, index) => (
          <button
            key={item.id}
            id={`emoji-tab-${item.id}`}
            role="tab"
            type="button"
            aria-label={label(item.label, item.english)}
            title={label(item.label, item.english)}
            aria-selected={category === item.id}
            aria-controls="emoji-category-panel"
            tabIndex={category === item.id ? 0 : -1}
            onClick={() => changeCategory(item.id)}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? EMOJI_CATEGORIES.length - 1
                    : (index + (event.key === "ArrowRight" ? 1 : -1) + EMOJI_CATEGORIES.length) %
                      EMOJI_CATEGORIES.length;
              const target = EMOJI_CATEGORIES[next]!;
              changeCategory(target.id);
              root.current?.querySelector<HTMLButtonElement>(`#emoji-tab-${target.id}`)?.focus();
            }}
          >
            {item.icon}
          </button>
        ))}
      </div>
      <input
        ref={search}
        type="search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setFocused(null);
        }}
        placeholder={label("Найти эмодзи", "Find emoji")}
        aria-label={label("Найти эмодзи", "Find emoji")}
      />
      <div id="emoji-category-panel" role="tabpanel" aria-labelledby={`emoji-tab-${category}`}>
        <div className="emoji-palette-category">
          {label(title.label, title.english)} <small>{entries.length}</small>
        </div>
        <div className="emoji-palette-grid">
          {entries.map((entry, index) => (
            <button
              type="button"
              key={entry.glyph}
              data-emoji={entry.glyph}
              disabled={busy}
              title={label(entry.name, entry.english)}
              aria-label={label(entry.name, entry.english)}
              tabIndex={(focused ?? entries[0]?.glyph) === entry.glyph ? 0 : -1}
              onFocus={() => setFocused(entry.glyph)}
              onKeyDown={(event) => gridKeys(event, index)}
              onClick={() => void choose(entry.glyph)}
            >
              {entry.glyph}
            </button>
          ))}
        </div>
        {!entries.length && (
          <p className="emoji-palette-empty">
            {category === "recent" && !query
              ? label("Здесь появятся выбранные эмодзи", "Your chosen emoji will appear here")
              : label("Ничего не найдено", "No results")}
          </p>
        )}
      </div>
      <footer>
        {label("Выберите знак, затем нажмите на график", "Choose a symbol, then click the chart")}
      </footer>
    </div>,
    document.body
  );
}
