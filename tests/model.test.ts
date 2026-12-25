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
