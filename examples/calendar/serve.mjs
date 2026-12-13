#!/usr/bin/env node
// Google Calendar Connector and Calendar against a dummy Google, in appOS itself (README.md):
//
//   node examples/calendar/serve.mjs --build <n> [--public <https url>]
//
// It serves on http://127.0.0.1:4310
//   /authorize                     a dummy Google sign-in and consent (PKCE S256 and state required), in the browser
//   /token                         authorization_code (client secret, redirect URI and PKCE checked) and refresh_token
//   /calendar/v3/calendars/primary[/events[/<id>]]   a few events around today, for a bearer token it issued
//   /gcal-test.swbn                Google Calendar Connector, as published but with appos.network "public" (the
//                                  dummy is no Google host), build <n>, signed with its own key
//   /calendar-other.swbn           Calendar's code under a key of its own (a did:key the connector doesn't list): its
//                                  calls must be refused
//   /events.json                   what the dummy did, for the browser check
// and writes examples/calendar/.key/gcal.env: the connector's secrets for this dummy, for `appos secrets`. The cloud
// reaches the dummy's /token and /calendar at --public, a tunnel to this port (cloudflared tunnel --url
// http://127.0.0.1:4310); the browser reaches /authorize here.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";
import { startDummyGoogle } from "./dummy-google.mjs";

const here = import.meta.dirname;
const repo = resolve(here, "../..");
const out = join(here, "build");
const keys = join(here, ".key");
const ORIGIN = "http://127.0.0.1:4310";
const flag = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const BUILD = Number(flag("--build"));
const PUBLIC = (flag("--public") ?? ORIGIN).replace(/\/+$/, "");
if (!Number.isInteger(BUILD) || BUILD < 1) {
  console.error("serve.mjs: --build <n>, above the connector's newest build in the cloud.");
  process.exit(2);
}
mkdirSync(keys, { recursive: true });

// --- The dummy's OAuth client: appOS's connector's, with a secret of its own.
const secretFile = join(keys, "client-secret");
if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(24).toString("base64url"), { mode: 0o600 });
const CLIENT = { id: "dummy-gcal.apps.googleusercontent.test", secret: readFileSync(secretFile, "utf8").trim() };
const REDIRECTS = ["https://appos.assistant-ui.workers.dev/apps/gcal/callback"];
writeFileSync(
  join(keys, "gcal.env"),
  [
    `GOOGLE_CLIENT_ID=${CLIENT.id}`,
    `GOOGLE_CLIENT_SECRET=${CLIENT.secret}`,
    `GOOGLE_AUTHORIZE_URL=${ORIGIN}/authorize`,
    `GOOGLE_TOKEN_URL=${PUBLIC}/token`,
    `GOOGLE_API_URL=${PUBLIC}/calendar/v3`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);

// --- The bundles: the connector with any public host, and Calendar under another key.
const appos = (...args) => execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), ...args], { encoding: "utf8" });
async function variant(app, name, edit, key) {
  await build({ configFile: join(repo, "apps", app, "vite.config.ts"), logLevel: "warn" });
  const dir = join(out, name);
  rmSync(dir, { recursive: true, force: true });
  cpSync(join(repo, "apps", app, "dist"), dir, { recursive: true });
  const file = join(dir, "manifest.webmanifest");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  edit(manifest);
  writeFileSync(file, JSON.stringify(manifest, null, 2));
  const signed = appos("sign", dir, "--key", key, "--out", join(out, `${name}.swbn`), "--build", String(BUILD), "--no-build");
  return /Signed as (\S+)/.exec(signed)?.[1];
}
const otherKey = join(keys, "calendar-other.pem");
if (!existsSync(otherKey)) appos("keygen", otherKey);
const gcal = await variant("gcal", "gcal-test", (m) => {
  m.appos.network = "public";
  m.appos.build = BUILD;
  delete m.appos.update;
}, join(homedir(), ".config/appos/keys/appos-gcal.pem"));
const other = await variant("calendar", "calendar-other", (m) => {
  m.name = m.short_name = "Calendar (not listed)";
  delete m.appos.did;
  delete m.appos.update;
}, otherKey);

// --- The dummy Google, with the bundles beside it
const bundle = (name) => () => readFileSync(join(out, name));
startDummyGoogle({ origin: ORIGIN, client: CLIENT, redirects: REDIRECTS, files: { "/gcal-test.swbn": bundle("gcal-test.swbn"), "/calendar-other.swbn": bundle("calendar-other.swbn") } });

console.log(`Dummy Google on ${ORIGIN} (the cloud reaches it at ${PUBLIC})
  connector  ${gcal}, build ${BUILD}, appos.network "public": ${PUBLIC}/gcal-test.swbn
  other app  ${other} (not on the connector's list): ${PUBLIC}/calendar-other.swbn
  secrets    examples/calendar/.key/gcal.env
Next: node scripts/appos.mjs secrets apps/gcal --key ~/.config/appos/keys/appos-gcal.pem --did ${gcal} --env ${join(keys, "gcal.env")}`);
