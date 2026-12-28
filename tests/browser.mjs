import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtemp, cp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import assert from "node:assert/strict";
const root = await mkdtemp(join(tmpdir(), "flowbar-"));
const dir = join(root, "extension");
await cp(".output/chrome-mv3", dir, { recursive: true });
const manifest = JSON.parse(await readFile(join(dir, "manifest.json")));
assert.deepEqual(manifest.host_permissions, [
  "https://suggestqueries.google.com/*",
]);
// Headless automation cannot grant activeTab via the OS shortcut. Give only
// this temporary copy access to the fixture and call the bound command handler.
manifest.host_permissions.push("http://127.0.0.1/*", "file:///*");
await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest));
const bg = join(dir, "background.js");
await writeFile(
  bg,
  `self.requests = [];
  self.fetch = async (url) => {
    const q = new URL(url).searchParams.get("q");
    self.requests.push(q);
    if(q === "youtube") return Response.json([q,["https://www.youtube.com/","youtube video"]]);
    if(q === "fresh") return Response.json([q,["fresh news"]]);
    if(q === "zzz") return Response.json([q,[q,"zzz news","zzz NEWS","red","blue","green","last","extra","seven","eight","nine","ten","eleven"]]);
    if(q === "zzz n") {
      await new Promise(resolve => setTimeout(resolve,250));
      return Response.json([q,["zzz next","zzz news"]]);
    }
    return Response.json([q,[]]);
  };
` +
    "const register=chrome.commands.onCommand.addListener.bind(chrome.commands.onCommand);chrome.commands.onCommand.addListener=fn=>{self.trigger=fn;register(fn)};\n" +
    (await readFile(bg, "utf8")),
);
const server = createServer(async (req, res) => {
  if (req.url === "/favicon.ico") {
    res.setHeader("Content-Type", "image/png");
    res.end(await readFile("public/32.png"));
    return;
  }
  res.setHeader("Content-Type", "text/html");
  res.end(
    "<title>" +
      req.url.slice(1) +
      "</title><input autofocus><h1>Test page</h1>",
  );
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port;
// tabs.create can navigate before Playwright attaches to a new target.
// Redirect only the disposable extension's outbound searches to our fixture.
const html = join(dir, "palette.html");
await writeFile(
  html,
  (await readFile(html, "utf8")).replace(
    "<head>",
    '<head><script src="offline.js"></script>',
  ),
);
await writeFile(
  join(dir, "offline.js"),
  `
const create = chrome.tabs.create.bind(chrome.tabs);
chrome.tabs.create = options => {
  if (options.url.startsWith("https://www.google.com/search?"))
    return create({...options,url:"${base}/offline#" + encodeURIComponent(options.url)});
  return create(options);
};`,
);
async function submitted(page) {
  await page.waitForURL(base + "/offline#**");
  const url = new URL(decodeURIComponent(new URL(page.url()).hash.slice(1)));
  assert.equal(url.origin + url.pathname, "https://www.google.com/search");
  return url;
}
let ctx;
try {
  ctx = await chromium.launchPersistentContext(join(root, "profile"), {
    channel: "chromium",
    headless: true,
    args: ["--disable-extensions-except=" + dir, "--load-extension=" + dir],
  });
  ctx.setDefaultTimeout(4000);
  const worker =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  console.log(await worker.evaluate(() => chrome.commands.getAll()));
  const trigger = (command) =>
    worker.evaluate(
      async (c) =>
        self.trigger(
          c,
          (await chrome.tabs.query({ active: true, currentWindow: true }))[0],
        ),
      command,
    );
  const active = () =>
    worker.evaluate(
      async () =>
        (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
          .title,
    );
  async function waitFor(check) {
    for (let i = 0; i < 80; i++) {
      if (await check()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw Error("Timed out: " + check);
  }
  assert.equal(manifest.chrome_url_overrides.newtab, "newtab.html");
  const fresh = ctx.pages()[0];
  await fresh.goto("chrome://newtab/");
  const field = fresh.getByRole("combobox");
  await field.waitFor();
  const localFile = join(root, "Start page.html");
  await writeFile(
    localFile,
    "<title>Local start</title><h1>Local file opened</h1>",
  );
  const fileURL = pathToFileURL(localFile).href;
  await field.fill(fileURL);
  await field.press("Enter");
  await fresh.getByText("Local file opened").waitFor();
  assert.equal(fresh.url(), fileURL);
  assert.equal(ctx.pages().length, 1);
  const localOverlay = await open(fresh);
  await localOverlay.getByRole("combobox").waitFor();
  await fresh.keyboard.press("Escape");
  await waitFor(() => localOverlay.isDetached());
  assert.equal(fresh.url(), fileURL);
  assert.equal(ctx.pages().length, 1);
  console.log("PASS palette opens and dismisses over local HTML");
  await fresh.goto(base + "/FileTest");
  const fileFrame = await open(fresh);
  await fileFrame.getByRole("combobox").fill(localFile);
  const fileOpened = ctx.waitForEvent("page");
  await fresh.keyboard.press("Meta+Enter");
  const localPage = await fileOpened;
  await localPage.getByText("Local file opened").waitFor();
  assert.equal(localPage.url(), fileURL);
  assert.deepEqual(await worker.evaluate(() => self.requests), []);
  await localPage.close();
  const localBookmark = await worker.evaluate(
    (url) => chrome.bookmarks.create({ title: "Home lab", url }),
    fileURL,
  );
  await fresh.bringToFront();
  const savedFile = await open(fresh);
  await savedFile.getByRole("combobox").fill("BOO");
  await savedFile
    .getByRole("group", { name: "Bookmarks" })
    .getByRole("option", { name: /Home lab Bookmark/ })
    .waitFor();
  await savedFile.getByRole("group", { name: "Suggestions" }).waitFor();
  await fresh.keyboard.type("st");
  await savedFile
    .getByRole("group", { name: "Bookmarks" })
    .waitFor({ state: "hidden" });
  await savedFile.getByRole("combobox").fill("home lab");
  await savedFile
    .getByRole("option")
    .first()
    .getByText("Bookmark", { exact: true })
    .waitFor();
  assert.equal(
    await savedFile.getByText("Local file", { exact: true }).count(),
    0,
  );
  for (const colorScheme of ["light", "dark"]) {
    await fresh.emulateMedia({ colorScheme });
    const mark = savedFile.locator(".bookmark-icon");
    await waitFor(async () =>
      mark.evaluate((icon) => {
        const css = getComputedStyle(icon);
        return (
          css.fill === css.color &&
          css.color !==
            getComputedStyle(icon.parentElement.querySelector("small")).color
        );
      }),
    );
  }
  await fresh.keyboard.press("Escape");
  await worker.evaluate((id) => chrome.bookmarks.remove(id), localBookmark.id);
  console.log("PASS local bookmark shows Bookmark on the right");
  await fresh.goto("chrome://newtab/");
  await field.waitFor();
  console.log("PASS local file opened from New Tab and overlay without Google");
  await field.focus();
  await trigger("compose");
  assert.equal(ctx.pages().length, 1);
  await fresh.evaluate(() => {
    document.hasFocus = () => false;
  });
  const focusedTab = ctx.waitForEvent("page");
  await trigger("compose");
  const standalone = await focusedTab;
  await standalone.getByRole("combobox").waitFor();
  await standalone.keyboard.type("test");
  assert.equal(await standalone.getByRole("combobox").inputValue(), "test");
  await standalone.close();
  await fresh.bringToFront();
  await fresh.evaluate(() => {
    Reflect.deleteProperty(document, "hasFocus");
  });
  console.log("PASS compose reuses focused New Tab and handles omnibox focus");
  assert.equal(await fresh.getByRole("option").count(), 0);
  const hints = fresh.locator(".shortcuts");
  await hints.getByText("Open command palette").waitFor();
  await hints.getByText("Switch to the last tab you used").waitFor();
  await field.fill("fresh");
  assert.equal(await hints.count(), 0);
  await fresh.getByText("fresh news", { exact: true }).waitFor();
  await field.press("Escape");
  assert.equal(await field.inputValue(), "");
  await hints.waitFor();
  const popupCount = () =>
    worker.evaluate(
      async () =>
        (await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).length,
    );
  for (const command of ["palette", "cycle", "reverse", "previous"]) {
    await trigger(command);
    assert.equal(await popupCount(), 0);
  }
  assert.equal(ctx.pages().length, 1);
  await field.fill(base + "/Local");
  await field.press("Enter");
  await fresh.waitForURL(base + "/Local");
  assert.equal(ctx.pages().length, 1);
  console.log("PASS single New Tab stays in place without a popup");
  const pages = [];
  for (const name of ["Alpha", "Bravo", "Charlie"]) {
    const page = pages.length ? await ctx.newPage() : ctx.pages()[0];
    page.on("pageerror", (e) => console.error(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") console.error(msg.text());
    });
    await page.goto(base + "/" + name);
    pages.push(page);
  }
  async function open(page, cmd = "palette") {
    await trigger(cmd);
    await waitFor(() =>
      page.frames().some((f) => f.url().includes("/palette.html")),
    );
    const frame = page.frames().find((f) => f.url().includes("/palette.html"));
    await frame.getByRole("dialog").waitFor();
    return frame;
  }
  const [a, b, c] = pages;
  const modifier = process.platform === "darwin" ? "Control" : "Alt";
  await c.locator("input").focus();
  const address = await open(c, "address");
  const addressField = address.getByRole("combobox");
  assert.equal(await addressField.inputValue(), c.url());
  assert.deepEqual(
    await addressField.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [0, c.url().length],
  );
  await c.keyboard.type("Alpha");
  assert.equal(await addressField.inputValue(), "Alpha");
  await c.keyboard.press("Escape");
  await waitFor(() => address.isDetached());
  assert.equal(await c.evaluate(() => document.activeElement.tagName), "INPUT");
  console.log(
    "PASS selected address, replacement typing and focus restoration",
  );
  const corner = () =>
    c.screenshot({ clip: { x: 10, y: 300, width: 40, height: 40 } });
  await c.emulateMedia({ colorScheme: "light" });
  await c.evaluate(
    () => (document.documentElement.style.background = "#f0e8dc"),
  );
  const initial = await corner();
  const frame = await open(c, "compose");
  assert.ok(
    initial.equals(await corner()),
    "Search changed page pixels outside the panel",
  );
  assert.equal(ctx.pages().length, 3);
  assert.equal(await frame.getByRole("option").count(), 3);
  assert.equal(
    await frame.evaluate(() => document.activeElement.tagName),
    "INPUT",
  );
  await c.keyboard.press("Control+n");
  assert.match(
    await frame.locator("[aria-selected=true]").innerText(),
    /Alpha/,
  );
  await c.keyboard.press("Control+p");
  assert.match(
    await frame.locator("[aria-selected=true]").innerText(),
    /Bravo/,
  );
  await waitFor(() =>
    frame.evaluate(() => !!document.querySelector("img")?.naturalWidth),
  );
  await c.keyboard.press("Escape");
  await waitFor(() => c.frames().length === 1);
  assert.equal(await c.evaluate(() => document.activeElement.tagName), "INPUT");
  console.log("PASS keyboard, ordering, real favicon, focus restoration");
  const requests = () => worker.evaluate(() => self.requests);
  const next = await open(c);
  await next.getByRole("combobox").fill("alph");
  await c.keyboard.press("Enter");
  await waitFor(async () => (await active()) === "Alpha");
  await a.emulateMedia({ colorScheme: "dark" });
  await a.keyboard.down(modifier);
  const sw = await open(a, "cycle");
  await a.waitForTimeout(1250);
  assert.equal(
    await active(),
    "Alpha",
    "a silent Control hold must never commit",
  );
  assert.match(await sw.locator("[aria-selected=true]").innerText(), /Charlie/);
  await trigger("cycle");
  await waitFor(async () =>
    /Bravo/.test(await sw.locator("[aria-selected=true]").innerText()),
  );
  await trigger("reverse");
  await waitFor(async () =>
    /Charlie/.test(await sw.locator("[aria-selected=true]").innerText()),
  );
  await a.keyboard.up(modifier);

  await waitFor(async () => (await active()) === "Charlie");
  console.log("PASS releasing the modifier commits the highlighted tab");
  for (const expected of ["Alpha", "Charlie", "Alpha", "Charlie"]) {
    await trigger("previous");
    assert.equal(await active(), expected);
    assert.equal(await popupCount(), 0);
  }
  console.log("PASS rapid previous-tab toggles without UI");

  const otherModifier = modifier === "Control" ? "Alt" : "Control";
  const focused = await open(c);
  const input = focused.getByRole("combobox");
  await input.fill("https://dummy:sample@example.invalid/");
  assert.match(await focused.getByRole("status").innerText(), /password/);
  assert.equal(await focused.getByRole("option").count(), 0);
  await c.keyboard.press("Enter");
  await c.keyboard.press("Meta+Enter");
  await c.waitForTimeout(250);
  await input.fill("127.0.0.1:1");
  await c.waitForTimeout(250);
  assert.ok(
    !(await requests()).some(
      (q) => q.includes("dummy") || q.includes("127.0.0.1"),
    ),
  );
  assert.match(
    await focused.locator("[aria-selected=true]").innerText(),
    /^Open /,
  );
  await c.keyboard.press("Escape");
  await waitFor(() => c.frames().length === 1);
  console.log("PASS credential blocking and different localhost ports");

  // Releasing Option during a Control hold must not choose a tab, even
  // when the user pauses before stepping again.
  await c.emulateMedia({ colorScheme: "dark" });
  await c.evaluate(() => {
    document.documentElement.style.cssText =
      "color-scheme: dark; background: #202124";
  });
  const original = await corner();
  const tabCount = ctx.pages().length;
  await c.keyboard.down(modifier);
  const held = await open(c);
  await c.keyboard.press(otherModifier);
  await c.waitForTimeout(550);
  assert.equal(await active(), "Charlie");
  assert.equal(await held.getByRole("dialog").count(), 1);
  assert.equal(ctx.pages().length, tabCount);
  assert.ok(
    original.equals(await corner()),
    "Switcher changed page pixels outside the panel",
  );
  await c.keyboard.up(modifier);
  const tabSearch = held.getByRole("combobox");
  assert.equal(
    await held.evaluate(() => document.activeElement.tagName),
    "INPUT",
  );
  assert.match(
    await held.getByRole("option").first().innerText(),
    /Charlie.*Current/s,
  );
  await c.keyboard.type("zzz");
  await waitFor(async () => (await held.getByRole("option").count()) === 11);
  assert.deepEqual(
    (await requests()).filter((q) => q.startsWith("z")),
    ["zzz"],
  );
  assert.match(
    await held.locator("[aria-selected=true]").innerText(),
    /Search Google for/,
  );
  await c.keyboard.press("ArrowDown");
  assert.match(
    await held.locator("[aria-selected=true]").innerText(),
    /zzz news/,
  );
  assert.equal(ctx.pages().length, tabCount);
  await tabSearch.fill("zzz n");
  await c.keyboard.press("ArrowDown");
  assert.match(
    await held.locator("[aria-selected=true]").innerText(),
    /zzz news/,
  );
  await held.getByRole("option", { name: /zzz next/ }).waitFor();
  assert.match(
    await held.locator("[aria-selected=true]").innerText(),
    /zzz news/,
  );
  await tabSearch.fill("what is react?");
  await waitFor(async () => (await requests()).includes("what is react?"));
  await tabSearch.fill("Alph");
  await c.keyboard.press(modifier);
  assert.equal(await active(), "Charlie");
  await c.keyboard.press("Enter");
  await waitFor(async () => (await active()) === "Alpha");
  await c.bringToFront();
  console.log(
    "PASS single hold, focused tab search, duplicate release and Enter",
  );

  const backwards = await open(c, "reverse");
  assert.equal(
    await backwards.getByRole("option").last().getAttribute("aria-selected"),
    "true",
  );
  const session = await ctx.newCDPSession(c);
  const selectedIndex = () =>
    backwards
      .getByRole("option")
      .evaluateAll((rows) =>
        rows.findIndex((row) => row.getAttribute("aria-selected") === "true"),
      );
  for (const mapped of [false, true]) {
    for (const direction of [1, -1]) {
      const start = await selectedIndex();
      const signal = (down) =>
        session.send("Input.dispatchKeyEvent", {
          type: down ? "rawKeyDown" : "keyUp",
          key: "F18",
          code: "F18",
          windowsVirtualKeyCode: 129,
          modifiers: direction === 1 ? 2 : 10,
        });
      if (mapped) await signal(true);
      else {
        if (direction < 0) await c.keyboard.down("Shift");
        await c.keyboard.down("Tab");
      }
      for (let n = 1; n <= 4; n++)
        await waitFor(
          async () =>
            (await selectedIndex()) === (start + direction * n + 6) % 3,
        );
      if (mapped) await signal(false);
      else {
        await c.keyboard.up("Tab");
        if (direction < 0) await c.keyboard.up("Shift");
      }
      const paused = await selectedIndex();
      await c.waitForTimeout(420);
      assert.equal(await selectedIndex(), paused);
      assert.equal(await active(), "Charlie");
    }
  }
  await session.detach();
  console.log(
    "PASS plain and mapped Tab repeat, reverse, wrap and pause without switching",
  );
  await c.mouse.click(5, 5);
  await waitFor(() => c.frames().length === 1);
  assert.equal(await active(), "Charlie");

  await c.evaluate(() => {
    const embedded = document.createElement("iframe");
    embedded.srcdoc = "<input>";
    document.body.append(embedded);
  });
  await c.frameLocator("iframe").locator("input").focus();
  assert.equal(
    await c.evaluate(() => document.activeElement.tagName),
    "IFRAME",
  );
  await c.keyboard.down(modifier);
  await trigger("cycle");
  await c.keyboard.up(modifier);
  await waitFor(() =>
    c.frames().some((f) => f.url().includes("/palette.html")),
  );
  const quick = c.frames().find((f) => f.url().includes("/palette.html"));
  await quick.getByRole("listbox").waitFor();
  assert.equal(await quick.getByRole("combobox").count(), 0);
  await c.waitForTimeout(400);
  assert.equal(await active(), "Charlie");
  await c.keyboard.press("Escape");
  await waitFor(() => c.frames().length === 2);
  await c.evaluate(() => document.querySelector("iframe").remove());
  console.log("PASS embedded input switcher, outside click and Escape cancel");

  const stale = await open(c);
  await stale.getByRole("combobox").fill("Bravo");
  assert.match(
    await stale.locator("[aria-selected=true]").innerText(),
    /^Bravo/,
  );
  await b.close();
  await waitFor(
    async () =>
      (await stale.getByRole("group", { name: "Open tabs" }).count()) === 0,
  );
  assert.equal(await stale.locator("[aria-selected=true]").count(), 0);
  await c.keyboard.press("Enter");
  assert.equal(await stale.getByRole("dialog").count(), 1);
  assert.equal(ctx.pages().length, 2);
  await c.keyboard.press("Escape");
  await waitFor(() => c.frames().length === 1);
  console.log(
    "PASS closed tab disappears without submitting its title as a search",
  );
  const url = await open(c);
  await url.getByRole("combobox").fill(base + "/Delta");
  const created = ctx.waitForEvent("page");
  await c.keyboard.press("Enter");
  const d = await created;
  await d.waitForURL(base + "/Delta");
  const search = await open(d);
  const query = "C++ & café #1? x=2";
  assert.ok(!manifest.permissions.includes("search"));
  await search.getByRole("combobox").fill(query);
  assert.equal(
    await search.getByRole("option", { name: /Search Google for/ }).count(),
    1,
  );
  assert.equal(await active(), "Delta");
  const searching = ctx.waitForEvent("page");
  await d.keyboard.press("Enter");
  const result = await searching;
  const destination = await submitted(result);
  assert.deepEqual(destination.searchParams.getAll("q"), [query]);
  assert.equal(destination.hash, "");
  console.log(
    "PASS Google search preserves special characters in a new tab (network intercepted)",
  );
  console.log("PASS new URL tab");
  await d.bringToFront();
  const suggestions = await open(d);
  await suggestions.getByRole("combobox").fill("zzz");
  const prediction = suggestions.getByRole("option", { name: /zzz news/ });
  await prediction.waitFor();
  assert.equal((await requests()).filter((q) => q === "zzz").length, 1);
  const clicked = ctx.waitForEvent("page", { timeout: 6000 });
  await prediction.click();
  const google = await clicked;
  assert.equal((await submitted(google)).searchParams.get("q"), "zzz news");
  await d.bringToFront();
  const force = await open(d);
  await force.getByRole("combobox").fill("Charlie");
  assert.match(
    await force.locator("[aria-selected=true]").innerText(),
    /^Charlie/,
  );
  const forced = ctx.waitForEvent("page");
  await d.keyboard.press("Meta+Enter");
  const forcedTab = await forced;
  assert.equal((await submitted(forcedTab)).searchParams.get("q"), "Charlie");
  console.log("PASS click on prediction and force Google over an open tab");
  const other = await worker.evaluate(async (url) => {
    const w = await chrome.windows.create({ url, focused: true });
    return w.id;
  }, base + "/Outside");
  await waitFor(() => ctx.pages().some((p) => p.url() === base + "/Outside"));
  const outside = ctx.pages().find((p) => p.url() === base + "/Outside");
  const scoped = await open(outside);
  assert.equal(await scoped.getByRole("option").count(), 1);
  assert.match(await scoped.getByRole("option").innerText(), /Outside/);
  await outside.keyboard.press("Escape");
  await worker.evaluate((id) => chrome.windows.remove(id), other);
  console.log("PASS second window excluded");
  const restricted = await ctx.newPage();
  await restricted.goto("chrome://version/");
  const fallbackPage = ctx.waitForEvent("page");
  await trigger("compose");
  const fallback = await fallbackPage;
  await fallback.getByRole("combobox").waitFor();
  assert.ok(fallback.url().endsWith("/newtab.html"));
  assert.equal(
    await fallback.evaluate(() => document.activeElement.tagName),
    "INPUT",
  );
  assert.equal(await popupCount(), 0);
  await fallback.close();
  await restricted.bringToFront();
  console.log("PASS compose opens FlowBar on restricted pages without a popup");
  await trigger("palette");
  await waitFor(() =>
    worker.evaluate(async () =>
      (await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).some(
        (c) => c.documentUrl.endsWith("/popup.html"),
      ),
    ),
  );
  console.log("PASS toolbar fallback on chrome://version");
  await restricted.close();
  await waitFor(() =>
    worker.evaluate(
      async () =>
        !(await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).length,
    ),
  );
  const blank = await ctx.newPage();
  await blank.goto("chrome://newtab/");
  const blankInput = blank.getByRole("combobox");
  await blankInput.waitFor();
  const selected = blank.locator('[aria-selected="true"]');

  await trigger("cycle");
  await waitFor(async () => (await blankInput.count()) === 0);
  await trigger("reverse");
  await waitFor(async () => (await selected.innerText()).includes("Current"));
  await blank.keyboard.press("Escape");
  await blankInput.waitFor();
  await blank.emulateMedia({ colorScheme: "dark" });
  const background = () =>
    blank
      .locator("main")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  const dark = await background();
  await blank.emulateMedia({ colorScheme: "light" });
  assert.notEqual(await background(), dark);
  console.log("PASS embedded New Tab recent tabs, cycle, reverse and themes");
  await blank.keyboard.down(modifier);
  await trigger("cycle");
  assert.equal(await popupCount(), 0);
  assert.match(await active(), /new tab/i);
  await blank.keyboard.up(modifier);
  await waitFor(async () => !/new tab/i.test(await active()));
  assert.doesNotMatch(await active(), /new tab/i);
  await blank.bringToFront();
  await blank.route("https://www.google.com/search**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Results</title>" }),
  );
  const count = ctx.pages().length;
  await blankInput.fill("flowbar?");
  await blankInput.press("Enter");
  await blank.waitForURL("https://www.google.com/search?q=flowbar%3F");
  assert.equal(ctx.pages().length, count);
  console.log("PASS New Tab searches reuse the current tab");
  await trigger("palette");
  await trigger("cycle");
  assert.equal(await active(), "Results");
  await trigger("previous");
  assert.notEqual(await active(), "Results");
  assert.equal(await popupCount(), 0);
  console.log("PASS blocked Google results skip toolbar fallback");
  const large = await ctx.newPage();
  await large.goto(base + "/Layout");
  await Promise.all(Array.from({ length: 10 }, () => ctx.newPage()));
  await large.bringToFront();
  await large.setViewportSize({ width: 1280, height: 800 });
  const layout = await open(large);
  const dialog = layout.getByRole("dialog");
  const box = await dialog.boundingBox();

  assert.equal(box.x + box.width / 2, 640);
  assert.equal(box.y, 128);
  const ninth = await layout.getByRole("option").nth(8).boundingBox();
  assert.ok(ninth.y + ninth.height <= box.y + box.height);
  await layout.getByRole("combobox").fill("zzz");
  await layout.getByRole("option").nth(10).waitFor();
  await waitFor(async () => {
    const last = await layout.getByRole("option").nth(10).boundingBox();
    const panel = await dialog.boundingBox();
    return last.y + last.height <= panel.y + panel.height;
  });
  console.log("PASS exact search and ten suggestions fit together");
  await layout.getByRole("combobox").fill("Layout");
  assert.equal((await dialog.boundingBox()).y, box.y);
  await large.setViewportSize({ width: 480, height: 360 });
  await layout.getByRole("combobox").fill("");
  const small = await dialog.boundingBox();
  assert.ok(
    small.y >= 12 && small.y + small.height <= 348 && small.width <= 456,
  );
  console.log(
    "PASS upper centered palette, nine rows, stable filtering and compact windows",
  );
  await large.keyboard.press("Escape");
  const savedURL = base + "/SavedGuide";
  const bookmark = await worker.evaluate(async (url) => {
    const folder = await chrome.bookmarks.create({ title: "Reading" });
    return chrome.bookmarks.create({
      parentId: folder.id,
      title: "Zebra handbook",
      url,
    });
  }, savedURL);
  await worker.evaluate(async () => {
    await chrome.history.addUrl({
      url: "https://www.youtube.com/watch?v=fixture",
    });
    for (let i = 0; i < 5; i++)
      await chrome.history.addUrl({
        url: "https://historyfixture.test/path" + i,
      });
  });
  const hist = await open(large);
  await hist.getByRole("combobox").fill("youtube");
  await hist.getByText("youtube video", { exact: true }).waitFor();
  await hist
    .getByRole("group", { name: "Top Match" })
    .getByRole("option")
    .first()
    .getByText("youtube.com", { exact: true })
    .first()
    .waitFor();
  await worker.evaluate(async () => {
    await chrome.history.addUrl({ url: "https://thefinancialist.co/fast-ds" });
    await chrome.history.addUrl({
      url: "https://fast-ds.thefinancialist.co/questions",
    });
  });
  for (const [query, host] of [
    ["you", "youtube.com"],
    ["the financialist", "thefinancialist.co"],
  ]) {
    await hist.getByRole("combobox").fill(query);
    await hist
      .getByRole("option")
      .first()
      .getByText(host, { exact: true })
      .first()
      .waitFor();
    assert.equal(
      await hist.getByRole("option").first().getAttribute("aria-selected"),
      "true",
    );
  }
  await hist.getByRole("combobox").fill("historyfixture");
  const historyRows = hist
    .getByRole("group", { name: "History" })
    .getByRole("option");
  await waitFor(async () => (await historyRows.count()) === 2);
  assert.match(await historyRows.first().innerText(), /historyfixture/);
  await large.keyboard.press("Escape");
  await waitFor(() => hist.isDetached());
  console.log("PASS clean domain first and at most two history pages");
  const countBefore = ctx.pages().length;
  const palette = await open(large);
  assert.equal(await palette.getByText("Bookmark", { exact: true }).count(), 0);
  await palette.getByRole("combobox").fill("zebra");
  const savedRow = palette.getByRole("option", { name: /Zebra handbook/ });
  await savedRow.waitFor();
  assert.equal(await savedRow.locator("small").innerText(), "Bookmark");
  const bookmarkCreated = ctx.waitForEvent("page");
  await large.keyboard.press("Enter");
  const savedTab = await bookmarkCreated;
  await savedTab.waitForURL(savedURL);
  assert.equal(ctx.pages().length, countBefore + 1);
  console.log("PASS nested bookmark opens from the overlay with Enter");
  await large.bringToFront();
  const alias = await open(large);
  await alias.getByRole("combobox").fill("zebra");
  const live = alias.getByRole("option", { name: /SavedGuide/ });
  await live.waitFor();
  assert.equal(await alias.getByText("Bookmark", { exact: true }).count(), 0);
  await alias.getByRole("combobox").fill("boo");
  await alias
    .getByRole("group", { name: "Bookmarks" })
    .getByRole("option", { name: /Zebra handbook/ })
    .waitFor();
  await large.keyboard.press("Enter");
  await waitFor(async () => (await active()) === "SavedGuide");
  assert.equal(ctx.pages().length, countBefore + 1);
  await savedTab.close();
  console.log(
    "PASS bookmark alias switches to its existing tab without duplicating it",
  );
  const start = await ctx.newPage();
  await start.goto("chrome://newtab/");
  const queryBox = start.getByRole("combobox");
  await queryBox.fill("zebra");
  const entry = start.getByRole("option", { name: /Zebra handbook/ });
  await entry.waitFor();
  await worker.evaluate(
    (id) => chrome.bookmarks.update(id, { title: "Orchid manual" }),
    bookmark.id,
  );
  await entry.waitFor({ state: "detached" });
  await queryBox.fill("orchid");
  await start.getByRole("option", { name: /Orchid manual/ }).click();
  await start.waitForURL(savedURL);
  assert.equal(ctx.pages().length, countBefore + 1);
  console.log("PASS live bookmark edits and New Tab reuse");
} finally {
  await ctx?.close();
  server.close();
  await rm(root, { recursive: true, force: true });
}
