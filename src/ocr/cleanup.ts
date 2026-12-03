/** TrOCR was trained on a corpus that puts stray quote marks at the start of many lines. */
export function cleanLine(text: string): string {
  const line = text.trim().replace(/^(?:["'#]\s+)+/, "");
  return /^[\W_]*$/.test(line) ? "" : line;
}

/** Strips code fences that vision models sometimes wrap around a whole page. */
export function cleanPage(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:markdown|md|text)?\n([\s\S]*?)\n?```$/.exec(trimmed);
  return (fenced ? fenced[1]! : trimmed).trim();
}
