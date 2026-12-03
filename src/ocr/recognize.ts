/** Input and output maths for the PP-OCR line recogniser. */
export const LINE_HEIGHT = 48;

export function recogniserWidth(width: number, height: number): number {
  return Math.min(3200, Math.max(16, Math.round((width * LINE_HEIGHT) / height)));
}

/** RGBA pixels to planar BGR in the range -1 to 1. */
export function recogniserInput(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const area = width * height;
  const input = new Float32Array(area * 3);
  for (let i = 0; i < area; i++) {
    for (let c = 0; c < 3; c++) input[c * area + i] = rgba[i * 4 + 2 - c]! / 127.5 - 1;
  }
  return input;
}

/**
 * Greedy CTC decoding: take the likeliest class at each step, collapse repeats
 * and drop blanks. Class 0 is the blank and the class after the dictionary is a space.
 */
export function decode(probabilities: Float32Array, steps: number, classes: number, characters: string[]) {
  let text = "";
  let total = 0;
  let count = 0;
  let previous = 0;
  for (let step = 0; step < steps; step++) {
    const offset = step * classes;
    let best = 0;
    for (let c = 1; c < classes; c++) if (probabilities[offset + c]! > probabilities[offset + best]!) best = c;
    if (best !== 0 && best !== previous) {
      text += characters[best - 1] ?? " ";
      total += probabilities[offset + best]!;
      count++;
    }
    previous = best;
  }
  return { text: text.trim(), score: count ? total / count : 0 };
}
