// GitHub for the cloud suites, as a person sets it up: Settings' Connect GitHub against the mock
// (tests/cloud/mock-github.ts), and who has what on which repository there.
import { expect } from "@playwright/test";
import { DASHBOARD, MOCK } from "./ports";
import type { Shell } from "./client";

const JSON_HEADERS = { "content-type": "application/json" };

/** Settings' Connect GitHub, as the page does it: start, GitHub's sign-in as `login`, then finish with its code. */
export async function connect(shell: Shell, login: string) {
  const start = await shell.fetch("/api/cloud/connections/github/connect", { method: "POST", headers: JSON_HEADERS, body: "{}" });
  expect(start.status).toBe(200);
  const url = new URL(((await start.json()) as { url: string }).url);
  url.searchParams.set("login", login);
  const back = await fetch(url, { redirect: "manual" });
  const to = new URL(back.headers.get("location")!);
  // GitHub sends the browser back to Settings on the page's own origin.
  expect(`${to.origin}${to.pathname}`).toBe(`${DASHBOARD}/settings/github`);
  return shell.fetch("/api/cloud/connections/github/connect", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ code: to.searchParams.get("code"), state: to.searchParams.get("state") }),
  });
}

/** Who has what on the mock's repositories: { "o/r": { login: "admin" | "write" | "read" } }, merged login by login. */
export const setRepos = (repos: Record<string, Record<string, string>>) =>
  fetch(`${MOCK}/__control/github`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ repos }) });
