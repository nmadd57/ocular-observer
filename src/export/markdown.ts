export interface Note {
  title: string;
  body: string;
}

export function toMarkdown({ title, body }: Note): string {
  const heading = title.trim() ? `# ${title.trim()}\n\n` : "";
  return `${heading}${body.trim()}\n`;
}

export function fileName(title: string, now = new Date()): string {
  const slug = title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || `note-${now.toISOString().slice(0, 10)}`}.md`;
}
