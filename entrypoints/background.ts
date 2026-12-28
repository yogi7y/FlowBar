import { createSuggester } from "../suggestions";
import { defineBackground } from "wxt/utils/define-background";

// Runs in Chrome's isolated world. Keep tab data and keyboard input in the
// extension frame, and keep the frame's one-use connection name off the page DOM.
function mount(command: string, tabId: number) {
  const state = globalThis as typeof globalThis & {
    flowbar?: (command: string) => void;
  };
  if (state.flowbar) {
    state.flowbar(command);
    return;
  }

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
    [tabId, nonce, command].join("/");
  frame.title = "FlowBar tab palette";
  host.style.cssText =
    "all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;display:block!important;";
  // Clip the cross-origin frame to the panel. Even an opaque frame canvas
  // cannot paint over the surrounding page on sites with a forced color scheme.
  const panel = document.createElement("div");
  panel.style.cssText =
    "position:absolute;--top:clamp(12px,16dvh,max(12px,50dvh - 270px));top:var(--top);left:50%;transform:translateX(-50%);width:min(640px,100% - 24px);height:0;overflow:clip;border-radius:28px;corner-shape:squircle;box-shadow:0 0 0 1px #8884,0 24px 64px #0003;";
  frame.style.cssText =
    "border:0;width:100%;height:calc(100dvh - var(--top) - 12px);display:block;background:transparent;color-scheme:normal;";
  host.addEventListener("click", (e) => {
    if (e.composedPath()[0] === host) close();
  });
  const pending: string[] = [];
  let channel: chrome.runtime.Port | undefined;
  function close() {
    if (!host.isConnected && !state.flowbar) return;
    delete state.flowbar;
    clearTimeout(timeout);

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
  function connect(port: chrome.runtime.Port) {
    if (port.name !== nonce || port.sender?.id !== chrome.runtime.id) return;
    channel = port;
    clearTimeout(timeout);
    chrome.runtime.onConnect.removeListener(connect);
    port.onDisconnect.addListener(close);
    port.onMessage.addListener((msg) => {
      if (msg === "close") close();
      else if (Number.isFinite(msg?.height))
        panel.style.height = msg.height + "px";
    });
    port.postMessage("ready");
    pending.forEach(send);
  }
  const timeout = setTimeout(close, 5000);
  state.flowbar = (next) => {
    if (next === "palette" || next === "address") close();
    else send(next);
  };
  chrome.runtime.onConnect.addListener(connect);

  panel.append(frame);
  root.append(panel);
  document.documentElement.append(host);
  frame.focus({ preventScroll: true });
}
export default defineBackground(() => {
  async function previousTab(windowId: number) {
    const tabs = await chrome.tabs.query({ windowId, active: false });
    const target = tabs.sort(
      (a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0),
    )[0];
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
  const suggest = createSuggester();
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === "suggestions") {
      const page = port.sender?.url?.split("#")[0];
      if (
        port.sender?.tab?.incognito ||
        !["palette.html", "popup.html", "newtab.html"].some(
          (name) => page === chrome.runtime.getURL(name),
        )
      ) {
        port.disconnect();
        return;
      }
      const controller = new AbortController();
      port.onDisconnect.addListener(() => controller.abort());
      port.onMessage.addListener(async (query: unknown) => {
        if (typeof query !== "string") return;
        const rows = await suggest(query, controller.signal);
        if (!controller.signal.aborted) port.postMessage(rows);
      });
      return;
    }
    if (port.sender?.url !== chrome.runtime.getURL("popup.html")) return;
    const windowId = Number(port.name);
    const popup = popups.get(windowId);
    if (!popup) {
      port.postMessage({ command: "palette" });
      return;
    }
    popup.port = port;
    port.onDisconnect.addListener(() => {
      if (popups.get(windowId) === popup) popups.delete(windowId);
    });
    port.postMessage({ command: popup.first });
    popup.pending.forEach((step) => port.postMessage(step));
  });

  function openFlowBarTab(windowId: number) {
    // An explicit extension URL gives the page focus instead of the omnibox.
    return chrome.tabs.create({
      windowId,
      url: chrome.runtime.getURL("newtab.html"),
    });
  }

  async function handle(command: string, tab: chrome.tabs.Tab) {
    if (command === "previous") return previousTab(tab.windowId);
    if (!tab.id) return;
    const compose = command === "compose";
    if (compose) command = "palette";
    const url = tab.pendingUrl || tab.url || "";
    if (
      url === chrome.runtime.getURL("newtab.html") ||
      /^(?:chrome:\/\/(?:newtab|new-tab-page|new-tab-page-third-party)(?:[/?#]|$)|chrome-search:\/\/)/i.test(
        url,
      )
    ) {
      const focused = await chrome.runtime
        .sendMessage({
          newTab: tab.id,
          command: command === "address" ? "palette" : command,
        })
        .catch(() => false);
      if (compose && !focused) await openFlowBarTab(tab.windowId);
      return;
    }
    const popup = popups.get(tab.windowId);
    if (popup) {
      if (popup.port) popup.port.postMessage(command);
      else popup.pending.push(command);
      return;
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: mount,
        args: [command, tab.id],
      });
    } catch {
      if (compose) {
        await openFlowBarTab(tab.windowId);
        return;
      }
      // Keep the centered overlay on ordinary Google results when permitted.
      if (
        /^https?:\/\/(?:www\.)?google\.(?:com|[a-z]{2}|(?:com|co)\.[a-z]{2})\/search(?:[/?#]|$)/i.test(
          url,
        )
      )
        return;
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

  // Serialize rapid toggles so each query sees the previous activation.
  let ordered = Promise.resolve();
  chrome.commands.onCommand.addListener((command, source) => {
    if (
      ![
        "address",
        "palette",
        "compose",
        "cycle",
        "reverse",
        "previous",
      ].includes(command)
    )
      return;
    ordered = ordered
      .then(async () => {
        const tab = source?.id
          ? source
          : (
              await chrome.tabs.query({ active: true, lastFocusedWindow: true })
            )[0];
        if (tab) await handle(command, tab);
      })
      .catch((error) => console.warn("FlowBar command failed", error));
    return ordered;
  });
});
