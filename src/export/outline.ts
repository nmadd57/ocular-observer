import { baseUrl, postJson } from "./http";
import type { Note } from "./markdown";

export interface Collection {
  id: string;
  name: string;
}

export async function listCollections(instance: string, token: string): Promise<Collection[]> {
  const base = baseUrl(instance);
  const all: Collection[] = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const { data } = await postJson(`${base}/api/collections.list`, token, { offset, limit: 100 });
    if (!Array.isArray(data)) throw new Error("The instance did not return collections. Check the address.");
    all.push(...data.map(({ id, name }: Collection) => ({ id, name })));
    if (data.length < 100) break;
  }
  return all;
}

export async function sendToOutline(instance: string, token: string, note: Note, collectionId: string): Promise<string> {
  const base = baseUrl(instance);
  const { data } = await postJson(`${base}/api/documents.create`, token, {
    title: note.title.trim() || "Untitled note",
    text: note.body.trim(),
    // Without a collection Outline can only keep it as a draft.
    ...(collectionId ? { collectionId, publish: true } : { publish: false }),
  });
  if (typeof data?.url !== "string") throw new Error("The instance did not return a document. Check the address.");
  const origin = new URL(base).origin;
  const url = new URL(data.url, origin);
  return url.origin === origin ? url.href : base;
}
