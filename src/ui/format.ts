export interface Edit {
  text: string;
  start: number;
  end: number;
}

/** Toggles a prefix such as "- " on every line touched by the selection. */
export function toggleLinePrefix({ text, start, end }: Edit, prefix: string): Edit {
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const newline = text.indexOf("\n", Math.max(start, end - 1));
  const to = newline < 0 ? text.length : newline;
  const lines = text.slice(from, to).split("\n");
  const remove = lines.every((line) => line.startsWith(prefix));
  const block = lines
    .map((line) => (remove ? line.slice(prefix.length) : prefix + line.replace(/^(?:#{1,6} |- \[[ x]\] |- )/, "")))
    .join("\n");
  return { text: text.slice(0, from) + block + text.slice(to), start: from, end: from + block.length };
}

export function wrapSelection({ text, start, end }: Edit, mark: string): Edit {
  const inside = text.slice(start, end);
  return {
    text: text.slice(0, start) + mark + inside + mark + text.slice(end),
    start: start + mark.length,
    end: end + mark.length,
  };
}

/** Single newlines from OCR are usually page wrapping: join them into paragraphs. */
export function joinWrappedLines(text: string): string {
  const block = /^\s*(?:#{1,6} |[-*+] |\d+[.)] |> |\||```)/;
  return text
    .split(/\n{2,}/)
    .map((paragraph) =>
      paragraph.split("\n").reduce((out, line) => {
        if (!out) return line;
        const last = out.slice(out.lastIndexOf("\n") + 1);
        if (block.test(line) || block.test(last)) return `${out}\n${line}`;
        return /\p{L}-$/u.test(out) ? out.slice(0, -1) + line.trimStart() : `${out} ${line.trim()}`;
      }, ""),
    )
    .join("\n\n");
}

export function duration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}
