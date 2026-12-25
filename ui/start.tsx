import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { hasCredentials, type Row, type Item } from "../model";
import { Palette } from "./Palette";
function toItem(t: chrome.tabs.Tab): Item {
  const url = t.url || t.pendingUrl || "";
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
    domain,
    icon: t.favIconUrl ? icon.href : undefined,
  };
}
export async function start(surface: "popup" | "overlay") {
  if (surface === "popup") {
    if (window !== top) return;
    const current = await chrome.windows.getCurrent();
    const port = chrome.runtime.connect({ name: String(current.id) });
    function init(message: { command: string; modifier: string }) {
      port.onMessage.removeListener(init);
      listen(port, message.command, message.modifier);
    }
    port.onMessage.addListener(init);
    return;
  }
  if (window === top || parent !== top) return;
  const [id, nonce, command, modifier] = location.hash.slice(1).split("/");
  if (!nonce || !Number.isInteger(Number(id))) return;
  const port = chrome.tabs.connect(Number(id), { frameId: 0, name: nonce });
  listen(port, command, modifier, Number(id));
}

function listen(
  port: chrome.runtime.Port,
  command: string,
  modifier: string,
  id?: number,
) {
  const queue: string[] = [];
  let mounted = false;
  const switching = command === "cycle" || command === "reverse";
  function dispatch(action: string) {
    if (action === "release")
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    else if (action === "palette") window.close();
    else
      window.dispatchEvent(
        new CustomEvent("kin-step", { detail: action === "reverse" ? -1 : 1 }),
      );
  }
  function receive(action: string) {
    if (!mounted) queue.push(action);
    else dispatch(action);
  }
  if (switching) {
    // Karabiner holds F18 only after the initial Tab tap becomes a long press.
    let timer: number | undefined;
    let backward = false;
    function stop() {
      window.clearInterval(timer);
      timer = undefined;
    }
    function advance() {
      receive(backward ? "reverse" : "cycle");
    }
    window.addEventListener("keydown", (event) => {
      if (!event.isTrusted || !event.ctrlKey) return;
      if (event.key === "Shift") backward = true;
      if (event.key !== "F18" || timer !== undefined) return;
      event.preventDefault();
      backward = event.shiftKey;
      advance();
      timer = window.setInterval(advance, 130);
    });
    window.addEventListener("blur", stop);
    port.onDisconnect.addListener(stop);
    window.addEventListener(
      "keyup",
      (event) => {
        if (!event.isTrusted) return;
        if (event.key === "Shift") backward = false;
        if (event.key === "F18" || event.key === modifier) stop();
        if (event.key === modifier) receive("release");
      },
      true,
    );
  }
  async function ready() {
    if (!(await render(id === undefined ? undefined : port, command, id)))
      return;
    mounted = true;
    if (command === "reverse") dispatch("reverse");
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
  const switching = command === "cycle" || command === "reverse";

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
    if (switching && !tabs.length) close();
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
  if (switching && !tabs.length) {
    close();
    return false;
  }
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
        const target = await chrome.tabs.get(Number(row.id));
        if (target.windowId !== windowId) {
          busy = false;
          removeTab(Number(row.id));
          if (switching) close();
          return;
        }
        await chrome.tabs.update(target.id!, { active: true });
      } else if (row.kind === "url" && row.value) {
        await chrome.tabs.create({
          url: row.value,
          windowId,
        });
      } else if (row.kind === "search" && row.value) {
        await chrome.search.query({
          text: row.value,
          disposition: "NEW_TAB",
        });
      }
    } catch (error) {
      busy = false;
      if (row.kind === "tab") {
        removeTab(Number(row.id));
        if (switching) close();
      } else console.warn("Kin could not open this result", error);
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
  if (switching) {
    document.body.style.opacity = "0";
    setTimeout(() => (document.body.style.opacity = "1"), 150);
  }

  function paint() {
    flushSync(() =>
      root.render(
        <Palette
          popup={!port}
          switching={switching}
          tabs={tabs}
          onPick={pick}
          onCancel={close}
        />,
      ),
    );
  }
  paint();
  return true;
}
