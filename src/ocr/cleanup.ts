/** Strips code fences that vision models sometimes wrap around a whole page. */
export function cleanPage(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:markdown|md|text)?\n([\s\S]*?)\n?```$/.exec(trimmed);
  return (fenced ? fenced[1]! : trimmed).trim();
}
