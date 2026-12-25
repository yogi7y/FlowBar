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
export function start(surface: "popup" | "overlay" | "launch") {
  if (surface !== "overlay") {
    if (window === top) void render(undefined, surface);
    return;
  }
  if (window === top || parent !== top) return;
  const [id, nonce, command, modifier] = location.hash.slice(1).split("/");
  if (!nonce || !Number.isInteger(Number(id))) return;
  const port = chrome.tabs.connect(Number(id), { frameId: 0, name: nonce });
  const queue: string[] = [];
  let mounted = false;
  const switching = command === "cycle" || command === "reverse";
  let fallback: number | undefined;
  let confirmed = false;
  function confirmHold() {
    confirmed = true;
    clearTimeout(fallback);
  }
  function dispatch(action: string) {
    confirmHold();
    if (action === "held") return;
    if (action === "release")
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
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
    const observe = (event: KeyboardEvent) => {
      if (!event.isTrusted) return;
      if (event.type === "keyup" && event.key === modifier) receive("release");
      else if (event.getModifierState(modifier)) confirmHold();
    };
    window.addEventListener("keydown", observe, true);
    window.addEventListener("keyup", observe, true);
    port.onDisconnect.addListener(confirmHold);
  }
  port.onMessage.addListener(async (action) => {
    if (action === "ready") {
      if (!(await render(port, command, Number(id)))) return;
      mounted = true;
      if (command === "reverse")
        window.dispatchEvent(new CustomEvent("kin-step", { detail: -1 }));
      queue.forEach(dispatch);
      // Chrome delivers commands on keydown only. If the release predates
      // injection, no further event arrives. Only expire an unconfirmed tap.
      if (switching && !confirmed)
        fallback = window.setTimeout(() => dispatch("release"), 400);
    } else receive(action);
  });
}
async function render(
  port?: chrome.runtime.Port,
  command = "palette",
  id?: number,
) {
  const switching = command === "cycle" || command === "reverse";
  const launch = command === "launch";
  let closing = false;
  function close() {
    if (closing) return;
    closing = true;
    if (port) port.postMessage("close");
    else window.close();
  }
  const active = launch
    ? await chrome.tabs.getCurrent()
    : (
        await chrome.tabs.query({
          active: true,
          currentWindow: true,
        })
      )[0];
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
      (t) =>
        t.id !== activeId &&
        t.id !== undefined &&
        !removed.has(t.id) &&
        (!launch || t.id !== active.openerTabId),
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
        if (launch) await chrome.tabs.update(activeId, { url: row.value });
        else
          await chrome.tabs.create({
            url: row.value,
            windowId,
          });
      } else if (row.kind === "search" && row.value) {
        if (launch)
          await chrome.search.query({ text: row.value, tabId: activeId });
        else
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
    if (!launch || row.kind === "tab") close();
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
          popup={command === "popup"}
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
