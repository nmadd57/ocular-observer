/** Normalises an instance address, refusing to send a token over plain HTTP. */
export function baseUrl(input: string): string {
  const text = input.trim();
  if (!text) throw new Error("Enter the address of your instance.");
  const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error("The instance address must start with https://");
  }
  if (url.username || url.password) throw new Error("Remove the user name and password from the address.");
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function postJson(url: string, token: string, body: unknown): Promise<any> {
  if (!token.trim()) throw new Error("Enter an API token.");
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token.trim()}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
  } catch {
    throw new Error(
      "The browser could not reach the instance. Check the address, and that it allows requests from this site (CORS); see Help in Settings.",
    );
  }
  const payload = await response.json().catch(() => undefined);
  if (!response.ok) {
    const detail = payload?.message ?? payload?.error ?? response.statusText;
    throw new HttpError(response.status, `The instance answered ${response.status}: ${detail}`);
  }
  if (payload === undefined) throw new Error("The instance did not answer with JSON. Check the address.");
  return payload;
}
