const FENCED_CODE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g;
const INLINE_CODE = /`[^`\n]*`/g;

/** Mask fenced code blocks and inline `code` with placeholder tokens so the
 *  grammar converters never rewrite example syntax shown inside code. Restore
 *  with restoreCode AFTER the text conversions, before the markdown renderer
 *  sees it. The MISTCODE sentinel is plain ASCII that no converter regex matches
 *  and that never appears in real content. */
export function maskCode(md: string): { text: string; tokens: string[] } {
  const tokens: string[] = [];
  const stash = (m: string) => `MISTCODE${tokens.push(m) - 1}ENDCODE`;
  let text = md.replace(FENCED_CODE, stash); // fenced blocks first
  text = text.replace(INLINE_CODE, stash); // then inline code
  return { text, tokens };
}

/** The code `maskCode` masks, as ranges of `md`, for a reader that needs
 *  positions in the text as written (the footnote scan). */
export function codeRanges(md: string): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  const keep = (m: string, at: number) => {
    out.push({ from: at, to: at + m.length });
    return "x".repeat(m.length);
  };
  md.replace(FENCED_CODE, keep).replace(INLINE_CODE, keep);
  return out;
}

export function restoreCode(text: string, tokens: string[]): string {
  return text.replace(/MISTCODE(\d+)ENDCODE/g, (_m, i: string) => tokens[Number(i)] ?? "");
}
