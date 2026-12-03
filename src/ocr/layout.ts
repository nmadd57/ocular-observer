import type { Line } from "./detect";

export interface Read {
  line: Line;
  text: string;
}

/** Puts recognised pieces back together: same row on one line, wide gaps as new paragraphs. */
export function assemble(pieces: Read[]): string {
  let out = "";
  let previous: Line | undefined;
  for (const { line, text } of pieces) {
    if (!text) continue;
    if (previous) {
      const height = Math.min(line.height, previous.height);
      const dx = line.cx - previous.cx;
      // Height difference measured along the slope of the writing.
      const drop = line.cy - previous.cy - dx * Math.tan(previous.angle);
      if (dx > 0 && Math.abs(drop) < height * 0.5) out += " ";
      else out += drop > (line.height + previous.height) * 0.9 ? "\n\n" : "\n";
    }
    out += text;
    previous = line;
  }
  return out;
}
