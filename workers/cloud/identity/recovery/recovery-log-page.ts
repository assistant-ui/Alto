// The Alto Recovery Log's public page (GET /api/cloud/recovery-log): its format and its limits. Public API: a change to
// what an entry holds is a new version (`v`), and what is written here must stay true of every entry already there.
import { MOVE_HOLD_HOURS } from "../did/move-times";

export const RECOVERY_LOG_PAGE = `# Alto Recovery Log, format 1

A public, append-only log of Alto's own apps moving from one DID to another. Anyone can read it all and check it.

## What it holds

One kind of entry, a succession, as JSON:

  { "v": 1, "type": "succession", "state": "pending" | "committed" | "cancelled",
    "from": "<old DID>", "to": "<new DID>", "seen": <ms>, "time": <ms>, "published": <ms>,
    "proof": "<signature>", "key": "<public key>" }

- pending: Alto's host found both DID documents pointing at each other. proof is the old DID's key's signature over
  "alto-did-move\\n<from>\\n<to>" (base64url), and key is that key as the old document listed it. Only pending entries have them.
- committed: the host made the move final. cancelled: the documents stopped pointing at each other first.
- seen is when the host first saw the documents point at each other, this time round. An entry counts for that stretch
  alone: a move that was cancelled and starts again gets a new entry, and waits the whole ${MOVE_HOLD_HOURS} hours.
- time is set by the log. published is when the log wrote the entry, by its own clock.

An app's newest entry is the one that stands.

## What it does

A host holds every move for ${MOVE_HOLD_HOURS} hours before it is final. For a move with a pending entry here, it counts them from the
entry's time. It does so only when all of this holds, and it checks each itself:
- the old DID's document points at the new one now, with a proof by a key it lists;
- the new DID's document names the old one (that is its domain's word, not a signature);
- the entry is in this log, under a head signed by the log key the host pins, and that head extends the last one it saw;
- both DIDs are on Alto's own domains, for the same app.
Without an entry that passes, the ${MOVE_HOLD_HOURS} hours count from when the host first saw the documents point at each other.

## What to know before trusting it

- The log can set a time in the past, and so shorten or skip the ${MOVE_HOLD_HOURS} hours. It then shows for good: time is earlier than published.
- published is the log's own word. No outside witness signs the heads yet, so nobody else vouches for that clock.
- The log can't move an app by itself. Whoever holds its key can only shorten the wait of a move both DIDs already say.
- Without witnesses, a log could show different heads to different people. Each host refuses a head that doesn't
  extend the last one it saw; to catch the rest, compare the checkpoint you got with someone else's.
- The DIDs are listed openly. Moves of apps that aren't Alto's own aren't in this log.
- Not here yet: other publishers' moves, objections, recovery when a key or a domain is lost, and witnesses.

## Reading and checking it

Under https://alto-os.com/api/cloud/recovery-log :
  /checkpoint                    the signed head: a C2SP tlog-checkpoint with an Ed25519 log signature
  /key                           the log's public key, as a C2SP signed-note verifier key
  /entries                       { "entries": [ ... ] }, every entry in order, each a string
  /inclusion?index=<i>&size=<n>  { "hashes": [ ... ] }, base64: entry i is in the tree of n entries
  /consistency?from=<m>&to=<n>   { "hashes": [ ... ] }, base64: the tree of m entries is the start of the tree of n

The tree is RFC 9162's (SHA-256), the same as RFC 6962's. A leaf is an entry's string as served, in UTF-8: hash it as it is,
don't spell the JSON again. To check everything, hash all the entries and compare the root with the checkpoint's.
`;
