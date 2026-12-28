import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { hasCredentials, isFileInput, type Row, type Item } from "../model";
import { Palette } from "./Palette";
export function toItem(t: chrome.tabs.Tab): Item {
  const url = t.url || t.pendingUrl || "";
  if (url === chrome.runtime.getURL("newtab.html"))
    return { id: t.id!, title: "New Tab", domain: "newtab", url };
  let domain = "";
  try {
    domain = new URL(url).hostname.replace(/^www\./, "");
  } catch {}
  const icon = new URL(chrome.runtime.getURL("/_favicon/"));
  icon.searchParams.set("pageUrl", url);
  icon.searchParams.set("size", "32");
  return {
    id: t.id!,
    title: t.title || domain || "New tab",
    url,
    domain: url.startsWith("file:") ? "Local file" : domain,
    icon: t.favIconUrl ? icon.href : undefined,
  };
}
export function destination(row: Row) {
  if (!row.value) return;
  if (row.kind === "url" || row.kind === "history" || row.kind === "bookmark")
    return row.value;
  if (
    row.kind !== "search" ||
    hasCredentials(row.value) ||
    isFileInput(row.value)
  )
    return;
  const url = new URL("https://www.google.com/search");
  url.searchParams.set("q", row.value);
  return url.href;
}

export async function start(surface: "popup" | "overlay") {
  if (surface === "popup") {
    if (window !== top) return;
    const current = await chrome.windows.getCurrent();
    const port = chrome.runtime.connect({ name: String(current.id) });
    function init(message: { command: string }) {
      port.onMessage.removeListener(init);
      listen(port, message.command);
    }
    port.onMessage.addListener(init);
    return;
  }
  if (window === top || parent !== top) return;
  const [id, nonce, command] = location.hash.slice(1).split("/");
  if (!nonce || !Number.isInteger(Number(id))) return;
  const port = chrome.tabs.connect(Number(id), { frameId: 0, name: nonce });
  listen(port, command, Number(id));
}

function listen(port: chrome.runtime.Port, command: string, id?: number) {
  const queue: string[] = [];
  let mounted = false;
  function dispatch(action: string) {
    if (action === "palette" || action === "address") window.close();
    else
      window.dispatchEvent(
        new CustomEvent("flowbar-step", {
          detail: action === "reverse" ? -1 : 1,
        }),
      );
  }
  function receive(action: string) {
    if (!mounted) queue.push(action);
    else dispatch(action);
  }
  async function ready() {
    if (!(await render(id === undefined ? undefined : port, command, id)))
      return;
    mounted = true;
    queue.forEach(dispatch);
  }
  port.onMessage.addListener((action) =>
    action === "ready" ? ready() : receive(action),
  );
  if (id === undefined) void ready();
}
async function render(
  port?: chrome.runtime.Port,
  command = "palette",
  id?: number,
) {
  let closing = false;
  function close() {
    if (closing) return;
    closing = true;
    if (port) port.postMessage("close");
    else window.close();
  }
  const [active] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });
  if (!active?.id || (id !== undefined && id !== active.id)) {
    close();
    return false;
  }
  const { id: activeId, windowId } = active;
  const root = createRoot(document.getElementById("root")!);
  let tabs: Item[] = [];
  const removed = new Set<number>();
  function removeTab(tabId: number) {
    removed.add(tabId);
    if (!tabs.some((t) => t.id === tabId)) return;
    tabs = tabs.filter((t) => t.id !== tabId);
    if (!tabs.length) close();
    else paint();
  }
  chrome.tabs.onRemoved.addListener(removeTab);
  chrome.tabs.onDetached.addListener(removeTab);
  tabs = (await chrome.tabs.query({ windowId }))
    .filter(
      (t) => t.id !== activeId && t.id !== undefined && !removed.has(t.id),
    )
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))
    .map(toItem);
  tabs.unshift({ ...toItem(active), current: true });
  let busy = false;
  async function pick(row: Row) {
    if (
      closing ||
      busy ||
      (row.kind === "search" && hasCredentials(row.value ?? ""))
    )
      return;
    busy = true;
    try {
      if (row.kind === "tab") {
        if (row.current) return close();
        const target = await chrome.tabs.get(Number(row.id));
        if (target.windowId !== windowId) {
          busy = false;
          removeTab(Number(row.id));
          close();
          return;
        }
        await chrome.tabs.update(target.id!, { active: true });
      } else {
        const url = destination(row);
        if (url) await chrome.tabs.create({ url, windowId });
      }
    } catch (error) {
      busy = false;
      if (row.kind === "tab") {
        removeTab(Number(row.id));
        close();
      } else console.warn("FlowBar could not open this result", error);
      return;
    }
    close();
  }
  if (port) {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && !busy) close();
    });
    window.addEventListener("blur", () => {
      if (!busy) close();
    });
  }

  function paint() {
    flushSync(() =>
      root.render(
        <Palette
          incognito={active.incognito || chrome.extension.inIncognitoContext}
          address={
            command === "address" && !hasCredentials(active.url ?? "")
              ? active.url
              : undefined
          }
          popup={!port}
          switcher={command === "cycle" || command === "reverse"}
          reverse={command === "reverse"}
          tabs={tabs}
          onPick={pick}
          onCancel={close}
        />,
      ),
    );
  }
  paint();
  if (port) {
    const panel = document.querySelector("section")!;
    const resize = () => {
      if (!closing)
        port.postMessage({
          height: Math.ceil(panel.getBoundingClientRect().height),
        });
    };
    // A fully clipped iframe can throttle ResizeObserver before its first paint.
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(panel);
    port.onDisconnect.addListener(() => observer.disconnect());
  }
  return true;
}
