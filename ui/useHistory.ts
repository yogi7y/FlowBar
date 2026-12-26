import { getDomain } from "tldts";
import { useEffect, useState } from "react";
import { address, hasCredentials, isFileInput, type Row } from "../model";

export function useHistory(query: string, disabled: boolean) {
  const text = query.trim();
  const [matches, set] = useState<{ text: string; rows: Row[] }>();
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
    void chrome.history
      .search({ text, startTime: 0, maxResults: 50 })
      .then((items) => {
        if (stale) return;
        const rows: Row[] = [];
        for (const item of items) {
          if (!item.url || !/^https?:\/\//i.test(item.url)) continue;
          const url = address(item.url);
          if (!url) continue;
          const host = url.host.replace(/^www\./, "");
          const icon = new URL(chrome.runtime.getURL("/_favicon/"));
          icon.searchParams.set("pageUrl", url.href);
          icon.searchParams.set("size", "32");
          rows.push({
            id: "history:" + url.href,
            kind: "history",
            title: item.title || host,
            domain:
              host +
              (url.pathname === "/" ? "" : url.pathname) +
              url.search +
              url.hash,
            value: url.href,
            icon: icon.href,
          });
        }
        // A visit to a video may be newer than the homepage, or the only visit.
        const site = rows.find((row) => {
          const url = new URL(row.value!);
          const host = url.hostname.replace(/^www\./, "");
          return (
            !url.port &&
            host === getDomain(host, { allowPrivateDomains: true }) &&
            host.split(".")[0] === text.toLowerCase()
          );
        });
        if (site) {
          const url = new URL(site.value!);
          const root = url.origin + "/";
          const host = url.hostname.replace(/^www\./, "");
          const home = rows.find((row) => row.value === root) ?? {
            ...site,
            id: "history:" + root,
            title: host,
            domain: host,
            value: root,
          };
          set({
            text,
            rows: [home, ...rows.filter((row) => row.value !== root)],
          });
        } else set({ text, rows });
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [text, disabled]);
  return !disabled && matches?.text === text ? matches.rows : undefined;
}
