import type { Line } from "../ocr/detect";
import { markerOf, type Piece } from "./markdown";

/** A quick reading of one line on the page, used only to know which words are on it. */
export interface Anchor {
  line: Line;
  text: string;
}

const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** For each character of `a`, the position in `b` it lines up with, or -1. */
function matches(a: string, b: string): Int32Array {
  const width = b.length + 1;
  const cost = new Uint32Array((a.length + 1) * width);
  for (let i = 0; i <= a.length; i++) {
    for (let j = 0; j <= b.length; j++) {
      cost[i * width + j] =
        i && j
          ? Math.min(
              cost[(i - 1) * width + j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
              cost[(i - 1) * width + j]! + 1,
              cost[i * width + j - 1]! + 1,
            )
          : i + j;
    }
  }
  const out = new Int32Array(a.length).fill(-1);
  for (let i = a.length, j = b.length; i > 0 && j > 0; ) {
    const here = cost[i * width + j]!;
    if (here === cost[(i - 1) * width + j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)) {
      if (a[i - 1] === b[j - 1]) out[i - 1] = j - 1;
      i--;
      j--;
    } else if (here === cost[(i - 1) * width + j]! + 1) i--;
    else j--;
  }
  return out;
}

/**
 * The large model writes good words but does not keep the page's line breaks.
 * This puts each of its words back on the line where a quick reading of that
 * line found it, and restores list markers it left out. If the two readings
 * have too little in common, the model's own lines are returned unplaced.
 */
export function align(text: string, anchors: Anchor[], restoreMarkers = true): Piece[] {
  const own = () => text.split("\n").map((l) => ({ text: l.trim() }));
  if (/^\s*(\||```)/m.test(text)) return own();

  const words = text.split(/\s+/).filter(Boolean);
  const wordAt: number[] = [];
  const written = words.map((word, index) => {
    const letters = bare(word);
    for (let i = 0; i < letters.length; i++) wordAt.push(index);
    return letters;
  }).join("");
  const lineAt: number[] = [];
  const quick = anchors.map((anchor, index) => {
    const letters = bare(anchor.text);
    for (let i = 0; i < letters.length; i++) lineAt.push(index);
    return letters;
  }).join("");
  // The table grows with the square of the length; no page of handwriting comes near this.
  if (!written || !quick || written.length * quick.length > 25_000_000) return own();

  const votes = words.map(() => new Map<number, number>());
  let shared = 0;
  matches(written, quick).forEach((at, i) => {
    if (at < 0) return;
    shared++;
    const tally = votes[wordAt[i]!]!;
    tally.set(lineAt[at]!, (tally.get(lineAt[at]!) ?? 0) + 1);
  });
  if (shared < Math.min(written.length, quick.length) * 0.4) return own();

  const placed: (number | undefined)[] = [];
  let reached = 0;
  for (const tally of votes) {
    const best = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best !== undefined) reached = Math.max(reached, best);
    placed.push(best === undefined ? undefined : reached);
  }
  // A word with nothing in common stays with the one before; a lone bullet or dash goes with what follows.
  for (let i = 0; i < words.length; i++) {
    if (placed[i] !== undefined) continue;
    const next = placed.slice(i + 1).find((p) => p !== undefined);
    const leading = !bare(words[i]!) && markerOf(`${words[i]} x`) !== "";
    placed[i] = (leading ? next : placed[i - 1]) ?? placed[i - 1] ?? next ?? 0;
  }

  return anchors.flatMap((anchor, index) => {
    let part = words.filter((_, i) => placed[i] === index).join(" ");
    if (!part) return [];
    const marker = restoreMarkers ? markerOf(anchor.text) : "";
    if (marker && !markerOf(part)) part = `${marker}${part}`;
    return [{ text: part, line: anchor.line }];
  });
}
