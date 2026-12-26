#!/bin/sh
# Refuses a push to main whose published exports differ from public-exports.json (scripts/check-exports.mjs), whose
# examples stop using an export they used or leave apps/examples/coverage.json stale (apps/examples/scripts/coverage.ts),
# whose links into the examples app name no page or file it has (apps/examples/scripts/api-coverage.ts --links-only),
# whose Alto CLI has an edited copy of the Board CLI (packages/cli/scripts/sync-board.mjs --verify) or no longer packs, or where two
# apps/*/vite.config.ts name the same dev port (staticApp's is strict, so the second app's dev server won't start), or
# where the cloud names an app's AppStore or AppRunner other than through workers/cloud/did-alias.ts, or casts a DID from
# a build, record or request to a storage DID (keptDid), or awaits a dashboard IndexedDB write with req() (committed()) or a transaction's oncomplete with no abort (done()), or forks an app outside ForkFlow.tsx, or changes @alto-os/host's boot messages without a new version, or pastes a kit token's value into the shell's
# tailwind.css, gives a toast a class toasts.css lacks, or sets the kit's dark tokens apart for a dark device and the
# shell's dark (scripts/check-kit-tokens.mjs), or writes a Tailwind utility against a template's ${…} where Tailwind
# can't read it (scripts/check-class-words.mjs), or reads a key's isComposing outside packages/ui/src/keys.ts, or lists an app (catalog.json, store-uploads.ts) whose DID no longer
# parses, or whose manifest names a DID its move isn't committed to, or takes away what the deploy's check waits for. No
# typecheck (Simon, Dec 12): a build error is caught when the release builds.
# A push to Alto's main that passes tells this Mac's deploy runner (infra/deploy-runner) its commit, so it deploys it
# the moment GitHub has it; never waited on, and a runner that isn't there changes nothing.
# A pull request gets the same checks on GitHub (.github/workflows/pr-checks.yml), fed its merge commit as a push to main.
#   sh scripts/pre-push.sh install   writes the git hook (pnpm install runs it)
set -u

if [ "${1-}" = install ]; then
  hooks=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/hooks || exit 0
  [ -d "$hooks" ] || exit 0
  hook="$hooks/pre-push"
  if [ -e "$hook" ] && ! grep -q 'scripts/pre-push.sh' "$hook"; then
    echo "pre-push: $hook is someone else's; Alto's check isn't installed (run sh scripts/pre-push.sh from it)" >&2
    exit 0
  fi
  cat > "$hook" <<'HOOK'
#!/bin/sh
s="$(git rev-parse --show-toplevel)/scripts/pre-push.sh"
[ -f "$s" ] || exit 0
exec sh "$s" "$@"
HOOK
  chmod +x "$hook"
  exit 0
fi

cd "$(git rev-parse --show-toplevel)" || exit 1
status=0
# stdin: "<local ref> <local sha> <remote ref> <remote sha>" per pushed ref
while read -r _ local_sha remote_ref remote_sha; do
  [ "$remote_ref" = refs/heads/main ] || continue
  case $local_sha in *[!0]*) ;; *) continue ;; esac # a deletion
  if [ ! -d node_modules/vite ]; then
    echo "pre-push: no node_modules here, so main's checks can't run: pnpm install first." >&2
    exit 1
  fi
  # The checks run side by side.
  node scripts/check-exports.mjs "$local_sha" &
  exports=$!
  node packages/cli/scripts/sync-board.mjs --verify "$local_sha" &
  board=$!
  # The working tree's too: the Alto CLI packs as the deploy packs it (packages/cli/scripts/site.mjs), in a second or
  # two, since a pack that fails stops every deploy. On every push: it bundles the dashboard's, the SDK's and Mint's code.
  (
    out=$(mktemp -d) || exit 1
    node packages/cli/scripts/site.mjs "$out" >/dev/null
    packed=$?
    rm -rf "$out"
    [ "$packed" = 0 ] || echo "pre-push: the Alto CLI doesn't pack (above), which would stop every deploy." >&2
    exit "$packed"
  ) &
  pack=$!
  # The working tree's (land pushes what it checked out): the examples against the packages' public-exports.json.
  node apps/examples/scripts/coverage.ts >/dev/null &
  coverage=$!
  # Links into the examples app (#/<slug>, apps/examples/… paths) that name a page or file it has.
  node apps/examples/scripts/api-coverage.ts --links-only &
  links=$!
  # Dev ports: each app's 10xxx numbers, once per app, named by more than one.
  for port in $(for f in apps/*/vite.config.ts; do grep -oE '\b10[0-9]{3}\b' "$f" | sort -u; done | sort | uniq -d); do
    echo "pre-push: dev port $port is in more than one app: $(grep -lE "\b$port\b" apps/*/vite.config.ts | tr '\n' ' ')" >&2
    status=1
  done
  # An app's store and files are named only through workers/cloud/did-alias.ts (appStore, appRunner), so a DID from
  # outside is always mapped to the one a moved app's data is kept under.
  raw=$(grep -rnE 'AppStore\.getByName\(|getByName\(instanceName\(' workers/cloud --include='*.ts' | grep -v '^workers/cloud/did-alias\.ts:' | grep -v 'getByName(STORE_CATALOG)')
  if [ -n "$raw" ]; then
    echo "pre-push: name an app's AppStore or AppRunner through workers/cloud/did-alias.ts (appStore, appRunner):" >&2
    echo "$raw" >&2
    status=1
  fi
  # A write to the dashboard's IndexedDB is kept once its transaction commits, not on its request's success (the browser
  # can still abort, a full quota): it is awaited with committed() or done() (workers/dashboard/src/lib/db.ts), never req().
  raw=$(grep -rnE '\breq\(([A-Za-z_][A-Za-z0-9_]*|\(await store\([^)]*\)\))\.(put|delete|add|clear)\(' workers/dashboard/src)
  if [ -n "$raw" ]; then
    echo "pre-push: await an IndexedDB write with committed() (workers/dashboard/src/lib/db.ts), not req():" >&2
    echo "$raw" >&2
    status=1
  fi
  # What a person decided (a permission, a limit) is never saved with its failure dropped: the caller says so.
  raw=$(grep -rnE '\bvoid (setGrant|setLimit|enqueue)\(' workers/dashboard/src)
  if [ -n "$raw" ]; then
    echo "pre-push: a person's decision is saved here with \`void\`; handle its failure where they decided:" >&2
    echo "$raw" >&2
    status=1
  fi
  # A transaction's own wait settles on abort too (a quota abort at commit fires abort, no error): done() in
  # workers/dashboard/src/lib/db.ts, or an onabort beside the oncomplete.
  for f in $(grep -rlE '\.oncomplete *=|addEventListener\("complete"' workers/dashboard/src | grep -v '^workers/dashboard/src/lib/db\.ts$'); do
    if ! grep -qE '\.onabort *=|addEventListener\("abort"' "$f"; then
      echo "pre-push: $f waits on a transaction's oncomplete with no abort: await done(tx) (workers/dashboard/src/lib/db.ts)" >&2
      status=1
    fi
  done
  # An app is forked only through the one fork flow (workers/dashboard/src/components/ForkFlow.tsx: its confirm, then
  # the files offer), so no screen forks without asking.
  raw=$(grep -rln 'forkApp' workers/dashboard/src | grep -v -e '^workers/dashboard/src/lib/fork\.ts$' -e '^workers/dashboard/src/components/ForkFlow\.tsx$')
  if [ -n "$raw" ]; then
    echo "pre-push: fork an app with useForkFlow (workers/dashboard/src/components/ForkFlow.tsx), not forkApp:" >&2
    echo "$raw" >&2
    status=1
  fi
  # What @alto-os/host sends the sandbox's boot page (its alto:* messages, in packages/host/src and the dashboard's
  # sandbox-frame.ts it bundles) changes only with a new version of the package: an installed host keeps sending the
  # old shape until it is updated, so a change to it is a release (h_oRkx5fZAQ-hY: 0.0.2 kept the copy key in the URL).
  case $remote_sha in *[!0]*)
    if git diff "$remote_sha" "$local_sha" -- packages/host/src workers/dashboard/src/lib/sandbox-frame.ts | grep -qE '^[+-].*type: "alto:(ready|load|load-url|load-range|open|prepare|remote|stage|staged|erase|erased|keep-salt|salt|error)"' &&
      ! git diff "$remote_sha" "$local_sha" -- packages/host/package.json | grep -qE '^\+\s*"version":'; then
      echo "pre-push: the boot or erase messages @alto-os/host sends changed; bump packages/host/package.json's version (and its CHANGELOG.md) in the same push, so a host gets the new shape as a release." >&2
      status=1
    fi ;;
  esac
  # The kit's tokens and toasts as the shell shares them: named, never pasted as values; every toast class in
  # toasts.css; both dark blocks of shared.css alike.
  node scripts/check-kit-tokens.mjs || status=1
  # No Tailwind utility written against a template's ${…} or after its }: Tailwind never makes one it can't read as a word.
  node scripts/check-class-words.mjs || status=1
  # What the deploy's check waits for on each page (scripts/verify-live.mjs PAGES) is still marked on one: a page whose
  # mark went would fail that check, and a good deploy would be rolled back.
  for name in $(sed -n '/^const PAGES = {/,/^};/p' scripts/verify-live.mjs | grep -oE '(draws|then): \[[^]]*\]' | grep -oE '"[a-z-]+"' | sort -u); do
    if ! grep -rqF -e "data-deploy-check=$name" workers/dashboard/src workers/dashboard/explore workers/dashboard/members-only.ts; then
      echo "pre-push: nothing in workers/dashboard has data-deploy-check=$name any more, which the deploy's check waits for (scripts/verify-live.mjs PAGES): keep it on what says that page is there, or the deploy is rolled back" >&2
      status=1
    fi
  done
  # Every app the catalog and store-uploads.ts list (the Board before its did:web among them) still parses as a DID:
  # an app whose DID stops parsing leaves the catalog and stops opening for everyone who has it.
  node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { parseDid } from "./workers/dashboard/src/lib/swbn/identity.ts";
    const ids = [...JSON.parse(readFileSync("workers/dashboard/public/apps/catalog.json", "utf8")).apps.map((a) => a.id), ...readFileSync("workers/dashboard/store-uploads.ts", "utf8").match(/did:key:z[1-9A-HJ-NP-Za-km-z]+/g) ?? []];
    const bad = ids.filter((id) => !parseDid(id));
    if (bad.length) { console.error(`pre-push: these listed apps no longer parse as DIDs (identity.ts parseDid), so they would stop opening: ${bad.join(", ")}`); process.exit(1); }
  ' || status=1
  # No manifest this push gives another DID names one its app's move isn't committed to (scripts/app-store.mjs
  # namedTooEarly). The host is asked about those alone, so a push that changes none goes through while it is down.
  node --input-type=module -e '
    import { execFileSync } from "node:child_process";
    import { namedTooEarly } from "./scripts/app-store.mjs";
    const [from, to] = process.argv.slice(1);
    const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const did = (sha, file) => { try { return JSON.parse(git("show", `${sha}:${file}`)).alto?.did; } catch { return undefined; } };
    const changed = git("diff", "--name-only", "--diff-filter=d", from, to, "--", "apps/*/manifest.json").split("\n").filter((file) => file && did(from, file) !== did(to, file));
    const early = await namedTooEarly(process.cwd(), changed.map((file) => file.split("/")[1]));
    if (early.length) { console.error(`pre-push: the host has not committed these apps\u0027 moves, and their manifests name the new DID already: ${early.join(", ")}. Land it once scripts/committed-apps.mjs has them.`); process.exit(1); }
  ' "$remote_sha" "$local_sha" || status=1
  # keptDid is for a DID read back from the cloud's own rows; one from a build, a record or a request is mapped instead.
  raw=$(grep -rnE 'keptDid\((app\)|[^)]*(\.did\b|\b(running|record|deployed|claims|call|input|ask|body|params|query|url|request|entry|manifest)\b))' workers/cloud --include='*.ts' | grep -v '^workers/cloud/did-alias\.ts:')
  if [ -n "$raw" ]; then
    echo "pre-push: keptDid is only for a DID read back from storage; map this one with storageDid (workers/cloud/did-alias.ts):" >&2
    echo "$raw" >&2
    status=1
  fi
  # A key's isComposing is true while macOS only finishes a word, so a field that tests it drops the person's Enter. An
  # editor's own isComposing() is another thing.
  raw=$(grep -rnE --exclude-dir=node_modules --exclude-dir=dist --include='*.ts' --include='*.tsx' 'isComposing([^(A-Za-z0-9_]|$)' apps packages workers | grep -v '^packages/ui/src/keys\.ts:')
  if [ -n "$raw" ]; then
    echo "pre-push: a key's isComposing is read only in packages/ui/src/keys.ts; use composing, commitFirst and escapes from alto-ui/keys:" >&2
    echo "$raw" >&2
    status=1
  fi
  wait "$exports" || status=1
  wait "$board" || status=1
  wait "$pack" || status=1
  wait "$coverage" || status=1
  wait "$links" || status=1
  main_sha=$local_sha
done
[ "$status" = 0 ] || echo "pre-push: refused, a check above failed. Fix it and push again." >&2
if [ "$status" = 0 ] && [ -n "${main_sha-}" ]; then
  case ${2-} in
  # The repo on GitHub.
  *assistant-ui/alto | *assistant-ui/alto.git) (curl -s -m 2 -H "x-alto-prepush: 1" --data "$main_sha" http://127.0.0.1:47870/prepush </dev/null >/dev/null 2>&1 &) ;;
  esac
fi
exit "$status"
