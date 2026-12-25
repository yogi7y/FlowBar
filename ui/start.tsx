import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { Item, Row } from "../model";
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
  const [id, nonce, command] = location.hash.slice(1).split("/");
  if (!nonce || !Number.isInteger(Number(id))) return;
  const port = chrome.tabs.connect(Number(id), { frameId: 0, name: nonce });
  const queue: string[] = [];
  let mounted = false;
  function dispatch(action: string) {
    if (action === "release")
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    else
      window.dispatchEvent(
        new CustomEvent("kin-step", { detail: action === "reverse" ? -1 : 1 }),
      );
  }
  port.onMessage.addListener(async (action) => {
    if (action === "ready") {
      if (!(await render(port, command, Number(id)))) return;
      mounted = true;
      if (command === "reverse") dispatch("reverse");
      queue.forEach(dispatch);
    } else if (!mounted) queue.push(action);
    else dispatch(action);
  });
}
async function render(
  port?: chrome.runtime.Port,
  command = "palette",
  id?: number,
) {
  const switching = command === "cycle" || command === "reverse";
  const launch = command === "launch";
  const close = () => (port ? port.postMessage("close") : window.close());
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
  const tabs = (await chrome.tabs.query({ windowId }))
    .filter(
      (t) =>
        t.id !== activeId &&
        t.id !== undefined &&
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
    if (busy) return;
    busy = true;
    try {
      if (row.kind === "tab") {
        const target = await chrome.tabs.get(Number(row.id));
        if (target.windowId === windowId)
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
      console.warn("Kin could not open this result", error);
      busy = false;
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
    window.addEventListener("keyup", (e) => {
      if (e.key === "Control" || e.key === "Alt")
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    });
  }

  flushSync(() =>
    createRoot(document.getElementById("root")!).render(
      <Palette
        popup={command === "popup"}
        switching={switching}
        tabs={tabs}
        onPick={pick}
        onCancel={close}
      />,
    ),
  );
  return true;
}
