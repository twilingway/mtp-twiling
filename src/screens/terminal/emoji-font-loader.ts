export async function ensureEmojiFont(glyphs: string): Promise<void> {
  if (typeof document !== "undefined" && document.fonts && glyphs)
    await document.fonts.load('32px "Terminal Emoji"', glyphs);
}
