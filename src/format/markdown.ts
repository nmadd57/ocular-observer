/**
 * Turns recognised lines into Markdown: spots lists, checkboxes and headings,
 * rejoins sentences that only wrapped because the paper ran out, and separates
 * blocks. Where the position of each line on the page is known it is used;
 * plain text gets the safer subset of the rules.
 */
import type { Line } from "../ocr/detect";

export interface Piece {
  text: string;
  line?: Line;
}

/** Which parts of the Markdown formatting to apply. */
export interface FormatOptions {
  /** Bullets, numbers and checkboxes. */
  lists: boolean;
  headings: boolean;
  /** Rejoin sentences that only wrapped because the paper ran out. */
  wrap: boolean;
  /** Blank lines between blocks, as spaced on the page. */
  spacing: boolean;
}

export const ALL: FormatOptions = { lists: true, headings: true, wrap: true, spacing: true };

interface Box {
  left: number;
  right: number;
  /** The rightmost point in the image itself. */
  edge: number;
  middle: number;
  height: number;
}

interface Row {
  text: string;
  box?: Box;
  /** Made of separate pieces side by side, so its end says nothing about wrapping. */
  columns?: boolean;
  /** A blank line came before this one in the source. */
  spaced: boolean;
}

const TASK_DONE = /^(?:[-*]\s*)?(?:\[\s?[xX✓✔]\s?\]|☑|☒|✅)\s*/;
const TASK_OPEN = /^(?:[-*]\s*)?(?:\[\s?\]|☐|□)\s*/;
const BULLET = /^(?:(?:[•‣◦●○▪■◆►➤∙⋅·]|->|→|⇒)\s*|\*\s+|[-–—](?:\s+|(?=\p{L})))(?=\S)/u;
const NUMBER = /^(?:\((\d{1,2})\)|(\d{1,2})\s?[.)](?!\d))\s*(?=\S)/;
/** Marks too easily misread to trust once, but convincing when several lines share them. */
const WEAK_BULLET = /^([oO0.,+»>~])\s+(?=\p{L})/u;

interface Item {
  marker: string;
  body: string;
}

/** Endings that leave a sentence unfinished: a broken word, a comma, a joining word. */
const UNFINISHED = /(?:\p{L}-|,|(?<![\p{L}'’])(?:a|an|the|and|or|but|of|to|with|for|from|by|that|than|is|are|was|be|will))$/iu;
/** A line of prose that comes this far across the image had no room for more. */
const FAR_ACROSS = 0.8;

function marker(text: string, weak: Set<string>): Item {
  let found: RegExpExecArray | null;
  if ((found = TASK_DONE.exec(text))) return { marker: "- [x] ", body: text.slice(found[0].length) };
  if ((found = TASK_OPEN.exec(text))) return { marker: "- [ ] ", body: text.slice(found[0].length) };
  if ((found = NUMBER.exec(text))) return { marker: `${found[1] ?? found[2]}. `, body: text.slice(found[0].length) };
  if ((found = BULLET.exec(text))) return { marker: "- ", body: text.slice(found[0].length) };
  if ((found = WEAK_BULLET.exec(text)) && weak.has(found[1]!.toLowerCase())) {
    return { marker: "- ", body: text.slice(found[0].length) };
  }
  return { marker: "", body: text };
}

/** The Markdown list marker a line starts with, or nothing. */
export const markerOf = (text: string) => marker(text.trim(), new Set()).marker;

function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

/** Positions measured along and across the slope of the writing, with same-row pieces joined. */
function rows(pieces: Piece[]): Row[] {
  const slope = quantile(pieces.flatMap((p) => (p.line ? [p.line.angle] : [])), 0.5);
  const cos = Math.cos(slope);
  const sin = Math.sin(slope);
  const out: Row[] = [];
  let spaced = false;
  for (const { text: raw, line } of pieces) {
    const text = raw.trim();
    if (!text) {
      spaced = true;
      continue;
    }
    let box: Box | undefined;
    if (line) {
      const along = line.cx * cos + line.cy * sin;
      box = {
        left: along - line.width / 2,
        right: along + line.width / 2,
        edge: line.cx + line.width / 2,
        middle: line.cy * cos - line.cx * sin,
        height: line.height,
      };
    }
    const last = out.at(-1);
    if (box && last?.box && !spaced) {
      const level = Math.abs(box.middle - last.box.middle) < Math.min(box.height, last.box.height) * 0.5;
      if (level && box.left > last.box.left) {
        last.columns ||= box.left - last.box.right > box.height * 1.5;
        last.text += ` ${text}`;
        last.box.right = Math.max(last.box.right, box.right);
        last.box.edge = Math.max(last.box.edge, box.edge);
        continue;
      }
    }
    out.push({ text, box, spaced });
    spaced = false;
  }
  return out;
}

function measure(all: Row[]) {
  const boxed = all.flatMap((r) => (r.box ? [{ ...r.box, length: r.text.length }] : []));
  const steps = all.slice(1).flatMap((r, i) => {
    const before = all[i]!.box;
    return r.box && before && r.box.middle > before.middle ? [r.box.middle - before.middle] : [];
  });
  return {
    count: boxed.length,
    left: quantile(boxed.map((b) => b.left), 0.1),
    right: quantile(boxed.map((b) => b.right), 0.95),
    height: quantile(boxed.map((b) => b.height), 0.5),
    // Towards the low end: the usual line spacing, not the gaps between blocks.
    pitch: quantile(steps, 0.35),
    letter: quantile(boxed.filter((b) => b.length >= 6).map((b) => (b.right - b.left) / b.length), 0.5),
  };
}

export function toMarkdownLines(pieces: Piece[], options: FormatOptions = ALL, imageWidth = Infinity): string {
  const all = rows(pieces);
  const page = measure(all);
  const weakCounts = new Map<string, number>();
  for (const row of all) {
    const mark = WEAK_BULLET.exec(row.text)?.[1]?.toLowerCase();
    if (mark) weakCounts.set(mark, (weakCounts.get(mark) ?? 0) + 1);
  }
  const weak = new Set([...weakCounts].filter(([, n]) => n >= 2).map(([mark]) => mark));
  const items = all.map((row) => (options.lists ? marker(row.text, weak) : { marker: "", body: row.text }));
  const listLeft = Math.min(...all.flatMap((r, i) => (items[i]!.marker && r.box ? [r.box.left] : [])));

  let out = "";
  let fenced = false;
  let previous: { row: Row; item: Item; kind: "list" | "heading" | "text"; start: number } | undefined;
  for (const [index, row] of all.entries()) {
    let item = items[index]!;
    let { box } = row;
    if (row.text.startsWith("```") || fenced || row.text.startsWith("|")) {
      if (row.text.startsWith("```")) fenced = !fenced;
      out += (out ? (row.spaced ? "\n\n" : "\n") : "") + row.text;
      previous = undefined;
      continue;
    }

    // A bullet the recogniser dropped: level with the bullet above and followed by another.
    if (
      !item.marker && box && previous?.item.marker === "- " && !row.spaced && items[index + 1]?.marker === "- " &&
      // Without its dot the line usually starts a little further in.
      box.left - previous.start > -box.height * 0.4 && box.left - previous.start < box.height && box.middle - previous.row.box!.middle < page.pitch * 1.6
    ) {
      item = { marker: "- ", body: row.text };
      box = { ...box, left: previous.start };
    }

    const written = /^#{1,6}\s/.test(row.text);
    // Larger writing is both taller and wider; a slanted or looping line is only taller.
    const tall =
      options.headings && !!box && page.count >= 4 && box.height > page.height * 1.4 && !item.marker && row.text.length <= 40 &&
      (box.right - box.left) / row.text.length > page.letter * 1.25 &&
      /^\p{Lu}/u.test(row.text) && !/\d|[.,;]$/.test(row.text);
    const kind = written || tall ? "heading" : item.marker ? "list" : "text";

    const before = previous?.row.box;
    const drop = box && before ? box.middle - before.middle : 0;
    // An amount set off to one side belongs to the entry above it.
    const amount = /^[$£€]\s?\d/.test(row.text) && drop < page.pitch * 2;
    const gap = row.spaced || (!!box && !!before && !amount && drop > Math.max(page.pitch * 1.5, page.height * 1.15));

    // A wrapped line: the one above ran to the margin and this one's first word would not have fitted.
    // The longest line sets that margin, even in a column of short entries, so the text or the image
    // must also say it carried on. A missed bullet makes list items look just like a wrap.
    const wrapped =
      options.wrap && !!box && !!before && !!previous && !gap && kind === "text" && previous.kind !== "heading" &&
      !previous.row.columns && !/[.!?:;]$/.test(previous.row.text) && /^\p{Ll}/u.test(row.text) &&
      before.right + (row.text.split(/\s+/)[0]!.length + 1) * page.letter > page.right &&
      before.right - page.left > (page.right - page.left) * 0.6 &&
      (UNFINISHED.test(previous.row.text) || (previous.kind === "text" && before.edge > imageWidth * FAR_ACROSS)) &&
      (previous.kind === "list" ? box.left >= previous.start - box.height * 0.5 : Math.abs(box.left - before.left) < box.height * 1.5);

    if (wrapped) {
      out = /\p{L}-$/u.test(out) && /^\p{Ll}/u.test(row.text) ? out.slice(0, -1) + row.text : `${out} ${row.text}`;
      previous = { ...previous!, row };
      continue;
    }

    let text = row.text;
    if (kind === "list") {
      const depth = box && Number.isFinite(listLeft) ? Math.min(3, Math.max(0, Math.round((box.left - listLeft) / (box.height * 1.5)))) : 0;
      text = "  ".repeat(depth) + item.marker + item.body;
    } else if (tall && !written) text = `## ${row.text}`;

    const apart = options.spacing ? gap || (!!previous && previous.kind !== kind) || kind === "heading" : row.spaced;
    if (out) out += apart ? "\n\n" : "\n";
    out += text;
    previous = { row, item, kind, start: box?.left ?? 0 };
  }
  return out;
}

/** The same rules for text whose layout is no longer known, keeping its indentation. */
export function tidy(text: string): string {
  const lines = text.split("\n");
  const indent = lines.map((line) => /^\s*/.exec(line)![0]);
  const weakCounts = new Map<string, number>();
  for (const line of lines) {
    const mark = WEAK_BULLET.exec(line.trim())?.[1]?.toLowerCase();
    if (mark) weakCounts.set(mark, (weakCounts.get(mark) ?? 0) + 1);
  }
  const weak = new Set([...weakCounts].filter(([, n]) => n >= 2).map(([mark]) => mark));
  let fenced = false;
  const out: string[] = [];
  let previousList: boolean | undefined;
  for (const [index, line] of lines.entries()) {
    const body = line.trim();
    if (body.startsWith("```")) fenced = !fenced;
    if (fenced || body.startsWith("```") || !body) {
      out.push(fenced ? line : body);
      previousList = undefined;
      continue;
    }
    const item = marker(body, weak);
    const list = !!item.marker;
    // Markdown needs a blank line between a paragraph and a list.
    if (previousList !== undefined && previousList !== list && !(previousList && indent[index])) out.push("");
    out.push(indent[index] + (list ? item.marker + item.body : body));
    previousList = list;
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
