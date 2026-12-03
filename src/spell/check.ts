/** Spell checking tuned for the mistakes handwriting recognition makes. */
export interface Speller {
  correct(word: string): boolean;
  suggest(word: string): string[];
}

export interface Unknown {
  word: string;
  count: number;
  /** Position of the first occurrence. */
  index: number;
}

/** Letters, or letter pairs, that look alike in handwriting. */
const LOOKALIKES: [string, string][] = [
  ["a", "o"], ["a", "e"], ["a", "u"], ["c", "e"], ["e", "o"], ["e", "i"], ["i", "l"], ["i", "r"], ["l", "t"], ["n", "r"],
  ["n", "m"], ["n", "u"], ["u", "v"], ["h", "b"], ["h", "n"], ["g", "y"], ["g", "q"], ["f", "t"], ["s", "e"], ["d", "cl"],
  ["m", "rn"], ["w", "vv"],
];

const SKIP = /`[^`\n]*`|```[\s\S]*?```|\bhttps?:\/\/\S+|\b[\w.+-]+@[\w-]+\.\w+|\]\([^)\n]*\)/g;
const WORD = /\p{L}+(?:['’]\p{L}+)*/gu;

export function findUnknown(text: string, speller: Speller, personal: ReadonlySet<string>): Unknown[] {
  const clean = text.replace(SKIP, (match) => " ".repeat(match.length));
  const found = new Map<string, Unknown>();
  for (const match of clean.matchAll(WORD)) {
    const word = match[0];
    const before = clean[match.index - 1] ?? "";
    const after = clean[match.index + word.length] ?? "";
    // Parts of codes such as "4th" or "A12", and short capitals such as "PTO", are not words.
    if (word.length < 2 || /\d/.test(before + after) || (word.length <= 4 && word === word.toUpperCase())) continue;
    if (personal.has(word.toLowerCase()) || speller.correct(word.replace(/’/g, "'"))) continue;
    const seen = found.get(word);
    if (seen) seen.count++;
    else found.set(word, { word, count: 1, index: match.index });
  }
  return [...found.values()];
}

const matchCase = (word: string, like: string) =>
  like[0] === like[0]!.toUpperCase() ? word[0]!.toUpperCase() + word.slice(1) : word;

export function suggestions(word: string, speller: Speller, limit = 4): string[] {
  const lower = word.toLowerCase();
  const likely: string[] = [];
  for (const [a, b] of LOOKALIKES) {
    for (const [from, to] of [[a, b], [b, a]] as const) {
      for (let at = lower.indexOf(from); at >= 0; at = lower.indexOf(from, at + 1)) {
        const candidate = lower.slice(0, at) + to + lower.slice(at + from.length);
        if (speller.correct(candidate)) likely.push(candidate);
      }
    }
  }
  const others = speller.suggest(word.replace(/’/g, "'"));
  // Agreement between the two methods is the strongest sign.
  const agreed = likely.filter((w) => others.some((o) => o.toLowerCase() === w));
  const ordered = [...agreed, ...others.slice(0, 2), ...likely, ...others.slice(2)];
  const unique = new Map(ordered.map((w) => [w.toLowerCase(), matchCase(w, word)]));
  return [...unique.values()].filter((w) => w !== word).slice(0, limit);
}

export function replaceWord(text: string, word: string, replacement: string): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}'’])${escaped}(?![\\p{L}\\p{N}]|['’]\\p{L})`, "gu"), () => replacement);
}
