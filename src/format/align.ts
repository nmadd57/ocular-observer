import type { Line } from "../ocr/detect";
import type { Piece } from "./markdown";

/** Cuts text into parts whose lengths follow the given weights, only ever between words. */
function share(text: string, weights: number[]): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const total = weights.reduce((a, b) => a + b, 0);
  const length = words.join(" ").length;
  const parts: string[] = [];
  let used = 0;
  let wanted = 0;
  let next = 0;
  for (let i = 0; i < weights.length - 1; i++) {
    wanted += (weights[i]! / total) * length;
    const part: string[] = [];
    const mustLeave = weights.length - 1 - i;
    while (next < words.length - mustLeave && (!part.length || used + words[next]!.length / 2 < wanted)) {
      used += words[next]!.length + 1;
      part.push(words[next++]!);
    }
    parts.push(part.join(" "));
  }
  parts.push(words.slice(next).join(" "));
  return parts;
}

/**
 * Matches a model's transcription of several lines to the lines that were found
 * on the page, splitting any that the model ran together. If the model wrote
 * more lines than were found, their positions are left unknown.
 */
export function align(text: string, lines: Line[]): Piece[] {
  const written = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (written.length > lines.length || written.some((l) => l.startsWith("|") || l.startsWith("```"))) {
    return written.map((l) => ({ text: l }));
  }
  const pieces: Piece[] = [];
  const total = written.join(" ").length;
  const width = lines.reduce((sum, l) => sum + l.width, 0);
  let line = 0;
  let characters = 0;
  let covered = 0;
  for (const [index, part] of written.entries()) {
    characters += part.length + 1;
    // Take detected lines until their share of the width matches the share of the text.
    let end = line + 1;
    covered += lines[line]!.width;
    const spare = lines.length - (written.length - index - 1);
    while (end < spare && (index === written.length - 1 || (covered + lines[end]!.width / 2) / width < characters / total)) {
      covered += lines[end]!.width;
      end++;
    }
    const group = lines.slice(line, end);
    const words = part.split(/\s+/).length;
    const parts = group.length > 1 && words >= group.length ? share(part, group.map((l) => l.width)) : [part];
    parts.forEach((p, i) => pieces.push({ text: p, line: group[i] }));
    line = end;
  }
  return pieces;
}
