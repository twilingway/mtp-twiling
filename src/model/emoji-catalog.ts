import data from "./emoji-catalog-data.json";

export const EMOJI_CATEGORIES = [
  { id: "recent", label: "Недавние", english: "Recent", icon: "◷" },
  { id: "people", label: "Эмоции и люди", english: "Smileys and people", icon: "☺" },
  { id: "nature", label: "Животные и природа", english: "Animals and nature", icon: "♧" },
  { id: "food", label: "Еда и напитки", english: "Food and drink", icon: "♨" },
  { id: "activity", label: "Спорт и активность", english: "Activities", icon: "⚽" },
  { id: "travel", label: "Путешествия", english: "Travel and places", icon: "✈" },
  { id: "objects", label: "Предметы", english: "Objects", icon: "♧" },
  { id: "symbols", label: "Символы", english: "Symbols", icon: "♡" },
  { id: "flags", label: "Флаги", english: "Flags", icon: "⚑" }
] as const;
export type EmojiCategory = (typeof EMOJI_CATEGORIES)[number]["id"];
export interface EmojiEntry {
  glyph: string;
  category: Exclude<EmojiCategory, "recent">;
  name: string;
  english: string;
}
// Generated, trusted build input. No remote catalog is accepted at runtime.
export const EMOJI_ENTRIES: readonly EmojiEntry[] = data.map(
  ([glyph, category, name, english]) => ({
    glyph: glyph!,
    category: category as EmojiEntry["category"],
    name: name!,
    english: english!
  })
);
const byGlyph = new Map(EMOJI_ENTRIES.map((entry) => [entry.glyph, entry]));
export const emojiEntry = (glyph: string): EmojiEntry | undefined => byGlyph.get(glyph);
export const MAX_RECENT_EMOJI = 40;
export const emojiRecentKey = (owner: string): string =>
  `mtp.emoji.recent.v1:${encodeURIComponent(owner)}`;

export function parseRecentEmoji(value: string | null): string[] {
  try {
    const raw: unknown = value === null ? [] : JSON.parse(value);
    if (!Array.isArray(raw)) return [];
    return [
      ...new Set(
        raw.filter((entry): entry is string => typeof entry === "string" && byGlyph.has(entry))
      )
    ].slice(0, MAX_RECENT_EMOJI);
  } catch {
    return [];
  }
}
export function addRecentEmoji(previous: readonly string[], glyph: string): string[] {
  return byGlyph.has(glyph)
    ? [glyph, ...previous.filter((entry) => entry !== glyph && byGlyph.has(entry))].slice(
        0,
        MAX_RECENT_EMOJI
      )
    : [...previous];
}
