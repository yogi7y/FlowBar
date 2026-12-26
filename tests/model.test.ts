import { expect, test } from "vitest";
import { address, results, savedPages } from "../model";
const tabs = [1, 2].map((id) => ({
  id,
  title: "Issues",
  domain: "github.com",
  url: "https://github.com/" + id,
}));
test("preserves duplicate titles in recent order", () =>
  expect(results(tabs, " ").map((t) => t.id)).toEqual([1, 2]));
test("matches domains and fuzzy titles", () => {
  expect(results(tabs, "github")[0].id).toBe(1);
  expect(results(tabs, "isss").some((t) => t.id === 2)).toBe(true);
});
test("exact paths win and different paths navigate", () => {
  expect(results(tabs, "github.com/2")[0].id).toBe(2);
  expect(results(tabs, "github.com/3")[0].kind).toBe("url");
});
test("search fallback", () =>
  expect(results(tabs, "kiwi jam")[0].kind).toBe("search"));
test("local dev sites", () =>
  expect(address("localhost:3000")?.href).toBe("http://localhost:3000/"));
test.each([
  "javascript:alert(1)",
  "file://remote/share",
  "data:text/html,x",
  "chrome://settings",
  "https://me:password@host.org",
])("does not navigate to %s", (v) => expect(address(v)).toBeUndefined());

test.each([
  "https://dummy:sample@example.invalid/",
  "https://dummy@example.invalid",
  "user:secret@localhost:3000",
  "//user:secret@example.invalid",
  "https://user:secret@localhost:invalid",
  "https://u%40x:p%20w@example.org/a",
])("blocks credentials before creating any action for %s", (input) => {
  expect(results(tabs, input)).toEqual([]);
});
test("email searches and @ in paths still work", () => {
  expect(results([], "name@example.org")[0].kind).toBe("search");
  expect(results([], "https://example.org/@name")[0].kind).toBe("url");
});
test("ports and explicit origins distinguish local apps", () => {
  const local = [
    {
      id: 1,
      title: "App",
      domain: "localhost",
      url: "http://localhost:3000/app",
    },
  ];
  for (const query of [
    "localhost:4000",
    "http://localhost:4000",
    "https://localhost:3000",
    "localhost",
    "http://localhost:80",
  ])
    expect(results(local, query)[0].kind).toBe("url");
  expect(results(local, "localhost:3000")[0].id).toBe(1);
  expect(results(local, "localhost:3000/app")[0].id).toBe(1);
});
test("preserves an explicit port before URL normalization", () =>
  expect(address("localhost:443")?.href).toBe("http://localhost:443/"));

import { canSuggest, predictions } from "../suggestions";
test.each([
  "http://local/",
  "localhost",
  "192.168.2.2",
  "10.0.0.1:9000",
  "intranet/admin",
  "user@example.com",
  "token abc",
  "password hello",
  "sk-abc",
  "a",
  "123456",
  "https://user:secret@test.com",
])("no remote suggestions for %s", (value) =>
  expect(canSuggest(value)).toBe(false),
);
test("Google results are deduplicated and stale or malformed replies ignored", () => {
  expect(canSuggest("solar eclipse")).toBe(true);
  expect(predictions("solar", ["sol", ["solid"]])).toEqual([]);
  expect(
    predictions("solar", [
      "solar",
      ["SOLAR", "solar eclipse", null, "solar Eclipse"],
    ]).map((r) => r.value),
  ).toEqual(["solar eclipse"]);
});

test("keep the first ten distinct suggestions in Google order", () => {
  const matches = Array.from({ length: 12 }, (_, i) => "solar " + i);
  expect(
    predictions("solar", ["solar", ["solar", "SOLAR 0", ...matches]]).map(
      (row) => row.value,
    ),
  ).toEqual(["SOLAR 0", ...matches.slice(1, 10)]);
});

import { createSuggester } from "../suggestions";
import { afterEach, vi } from "vitest";

test.each([
  "what is react?",
  "C#",
  "C++",
  "node.js",
  "3.14",
  "React 19.2",
  "how to reset password",
  "how to create api key",
  "10:30 am",
  "MacBook (2026)",
  "100% cotton",
  "$100 in INR",
  "AC/DC",
  "site:github.com react",
  "npm install @types/node",
  "hello 👋",
  "क्यों?",
  "東京 天気",
  "2026",
  '"exact phrase"',
  "2+2",
])("supports search: %s", (text) => {
  expect(canSuggest(text)).toBe(true);
  expect(results([], text)[0]).toMatchObject({ kind: "search", value: text });
});
test.each([
  "github.com",
  "https://node.js/",
  "localhost:3000",
  "192.168.1.1",
  "[::1]:8080",
  "example.co.uk",
  "例子.中国",
])("recognizes %s as navigation", (value) => {
  expect(address(value)).toBeDefined();
  expect(canSuggest(value)).toBe(false);
});
test.each([
  "/Users/me/file",
  "~/Documents/private",
  "../tmp/private",
  "C:\\Users\\me",
  "admin:sample",
  "dev.internal",
  "10.0.0.4/path",
  "https://example.com/?token=abc",
  "GHp_sampletoken",
  "Bearer sample",
  "token=xyz",
  "123 456",
  "invoice 123 456",
  "mail me@example.com",
  "foo\nbar",
  "[fd00::1]",
  "chrome://settings",
])("keeps %s out of predictions", (value) =>
  expect(canSuggest(value)).toBe(false),
);
test("counts Unicode characters at both boundaries", () => {
  expect(canSuggest("😀")).toBe(false);
  expect(canSuggest("😀😀")).toBe(true);
  expect(canSuggest("😀".repeat(200))).toBe(true);
  expect(canSuggest("字".repeat(201))).toBe(false);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function fixture() {
  vi.useFakeTimers();
  const fetch = vi.fn(async (url: URL) => {
    const text = url.searchParams.get("q");
    return Response.json([text, [text + " tests"]]);
  });
  vi.stubGlobal("fetch", fetch);
  const suggest = createSuggester();
  const ask = (q: string) => suggest(q, new AbortController().signal);
  return { fetch, ask };
}
test("cache hits don't extend the five minute lifetime", async () => {
  const { fetch, ask } = fixture();
  await ask("react?");
  vi.advanceTimersByTime(299999);
  expect((await ask("react?"))[0].title).toBe("react? tests");
  expect(fetch).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  await ask("react?");
  expect(fetch).toHaveBeenCalledTimes(2);
});
test("evicts the least recently used of 100 queries", async () => {
  const { fetch, ask } = fixture();
  for (let i = 0; i < 100; i++) await ask("term " + i);
  await ask("term 0");
  await ask("term 100");
  await ask("term 0");
  await ask("term 1");
  expect(fetch).toHaveBeenCalledTimes(102);
});
test("honors Retry-After while serving cached results", async () => {
  const { fetch, ask } = fixture();
  await ask("cached");
  fetch.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { "Retry-After": "30" } }),
  );
  expect(await ask("new")).toEqual([]);
  vi.advanceTimersByTime(29999);
  expect(await ask("retry")).toEqual([]);
  expect(await ask("cached")).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  expect(await ask("retry")).toHaveLength(1);
});
test("backs off on repeated failures without caching errors", async () => {
  const { fetch, ask } = fixture();
  fetch
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  await ask("new");
  await ask("new");
  vi.advanceTimersByTime(1000);
  await ask("new");
  vi.advanceTimersByTime(1999);
  await ask("new");
  expect(fetch).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  expect(await ask("new")).toHaveLength(1);
});

const saved = {
  title: "Issues manual",
  domain: "docs.org",
  url: "https://docs.org/routing",
};
test("empty palettes only show tabs", () =>
  expect(results(tabs, "", [], [saved])).toEqual(results(tabs, "")));
test("strong tabs then unique bookmarks then Google", () => {
  expect(
    results(tabs, "issues", [], [saved, saved]).map((row) => row.kind),
  ).toEqual(["tab", "tab", "bookmark", "search"]);
});
test.each([
  "BOO",
  "book",
  "Bookm",
  "bookma",
  "bookmar",
  "bookmark",
  " Bookmarks ",
])("lists every saved page for %s", (query) => {
  const pages = Array.from({ length: 15 }, (_, i) => ({
    ...saved,
    url: saved.url + i,
  }));
  const rows = results([], query, [], pages);
  expect(
    rows.filter((row) => row.kind === "bookmark").map((row) => row.value),
  ).toEqual(pages.map((page) => page.url));
  expect(rows.at(-1)?.kind).toBe("search");
});
test("bookmark prefix takes priority over matching tabs", () => {
  const open = { ...tabs[0], title: "Books" };
  expect(results([open], "boo", [], [saved]).map((row) => row.kind)).toEqual([
    "bookmark",
    "tab",
    "search",
  ]);
});
test.each(["b", "bo", "booking", "boost", "books", "bookmark ideas"])(
  "normal search for %s",
  (query) => {
    expect(results([], query, [], [saved])).toEqual(results([], query));
  },
);
test("bookmark alias activates the existing tab", () => {
  expect(
    results(tabs, "manual", [], [{ ...saved, url: tabs[1].url }]).map(
      (row) => row.id,
    ),
  ).toEqual([2, "search"]);
});
test("bookmark URL paths and fuzzy titles", () => {
  for (const query of ["routing", "isss", "docs.org/routing"])
    expect(results([], query, [], [saved])[0].kind).toBe("bookmark");
  expect(results([], "docs.org/routing", [], [saved])).toHaveLength(1);
});
test("skip folders, scripts and credentialed bookmarks", () => {
  const urls = [
    "javascript:alert(1)",
    "data:text/html,abc",
    "https://user:pass@docs.org",
    "file://remote/share",
    "https://docs.org",
  ];
  expect(
    savedPages([
      {
        id: "root",
        syncing: false,
        title: "",
        children: urls.map((url, i) => ({
          syncing: false,
          id: String(i),
          title: "",
          url,
        })),
      },
    ]),
  ).toEqual([
    { title: "docs.org", url: "https://docs.org/", domain: "docs.org" },
  ]);
});
test("partial addresses suggest bookmarks without overriding the typed URL", () => {
  expect(results([], "docs.org/rou", [], [saved]).map((r) => r.kind)).toEqual([
    "url",
    "bookmark",
  ]);
});

const startFile =
  "file:///Users/test/Development/home-lab/apps/web/start-page/index.html";
test.each([
  [startFile, startFile],
  [
    "file:///tmp/My page.html?mode=home#top",
    "file:///tmp/My%20page.html?mode=home#top",
  ],
  ["FILE://localhost/tmp/My%20page.html", "file:///tmp/My%20page.html"],
  ["/tmp/100% #1?.html", "file:///tmp/100%25%20%231%3F.html"],
  ["file:///tmp/user@example.com", "file:///tmp/user@example.com"],
])("opens local file %s without suggestions", (input, expected) => {
  expect(canSuggest(input)).toBe(false);
  expect(results([], input)).toMatchObject([{ kind: "url", value: expected }]);
});
test.each([
  "file:",
  "file://",
  "file://server/share",
  "file:////server/share",
  "file://user@server/share",
  "file:relative",
  "file:///tmp/\\share",
])("keeps invalid or remote file input local: %s", (input) => {
  expect(canSuggest(input)).toBe(false);
  expect(results([], input)).toEqual([]);
});
test("local bookmarks and already-open files", () => {
  const pages = savedPages([
    { title: "Home lab", id: "1", url: startFile, syncing: false },
  ]);
  expect(results([], "Home lab", [], pages)[0]).toMatchObject({
    kind: "bookmark",
    value: startFile,
    domain: "Local file",
  });
  const open = [
    { id: 1, title: "Index", domain: "Local file", url: startFile },
  ];
  expect(results(open, startFile, [], pages)[0].kind).toBe("tab");
  expect(results(open, "Home lab", [], pages)[0].kind).toBe("tab");
});
