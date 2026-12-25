import { address, hasCredentials, type Row } from "./model";

// Context matters: a question mark in prose is fine, a query string in a
// private link is not. Treat recognizable network locations and paths locally.
function looksLikeLocation(text: string) {
  if (
    address(text) ||
    /:\/\/|\b(?:file|chrome|about|data|javascript|mailto|ssh|blob|tel):/i.test(
      text,
    )
  )
    return true;
  if (
    /(?:^|\s)(?:localhost|intranet)\b|\b[\w.-]+\.(?:internal|local|lan|corp|test)\b/i.test(
      text,
    )
  )
    return true;
  if (
    /\b(?:\d{1,3}\.){3}\d{1,3}\b|\[[\da-f:]+\]|(?:^|\s)[\da-f]*:[\da-f:]*:[\da-f:]+/i.test(
      text,
    )
  )
    return true;
  if (
    /\b[a-z][\w.-]*:\d{2,5}(?:[/?#]|$)|\b[\w.-]+\.[a-z]{2,}[/?#]\S/i.test(text)
  )
    return true;
  if (/\\|(?:^|\s)(?:~|\.{0,2})\/\S|(?:^|\s)[\w.-]+\/[\w.-]+\//.test(text))
    return true;
  // Allow short acronyms and fractions, but avoid sending relative paths.
  return (
    /^[\w.-]+\//.test(text) &&
    !/^(?:[A-Z]{1,5}\/[A-Z]{1,5}\b|\d+\/\d+\b)/.test(text)
  );
}

function looksSensitive(text: string) {
  if (hasCredentials(text) || /\S@|@\S+\./.test(text)) return true;
  if (
    /^(?:password|passwd|secret|token|bearer|api[ _-]?key|otp|pin|authorization|credentials?)\b/i.test(
      text,
    )
  )
    return true;
  if (
    /\b(?:password|passwd|token|secret|api[ _-]?key|otp|pin|authorization)\s*[:=]|\bbearer\s+\S+|PRIVATE KEY/i.test(
      text,
    )
  )
    return true;
  if (
    /\b(?:sk-|gh[pousr]_|github_pat_|AKIA|xox[baprs]-)|\beyJ[\w-]+\./i.test(
      text,
    )
  )
    return true;
  if (
    /^[^\s:]+:[a-z][^\s]*$/i.test(text) &&
    !/^(?:site|filetype|intitle|inurl):/i.test(text)
  )
    return true;
  return /(?:\d[ -]?){6}|\b[\da-f]{24,}\b|\b(?=[\w-]*[a-z])(?=[\w-]*\d)[\w-]{20,}\b/i.test(
    text,
  );
}

export function canSuggest(input: string) {
  const trimmed = input.trim();
  const length = Array.from(trimmed).length;
  if (length < 2 || length > 200 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(input))
    return false;
  // Only normalize for classification. Search with the original characters.
  const text = trimmed.normalize("NFKC");
  return !looksSensitive(text) && !looksLikeLocation(text);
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
    if (rows.length === 10) break;
  }
  return rows;
}

// One in-memory cache per extension worker. Closing the browser or worker
// evicts it early. Neither queries nor provider responses go to disk.
export function createSuggester() {
  const cache = new Map<string, { expires: number; rows: Row[] }>();
  let resumeAt = 0;
  let failures = 0;
  function backoff(retry: string | null) {
    const now = Date.now();
    const until =
      retry && /^\d+$/.test(retry)
        ? now + Number(retry) * 1000
        : Date.parse(retry ?? "");
    const delay = Math.min(60000, 1000 * 2 ** Math.min(failures++, 6));
    resumeAt = Math.max(
      resumeAt,
      now + delay,
      Number.isFinite(until) ? until : 0,
    );
  }
  return async (query: string, signal: AbortSignal): Promise<Row[]> => {
    if (signal.aborted || !canSuggest(query)) return [];
    const now = Date.now();
    for (const [key, entry] of cache)
      if (entry.expires <= now) cache.delete(key);
    const hit = cache.get(query);
    if (hit) {
      cache.delete(query);
      cache.set(query, hit);
      return hit.rows;
    }
    if (now < resumeAt) return [];
    try {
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
      if (!response.ok) {
        if (response.status === 429 || response.status >= 500)
          backoff(response.headers.get("Retry-After"));
        return [];
      }
      const body: unknown = await response.json();
      if (
        signal.aborted ||
        !Array.isArray(body) ||
        body[0] !== query ||
        !Array.isArray(body[1])
      )
        return [];
      failures = 0;
      const rows = predictions(query, body);
      cache.set(query, { rows, expires: Date.now() + 300000 });
      if (cache.size > 100) cache.delete(cache.keys().next().value!);
      return rows;
    } catch {
      if (!signal.aborted) backoff(null);
      return [];
    }
  };
}
