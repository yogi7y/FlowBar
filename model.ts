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
  kind: "tab" | "bookmark" | "url" | "search";
  value?: string;
};
export function isFileInput(text: string) {
  return /^(?:file:|\/)/i.test(text.trim());
}

export function address(text: string) {
  if (isFileInput(text)) {
    // Local files only. UNC shares and remote file hosts are not local paths.
    if (text.startsWith("//") || /[\\\p{Cc}]/u.test(text)) return;
    try {
      if (text.startsWith("/")) {
        const file = new URL("file:///");
        file.pathname = text.replaceAll("%", "%25");
        return file;
      }
      if (!/^file:\/\/(?:localhost)?\/(?!\/)/i.test(text)) return;
      const file = new URL(text);
      if (!file.host && !file.pathname.startsWith("//")) return file;
    } catch {}
    return;
  }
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
export type SavedPage = { title: string; url: string; domain: string };

export function savedPages(
  nodes: chrome.bookmarks.BookmarkTreeNode[],
): SavedPage[] {
  const pages: SavedPage[] = [];
  function visit(node: chrome.bookmarks.BookmarkTreeNode) {
    node.children?.forEach(visit);
    if (!node.url || !/^(?:https?|file):\/\//i.test(node.url)) return;
    const url = address(node.url);
    if (!url) return;
    const domain = url.hostname.replace(/^www\./, "") || "Local file";
    pages.push({ title: node.title.trim() || domain, url: url.href, domain });
  }
  nodes.forEach(visit);
  return pages;
}

export function results(
  tabs: Item[],
  query: string,
  suggestions: Row[] = [],
  bookmarks: SavedPage[] = [],
): Row[] {
  const text = query.trim();
  if (hasCredentials(text)) return [];
  const url = address(text);
  if (!url && isFileInput(text)) return [];
  const needle = (url?.hostname || text).toLowerCase();
  const precise = url && (url.pathname !== "/" || url.search || url.hash);
  if (!text) return tabs.map((tab) => ({ ...tab, kind: "tab" }));

  function score(page: SavedPage) {
    if (url && page.url === url.href) return 20000;
    if (url?.protocol === "file:") return -Infinity;
    if (url && !page.url.startsWith(url.origin + "/")) return -Infinity;
    // Keep explicit navigation ahead of partial path matches.
    if (url && precise) return page.url.startsWith(url.href) ? 1 : -Infinity;
    const path = page.url.replace(/^https?:\/\/(www\.)?/i, "");
    return Math.max(
      commandScore(page.title, needle),
      commandScore(page.domain, needle),
      commandScore(path, needle),
    );
  }
  // A bookmark can have a custom name unrelated to the live tab title.
  const saved = new Map<string, { page: SavedPage; score: number }>();
  const showAllBookmarks = /^bookmarks?$/i.test(text);
  for (const page of bookmarks) {
    const points = showAllBookmarks ? Math.max(10, score(page)) : score(page);
    if (points >= 0 && points > (saved.get(page.url)?.score ?? -Infinity))
      saved.set(page.url, { page, score: points });
  }
  const rank = tabs
    .map((tab) => {
      const alias = saved.get(tab.url);
      return { tab, score: Math.max(score(tab), alias?.score ?? -Infinity) };
    })
    .filter((r) => r.score >= 0)
    .sort((a, b) => b.score - a.score);
  for (const tab of tabs) saved.delete(tab.url);
  const matches = [...saved.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, showAllBookmarks ? saved.size : 10)
    .map(({ page, score }) => ({
      score,
      row: {
        id: "bookmark:" + page.url,
        kind: "bookmark" as const,
        title: page.title,
        domain: page.domain,
        value: page.url,
      },
    }));
  const rows: Row[] = rank.map(({ tab }) => ({ ...tab, kind: "tab" }));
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

  const strongTabs = rank.filter((r) => r.score >= 10).length;
  const strongBookmarks = matches.filter((r) => r.score >= 10).length;
  const bookmarksByRank = matches.map((m) => m.row);
  const exactBookmark = url && bookmarksByRank[0]?.value === url.href;
  return [
    ...rows.slice(0, strongTabs),
    ...bookmarksByRank.slice(0, strongBookmarks),
    ...(exactBookmark ? [] : [action]),
    ...suggestions,
    ...rows.slice(strongTabs),
    ...bookmarksByRank.slice(strongBookmarks),
  ];
}
