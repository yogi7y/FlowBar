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
  if (command === "finish") return;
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
  // Match the transparent frame document even on dark-only host pages.
  frame.style.cssText =
    "border:0;width:100%;height:100%;display:block;background:transparent;color-scheme:normal;";
  const pending: string[] = [];
  let channel: chrome.runtime.Port | undefined;
  function close() {
    if (!host.isConnected && !state.kin) return;
    delete state.kin;
    clearTimeout(timeout);
    window.removeEventListener("keyup", release, true);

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
    if (next === "finish") {
      if (switching) send("release");
      return;
    }
    if (next === "palette" || !switching) close();
    else send(next);
  };
  chrome.runtime.onConnect.addListener(connect);
  window.addEventListener("keyup", release, true);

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
  const modifier = navigator.platform.startsWith("Mac") ? "Control" : "Alt";
  async function switchDirectly(command: string, tab: chrome.tabs.Tab) {
    if (command !== "cycle" && command !== "reverse") return;
    const tabs = await chrome.tabs.query({ windowId: tab.windowId });
    if (!tabs.some((t) => t.active && t.id === tab.id)) return;
    const recent = tabs
      .filter((t) => !t.active)
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
    const target = command === "reverse" ? recent.at(-1) : recent[0];
    if (target?.id) await chrome.tabs.update(target.id, { active: true });
  }

  // Chrome-owned pages cannot host the overlay. Route the same command
  // sequence to the toolbar popup, including steps sent while it loads.
  type Session = {
    first: string;
    pending: string[];
    port?: chrome.runtime.Port;
  };
  const popups = new Map<number, Session>();
  chrome.runtime.onConnect.addListener((port) => {
    if (port.sender?.url !== chrome.runtime.getURL("popup.html")) return;
    const windowId = Number(port.name);
    const popup = popups.get(windowId);
    if (!popup) {
      port.postMessage({ command: "palette", modifier });
      return;
    }
    popup.port = port;
    port.onDisconnect.addListener(() => {
      if (popups.get(windowId) === popup) popups.delete(windowId);
    });
    port.postMessage({ command: popup.first, modifier });
    popup.pending.forEach((step) => port.postMessage(step));
  });

  async function handle(command: string, tab: chrome.tabs.Tab) {
    if (!tab.id) return;
    const url = tab.pendingUrl || tab.url || "";
    if (
      /^(?:chrome:\/\/(?:newtab|new-tab-page|new-tab-page-third-party)(?:[/?#]|$)|chrome-search:\/\/)/i.test(
        url,
      )
    )
      return switchDirectly(command, tab);
    const popup = popups.get(tab.windowId);
    if (popup) {
      const action = command === "finish" ? "release" : command;
      if (popup.port) popup.port.postMessage(action);
      else popup.pending.push(action);
      return;
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: mount,
        args: [command, tab.id, modifier],
      });
    } catch {
      if (command === "finish") return;
      // Keep the centered overlay on ordinary Google results when permitted.
      if (
        /^https?:\/\/(?:www\.)?google\.(?:com|[a-z]{2}|(?:com|co)\.[a-z]{2})\/search(?:[/?#]|$)/i.test(
          url,
        )
      )
        return switchDirectly(command, tab);
      if (command === "palette")
        return chrome.action.openPopup({ windowId: tab.windowId });
      const session: Session = { first: command, pending: [] };
      popups.set(tab.windowId, session);
      try {
        await chrome.action.openPopup({ windowId: tab.windowId });
      } catch (error) {
        popups.delete(tab.windowId);
        throw error;
      }
      setTimeout(() => {
        if (!session.port && popups.get(tab.windowId) === session)
          popups.delete(tab.windowId);
      }, 5000);
    }
  }

  // A tap can send finish before executeScript has registered the session.
  let ordered = Promise.resolve();
  chrome.commands.onCommand.addListener((command, source) => {
    if (!["palette", "cycle", "reverse", "finish"].includes(command)) return;
    ordered = ordered
      .then(async () => {
        const tab = source?.id
          ? source
          : (
              await chrome.tabs.query({ active: true, lastFocusedWindow: true })
            )[0];
        if (tab) await handle(command, tab);
      })
      .catch((error) => console.warn("Kin command failed", error));
    return ordered;
  });
});
