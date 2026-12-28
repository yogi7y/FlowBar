import { getDomain } from "tldts";
import { useEffect, useState } from "react";
import { address, hasCredentials, isFileInput, type Row } from "../model";

export function historyMatches(
  text: string,
  items: chrome.history.HistoryItem[],
) {
  const needle = text.toLowerCase().replace(/\s+/g, "");
  const pages: Row[] = [];
  const sites = new Map<string, { row: Row; exact: boolean; score: number }>();
  for (const item of items) {
    if (!item.url || !/^https?:\/\//i.test(item.url)) continue;
    const url = address(item.url);
    if (!url) continue;
    const host = url.hostname.replace(/^www\./, "");
    const domain = getDomain(host, { allowPrivateDomains: true });
    if (domain?.startsWith("google.") && /^\/search\/?$/.test(url.pathname))
      continue;
    const icon = new URL(chrome.runtime.getURL("/_favicon/"));
    icon.searchParams.set("pageUrl", url.href);
    icon.searchParams.set("size", "32");
    pages.push({
      id: "history:" + url.href,
      kind: "history",
      title: item.title || host,
      domain: url.href.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, ""),
      value: url.href,
      icon: icon.href,
    });
    if (!domain || host !== domain || url.port || /[/?#:@]/.test(text))
      continue;
    const name = domain.split(".")[0];
    const exact = needle === name || needle === domain;
    if (
      !exact &&
      (address(text) || needle.length < 3 || !domain.startsWith(needle))
    )
      continue;
    const score = (item.visitCount ?? 1) / (1 + pages.length / 10);
    const existing = sites.get(domain);
    if (existing) {
      existing.score += score;
      continue;
    }
    const root = url.origin + "/";
    sites.set(domain, {
      exact,
      score,
      row: {
        kind: "url",
        topMatch: true,
        id: "site:" + domain,
        title: domain,
        domain: "New tab",
        value: root,
        icon: icon.href,
      },
    });
  }
  const best = [...sites.values()].sort(
    (a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score,
  )[0];
  return { site: best?.row, pages };
}

export function useHistory(query: string, disabled: boolean) {
  const text = query.trim();
  const [matches, set] = useState<{
    text: string;
    result: ReturnType<typeof historyMatches>;
  }>();
  useEffect(() => {
    if (
      disabled ||
      !text ||
      isFileInput(text) ||
      hasCredentials(text) ||
      !chrome.history
    )
      return;
    let stale = false;
    const search = (term: string) =>
      chrome.history.search({ text: term, startTime: 0, maxResults: 50 });
    const compact = text.replace(/\s+/g, "");
    const terms =
      compact !== text && /^[a-z0-9-]+$/i.test(compact)
        ? [text, compact]
        : [text];
    void Promise.all(terms.map(search))
      .then((groups) => {
        if (stale) return;
        const items = [
          ...new Map(groups.flat().map((item) => [item.url, item])).values(),
        ];
        set({ text, result: historyMatches(text, items) });
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [text, disabled]);
  return !disabled && matches?.text === text ? matches.result : undefined;
}
