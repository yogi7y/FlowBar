import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtemp, cp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const root = await mkdtemp(join(tmpdir(), "kin-"));
const dir = join(root, "extension");
await cp(".output/chrome-mv3", dir, { recursive: true });
const manifest = JSON.parse(await readFile(join(dir, "manifest.json")));
assert.equal(manifest.host_permissions, undefined);
// Headless automation cannot grant activeTab via the OS shortcut. Give only
// this temporary copy access to the fixture and call the bound command handler.
manifest.host_permissions = ["http://127.0.0.1/*"];
await writeFile(join(dir, "manifest.json"), JSON.stringify(manifest));
const bg = join(dir, "background.js");
await writeFile(
  bg,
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
  // Start with Chrome's own New Tab and no other tabs in this window.
  const fresh = ctx.pages()[0];
  await fresh.goto("chrome://newtab/");
  const popupCount = () =>
    worker.evaluate(
      async () =>
        (await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).length,
    );
  for (const command of ["palette", "cycle", "reverse", "finish"]) {
    await trigger(command);
    assert.equal(await popupCount(), 0);
  }
  assert.equal(ctx.pages().length, 1);
  assert.match(fresh.url(), /^chrome:\/\/new/);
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
  const corner = () =>
    c.screenshot({ clip: { x: 10, y: 300, width: 40, height: 40 } });
  await c.emulateMedia({ colorScheme: "light" });
  await c.evaluate(
    () => (document.documentElement.style.background = "#f0e8dc"),
  );
  const initial = await corner();
  const frame = await open(c);
  assert.ok(
    initial.equals(await corner()),
    "Search changed page pixels outside the panel",
  );
  assert.equal(ctx.pages().length, 3);
  assert.equal(await frame.getByRole("option").count(), 2);
  assert.equal(
    await frame.evaluate(() => document.activeElement.tagName),
    "INPUT",
  );
  await c.keyboard.press("Enter");
  await c.keyboard.press("Control+n");
  assert.match(
    await frame.locator("[aria-selected=true]").innerText(),
    /Bravo/,
  );
  await c.keyboard.press("Control+p");
  assert.match(
    await frame.locator("[aria-selected=true]").innerText(),
    /Alpha/,
  );
  await waitFor(() =>
    frame.evaluate(() => !!document.querySelector("img")?.naturalWidth),
  );
  await c.keyboard.press("Escape");
  await waitFor(() => c.frames().length === 1);
  assert.equal(await c.evaluate(() => document.activeElement.tagName), "INPUT");
  console.log("PASS keyboard, ordering, real favicon, focus restoration");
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
  console.log("PASS fuzzy selection, hold, cycle, reverse, release");
  for (const [page, expected] of [
    [c, "Alpha"],
    [a, "Charlie"],
  ]) {
    await page.keyboard.down(modifier);
    await trigger("cycle");
    await page.keyboard.up(modifier);
    await waitFor(async () => (await active()) === expected);
  }
  console.log("PASS immediate release twice without waiting for UI");

  const otherModifier = modifier === "Control" ? "Alt" : "Control";
  const focused = await open(c);
  const input = focused.getByRole("combobox");
  await input.fill("https://dummy:sample@example.invalid/");
  assert.match(await focused.getByRole("status").innerText(), /password/);
  assert.equal(await focused.getByRole("option").count(), 0);
  await c.keyboard.press("Enter");
  await c.keyboard.press("Meta+Enter");
  await input.fill("127.0.0.1:1");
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
  const held = await open(c, "cycle");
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
  await trigger("finish");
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
  await c.keyboard.press("Enter");
  assert.equal(await held.getByRole("option").count(), 0);
  assert.equal(ctx.pages().length, tabCount);
  await tabSearch.fill("Alph");
  await c.keyboard.press(modifier);
  await trigger("finish");
  assert.equal(await active(), "Charlie");
  await c.keyboard.press("Enter");
  await waitFor(async () => (await active()) === "Alpha");
  await c.bringToFront();
  console.log(
    "PASS single hold, focused tab search, duplicate release and Enter",
  );

  const extra = await ctx.newPage();
  await extra.goto(base + "/Delta");
  await c.bringToFront();
  const session = await ctx.newCDPSession(c);
  const signal = (type, modifiers) =>
    session.send("Input.dispatchKeyEvent", {
      type,
      key: "F18",
      code: "F18",
      windowsVirtualKeyCode: 129,
      modifiers,
    });
  for (const direction of [1, -1]) {
    await c.keyboard.down(modifier);
    const menu = await open(c, direction === 1 ? "cycle" : "reverse");
    const index = () =>
      menu
        .getByRole("option")
        .evaluateAll((rows) =>
          rows.findIndex((row) => row.getAttribute("aria-selected") === "true"),
        );
    const start = await index();
    assert.equal(await menu.getByRole("option").count(), 4);
    const flags = direction === 1 ? 2 : 10;
    await signal("rawKeyDown", flags);
    for (let i = 1; i <= 4; i++)
      await waitFor(
        async () => (await index()) === (start + direction * i + 8) % 4,
      );
    await signal("keyUp", flags);
    const paused = await index();
    await c.waitForTimeout(350);
    assert.equal(await index(), paused);
    assert.equal(await active(), "Charlie");
    await c.keyboard.press("Escape");
    await c.keyboard.up(modifier);
    await waitFor(() => c.frames().length === 1);
  }
  await session.detach();
  await extra.close();
  console.log("PASS held Tab in both directions, wrap, pause and cancel");

  async function returnToCharlie() {
    await waitFor(async () => (await active()) === "Alpha");
    await waitFor(
      () => !c.frames().some((f) => f.url().includes("/palette.html")),
    );
    await trigger("cycle");
    await a.keyboard.press(modifier);
    await waitFor(async () => (await active()) === "Charlie");
  }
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
  await returnToCharlie();
  await c.evaluate(() => document.querySelector("iframe").remove());
  // Simulate the OS having delivered keyup before the worker starts.
  await c.keyboard.press(modifier);
  await trigger("cycle");
  await trigger("finish");
  await returnToCharlie();
  await trigger("finish");
  assert.equal(await active(), "Charlie");
  assert.equal(c.frames().length, 1);
  console.log("PASS releases from an embedded input and before injection");

  const stale = await open(c);
  await stale.getByRole("combobox").fill("Bravo");
  assert.match(
    await stale.locator("[aria-selected=true]").innerText(),
    /^Bravo/,
  );
  await b.close();
  await waitFor(async () => (await stale.getByRole("option").count()) === 1);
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
  await search.getByRole("combobox").fill("kin sample query");
  await ctx.route("**/*", (route) =>
    !route.request().url().startsWith("http") ||
    route.request().url().startsWith(base)
      ? route.continue()
      : route.fulfill({ body: "offline search test" }),
  );
  const searching = ctx.waitForEvent("page");
  await d.keyboard.press("Enter");
  const result = await searching;
  await waitFor(() =>
    decodeURIComponent(result.url().replaceAll("+", " ")).includes(
      "kin sample query",
    ),
  );
  console.log("PASS default search in a new tab (network intercepted)");
  console.log("PASS new URL tab");
  await ctx.unrouteAll();
  const other = await worker.evaluate(async (url) => {
    const w = await chrome.windows.create({ url, focused: true });
    return w.id;
  }, base + "/Outside");
  await waitFor(() => ctx.pages().some((p) => p.url() === base + "/Outside"));
  const outside = ctx.pages().find((p) => p.url() === base + "/Outside");
  const scoped = await open(outside);
  assert.equal(await scoped.getByRole("option").count(), 0);
  await scoped.getByRole("status").waitFor();
  await outside.keyboard.press("Escape");
  await worker.evaluate((id) => chrome.windows.remove(id), other);
  console.log("PASS second window excluded");
  const restricted = await ctx.newPage();
  await restricted.goto("chrome://version/");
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
  for (const command of ["cycle", "reverse"]) {
    await blank.bringToFront();
    const expected = await worker.evaluate(
      async (reverse) =>
        (await chrome.tabs.query({ active: false, currentWindow: true }))
          .sort((a, b) => b.lastAccessed - a.lastAccessed)
          .at(reverse ? -1 : 0).id,
      command === "reverse",
    );
    await trigger(command);
    await waitFor(() =>
      worker.evaluate(
        async (id) => (await chrome.tabs.get(id)).active,
        expected,
      ),
    );
    await trigger("finish");
    assert.equal(await popupCount(), 0);
  }
  console.log(
    "PASS direct forward and reverse switching on New Tab without popup",
  );
  await blank.bringToFront();
  await blank.route("https://www.google.com/search**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Results</title>" }),
  );
  await blank.goto("https://www.google.com/search?q=kin");
  await trigger("palette");
  await trigger("cycle");
  assert.notEqual(await active(), "Results");
  assert.equal(await popupCount(), 0);
  console.log("PASS blocked Google results skip toolbar fallback");
  const large = await ctx.newPage();
  await large.goto(base + "/Layout");
  await Promise.all(Array.from({ length: 10 }, () => ctx.newPage()));
  await large.bringToFront();
  await large.setViewportSize({ width: 1280, height: 800 });
  const layout = await open(large, "cycle");
  const dialog = layout.getByRole("dialog");
  const box = await dialog.boundingBox();
  assert.equal(box.x + box.width / 2, 640);
  assert.equal(box.y, 128);
  const ninth = await layout.getByRole("option").nth(8).boundingBox();
  assert.ok(ninth.y + ninth.height <= box.y + box.height);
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
} finally {
  await ctx?.close();
  server.close();
  await rm(root, { recursive: true, force: true });
}
