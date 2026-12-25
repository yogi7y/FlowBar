import { commandScore } from "@luma/core";
export type Item = {
  id: number;
  title: string;
  domain: string;
  url: string;
  icon?: string;
};
export type Row = {
  id: number | string;
  title: string;
  domain: string;
  icon?: string;
  kind: "tab" | "url" | "search";
  value?: string;
};
export function address(text: string) {
  if (!text || /\s/.test(text)) return;
  const explicit = /^https?:\/\//i.test(text);
  if (
    !explicit &&
    !/^(?:localhost|\[::1\]|[^:/?#@]+\.[^:/?#@]+)(?::\d+)?(?:[/?#]|$)/i.test(
      text,
    )
  )
    return;
  try {
    const url = new URL(explicit ? text : "https://" + text);
    if (url.username || url.password || !url.hostname) return;
    if (!explicit && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      url.protocol = "http:";
    return url;
  } catch {
    return;
  }
}
export function results(tabs: Item[], query: string): Row[] {
  const text = query.trim();
  const url = address(text);
  const needle = (url?.hostname || text).toLowerCase();
  const rank = tabs
    .map((tab) => ({
      tab,
      score:
        url && tab.url === url.href
          ? 20000
          : Math.max(
              commandScore(tab.title, needle),
              commandScore(tab.domain, needle),
            ),
    }))
    .filter((r) => r.score >= 0)
    .sort((a, b) => b.score - a.score);
  const rows: Row[] = rank.map(({ tab }) => ({ ...tab, kind: "tab" }));
  if (text) {
    const action: Row = url
      ? {
          id: "url",
          kind: "url",
          title: "Open " + text,
          domain: "New tab",
          value: url.href,
        }
      : {
          id: "search",
          kind: "search",
          title: "Search for “" + text + "”",
          domain: "New tab",
          value: text,
        };
    const precise = url && (url.pathname !== "/" || url.search || url.hash);
    const i = rank.findIndex((r) => r.score < (precise ? 20000 : 10));
    rows.splice(i === -1 ? rows.length : i, 0, action);
  }
  return rows;
}
