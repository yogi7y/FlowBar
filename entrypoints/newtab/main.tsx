import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Palette } from "../../ui/Palette";
import { destination, toItem } from "../../ui/start";
import type { Item, Row } from "../../model";

async function start() {
  const self = await chrome.tabs.getCurrent();
  if (!self?.id) return;
  const { id, incognito, windowId } = self;
  const currentItem = toItem(self);
  const root = createRoot(document.getElementById("root")!);
  let tabs: Item[] = [];
  let switching = "";
  let generation = 0;
  let revision = 0;
  function reset() {
    switching = "";
    generation++;
    paint();
  }
  async function pick(row: Row) {
    if (row.kind !== "tab") {
      const url = destination(row);
      if (url?.startsWith("file:")) await chrome.tabs.update(id, { url });
      else if (url) location.assign(url);
      return;
    }
    try {
      const target = await chrome.tabs.get(Number(row.id));
      const current = await chrome.tabs.getCurrent();
      if (current?.active && current.windowId === target.windowId) {
        await chrome.tabs.update(target.id!, { active: true });
        reset();
      }
    } catch {
      void refresh();
    }
  }
  function paint() {
    flushSync(() =>
      root.render(
        <Palette
          key={generation}
          newTab
          popup={false}
          switcher={!!switching}
          reverse={switching === "reverse"}
          tabs={switching ? [{ ...currentItem, current: true }, ...tabs] : tabs}
          incognito={incognito}
          onCancel={reset}
          onPick={pick}
        />,
      ),
    );
  }
  async function refresh() {
    const request = ++revision;
    if (document.hidden) return;
    const all = await chrome.tabs.query({ currentWindow: true });
    if (request !== revision) return;
    tabs = all
      .filter((t) => t.id !== undefined && t.id !== id)
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))
      .map(toItem);
    paint();
  }
  chrome.runtime.onMessage.addListener(
    ({ newTab, command }, _sender, respond) => {
      if (newTab !== id) return;
      if (command !== "palette" && !switching && tabs.length) {
        switching = command;
        generation++;
        paint();
        respond(true);
        return;
      }
      if (command === "palette" && switching) reset();
      const input = document.querySelector("input");
      input?.focus();
      respond(document.hasFocus() && document.activeElement === input);
      if (command === "palette") input?.select();
      else
        window.dispatchEvent(
          new CustomEvent("flowbar-step", {
            detail: command === "reverse" ? -1 : 1,
          }),
        );
    },
  );
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && switching) reset();
    void refresh();
  });
  chrome.tabs.onActivated.addListener((active) => {
    if (active.windowId === windowId && active.tabId !== id && switching)
      reset();
  });
  chrome.tabs.onRemoved.addListener(refresh);
  chrome.tabs.onCreated.addListener(refresh);
  chrome.tabs.onAttached.addListener(refresh);
  chrome.tabs.onDetached.addListener(refresh);
  chrome.tabs.onUpdated.addListener((tabId, changes) => {
    if (tabId !== id && (changes.title || changes.url || changes.favIconUrl))
      void refresh();
  });
  await refresh();
}
void start();
