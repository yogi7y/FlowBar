import { defineConfig } from "wxt";
import { resolve } from "node:path";
export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  alias: {
    "@luma/core": resolve("vendor/luma/packages/core/src/index.ts"),
    "@luma/web": resolve("vendor/luma/packages/web/src/index.tsx"),
  },
  manifest: {
    name: "FlowBar — Tab Switcher & Command Palette",
    description:
      "Find open tabs and bookmarks, switch to your last tab or search Google from one command palette.",
    minimum_chrome_version: "127",
    host_permissions: ["https://suggestqueries.google.com/*"],
    permissions: [
      "activeTab",
      "scripting",
      "tabs",
      "favicon",
      "bookmarks",
      "history",
    ],
    action: { default_title: "Open FlowBar" },
    commands: {
      palette: {
        suggested_key: { default: "Ctrl+Shift+K", mac: "Command+K" },
        description: "Search tabs or open a new tab",
      },
      address: {
        description: "Select the current URL in FlowBar",
      },
      compose: {
        description: "Open FlowBar here or in a new tab on restricted pages",
      },
      cycle: {
        suggested_key: { default: "Alt+Q", mac: "MacCtrl+Q" },
        description: "Open the tab switcher or move forward",
      },
      previous: {
        suggested_key: { mac: "MacCtrl+Shift+9" },
        description: "Switch immediately to the previous tab",
      },
      reverse: {
        suggested_key: { default: "Alt+Shift+Q", mac: "MacCtrl+Shift+Q" },
        description: "Cycle backwards",
      },
    },
    web_accessible_resources: [
      {
        resources: ["palette.html"],
        matches: ["http://*/*", "https://*/*", "file:///*"],
      },
    ],
    icons: { 16: "16.png", 32: "32.png", 48: "48.png", 128: "128.png" },
  },
});
