import { defineBackground } from "wxt/utils/define-background";

// Runs in Chrome's isolated world. Keep tab data and keyboard input in the
// extension frame, and keep the frame's one-use connection name off the page DOM.
function mount(command: string, tabId: number, modifier: string) {
  const state = globalThis as typeof globalThis & {
    kin?: (command: string) => void;
  };
  if (state.kin) {
    state.kin(command);
    return;
  }
  const switching = command !== "palette";
  const origin = document.activeElement;
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  const frame = document.createElement("iframe");
  const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4))).join(
    "-",
  );
  frame.src =
    chrome.runtime.getURL("palette.html") +
    "#" +
    [tabId, nonce, command, modifier].join("/");
  frame.title = "Kin tab palette";
  host.style.cssText =
    "all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important;";
  frame.style.cssText =
    "border:0;width:100%;height:100%;display:block;background:transparent;";
  const pending: string[] = [];
  let channel: chrome.runtime.Port | undefined;
  function close() {
    if (!host.isConnected && !state.kin) return;
    delete state.kin;
    clearTimeout(timeout);
    window.removeEventListener("keyup", release, true);
    window.removeEventListener("keydown", release, true);
    chrome.runtime.onConnect.removeListener(connect);
    host.remove();
    channel?.disconnect();
    if (origin instanceof HTMLElement && origin.isConnected)
      origin.focus({ preventScroll: true });
  }
  function send(action: string) {
    if (channel) channel.postMessage(action);
    else pending.push(action);
  }
  function release(e: KeyboardEvent) {
    if (!switching || !e.isTrusted) return;
    if (e.type === "keyup" && e.key === modifier) send("release");
    else if (e.getModifierState(modifier)) send("held");
  }
  function connect(port: chrome.runtime.Port) {
    if (port.name !== nonce || port.sender?.id !== chrome.runtime.id) return;
    channel = port;
    clearTimeout(timeout);
    chrome.runtime.onConnect.removeListener(connect);
    port.onDisconnect.addListener(close);
    port.onMessage.addListener((msg) => {
      if (msg === "close") close();
    });
    port.postMessage("ready");
    pending.forEach(send);
  }
  const timeout = setTimeout(close, 5000);
  state.kin = (next) => {
    if (next === "palette" || !switching) close();
    else send(next);
  };
  chrome.runtime.onConnect.addListener(connect);
  window.addEventListener("keyup", release, true);
  window.addEventListener("keydown", release, true);
  root.append(frame);
  document.documentElement.append(host);
  if (!switching) frame.focus();
  else if (
    origin instanceof HTMLIFrameElement ||
    origin instanceof HTMLFrameElement
  ) {
    // A keyup in a child document never bubbles to our top-level listener.
    host.tabIndex = -1;
    host.focus({ preventScroll: true });
  }
}
export default defineBackground(() => {
  chrome.commands.onCommand.addListener(async (command, source) => {
    if (!["palette", "cycle", "reverse"].includes(command)) return;
    const tab = source?.id
      ? source
      : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!tab?.id) return;
    // Chrome forbids injection on its New Tab page. Navigating it
    // in place also leaves keyboard focus in the address bar. Open a focused
    // draft beside it and reuse that draft for the submitted destination.
    const url = tab.pendingUrl || tab.url;
    if (command === "palette") {
      const launch = chrome.runtime.getURL("launch.html");
      if (url === launch) {
        await chrome.tabs.remove(tab.id);
        return;
      }
      if (url === "chrome://newtab/" || url === "chrome://new-tab-page/") {
        await chrome.tabs.create({
          url: launch,
          windowId: tab.windowId,
          index: tab.index + 1,
          openerTabId: tab.id,
        });
        return;
      }
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: mount,
        args: [
          command,
          tab.id,
          navigator.platform.startsWith("Mac") ? "Control" : "Alt",
        ],
      });
    } catch {
      if (command === "palette") {
        await chrome.action.openPopup({ windowId: tab.windowId });
      } else {
        const recent = (await chrome.tabs.query({ windowId: tab.windowId }))
          .filter((t) => !t.active)
          .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
        const target = command === "cycle" ? recent[0] : recent.at(-1);
        if (target?.id) await chrome.tabs.update(target.id, { active: true });
      }
    }
  });
});
