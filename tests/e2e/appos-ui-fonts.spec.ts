import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// appos-ui's fonts.css on a page of its own: which of Geist's files the browser fetches for a text it shows first.
// The page and the files are answered here (page.route), so nothing else is loaded before the text.
const pkg = resolve(import.meta.dirname, "../../packages/appos-ui");
const ORIGIN = "http://fonts.test";

async function fetchedFor(page: import("@playwright/test").Page, text: string) {
  const css = readFileSync(join(pkg, "src/fonts.css"), "utf8").replaceAll('url("../fonts/', 'url("/__appos/fonts/');
  const html = `<!doctype html><meta charset="utf-8"><style>${css}</style><p style="font-family: 'Geist Variable'">${text}</p>`;
  const fetched: string[] = [];
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: html });
    const name = path.replace("/__appos/fonts/", "");
    fetched.push(name.replace("-wght-normal.woff2", ""));
    return route.fulfill({ contentType: "font/woff2", body: readFileSync(join(pkg, "fonts", name)) });
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => document.fonts.ready);
  return fetched.sort();
}

test("decomposed Latin, as macOS writes file names, loads only Geist's Latin file", async ({ page }) => {
  expect(await fetchedFor(page, "Café, crème, naïve, Señor")).toEqual(["geist-latin"]);
});

test("Cyrillic loads Geist's Cyrillic file", async ({ page }) => {
  expect(await fetchedFor(page, "Привет")).toContain("geist-cyrillic");
});
