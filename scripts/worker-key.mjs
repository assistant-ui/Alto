#!/usr/bin/env node
// Copied from assistant-ui/assistant-internal scripts/ (keep in sync).
// Gives a Cloudflare Worker a fresh client key without anyone seeing it:
// generates an Ed25519 pair, registers the public half with accounts using
// this GitHub Actions job's identity token (a `register-key` trust rule of the
// client), and writes the private half straight into the Worker's secret
// through `wrangler secret put`. Accounts keeps the last three keys, so the
// version still serving keeps working until the secret lands, and through a
// run that registered a key it then failed to write.
//
//   node scripts/worker-key.mjs --client aui-stripe --worker aui-stripe \
//     --accounts https://accounts.assistant-ui.com
//
// Runs only in GitHub Actions (needs ACTIONS_ID_TOKEN_REQUEST_*), with
// CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID for wrangler. Prints the key
// id and nothing else.
//
// It checks that wrangler can reach the Worker before registering anything,
// and tries the write again, because each key registered and never written
// moves the one in service closer to being dropped.
//
// An origin client (`--client https://riff.assistant-ui.com`, assistant-internal docs/first-party-auth.md
// section 9) registers at /api/auth/origin-client/key instead, against the
// Worker rule accounts holds for that origin, and sends the Worker's
// Cloudflare id so a Worker recreated under the same name is refused. Its
// secret defaults to AUI_ORIGIN_CLIENT_KEY.
//
// `--replace` is for a key that leaked: accounts drops every earlier key, so
// the Worker in service cannot authenticate until the new secret lands.
import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { isOriginClient, keyId } from "./worker-key-id.mjs";

const WRITE_ATTEMPTS = 3;
const WRITE_RETRY_MS = Number(process.env.WORKER_KEY_RETRY_MS ?? 5000);

const { values } = parseArgs({
  options: {
    client: { type: "string" },
    worker: { type: "string" },
    accounts: { type: "string" },
    secret: { type: "string" },
    cwd: { type: "string" },
    replace: { type: "boolean", default: false },
  },
});
for (const name of ["client", "worker", "accounts"]) {
  if (!values[name]) throw new Error(`--${name} is required`);
}
const accounts = new URL(values.accounts).origin;
const isOrigin = isOriginClient(values.client);
const secret =
  values.secret ?? (isOrigin ? "AUI_ORIGIN_CLIENT_KEY" : "AUI_CLIENT_KEY");
const { ACTIONS_ID_TOKEN_REQUEST_URL, ACTIONS_ID_TOKEN_REQUEST_TOKEN } =
  process.env;
if (!ACTIONS_ID_TOKEN_REQUEST_URL || !ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
  throw new Error(
    "Run this in GitHub Actions with `permissions: id-token: write`.",
  );
}

function wrangler(args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", ["exec", "wrangler", ...args], {
      cwd: values.cwd,
      stdio: [input === undefined ? "ignore" : "pipe", "ignore", "inherit"],
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`wrangler ${args[0]} exited ${code}`)),
    );
    if (input !== undefined) child.stdin.end(input);
  });
}

await wrangler(["secret", "list", "--name", values.worker]);

/** The Worker's Cloudflare id (its script tag), which survives renames and redeploys. */
async function workerId() {
  const { CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID } = process.env;
  const url = new URL(
    `https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts-search`,
  );
  url.searchParams.set("name", values.worker);
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${CLOUDFLARE_API_TOKEN}` },
  });
  if (!response.ok) throw new Error(`Cloudflare refused (${response.status})`);
  const { result } = await response.json();
  const match = (result ?? []).filter(
    (script) => script.script_name === values.worker,
  );
  if (match.length !== 1) throw new Error(`no single Worker ${values.worker}`);
  return match[0].id;
}
const worker_id = isOrigin ? await workerId() : undefined;

const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
  "sign",
  "verify",
]);
const kid = keyId(values.client);
const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);

const tokenUrl = new URL(ACTIONS_ID_TOKEN_REQUEST_URL);
tokenUrl.searchParams.set("audience", accounts);
const identity = await fetch(tokenUrl, {
  headers: { authorization: `Bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
});
if (!identity.ok)
  throw new Error(`GitHub refused an identity token (${identity.status})`);
const { value: githubToken } = await identity.json();

const registered = await fetch(
  new URL(
    isOrigin ? "/api/auth/origin-client/key" : "/api/workload/keys",
    accounts,
  ),
  {
    method: "POST",
    headers: {
      authorization: `Bearer ${githubToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      client_id: values.client,
      ...(worker_id && { worker_id }),
      ...(values.replace && { replace: true }),
      jwk: {
        kty: "OKP",
        crv: "Ed25519",
        x: publicJwk.x,
        kid,
        alg: "EdDSA",
        use: "sig",
      },
    }),
  },
);
if (!registered.ok) {
  throw new Error(
    `accounts refused the key (${registered.status}): ${await registered.text()}`,
  );
}

for (let attempt = 1; ; attempt += 1) {
  try {
    await wrangler(
      ["secret", "put", secret, "--name", values.worker],
      JSON.stringify({ ...privateJwk, kid }),
    );
    break;
  } catch (error) {
    if (attempt === WRITE_ATTEMPTS) throw error;
    await new Promise((done) => setTimeout(done, WRITE_RETRY_MS));
  }
}

console.log(
  JSON.stringify({ client: values.client, worker: values.worker, kid }),
);
