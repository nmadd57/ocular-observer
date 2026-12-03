/**
 * Packs lines of writing into small tiles for the Full page model on a GPU. Some
 * graphics return nothing but zeros, or hang, above a few hundred thousand
 * pixels, so every tile has one fixed size that is known to work. A fixed size
 * also means the GPU programs are only compiled once.
 */
import type { Line } from "./detect";

export const TILE = { width: 672, height: 336 };
const MARGIN = 8;
/** More lines than this in a tile and the writing gets small. */
const MAX_LINES = 5;

export interface Placed {
  line: Line;
  /** Where the line's centre goes in the tile, and how much it is scaled. */
  x: number;
  y: number;
  scale: number;
}

function layout(lines: Line[]): Placed[] | undefined {
  const left = Math.min(...lines.map((l) => l.cx - l.width / 2));
  const span = Math.max(...lines.map((l) => l.cx + l.width / 2)) - left;
  const stack = lines.reduce((sum, l) => sum + l.height, 0);
  const scale = Math.min(1, (TILE.width - 2 * MARGIN) / span, (TILE.height - 2 * MARGIN) / stack);
  // Shrinking to fit the height is what another tile is for.
  if (lines.length > 1 && scale < Math.min(1, (TILE.width - 2 * MARGIN) / span) * 0.8) return undefined;
  let top = MARGIN;
  return lines.map((line) => {
    const y = top + (line.height * scale) / 2;
    top += line.height * scale;
    // Keep each line's indent; level rows read better than their original slope.
    return { line, scale, y, x: MARGIN + (line.cx - left) * scale };
  });
}

/** Consecutive lines, in reading order, grouped into as few tiles as will hold them legibly. */
export function tiles(lines: Line[]): Placed[][] {
  const out: Placed[][] = [];
  let group: Line[] = [];
  let placed: Placed[] = [];
  for (const line of lines) {
    const next = group.length < MAX_LINES ? layout([...group, line]) : undefined;
    if (next) {
      group.push(line);
      placed = next;
    } else {
      out.push(placed);
      group = [line];
      placed = layout(group)!;
    }
  }
  if (placed.length) out.push(placed);
  return out;
}
