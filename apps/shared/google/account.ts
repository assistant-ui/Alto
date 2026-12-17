// Prefer a file sign-in. Account reads use the host connection only, with no token in this app.
// One Google account signed in from an app's file, read-only, for every app that reads Google (Mail: gmail.readonly,
// Calendar: calendar.readonly). Each app names its OAuth client definition, API and words (GoogleApp); the rest is
// this one code.
//
// The sign-in is the host's (appOS host-owned sign-in): the page asks liveWorker.oauth(app.client) where it stands and
// signs in from there; Google sends the code to the host's /dbcr/<app DID>/callback, and the file's runtime redeems it,
// keeps the tokens sealed in the file, and refreshes them. Here, env.appos.oauth(app.client).token() is all there is:
// a fresh access token, or none while the file isn't signed in. The client is the publisher's (its secrets
// GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, `appos secrets`) or the one the file's owner gave the host; no id is
// in the code.
import type { OAuthClient } from "@assistant-ui/appos";

/** What an app reads of Google, and how it says it. */
export interface GoogleApp {
  /** The app's name ("Mail"). */
  app: string;
  /** What it reads, in words ("Gmail", "Google Calendar"). */
  service: string;
  /** Its OAuth client definition (clients.ts), the page's too. */
  client: OAuthClient;
  /** Its API's base URL; get(path) reads below it. */
  api: string;
  /** Who signed in: a path below `api` and the field naming them. */
  whoami: { path: string; field: string };
  /** The words for a 404 from the API. */
  notFound: string;
}

/** An error whose message is fine to show the person (no data in it). */
export class GoogleError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** What the account reads of env.appos. */
export type OAuthHost = {
  connections?: {
    list(): Promise<{ id: string; scopes: string[]; label: string }[]>;
    fetch(id: string, url: string): Promise<Response>;
  };
  oauth?(client: OAuthClient): { token(): Promise<string | undefined> };
};

export class GoogleAccount {
  private readonly app: GoogleApp;
  private readonly host: OAuthHost | undefined;
  private readonly fetcher: typeof fetch;
  constructor(app: GoogleApp, host: OAuthHost | undefined, fetcher: typeof fetch = (input, init) => fetch(input, init), readonly viaAccount = false) {
    this.app = app;
    this.host = host;
    this.fetcher = fetcher;
  }

  /** A fresh access token, or undefined while the file isn't signed in. */
  async token(): Promise<string | undefined> {
    if (typeof this.host?.oauth !== "function") throw new GoogleError("unsupported", `This host has no sign-in for apps, so ${this.app.app} can't read ${this.app.service} here.`);
    return this.host.oauth(this.app.client).token();
  }

  async connection() {
    const scope = this.app.client.scopes[0]!.split("/").pop()!;
    return (await this.host?.connections?.list())?.find((c) => c.id === "google" && c.scopes.includes(scope));
  }

  async connected(): Promise<boolean> {
    if (this.viaAccount) return !!(await this.connection());
    return (await this.token()) !== undefined;
  }

  /** Who is signed in (the API's own answer), or undefined when no one is. */
  async account(): Promise<string | undefined> {
    if (this.viaAccount) return (await this.connection())?.label;
    const access = await this.token();
    if (!access) return undefined;
    const who = (await this.#api(this.app.whoami.path, access))[this.app.whoami.field];
    return typeof who === "string" ? who : this.app.service;
  }

  async #api(path: string, access?: string): Promise<Record<string, unknown>> {
    const url = this.app.api + path;
    if (this.viaAccount && !this.host?.connections) throw new GoogleError("unsupported", "This host has no Google connection.");
    const res = this.viaAccount ? await this.host!.connections!.fetch("google", url) : await this.fetcher(url, { headers: { authorization: `Bearer ${access}`, accept: "application/json" } });
    // A body cut off mid-read is no answer: an empty one would read as nothing there.
    const body = (await res.json().catch(() => undefined)) as Record<string, unknown> | undefined;
    if (res.status === 404) throw new GoogleError("not-found", this.app.notFound);
    if (res.status === 401 || res.status === 403) throw new GoogleError("forbidden", `${this.app.service} refused: sign in again.`);
    if (!res.ok) throw new GoogleError("google", `${this.app.service} answered ${res.status}.`);
    if (!body || typeof body !== "object") throw new GoogleError("google", "Google's answer didn't arrive whole. Try again.");
    return body;
  }

  /** A GET below the app's API as the person, with a fresh access token. */
  async get(path: string): Promise<Record<string, unknown>> {
    if (this.viaAccount) return this.#api(path);
    const access = await this.token();
    if (!access) throw new GoogleError("signed-out", `Sign in to ${this.app.service} first.`);
    return this.#api(path, access);
  }
}
