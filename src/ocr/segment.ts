/**
 * Splits a photo of handwriting into text lines, for models that read one line
 * at a time. Everything here is plain array maths so it can be tested in Node.
 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Bitmask {
  data: Uint8Array;
  width: number;
  height: number;
}

export function toGray(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (rgba[i * 4]! * 299 + rgba[i * 4 + 1]! * 587 + rgba[i * 4 + 2]! * 114) / 1000;
  }
  return gray;
}

/** Mean brightness around every pixel, via an integral image. */
function localMean(gray: Uint8Array, width: number, height: number): Float32Array {
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += gray[y * width + x]!;
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1]! + row;
    }
  }
  const r = Math.max(8, Math.round(width / 40));
  const mean = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width, x + r + 1);
      const total = sum[y1 * stride + x1]! - sum[y0 * stride + x1]! - sum[y1 * stride + x0]! + sum[y0 * stride + x0]!;
      mean[y * width + x] = total / ((x1 - x0) * (y1 - y0));
    }
  }
  return mean;
}

/** Adaptive threshold: ink is clearly darker than its neighbourhood, so shadows are ignored. */
export function binarize(gray: Uint8Array, width: number, height: number, ratio = 0.78): Bitmask {
  const mean = localMean(gray, width, height);
  const data = new Uint8Array(gray.length);
  for (let i = 0; i < data.length; i++) data[i] = gray[i]! < mean[i]! * ratio ? 1 : 0;
  return { data, width, height };
}

/** Evens out shadows and boosts contrast, so paper becomes white and ink stays dark. */
export function flatten(gray: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const mean = localMean(gray, width, height);
  const out = new Uint8ClampedArray(gray.length);
  for (let i = 0; i < out.length; i++) out[i] = ((gray[i]! / Math.max(1, mean[i]!) - 0.5) / 0.45) * 255;
  return out;
}

/** Angle in degrees (clockwise, as drawn on a canvas) by which the lines slope. */
export function estimateSkew({ data, width, height }: Bitmask, limit = 8, step = 0.25): number {
  const points: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) if (data[y * width + x]) points.push(x, y);
  }
  if (points.length === 0) return 0;
  const stride = Math.max(1, Math.floor(points.length / 2 / 40000));
  let best = 0;
  let bestScore = -1;
  for (let angle = -limit; angle <= limit; angle += step) {
    const slope = Math.tan((angle * Math.PI) / 180);
    const bins = new Float64Array(height + 2 * width);
    for (let i = 0; i < points.length; i += 2 * stride) {
      const row = Math.round(points[i + 1]! - points[i]! * slope) + width;
      bins[row] = bins[row]! + 1;
    }
    let score = 0;
    for (const n of bins) score += n * n;
    // Prefer the smaller correction on ties.
    if (score > bestScore || (score === bestScore && Math.abs(angle) < Math.abs(best))) {
      best = angle;
      bestScore = score;
    }
  }
  return best;
}

/** Erases ruled lines and page edges: long runs that are thin in the other direction. */
export function removeRules(mask: Bitmask): Bitmask {
  const { data, width, height } = mask;
  const out = data.slice();
  const strip = (length: number, count: number, at: (i: number, j: number) => number) => {
    const minRun = Math.round(length * 0.12);
    for (let j = 0; j < count; j++) {
      let start = 0;
      for (let i = 0; i <= length; i++) {
        if (i < length && data[at(i, j)]) continue;
        if (i - start >= minRun) for (let k = start; k < i; k++) out[at(k, j)] = 0;
        start = i + 1;
      }
    }
  };
  strip(width, height, (x, y) => y * width + x);
  strip(height, width, (y, x) => y * width + x);
  return despeckle({ data: out, width, height });
}

/** Drops dust and the slivers left over from ruled lines, which would otherwise stretch a line's box. */
function despeckle(mask: Bitmask): Bitmask {
  const { data, width, height } = mask;
  const seen = new Uint8Array(data.length);
  for (let first = 0; first < data.length; first++) {
    if (!data[first] || seen[first]) continue;
    const blob = [first];
    seen[first] = 1;
    let left = width;
    let right = 0;
    let top = height;
    let bottom = 0;
    for (let i = 0; i < blob.length; i++) {
      const x = blob[i]! % width;
      const y = (blob[i]! - x) / width;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx;
          if (data[next] && !seen[next]) {
            seen[next] = 1;
            blob.push(next);
          }
        }
      }
    }
    const sliver = Math.min(right - left, bottom - top) < 2;
    if (sliver || blob.length < 8) for (const i of blob) data[i] = 0;
  }
  return mask;
}

export function findLines(mask: Bitmask): Box[] {
  const { data, width, height } = mask;
  const marginX = Math.round(width * 0.01);
  const marginY = Math.round(height * 0.01);
  const rows = new Float64Array(height);
  for (let y = marginY; y < height - marginY; y++) {
    for (let x = marginX; x < width - marginX; x++) rows[y] = rows[y]! + data[y * width + x]!;
  }
  const smooth = rows.map((_, y) => {
    let total = 0;
    for (let k = -2; k <= 2; k++) total += rows[y + k] ?? 0;
    return total / 5;
  });
  const threshold = Math.max(1.5, width * 0.004);

  let bands: [number, number][] = [];
  let start = -1;
  for (let y = 0; y <= height; y++) {
    const inked = y < height && smooth[y]! > threshold;
    if (inked && start < 0) start = y;
    if (!inked && start >= 0) {
      bands.push([start, y]);
      start = -1;
    }
  }
  const minHeight = Math.max(6, Math.round(height * 0.008));
  bands = bands.filter(([a, b]) => b - a >= minHeight);
  if (bands.length === 0) return [];

  // Lines whose ascenders and descenders touch come out as one tall band: cut at the thinnest row.
  const heights = bands.map(([a, b]) => b - a).sort((a, b) => a - b);
  const typical = heights[Math.floor((heights.length - 1) / 2)]!;
  const split = ([a, b]: [number, number]): [number, number][] => {
    if (bands.length < 3 || b - a < typical * 1.7) return [[a, b]];
    let cut = -1;
    for (let y = a + Math.round(typical * 0.6); y < b - Math.round(typical * 0.6); y++) {
      if (cut < 0 || smooth[y]! < smooth[cut]!) cut = y;
    }
    return cut < 0 ? [[a, b]] : [...split([a, cut]), ...split([cut, b])];
  };

  const boxes: Box[] = [];
  for (const [a, b] of bands.flatMap(split)) {
    let left = width;
    let right = -1;
    let ink = 0;
    for (let y = a; y < b; y++) {
      for (let x = marginX; x < width - marginX; x++) {
        if (!data[y * width + x]) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        ink++;
      }
    }
    if (right - left < minHeight || ink < minHeight * 4) continue;
    const pad = Math.round((b - a) * 0.2) + 2;
    const x = Math.max(0, left - pad);
    const y = Math.max(0, a - pad);
    boxes.push({ x, y, w: Math.min(width, right + 1 + pad) - x, h: Math.min(height, b + pad) - y });
  }
  return boxes;
}
