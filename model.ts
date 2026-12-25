import { parse } from "tldts";
import { commandScore } from "@luma/core";
export type Item = {
  id: number;
  title: string;
  domain: string;
  url: string;
  icon?: string;
  current?: boolean;
};
export type Row = {
  id: number | string;
  title: string;
  domain: string;
  icon?: string;
  current?: boolean;
  kind: "tab" | "url" | "search";
  value?: string;
};
export function address(text: string) {
  if (!text || /\s/.test(text)) return;
  const explicit = /^https?:\/\//i.test(text);
  const host = text.split(/[/?#]/, 1)[0].replace(/:\d+$/, "");
  if (!explicit && /^\d+(?:\.\d+){1,2}$/.test(host)) return;
  if (
    !explicit &&
    !/^(?:localhost|\[[a-f\d:]+\]|[^:/?#@]+\.[^:/?#@]+)(?::\d+)?(?:[/?#]|$)/i.test(
      text,
    )
  )
    return;
  try {
    const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?:[:/?#]|$)/i.test(text);
    const url = new URL(
      explicit ? text : (local ? "http://" : "https://") + text,
    );
    if (url.username || url.password || !url.hostname) return;

    if (!explicit) {
      const info = parse(url.hostname);
      if (
        !info.isIcann &&
        !info.isIp &&
        !/(?:^|\.)(?:localhost|local|internal|lan|test)$/i.test(url.hostname)
      )
        return;
    }
    return url;
  } catch {
    return;
  }
}
// Invalid ports and partially typed credentials can also fail URL parsing.
// Never offer those strings to the browser's search provider.
export function hasCredentials(input: string) {
  const text = input.trim().replaceAll("\\", "/");
  if (/^(?:[a-z][\w+.-]*:\/+|\/\/)[^/?#]*@/i.test(text)) return true;
  return /^[^\s/?#@:]+:[^/?#]*@/.test(text);
}
export function results(
  tabs: Item[],
  query: string,
  suggestions: Row[] = [],
): Row[] {
  const text = query.trim();
  if (hasCredentials(text)) return [];
  const url = address(text);
  const needle = (url?.hostname || text).toLowerCase();
  const precise = url && (url.pathname !== "/" || url.search || url.hash);
  const rank = tabs
    .map((tab) => ({
      tab,
      score:
        url && tab.url === url.href
          ? 20000
          : url && (precise || !tab.url.startsWith(url.origin + "/"))
            ? -Infinity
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
          title: "Search Google for “" + text + "”",
          domain: "New tab",
          value: text,
        };

    const i = rank.findIndex((r) => r.score < (precise ? 20000 : 10));
    rows.splice(i === -1 ? rows.length : i, 0, action, ...suggestions);
  }
  return rows;
}
