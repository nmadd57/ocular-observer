/**
 * Turns the output of the PP-OCR text detector (a per-pixel "is this text"
 * map) into text lines. Plain array maths so it can be tested in Node.
 */
export interface Line {
  cx: number;
  cy: number;
  width: number;
  height: number;
  /** Clockwise slope in radians, as drawn on a canvas. */
  angle: number;
}

const THRESHOLD = 0.3;
const MIN_SCORE = 0.6;
const GROW = 1.5;
const MAX_SLOPE = Math.PI / 4;

/** The model wants sides that are multiples of 32, with the long one near 960. */
export function detectorSize(width: number, height: number, long = 960) {
  const scale = long / Math.max(width, height);
  const round = (n: number) => Math.max(32, Math.round((n * scale) / 32) * 32);
  return { width: round(width), height: round(height) };
}

/** RGBA pixels to the normalised, planar BGR input the model was trained on. */
export function detectorInput(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  const area = width * height;
  const input = new Float32Array(area * 3);
  for (let i = 0; i < area; i++) {
    for (let c = 0; c < 3; c++) input[c * area + i] = (rgba[i * 4 + 2 - c]! / 255 - mean[c]!) / std[c]!;
  }
  return input;
}

/** Fits a rotated rectangle around a set of points, along the given angle. */
function fit(points: number[], angle: number): Line {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    const u = points[i]! * cos + points[i + 1]! * sin;
    const v = points[i + 1]! * cos - points[i]! * sin;
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const u = (u0 + u1) / 2;
  const v = (v0 + v1) / 2;
  return { cx: u * cos - v * sin, cy: u * sin + v * cos, width: u1 - u0 + 1, height: v1 - v0 + 1, angle };
}

function principalAngle(points: number[]): number {
  const n = points.length / 2;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < points.length; i += 2) {
    mx += points[i]!;
    my += points[i + 1]!;
  }
  mx /= n;
  my /= n;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let i = 0; i < points.length; i += 2) {
    const dx = points[i]! - mx;
    const dy = points[i + 1]! - my;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  return 0.5 * Math.atan2(2 * xy, xx - yy);
}

interface Blob {
  points: number[];
  line: Line;
}

function blobs(map: Float32Array, width: number, height: number): Blob[] {
  const seen = new Uint8Array(map.length);
  const found: Blob[] = [];
  for (let first = 0; first < map.length; first++) {
    if (seen[first] || map[first]! <= THRESHOLD) continue;
    const queue = [first];
    const points: number[] = [];
    let score = 0;
    seen[first] = 1;
    for (let i = 0; i < queue.length; i++) {
      const x = queue[i]! % width;
      const y = (queue[i]! - x) / width;
      points.push(x, y);
      score += map[queue[i]!]!;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx;
          if (!seen[next] && map[next]! > THRESHOLD) {
            seen[next] = 1;
            queue.push(next);
          }
        }
      }
    }
    if (queue.length < 12 || score / queue.length < MIN_SCORE) continue;
    let angle = principalAngle(points);
    let line = fit(points, angle);
    // A round or upright blob (a lone letter or digit) has no useful slope of its own.
    if (line.width < line.height * 2 || Math.abs(angle) > MAX_SLOPE) line = fit(points, (angle = 0));
    if (line.height >= 3) found.push({ points, line });
  }
  return found;
}

/** Joins the words of one line that the detector reported separately. */
function merge(found: Blob[]): Blob[] {
  const groups = [...found].sort((a, b) => a.line.cx - b.line.cx);
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i]!.line;
      const b = groups[j]!.line;
      const angle = a.width >= b.width ? a.angle : b.angle;
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const along = dx * Math.cos(angle) + dy * Math.sin(angle);
      const across = dy * Math.cos(angle) - dx * Math.sin(angle);
      const height = Math.min(a.height, b.height);
      const gap = Math.abs(along) - (a.width + b.width) / 2;
      if (Math.abs(across) > height * 0.6 || gap > Math.max(a.height, b.height) * 1.5) continue;
      const points = groups[i]!.points.concat(groups[j]!.points);
      groups[i] = { points, line: fit(points, angle) };
      groups.splice(j, 1);
      j = i;
    }
  }
  return groups;
}

/** Lines in reading order, in the coordinates of the map. */
export function linesFromMap(map: Float32Array, width: number, height: number): Line[] {
  const lines = merge(blobs(map, width, height)).map(({ line }) => {
    // The map marks a shrunken core of each line: grow it back to cover the strokes.
    const grow = (line.width * line.height * GROW) / (2 * (line.width + line.height));
    return { ...line, width: line.width + 2 * grow, height: line.height + 2 * grow };
  });
  lines.sort((a, b) => a.cy - b.cy);
  // Boxes level with each other (side by side columns) read left to right.
  const rows: Line[][] = [];
  for (const line of lines) {
    const row = rows.at(-1);
    if (row && line.cy - row[0]!.cy < Math.min(line.height, row[0]!.height) * 0.4) row.push(line);
    else rows.push([line]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.cx - b.cx));
}
