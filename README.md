# FlowBar

FlowBar finds open tabs, bookmarks and pages from your history from one command palette. It uses Manifest V3, WXT, React and [Luma](https://github.com/yogi7y/luma). Chrome 127 or later is required. macOS is the first tested platform.

## Try FlowBar

1. Extract the release zip, or build from source below.
2. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked** and select the folder containing manifest.json.
3. Open a few tabs and press **Command+K** on a regular web page. The toolbar button also opens FlowBar.

| macOS keys                          | Result                                                              |
| ----------------------------------- | ------------------------------------------------------------------- |
| Command+K                           | Open or dismiss search                                              |
| Arrow keys or Control+N / Control+P | Move the selection                                                  |
| Enter                               | Activate the selected tab, open a URL or search Google in a new tab |
| Command+Enter                       | Search Google for the exact input even if a tab matches             |
| Escape                              | Dismiss                                                             |
| Control+Q                           | Open the switcher or move forward                                     |
| Control+Shift+Q                     | Move backwards                                                      |
| Control+Shift+9                     | Switch immediately to the previous tab in this window               |

### Command+T and Command+L on macOS

With the optional Karabiner rules, Command+L selects the current URL in FlowBar. Press Command+C to copy it or type to replace it. Assign Command+Shift+K to “Select the current URL in FlowBar” in `chrome://extensions/shortcuts` and map Command+L to Command+Shift+K in Karabiner. Command+Option+L focuses the address bar. Press Command+T to open FlowBar over the current page. Press Escape to go back, or pick a tab to switch to it. A search or URL opens in a new tab when you confirm it. If Chrome blocks the overlay or keeps focus in the address bar on New Tab, FlowBar opens in a separate tab ready for typing. Command+Option+T still opens Chrome’s New Tab page.

In `chrome://extensions/shortcuts`, assign Command+Shift+Y to “Open FlowBar here or in a new tab on restricted pages” before enabling the Chrome remap. Chrome profiles without this binding won’t receive the mapped command.

### Control+Tab on macOS

Tap left Control+Tab to return to the last tab you used. Hold Control past 160 ms to see recent tabs in this window. Press Tab again to advance, or add Shift to go back. Holding Tab starts repeating after 350 ms. Release Control to switch, or press Escape to stay put.

The local Karabiner rules send Control+Shift+9 for a tap, Control+Q for the switcher and Control+Shift+Q for reverse. Check the assignments in `chrome://extensions/shortcuts`. These remaps only apply in Chrome.

### Search

Type `you` to jump to `youtube.com` if you’ve visited YouTube. FlowBar shows one matching homepage above up to two pages from your history. Hover over a history address to see the full URL.

Open tabs and the exact search or URL action appear immediately. A bare domain like `github.com` opens a website. Dotted terms like `node.js` and `3.14` remain searches. Below your exact search, you’ll see up to 10 suggestions from Google. FlowBar keeps matching predictions visible while typing and pauses requests when Google rate-limits them. If suggestions fail, the local actions still work. Without a shortcut remap, Command+T opens FlowBar's New Tab page with the palette already visible. Chrome focuses its address bar first. Press Tab until the palette has focus (twice when the AI Mode shortcut is present), or click the field. Escape clears the query. Searches and URLs reuse this tab. Choosing an existing tab activates it. On Google results where Chrome blocks the overlay, only the direct toggle is available through these shortcuts. Other restricted pages use the toolbar popup.

## Local files

Paste a local URL like `file:///Users/me/Start%20Page/index.html` or an absolute path like `/Users/me/Start Page/index.html`. Press Enter to open it in Chrome. FlowBar also finds bookmarked files and switches to a matching tab if one is open in this window.

FlowBar keeps local paths out of Google search and autocomplete, even with Command+Enter. It can open a file without reading its contents. Remote file hosts and network shares aren’t supported.

## Bookmarks

Start typing a title or part of a web address to find a bookmark. The bookmark icon marks saved pages. If the page is already open in this window, FlowBar switches to it. Otherwise, it opens the bookmark in a new tab or reuses the FlowBar New Tab page. Clear the field to see just your recent tabs.

## Development

Use Node 24 or later and pnpm 10.33.0. From a checkout of this repository run

```sh
git submodule update --init
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm exec playwright install chromium
pnpm e2e
pnpm zip
```

The unpacked build is in `.output/chrome-mv3`. The archive is in `.output`. Use `pnpm dev` for WXT development. Luma is pinned in vendor/luma. Keep tab behavior in FlowBar.

The Chromium suite runs a disposable copy of the build. It grants access to a loopback fixture and invokes the registered command listener directly because headless key events do not grant activeTab. It exercises real tabs, windows, favicons and search dispatch. It intercepts search navigation. Verify physical key assignments and cold-start release timing separately in Chrome.

## Privacy

FlowBar has no account, analytics or server. It searches Chrome history locally and skips history in incognito windows. It never sends your history results to Google or edits your history. It reads tab titles and URLs locally and does not save them. FlowBar uses the bookmarks permission to read and search saved web pages and local file links locally. It skips bookmarks in incognito windows. It never sends the bookmark list to Google. The tabs permission supplies tab metadata, favicon supplies Chrome-managed icons, and activeTab and scripting let a user gesture mount the overlay. After 100 ms of inactivity, FlowBar sends eligible partial queries of 2–200 characters (including potential tab and bookmark matches) directly to Google's unofficial autocomplete endpoint on `suggestqueries.google.com`. This is the only permanent host permission. Requests omit cookies and referrers. The extension worker keeps up to 100 recent queries and responses in memory for reuse for up to five minutes. Closing the worker clears them sooner. FlowBar skips predictions in incognito and filters URLs, email addresses, paths and common credential patterns. A partial phrase may be sent before you finish typing an address or secret. Filters cannot identify every sensitive phrase or single-word intranet name. Avoid typing secrets. Submitting a Google search opens google.com in a new tab, or in the current tab on the FlowBar New Tab page. Chrome's default search engine is unchanged. Opening a URL navigates to that website. FlowBar blocks URLs containing login credentials from becoming search actions. If a selected tab closes, FlowBar clears the selection so Enter cannot silently submit the query.
