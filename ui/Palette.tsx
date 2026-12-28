import { useHistory } from "./useHistory";
import { useBookmarks } from "./useBookmarks";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { LumaProvider, Shortcut } from "@luma/web";
import {
  ArrowUpRight,
  Bookmark,
  CornerDownLeft,
  Globe,
  Search,
} from "lucide-react";
import {
  hasCredentials,
  isFileInput,
  results,
  type Item,
  type Row,
} from "../model";
import { canSuggest } from "../suggestions";
import "./style.css";

type Props = {
  tabs: Item[];
  address?: string;
  switcher?: boolean;
  reverse: boolean;
  popup: boolean;
  newTab?: boolean;
  incognito: boolean;
  onPick: (row: Row) => void;
  onCancel: () => void;
};

function ShortcutHints() {
  const [commands, setCommands] = useState<chrome.commands.Command[]>([]);
  useLayoutEffect(() => {
    void chrome.commands.getAll().then(setCommands);
  }, []);
  const palette = commands.find((c) => c.name === "palette")?.shortcut;
  const previous = commands.find((c) => c.name === "previous")?.shortcut;
  return (
    <dl className="shortcuts" aria-label="Keyboard shortcuts">
      {palette && (
        <>
          <dt>Open command palette</dt>
          <dd>
            <Shortcut keys={[palette]} />
          </dd>
        </>
      )}
      {previous && (
        <>
          <dt>Switch to the last tab you used</dt>
          <dd>
            <Shortcut keys={[previous]} />
          </dd>
        </>
      )}
      <dt>Navigate results</dt>
      <dd>
        <Shortcut keys={["↑", "↓"]} />
      </dd>
    </dl>
  );
}

function isBookmark(row: Row) {
  return row.kind === "bookmark" || row.bookmarked;
}

function Icon({ row }: { row: Row }) {
  const [failed, setFailed] = useState<string>();
  if (isBookmark(row))
    return (
      <Bookmark className="bookmark-icon" fill="currentColor" aria-hidden />
    );
  if (row.kind === "search") return <Search aria-hidden />;
  if (!row.icon || failed === row.icon) return <Globe aria-hidden />;
  return (
    <img
      alt=""
      src={row.icon}
      referrerPolicy="no-referrer"
      onError={() => setFailed(row.icon)}
    />
  );
}

export function Palette({
  tabs,
  reverse,
  popup,
  address,
  switcher = false,
  newTab = false,
  incognito,
  onPick,
  onCancel,
}: Props) {
  const [media] = useState(() =>
    window.matchMedia("(prefers-color-scheme: dark)"),
  );
  const [dark, setDark] = useState(media.matches);
  // Keep the selected address out of history and suggestion queries until edited.
  const [prefill, setPrefill] = useState(address);
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<Row[]>([]);
  const [composing, setComposing] = useState(false);
  const bookmarks = useBookmarks(incognito || switcher);
  const history = useHistory(query, incognito || switcher || composing);
  const { rows, groups } = useMemo(() => {
    // Preserve the top match and use the displayed order for keyboard navigation.
    const sections = new Map<string, Row[]>();
    const ranked = results(tabs, query, remote, bookmarks);
    for (const row of ranked) {
      if (row.kind === "url" && row.value?.startsWith("http")) {
        const icon = new URL(chrome.runtime.getURL("/_favicon/"));
        icon.searchParams.set("pageUrl", row.value);
        icon.searchParams.set("size", "32");
        row.icon = icon.href;
      }
    }
    if (history) {
      const { site, pages } = history;
      const key = (url?: string) =>
        url?.replace(/^https?:\/\/(?:www\.)?([^/]+)\/$/i, "$1");
      const term = query.trim().toLowerCase();
      const listingBookmarks = term.length >= 3 && "bookmarks".startsWith(term);
      if (site && !listingBookmarks) {
        const homepage = key(site.value);
        const tab = tabs.find((t) => key(t.url) === homepage);
        const match = tab
          ? {
              ...tab,
              title: site.title,
              kind: "tab" as const,
              topMatch: true,
              domain: "Open tab",
            }
          : site;
        for (let i = ranked.length - 1; i >= 0; i--) {
          const row = ranked[i];
          if (
            row.id === tab?.id ||
            (row.kind !== "search" && key(row.value) === homepage)
          )
            ranked.splice(i, 1);
        }
        ranked.unshift(match);
      }
      const seen = new Set([
        ...tabs.map((t) => key(t.url)),
        ...ranked.filter((r) => r.kind !== "search").map((r) => key(r.value)),
      ]);
      const hits = pages.filter((row) => !seen.has(key(row.value))).slice(0, 2);
      for (let i = ranked.length - 1; i >= 0; i--) {
        const row = ranked[i];
        if (
          row.kind === "search" &&
          row.id !== "search" &&
          (hits.some((hit) => hit.value === row.value) ||
            (site && key(row.value) === key(site.value)))
        )
          ranked.splice(i, 1);
      }
      const at = ranked.findIndex((row) => row.kind === "search");
      ranked.splice(at < 0 ? ranked.length : at, 0, ...hits);
    }
    for (const row of ranked) {
      const label = row.topMatch
        ? "Top Match"
        : row.kind === "history"
          ? "History"
          : row.kind === "tab" && !row.bookmarked
            ? query.trim()
              ? "Open tabs"
              : "Recent tabs"
            : isBookmark(row)
              ? "Bookmarks"
              : row.kind === "url"
                ? "Results"
                : "Suggestions";
      const section = sections.get(label);
      if (section) section.push(row);
      else sections.set(label, [row]);
    }
    const rows: Row[] = [];
    const groups = Array.from(sections, ([label, items]) => {
      const start = rows.length;
      rows.push(...items);
      return { label, items, start };
    });
    return { rows, groups };
  }, [tabs, query, remote, bookmarks, history]);
  const initial = prefill
    ? 0
    : newTab && !switcher
      ? tabs.length
        ? 0
        : -1
      : reverse
        ? tabs.length - 1
        : Math.min(1, tabs.length - 1);
  const placeholder = "Search tabs, bookmarks or Google";
  useLayoutEffect(() => {
    const text = query.trim();
    if (composing || incognito || !canSuggest(text)) return;
    let port: chrome.runtime.Port | undefined;
    const timer = window.setTimeout(() => {
      const request = chrome.runtime.connect({ name: "suggestions" });
      port = request;
      request.onMessage.addListener((matches: Row[]) => {
        if (port === request) setRemote(matches);
        request.disconnect();
      });
      request.postMessage(text);
    }, 100);
    return () => {
      window.clearTimeout(timer);
      port?.disconnect();
      port = undefined;
    };
  }, [query, composing, incognito]);
  const [index, setIndex] = useState(initial);
  // Repeated steps can arrive before React paints.
  const cursor = useRef(index);
  const previous = useRef({ rows, query });
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const option = rows[index] ? "flowbar-row-" + index : undefined;

  function select(next: number) {
    cursor.current = next;
    setIndex(next);
  }

  // Keep selection by identity across asynchronous tab and suggestion changes.
  // A removed match must never turn Enter into an unintended web search.
  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = { rows, query };
    if (old.query !== query) return;
    const prior = old.rows[cursor.current];
    if (
      cursor.current === 0 &&
      prior &&
      (rows[0]?.topMatch ||
        (prior.id === "search" && rows[0]?.kind === "history"))
    )
      return;
    if (!prior) return;
    const next = rows.findIndex((row) => row.id === prior.id);
    select(next);
  }, [rows, query]);

  useLayoutEffect(() => {
    const update = () => setDark(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [media]);

  useLayoutEffect(() => {
    (switcher ? list : input).current?.focus({ preventScroll: true });
    if (address) input.current?.select();
  }, []);

  useLayoutEffect(() => {
    if (!list.current) return;
    if (index <= 0) list.current.scrollTop = 0;
    else
      document
        .getElementById("flowbar-row-" + index)
        ?.scrollIntoView({ block: "nearest" });
  }, [index, query]);

  useLayoutEffect(() => {
    function step(direction: number) {
      const { rows } = previous.current;
      if (!rows.length) return;
      const current = cursor.current;
      const start = current < 0 && direction < 0 ? 0 : current;
      select((start + direction + rows.length) % rows.length);
    }
    function cycle(event: Event) {
      step((event as CustomEvent<number>).detail === -1 ? -1 : 1);
    }
    // Karabiner sends F18 after the opening command has been held for 350 ms.
    // Plain Tab arrives directly, so it needs its own initial delay.
    let held: "tab" | "f18" | undefined;
    let timer: number | undefined;
    let backward = false;
    function stop() {
      window.clearTimeout(timer);
      held = undefined;
    }
    function repeat() {
      step(backward ? -1 : 1);
      timer = window.setTimeout(repeat, 130);
    }
    let committed = false;
    function release(event: KeyboardEvent) {
      if (
        switcher &&
        (event.key === "F19" ||
          event.key ===
            (navigator.platform.includes("Mac") ? "Control" : "Alt"))
      ) {
        if (committed) return;
        committed = true;
        stop();
        const row = previous.current.rows[cursor.current];
        if (row?.kind === "tab") onPick(row);
        else onCancel();
        return;
      }
      if (event.key === "Shift") backward = false;
      if (
        event.key.toLowerCase() === held ||
        (held === "f18" && event.key === "Control")
      )
        stop();
    }
    function key(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented) return;
      const k = event.key.toLowerCase();
      if (prefill && (k === "arrowleft" || k === "arrowright")) return;
      if (prefill && k === "enter" && cursor.current === initial) {
        event.preventDefault();
        onCancel();
        return;
      }
      if (k === "shift") backward = true;
      if (k === "tab" || (k === "f18" && event.ctrlKey)) {
        event.preventDefault();
        if (event.repeat || held) return;
        held = k;
        backward = event.shiftKey;
        step(backward ? -1 : 1);
        timer = window.setTimeout(repeat, k === "tab" ? 350 : 130);
        return;
      }
      if (k === "escape") onCancel();
      else if (k === "enter") {
        const { rows } = previous.current;
        const row =
          event.metaKey && query.trim() && !isFileInput(query)
            ? rows.length
              ? {
                  id: "search",
                  kind: "search" as const,
                  value: query.trim(),
                  title: query.trim(),
                  domain: "Google",
                }
              : undefined
            : rows[cursor.current];
        if (row) onPick(row);
        else if (!query.trim()) onCancel();
      } else if (
        k === "arrowdown" ||
        (event.ctrlKey && k === "n") ||
        (!query && k === "arrowright")
      )
        step(1);
      else if (
        k === "arrowup" ||
        (event.ctrlKey && k === "p") ||
        (!query && k === "arrowleft")
      )
        step(-1);
      else return;
      event.preventDefault();
    }
    window.addEventListener("flowbar-step", cycle);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("flowbar-step", cycle);
      stop();
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", stop);
    };
  }, [query, onCancel, onPick, switcher, prefill, initial]);

  return (
    <LumaProvider theme={dark ? "Rose Dark" : "Sage Light"}>
      <main
        className={newTab ? "newtab" : popup ? "popup" : "overlay"}
        onClick={(e) => {
          if (e.target === e.currentTarget) onCancel();
        }}
      >
        <section
          role={newTab ? "search" : "dialog"}
          aria-modal={newTab ? undefined : true}
          aria-label="FlowBar"
        >
          {!switcher && (
            <div className="bar">
              <Search size={22} aria-hidden />
              <input
                ref={input}
                role="combobox"
                aria-controls="flowbar-list"
                aria-expanded="true"
                aria-autocomplete="list"
                aria-activedescendant={option}
                autoComplete="off"
                spellCheck={false}
                placeholder={placeholder}
                aria-label={placeholder}
                value={prefill ?? query}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                onChange={(e) => {
                  setPrefill(undefined);
                  const text = e.target.value.trim();
                  const prefix = text.toLowerCase();
                  setRemote((old) =>
                    !incognito && canSuggest(text)
                      ? old.filter(
                          (row) =>
                            row.title.toLowerCase().startsWith(prefix) &&
                            row.title.toLowerCase() !== prefix,
                        )
                      : [],
                  );
                  setQuery(e.target.value);
                  select(e.target.value.trim() ? 0 : initial);
                }}
              />
              {newTab && !query ? (
                <kbd className="focus-hint">Tab</kbd>
              ) : (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={newTab ? "Clear search" : "Dismiss"}
                  onClick={onCancel}
                >
                  <kbd>esc</kbd>
                </button>
              )}
            </div>
          )}
          <div
            aria-activedescendant={switcher ? option : undefined}
            id="flowbar-list"
            role="listbox"
            ref={list}
            tabIndex={-1}
            data-searching={!!query.trim()}
            aria-label={query.trim() ? "Results" : "Recent tabs"}
          >
            {groups.map(({ label, items, start }) => (
              <div role="group" aria-label={label} key={label}>
                <div className="section-label" aria-hidden>
                  {label}
                </div>
                {items.map((row, offset) => {
                  const i = start + offset;
                  return (
                    <button
                      type="button"
                      key={row.id}
                      id={"flowbar-row-" + i}
                      role="option"
                      aria-selected={index === i}
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onPick(row)}
                    >
                      <Icon row={row} />
                      <span>{row.title}</span>
                      {row.current && (
                        <small className="current">Current</small>
                      )}
                      <small
                        title={
                          row.kind === "history"
                            ? row.value
                            : isBookmark(row)
                              ? row.domain
                              : undefined
                        }
                      >
                        {isBookmark(row)
                          ? "Bookmark"
                          : newTab &&
                              row.kind !== "tab" &&
                              row.domain === "New tab"
                            ? "This tab"
                            : row.domain}
                      </small>
                      {i === index &&
                        (row.kind === "tab" ? (
                          <ArrowUpRight aria-hidden />
                        ) : (
                          <CornerDownLeft aria-hidden />
                        ))}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {!rows.length && (!newTab || query.trim()) && (
            <p role="status">
              {hasCredentials(query)
                ? "Remove the username and password from the URL."
                : isFileInput(query)
                  ? "Enter a local path or a file:/// URL."
                  : "No tabs in this window"}
            </p>
          )}
        </section>
        {newTab && !switcher && !query && <ShortcutHints />}
      </main>
    </LumaProvider>
  );
}
