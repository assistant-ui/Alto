#!/bin/bash
# A run's base repository, fetched inside a container of its own (fetchBase starts it as root with NET_ADMIN, in the
# run's empty folder at /work, after firewall.sh in the same shell): $1 is its https URL, $2 a branch, tag or commit
# (its default branch if empty), $3 a folder in it (all of it if empty). The base is untrusted, like any run's files:
#   - It runs as `node` with every capability dropped, behind the run's firewall, and root's `timeout` kills it past
#     5 minutes (SCRIPT_MS), which it can't reach.
#   - git speaks https alone (no other protocol, even on a redirect), fetches one commit and nothing else (no tags, no
#     submodules), and runs no hook. A repository's own settings never come with a fetch, so none of its filters
#     run; its .gitattributes' export rules are turned off, so the files are the commit's as they are.
#   - The folder's files are written from a tar of that commit's tree, never a checkout; a .git inside it stays out.
# A GitHub link doesn't say where a branch with a "/" in it ends, so Start from takes its first part as the ref: where git
# has none by that name, folders are taken into it until it has one.
# Then the fetched history goes: the folder becomes a new repository whose first commit holds the base's files, as a
# convert run's does (seed.mjs), and the agent starts there. It prints the commit it fetched and how many folders it took
# into the ref, as JSON on one line.
exec timeout -s KILL 300 setpriv --reuid=node --regid=node --init-groups --inh-caps=-all --bounding-set=-all --no-new-privs -- \
  env HOME=/home/node GIT_ALLOW_PROTOCOL=https GIT_TERMINAL_PROMPT=0 bash -c '
    set -euo pipefail
    case "$1" in https://*) ;; *) echo "A base is fetched over https alone." >&2; exit 1 ;; esac
    git=(git -c core.hooksPath=/dev/null -c protocol.allow=never -c protocol.https.allow=always -c init.defaultBranch=main)
    "${git[@]}" init -q
    url=$1 ref=$2 folder=$3 taken=0
    fetch() { "${git[@]}" fetch -q --depth 1 --no-tags --no-recurse-submodules "$url" "$1"; }
    if ! said=$(fetch "${ref:-HEAD}" 2>&1); then
      name=$ref rest=$folder found=
      if [[ $ref && $said == *"find remote ref"* ]]; then
        while [[ ! $found && $rest ]]; do
          name=$name/${rest%%/*} taken=$((taken + 1))
          case $rest in */*) rest=${rest#*/} ;; *) rest= ;; esac
          fetch "$name" 2>/dev/null && found=1
        done
      fi
      [[ $found ]] || { echo "$said" >&2; exit 1; }
      ref=$name folder=$rest
    fi
    commit=$("${git[@]}" rev-parse --verify "FETCH_HEAD^{commit}")
    tree=$("${git[@]}" rev-parse --verify "FETCH_HEAD:$folder")
    [ "$("${git[@]}" cat-file -t "$tree")" = tree ] || { echo "$folder is a file in that repository, not a folder." >&2; exit 1; }
    echo "* -export-ignore -export-subst" > .git/info/attributes
    "${git[@]}" archive --format=tar "$tree" | tar -x --no-same-owner --no-same-permissions --exclude=.git -f -
    rm -rf .git
    "${git[@]}" init -q
    "${git[@]}" add -A
    "${git[@]}" -c user.name="Bakeoff runner" -c user.email=runner@bakeoff.invalid commit -q --allow-empty --no-verify --no-gpg-sign -m "Base: $url${ref:+ $ref}${folder:+ /$folder} at $commit"
    printf "{\"commit\":\"%s\",\"taken\":%d}\n" "$commit" "$taken"
  ' base "$1" "$2" "$3"
