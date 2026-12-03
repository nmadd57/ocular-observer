export interface StoredNote {
  id: string;
  title: string;
  body: string;
  updated: number;
}

export interface Settings {
  engine: string;
  pageDevice: string;
  gpuFailed: boolean;
  format: boolean;
  lists: boolean;
  headings: boolean;
  wrap: boolean;
  spacing: boolean;
  spelling: boolean;
  memosUrl: string;
  memosToken: string;
  memosVisibility: string;
  outlineUrl: string;
  outlineToken: string;
  outlineCollection: string;
  rememberTokens: boolean;
}

const NOTES = "ocular.notes";
const CURRENT = "ocular.current";
const SETTINGS = "ocular.settings";
const TOKENS = "ocular.tokens";

function read<T>(storage: Storage, key: string, fallback: T): T {
  try {
    return JSON.parse(storage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

export const newNote = (): StoredNote => ({ id: crypto.randomUUID(), title: "", body: "", updated: Date.now() });

export function loadNotes(): StoredNote[] {
  const notes = read<unknown>(localStorage, NOTES, []);
  return Array.isArray(notes) ? notes.filter((n) => typeof n?.id === "string" && typeof n?.body === "string") : [];
}

export function saveNotes(notes: StoredNote[], current: string) {
  // Untouched blank notes are not worth keeping.
  localStorage.setItem(NOTES, JSON.stringify(notes.filter((n) => n.id === current || n.title || n.body)));
  localStorage.setItem(CURRENT, JSON.stringify(current));
}

export const loadCurrentId = () => read(localStorage, CURRENT, "");

export function loadSettings(): Settings {
  const defaults: Settings = {
    engine: "",
    pageDevice: "auto",
    gpuFailed: false,
    format: true,
    lists: true,
    headings: true,
    wrap: true,
    spacing: true,
    spelling: true,
    memosUrl: "",
    memosToken: "",
    memosVisibility: "PRIVATE",
    outlineUrl: "",
    outlineToken: "",
    outlineCollection: "",
    rememberTokens: false,
  };
  const saved = { ...defaults, ...read<Partial<Settings>>(localStorage, SETTINGS, {}) };
  return { ...saved, ...read<Partial<Settings>>(saved.rememberTokens ? localStorage : sessionStorage, TOKENS, {}) };
}

/** Tokens last for the browser tab unless the user asks to keep them. */
export function saveSettings({ memosToken, outlineToken, ...rest }: Settings) {
  localStorage.setItem(SETTINGS, JSON.stringify(rest));
  localStorage.removeItem(TOKENS);
  sessionStorage.removeItem(TOKENS);
  (rest.rememberTokens ? localStorage : sessionStorage).setItem(TOKENS, JSON.stringify({ memosToken, outlineToken }));
}
