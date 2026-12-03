import nspell from "nspell";
import type { Speller } from "./check";

const PERSONAL = "ocular.words";
let loading: Promise<Speller> | undefined;

async function text(name: string): Promise<string> {
  const response = await fetch(`${import.meta.env.BASE_URL}dict/${name}`);
  if (!response.ok) throw new Error("Could not load the dictionary.");
  return response.text();
}

/** English (US). Fetched from this site the first time it is needed. */
export function loadSpeller(): Promise<Speller> {
  loading ??= Promise.all([text("en.aff"), text("en.dic")])
    .then(([aff, dic]) => nspell(aff, dic))
    .catch((error) => {
      loading = undefined;
      throw error;
    });
  return loading;
}

export function personalWords(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(PERSONAL) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((w) => typeof w === "string") : []);
  } catch {
    return new Set();
  }
}

export function addPersonalWord(word: string) {
  localStorage.setItem(PERSONAL, JSON.stringify([...personalWords().add(word.toLowerCase())]));
}
