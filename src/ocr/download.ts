/** Fetches a model file once, checks it is exactly the one we expect, and keeps it. */
export interface ModelFile {
  url: string;
  sha256: string;
  bytes: number;
}

const CACHE = "ocular-models";

async function digest(data: ArrayBuffer): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function download(file: ModelFile, onBytes: (loaded: number) => void): Promise<Uint8Array> {
  const cache = await globalThis.caches?.open(CACHE).catch(() => undefined);
  const kept = await cache?.match(file.url);
  if (kept) {
    const data = await kept.arrayBuffer();
    if ((await digest(data)) === file.sha256) {
      onBytes(data.byteLength);
      return new Uint8Array(data);
    }
    await cache!.delete(file.url);
  }

  const response = await fetch(file.url, { credentials: "omit" });
  if (!response.ok || !response.body) throw new Error(`Could not download the model (${response.status}).`);
  const data = new Uint8Array(file.bytes);
  let loaded = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.length > data.length) throw new Error("The downloaded model is not the expected file.");
    data.set(value, loaded);
    loaded += value.length;
    onBytes(loaded);
  }
  if (loaded !== file.bytes || (await digest(data.buffer)) !== file.sha256) {
    throw new Error("The downloaded model failed its integrity check.");
  }
  // Storage can be full or unavailable; the model still works for this visit.
  await cache?.put(file.url, new Response(data)).catch(() => {});
  return data;
}
