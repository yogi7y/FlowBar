import { useEffect, useState } from "react";
import { savedPages, type SavedPage } from "../model";

export function useBookmarks(incognito: boolean) {
  const [pages, setPages] = useState<SavedPage[]>([]);
  useEffect(() => {
    const api = chrome.bookmarks;
    if (incognito || !api) return;
    let version = 0;
    async function refresh() {
      const current = ++version;
      if (document.hidden) return;
      const tree = await api.getTree().catch(() => []);
      if (current === version) setPages(savedPages(tree));
    }
    const events = [api.onCreated, api.onRemoved, api.onChanged];
    events.forEach((event) => event.addListener(refresh));
    document.addEventListener("visibilitychange", refresh);
    void refresh();
    return () => {
      version++;
      events.forEach((event) => event.removeListener(refresh));
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [incognito]);
  return pages;
}
