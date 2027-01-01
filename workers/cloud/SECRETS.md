# Replacing the secret that seals

`ai-keys.ts` seals what Alto Cloud keeps for someone else: people's AI keys, their connections' sign-ins and keys, app servers' secrets, OAuth clients people gave an app, the keys Mint holds, the Recovery Log's key. This is how to put another secret in its place without anybody noticing.

| Worker secret | What it does |
| --- | --- |
| `ALTO_AI_KEYS_SECRET` | Seals, and opens what it sealed |
| `APPOS_AI_KEYS_SECRET` | The first secret. Seals while the one above isn't set, opens always. Apps' own sealing keys (`env.alto.sealKey()`) and the hashes of deleted accounts' handles are made from it. **Never change or delete it** |
| `ALTO_AI_KEYS_SECRET_OTHER` | The next secret, then the previous one: opens, never seals. Set from the first replacement on |

Each is 32 random bytes, base64 (`openssl rand -base64 32`).

- **A sealed value names its secret** in `k`: 8 hex digits of a hash, no secret itself. One from before names none, and each secret is tried.
- **It is sealed again when it is next read,** if another secret than the current one sealed it. `m` then keeps the mark of the value before, so whoever is refreshing a sign-in meanwhile still knows its row (`markOf`).
- **What nobody reads** is moved by hand:

```sh
node scripts/sealing.mjs count   # how many values name each secret; changes nothing
node scripts/sealing.mjs move    # asks, then seals the rest again; safe to stop and start over
```

Both need `CLOUDFLARE_API_TOKEN`, a token that may deploy Alto's Workers (on the owner's Mac `~/.nomos/coordinator/bin/cloudflare node scripts/sealing.mjs …` gives it one, once the owner approves the connection), and show counts and objects' ids, never a value. A value that names no secret counts as `none`.

## Before

- The code that reads `k` has been live for a day.
- From the second replacement on: `count` shows only the current secret, and the last switch was over 30 days ago. Step 1 takes the secret before the current one out, and data restored from Cloudflare's history may need that one.
- Every secret is in the owner's password manager, the new one too, before it is set. Cloudflare shows a secret to nobody.
- A cloud with only `ALTO_AI_KEYS_SECRET` set: set `APPOS_AI_KEYS_SECRET` to the same value first, or apps' sealing keys fail from step 1 on.
- No deploy runs or starts until step 3 is done. Setting a secret deploys the Worker, and a version uploaded before it has the old secrets.

Secrets go in on stdin: never as an argument, in a chat, a log or a file that stays.

## Steps

1. **Let every object open the new one:** set it as `ALTO_AI_KEYS_SECRET_OTHER`. Wait an hour, and look for `secret-error` in the logs.
2. **Make it the one that seals.** The first time, set `ALTO_AI_KEYS_SECRET` to it and leave the other two. Later, set `ALTO_AI_KEYS_SECRET` to it and `ALTO_AI_KEYS_SECRET_OTHER` to the one it replaces in a single upload. Two uploads would leave data sealed with the previous key unreadable between them. Run `pnpm -C workers/cloud exec cf workers secrets bulk-edit --worker appos-cloud --file /dev/stdin` with a JSON merge patch on stdin. Under `secrets`, map each binding name to an object with that `name`, `type` set to `secret_text` and the new value in `text`.
3. **Check** with an account of your own: an AI key and a connection saved before still work, and the logs show `resealed`.
4. **Move the rest:** `move`, then `count`. It is done when `count` shows only the current secret and nothing failed, twice, a day apart.
5. **Leave `ALTO_AI_KEYS_SECRET_OTHER` set.** Without it, two different secrets count as a mistake, and nothing opens or seals until it is back. Every secret ever used stays in the password manager for good.

## In the logs

- `resealed`: a value moved, `from` one secret `to` the other. `reseal-error`: it stayed under the older one, and still opens.
- `secret-error`:
  - `ai-keys-mismatch`: `ALTO_AI_KEYS_SECRET` and `APPOS_AI_KEYS_SECRET` differ, and `ALTO_AI_KEYS_SECRET_OTHER` isn't set. Nothing opens or seals, so nothing is lost: set it right, or take the wrong one out.
  - `ai-keys-unknown`: a value names a secret this cloud doesn't have (`key`). Set that one as `ALTO_AI_KEYS_SECRET_OTHER`.
  - `ai-keys-malformed`: the secret `name` isn't 32 bytes in base64. It is left out.
  - `first-secret-unset`: `ALTO_AI_KEYS_SECRET_OTHER` is set and `APPOS_AI_KEYS_SECRET` isn't.

## The way back

- **Before step 2:** any version of the code runs.
- **After step 2:** set `ALTO_AI_KEYS_SECRET` to the older secret and `ALTO_AI_KEYS_SECRET_OTHER` to the newer, in one upload. Values move back as they are read.
- **From step 2 on, code from before `k` can't run:** it stops at two different secrets. Fix forward, and don't roll back to such a version.
