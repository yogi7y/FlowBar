import { address, hasCredentials, type Row } from "./model";

// Send only ordinary search phrases. URLs, addresses, paths, credentials
// and token-shaped input stay out of autocomplete requests.
export function canSuggest(text: string) {
  return (
    text.length >= 2 &&
    text.length <= 120 &&
    !hasCredentials(text) &&
    !address(text) &&
    /^[\p{L}\p{N}\p{M} '’+-]+$/u.test(text) &&
    !/(?:^|\s)(?:localhost|intranet|password|passwd|secret|token|bearer|api[ -]?key|otp|pin|ssh|authorization|credentials?)(?:\s|$)/i.test(
      text,
    ) &&
    !/\d{6}|\S{24}|^(?:\d+[- ]*)+$|^(?:sk-|ghp-|AKIA)/i.test(text)
  );
}

export function predictions(query: string, body: unknown): Row[] {
  if (!Array.isArray(body) || body[0] !== query || !Array.isArray(body[1]))
    return [];
  const seen = new Set([query.toLowerCase()]);
  const rows: Row[] = [];
  for (const raw of body[1]) {
    if (typeof raw !== "string") continue;
    const value = raw.trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key) || value.length > 200 || hasCredentials(value))
      continue;
    seen.add(key);
    rows.push({
      id: "suggest:" + key,
      kind: "search",
      title: value,
      domain: "Google",
      value,
    });
    if (rows.length === 5) break;
  }
  return rows;
}

export async function suggest(query: string, signal: AbortSignal) {
  const url = new URL("https://suggestqueries.google.com/complete/search");
  url.searchParams.set("client", "chrome");
  url.searchParams.set("q", query);
  const response = await fetch(url, {
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
  });
  return response.ok ? predictions(query, await response.json()) : [];
}
