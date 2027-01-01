#!/bin/sh
# Refuses a push to main whose published exports differ from public-exports.json (scripts/check-exports.mjs), whose
# examples stop using an export they used or leave apps/examples/coverage.json stale (apps/examples/scripts/coverage.ts),
# whose links into the examples app name no page or file it has (apps/examples/scripts/api-coverage.ts --push),
# whose Alto CLI names a Board command outside cmd() (scripts/checks/cli-hints.mjs), edits the Board engine's paste marks (packages/cli/scripts/sync-pasted.mjs) or no longer packs, or where two
# apps/*/vite.config.ts name the same dev port (staticApp's is strict, so the second app's dev server won't start), or
# where the cloud names an app's AppStore or AppRunner other than through workers/cloud/identity/did/did-alias.ts, or casts a DID from
# a build, record or request to a storage DID (keptDid), or awaits a dashboard IndexedDB write with req() (committed()) or a transaction's oncomplete with no abort (done()), or forks an app outside fork-flow.tsx, or writes an app's red error line other than with the kit's ErrorLine, or changes @alto-os/shell's boot messages without a new version, or pastes a kit token's value into the shell's
# tailwind.css, gives a toast a class toasts.css lacks, leaves a kit stylesheet out of all.css or imports it twice, or sets the kit's dark tokens apart for a dark device and the
# shell's dark (scripts/checks/check-kit-tokens.mjs), or writes a Tailwind utility against a template's ${…} where Tailwind
# can't read it (scripts/checks/check-class-words.mjs), or changes the kit with a piece a server can't render (apps/registry/check.ts), or reads a key's isComposing outside alto-ui/keys, or reads Enter or Escape in a text field without alto-ui/keys (scripts/checks/input-keys.mjs), or looks for the kit's dialogs by dialog[open], or calls in an app's backend what only the cloud has, or lists an app (catalog.json, unlisted-apps.ts) whose DID no longer
# parses, or whose manifest names a DID its move isn't committed to, or whose catalog disagrees with the apps or with public-apps.ts (scripts/checks/catalog.mjs),
# or whose AGENTS.md files name a path that isn't there (packages/land/agents-paths.mjs).
# No typecheck (Simon, Dec 12): a build error is caught when the release builds.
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
# search <options> <pattern> <paths…>: git grep in the pushed commit, never the working tree, which may hold other
# changes. Nothing found is no failure, a search that can't run is: raw=$(search …) || status=1.
# Apple's git takes \b for a letter and finds nothing, so a word's edge is written out: (^|[^A-Za-z0-9_]).
search() {
  options=$1 pattern=$2
  shift 2
  case $pattern in *'\b'*) printf '%s\n' "pre-push: write a word's edge out, git grep on a Mac has no backslash-b: $pattern" >&2; return 1 ;; esac
  hits=$(git grep "$options" -e "$pattern" "$local_sha" -- "$@")
  [ "$?" -le 1 ] || return 1
  printf '%s\n' "$hits" | sed "s/^$local_sha://"
}
refuse_matches() {
  if [ -n "$1" ]; then
    echo "$2" >&2
    echo "$1" >&2
    status=1
  fi
}
track_check() {
  checks="$checks $!"
}

# stdin: "<local ref> <local sha> <remote ref> <remote sha>" per pushed ref
while read -r _ local_sha remote_ref remote_sha; do
  [ "$remote_ref" = refs/heads/main ] || continue
  case $local_sha in *[!0]*) ;; *) continue ;; esac # a deletion
  if [ ! -d node_modules/vite ]; then
    echo "pre-push: no node_modules here, so main's checks can't run: pnpm install first." >&2
    exit 1
  fi
  # The checks run side by side.
  checks=
  node scripts/check-exports.mjs "$local_sha" & track_check
  node scripts/checks/boundaries.mjs "$local_sha" & track_check
  node scripts/checks/file-names.mjs "$local_sha" & track_check
  # Every path an AGENTS.md names is there.
  node packages/land/agents-paths.mjs . "$local_sha" "$remote_sha" & track_check
  # The lockfile has one copy of Statewire, toolport and tap: with two, what a page gives one never reaches the other.
  node scripts/checks/one-copy.mjs "$local_sha" & track_check
  # No name an app, a file or a person chose is put between quotation marks by hand in the dashboard.
  node scripts/checks/quoted-names.mjs "$local_sha" & track_check
  # No comment or doc still names a file this push renames or deletes.
  node scripts/checks/old-names.mjs "$remote_sha" "$local_sha" & track_check
  # No file this push changes has two doc comments in a row: the first has lost what it describes.
  node scripts/checks/doc-comments.mjs "$remote_sha" "$local_sha" & track_check
  # The App Store's catalog agrees with the apps and with the entries copied from it, where this push changes any of them.
  node scripts/checks/catalog.mjs "$remote_sha" "$local_sha" & track_check
  # The working tree's: every hint of the Board module names its command through cmd() (packages/cli/src/edition.ts).
  node scripts/checks/cli-hints.mjs & track_check
  # The working tree's too: the paste marks are the Board engine's file as taken (packages/cli/scripts/sync-pasted.mjs).
  node packages/cli/scripts/sync-pasted.mjs --verify & track_check
  # The working tree's too: the Alto CLI packs as the deploy packs it (packages/cli/scripts/site.mjs), in a second or
  # two, since a pack that fails stops every deploy. On every push: it bundles the dashboard's, the SDK's and Mint's code.
  (
    out=$(mktemp -d) || exit 1
    node packages/cli/scripts/site.mjs "$out" >/dev/null
    packed=$?
    rm -rf "$out"
    [ "$packed" = 0 ] || echo "pre-push: the Alto CLI doesn't pack (above), which would stop every deploy." >&2
    exit "$packed"
  ) & track_check
  # The working tree's (land pushes what it checked out): the examples against the packages' public-exports.json.
  node apps/examples/scripts/coverage.ts >/dev/null & track_check
  # Links into the examples app (#/<slug>, apps/examples/… paths) that name a page or file it has. And a note, which
  # refuses nothing, for each frame message or sandbox path the reference lacks, when this push touches what says them.
  node apps/examples/scripts/api-coverage.ts --push "$remote_sha" "$local_sha" & track_check
  # The pieces Registry serves, where this push changes the kit: each can be made an item and rendered on a server.
  if ! git diff --quiet "$remote_sha" "$local_sha" -- packages/ui apps/kit/src apps/registry 2>/dev/null; then
    node apps/registry/check.ts & track_check
  fi
  # The working tree's: an app's MCP tools that change something say whether they take a name they don't know.
  # Only the apps this push touches: with no name it asks them all.
  touched=$(git diff --name-only --no-renames "$remote_sha" "$local_sha" -- apps | cut -d/ -f2 | sort -u)
  if [ -n "$touched" ]; then
    node scripts/checks/open-schemas.mjs $touched & track_check
  fi
  # Dev ports: each app's 10xxx numbers, once per app, named by more than one.
  ports=$(search -owE '10[0-9]{3}' ':(glob)apps/*/vite.config.ts') || status=1
  for port in $(echo "$ports" | sort -u | cut -d: -f2 | sort | uniq -d); do
    echo "pre-push: dev port $port is in more than one app: $(echo "$ports" | grep ":$port\$" | cut -d: -f1 | sort -u | tr '\n' ' ')" >&2
    status=1
  done
  # An app's store and files are named only through workers/cloud/identity/did/did-alias.ts (appStore, appRunner), so a DID from
  # outside is always mapped to the one a moved app's data is kept under.
  raw=$(search -nE 'AppStore\.getByName\(|getByName\(instanceName\(' 'workers/cloud/*.ts' ':!workers/cloud/identity/did/did-alias.ts') || status=1
  raw=$(printf '%s\n' "$raw" | grep -v 'getByName(STORE_CATALOG)')
  refuse_matches "$raw" "pre-push: name an app's AppStore or AppRunner through workers/cloud/identity/did/did-alias.ts (appStore, appRunner):"
  # A write to the dashboard's IndexedDB is kept once its transaction commits, not on its request's success (the browser
  # can still abort, a full quota): it is awaited with committed() or done() (workers/dashboard/src/platform/storage/db.ts), never req().
  raw=$(search -nE '(^|[^A-Za-z0-9_])req\(([A-Za-z_][A-Za-z0-9_]*|\(await store\([^)]*\)\))\.(put|delete|add|clear)\(' workers/dashboard/src) || status=1
  refuse_matches "$raw" "pre-push: await an IndexedDB write with committed() (workers/dashboard/src/platform/storage/db.ts), not req():"
  # What a person decided (a permission, a limit) is never saved with its failure dropped: the caller says so.
  raw=$(search -nE '(^|[^A-Za-z0-9_])void (setGrant|setLimit|enqueue)\(' workers/dashboard/src) || status=1
  refuse_matches "$raw" "pre-push: a person's decision is saved here with \`void\`; handle its failure where they decided:"
  # A transaction's own wait settles on abort too (a quota abort at commit fires abort, no error): done() in
  # workers/dashboard/src/platform/storage/db.ts, or an onabort beside the oncomplete.
  raw=$(search -lE '\.oncomplete *=|addEventListener\("complete"' workers/dashboard/src ':!workers/dashboard/src/platform/storage/db.ts') || status=1
  for f in $raw; do
    aborts=$(search -lE '\.onabort *=|addEventListener\("abort"' "$f") || status=1
    if [ -z "$aborts" ]; then
      echo "pre-push: $f waits on a transaction's oncomplete with no abort: await done(tx) (workers/dashboard/src/platform/storage/db.ts)" >&2
      status=1
    fi
  done
  # An app's line that says something failed is the kit's, which screen readers say (alto-ui/kit/error-line). A run's own
  # error is part of its record, read when the person gets to it.
  raw=$(search -nE '<(p|span) [^>]*(role="alert"[^>]*text-destructive|text-destructive[^>]*(role="alert"|>\{[A-Za-z0-9_.?!()]*([Pp]roblem|[Ee]rror|[Ff]ailed)[A-Za-z0-9_.?!()]*\}))' 'apps/*.tsx') || status=1
  raw=$(printf '%s\n' "$raw" | grep -vF '{run.error}')
  refuse_matches "$raw" "pre-push: say what failed with ErrorLine (alto-ui/kit/error-line), not a line of your own:"
  # An app is forked only through the one fork flow (workers/dashboard/src/apps/fork/fork-flow.tsx: its confirm, then
  # the files offer), so no screen forks without asking.
  raw=$(search -lF 'forkApp' workers/dashboard/src ':!workers/dashboard/src/apps/fork/fork.ts' ':!workers/dashboard/src/apps/fork/fork-flow.tsx') || status=1
  refuse_matches "$raw" "pre-push: fork an app with useForkFlow (workers/dashboard/src/apps/fork/fork-flow.tsx), not forkApp:"
  # What @alto-os/shell sends the sandbox's boot page (its alto:* messages, in packages/shell/src) changes only with a new version of the package: an installed host keeps sending the
  # old shape until it is updated, so a change to it is a release (h_oRkx5fZAQ-hY: 0.0.2 kept the copy key in the URL).
  case $remote_sha in *[!0]*)
    if git diff "$remote_sha" "$local_sha" -- packages/shell/src | grep -qE '^[+-].*type: "alto:(ready|load|load-url|load-range|open|prepare|remote|stage|staged|erase|erased|keep-salt|salt|error)"' &&
      ! git diff "$remote_sha" "$local_sha" -- packages/shell/package.json | grep -qE '^\+\s*"version":'; then
      echo "pre-push: the boot or erase messages @alto-os/shell sends changed; bump packages/shell/package.json's version (and its CHANGELOG.md) in the same push, so a host gets the new shape as a release." >&2
      status=1
    fi ;;
  esac
  # The kit's tokens and toasts as the shell shares them: named, never pasted as values; every toast class in
  # toasts.css; both dark blocks of shared.css alike.
  node scripts/checks/check-kit-tokens.mjs || status=1
  # No outline beside outline-none in one class list: outline-none sets the style that outline-2 and the like read, also
  # behind focus-visible:, so none is ever drawn, and the keyboard's focus doesn't show.
  raw=$(search -nE "(^|[[:space:]\"'\`])outline-none([[:space:]\"'\`]|$)" 'apps/*.tsx' 'packages/*.tsx' 'workers/*.tsx') || status=1
  raw=$(printf '%s\n' "$raw" | grep -E "[[:space:]\"'\`:]outline(-[0-9]+)?([[:space:]\"'\`]|$)" | grep -vE 'outline-(solid|dashed|dotted|double)')
  refuse_matches "$raw" "pre-push: outline-none keeps the outline beside it from being drawn; take one of them out:"
  # No Tailwind utility written against a template's ${…} or after its }: Tailwind never makes one it can't read as a word.
  node scripts/checks/check-class-words.mjs || status=1
  # Every app the catalog lists, and those the App Store doesn't show (unlisted-apps.ts), still parses as a DID: an app whose DID
  # stops parsing leaves the catalog and stops opening for everyone who has it.
  node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { parseDid } from "./packages/app-bundle/src/swbn/identity.ts";
    import { UNLISTED } from "./workers/dashboard/unlisted-apps.ts";
    const ids = [...JSON.parse(readFileSync("workers/dashboard/public/apps/catalog.json", "utf8")).apps, ...UNLISTED].map((a) => a.id);
    const bad = ids.filter((id) => !parseDid(id));
    if (bad.length) { console.error(`pre-push: these listed apps no longer parse as DIDs (identity.ts parseDid), so they would stop opening: ${bad.join(", ")}`); process.exit(1); }
  ' || status=1
  # No manifest this push gives another DID names one its app's move isn't committed to (scripts/release/app-store.mjs
  # namedTooEarly). The host is asked about those alone, so a push that changes none goes through while it is down.
  node --input-type=module -e '
    import { execFileSync } from "node:child_process";
    import { namedTooEarly } from "./scripts/release/app-store.mjs";
    const [from, to] = process.argv.slice(1);
    const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const did = (sha, file) => { try { return JSON.parse(git("show", `${sha}:${file}`)).alto?.did; } catch { return undefined; } };
    const changed = git("diff", "--name-only", "--diff-filter=d", from, to, "--", "apps/*/manifest.json").split("\n").filter((file) => file && did(from, file) !== did(to, file));
    const early = await namedTooEarly(process.cwd(), changed.map((file) => file.split("/")[1]));
    if (early.length) { console.error(`pre-push: the host has not committed these apps\u0027 moves, and their manifests name the new DID already: ${early.join(", ")}. Land it once scripts/release/committed-apps.mjs has them.`); process.exit(1); }
  ' "$remote_sha" "$local_sha" || status=1
  # keptDid is for a DID read back from the cloud's own rows; one from a build, a record or a request is mapped instead.
  raw=$(search -nE 'keptDid\((app\)|([^)]*\.did|([^)]*[^)A-Za-z0-9_])?(running|record|deployed|claims|call|input|ask|body|params|query|url|request|entry|manifest))([^A-Za-z0-9_]|$))' 'workers/cloud/*.ts' ':!workers/cloud/identity/did/did-alias.ts') || status=1
  refuse_matches "$raw" "pre-push: keptDid is only for a DID read back from storage; map this one with storageDid (workers/cloud/identity/did/did-alias.ts):"
  # A key's isComposing is true while macOS only finishes a word, so a field that tests it drops the person's Enter. An
  # editor's own isComposing() is another thing.
  raw=$(search -nE 'isComposing([^(A-Za-z0-9_]|$)' 'apps/*.ts' 'apps/*.tsx' 'packages/*.ts' 'packages/*.tsx' 'workers/*.ts' 'workers/*.tsx' ':!packages/ui/src/input/keys.ts') || status=1
  refuse_matches "$raw" "pre-push: a key's isComposing is read only in packages/ui/src/input/keys.ts; use composing, commitFirst and escapes from alto-ui/keys:"
  # Text fields (<input>, <textarea>, TextField, Textarea, Input) guard Escape with escapes() and Enter with composing() and commitFirst().
  node scripts/checks/input-keys.mjs "$local_sha" & track_check
  # An app's backend also runs on people's own hosts and on the stand-in its release is built with, which throw at what
  # only a Durable Object in the cloud has (packages/host-kit/durable-sql.ts CLOUD_CTX, CLOUD_STORAGE).
  raw=$(search -nE 'ctx\.((waitUntil|blockConcurrencyWhile|abort|acceptWebSocket|getWebSockets|getTags|set[A-Za-z]*WebSocket[A-Za-z]*|get[A-Za-z]*WebSocket[A-Za-z]*)|storage\.(get|put|delete|list|deleteAll|transaction|sync|setAlarm|getAlarm|deleteAlarm|getCurrentBookmark|getBookmarkForTime))[(<]' 'apps/*/backend/*.ts' 'packages/sdk/src/*.ts' 'packages/ui/src/*.ts') || status=1
  refuse_matches "$raw" "pre-push: only the cloud has this; on a person's own host the app would fail, and its release can't be built (packages/host-kit/durable-sql.ts):"
  # The kit's dialogs are no <dialog>, so dialog[open] never finds one: MODAL (alto-ui/kit) does. The shell's own are.
  raw=$(search -nF 'dialog[open]' 'apps/*.ts' 'apps/*.tsx' 'apps/*.css' 'packages/ui/src/*.ts' 'packages/ui/src/*.tsx' 'packages/ui/src/*.css') || status=1
  refuse_matches "$raw" "pre-push: the kit's dialogs are no <dialog>; find an open one with MODAL (alto-ui/kit), not dialog[open]:"
  for check in $checks; do
    wait "$check" || status=1
  done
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
