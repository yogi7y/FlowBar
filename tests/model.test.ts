import { expect, test } from "vitest";
import { address, results } from "../model";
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
  "file:///tmp",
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
