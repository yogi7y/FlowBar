# Kin

Kin searches open tabs and switches between recent tabs in the current Chrome window. It uses Manifest V3, WXT, React and [Luma](https://github.com/yogi7y/luma). Chrome 127 or later is required. macOS is the first tested platform.

## Try Kin

1. Extract the release zip, or build from source below.
2. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked** and select the folder containing manifest.json.
3. Open a few tabs and press **Command+Shift+K** on a regular web page. The toolbar button also opens Kin.

| macOS keys                          | Result                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| Command+Shift+K                     | Open or dismiss search                                                                      |
| Arrow keys or Control+N / Control+P | Move the selection                                                                          |
| Enter                               | Activate the selected tab, open a URL or search with Chrome's default engine                |
| Command+Enter                       | Open the input in a new tab even if a tab matches                                           |
| Escape                              | Dismiss                                                                                     |
| Control+Q                           | Release Control to switch to the previous tab. Hold Control and press Q repeatedly to cycle |
| Control+Shift+Q                     | Cycle backwards                                                                             |

The command palette excludes the active tab. The switcher shows it first as **Current** and highlights the previous tab. A quick release switches immediately. To search, tap Q once while holding Control, wait for the search field to appear, then release Control. Type a title or domain and press Enter to select a matching tab. Escape cancels. Cycling before releasing Control commits the highlighted tab.

### Control+Tab on macOS

Chrome doesn't offer Tab as an extension command key. The optional Karabiner mapping sends Control+Q for each Control+Tab and preserves Shift for reverse. Tap Tab once and keep Control down until the field appears to enter search. After 350 ms of holding Tab, Karabiner holds F18 with Control. Kin then advances every 130 ms. Shift reverses direction and releasing Tab pauses the selection. On release of left Control it sends Control+Shift+9 to Kin's confirmation command. This covers taps where Chrome finishes loading Kin after the key is already up. Without the mapping, if Chrome misses a release, Enter confirms and Escape cancels. Check for conflicts in `chrome://extensions/shortcuts`.

Kin leaves Command+T and the New Tab page alone. Search opens over the current page without dimming it. A new tab is created only when you submit a URL or web search. On Chrome’s New Tab page, Ctrl+Tab switches directly without a popup. Google results use the centered overlay when available and switch directly otherwise. On these pages, if the overlay is unavailable, the search shortcut does nothing. Other restricted pages still use the toolbar popup. Other platforms request Ctrl+Shift+K and Alt+Q / Alt+Shift+Q.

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

The unpacked build is in `.output/chrome-mv3`. The archive is in `.output`. Use `pnpm dev` for WXT development. Luma is pinned in vendor/luma. Keep tab behavior in Kin.

The Chromium suite runs a disposable copy of the build. It grants access to a loopback fixture and invokes the registered command listener directly because headless key events do not grant activeTab. It exercises real tabs, windows, favicons and search dispatch. It intercepts search navigation. Verify physical key assignments and cold-start release timing separately in Chrome.

## Privacy

Kin has no account, analytics or server. It reads tab titles and URLs locally and does not save them. The tabs permission supplies tab metadata, favicon supplies Chrome-managed icons, and activeTab and scripting let a user gesture mount the overlay. Search sends submitted terms to the browser's configured search engine. Opening a URL navigates to that website. Kin blocks URLs containing login credentials from becoming search actions. If a selected tab closes, Kin clears the selection so Enter cannot silently submit the query. Kin requests no permanent website access.
