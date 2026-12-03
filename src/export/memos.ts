import { HttpError, baseUrl, postJson } from "./http";
import { toMarkdown, type Note } from "./markdown";

export type Visibility = "PRIVATE" | "PROTECTED" | "PUBLIC";

export async function sendToMemos(instance: string, token: string, note: Note, visibility: Visibility): Promise<string> {
  const base = baseUrl(instance);
  const body = { content: toMarkdown(note), visibility, state: "NORMAL" };
  let memo;
  try {
    memo = await postJson(`${base}/api/memos`, token, body);
  } catch (error) {
    // Older releases serve the API under /api/v1.
    if (!(error instanceof HttpError && (error.status === 404 || error.status === 405))) throw error;
    memo = await postJson(`${base}/api/v1/memos`, token, body);
  }
  if (typeof memo.name !== "string") throw new Error("The instance did not return a memo. Check the address.");
  return `${base}/${memo.name.split("/").map(encodeURIComponent).join("/")}`;
}
