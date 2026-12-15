// Security hunches go under the philosophy's line "It is efficient and secure" when it has one, never under
// "not in the philosophy". Reviewers kept filing them with restsOn "Security" though a prompt line said not to, so
// filing refuses it (reviews.ts hunchesOf). The hunch-review skill's instruction is the main guard; this is a backstop,
// so it misses a rare phrasing before it refuses an innocent name. Pure.
//
// Free-text matching didn't converge (five commits each undoing the last's false positives), so a name is first looked
// up in a closed list, the unwritten names past reviews filed; a short whole-word list catches new ones that plainly
// say security; any other new name files and is marked for the Blueprints gardener to classify into the list.

/** The line security falls under, in the owner's engineering philosophy. */
export const SECURE_LINE = "It is efficient and secure";

/** The unwritten names past reviews used (1388 reviews, Dec 15), and security names reviews missed, keyed lowercase: true
 * when it is security. The Blueprints gardener classifies new ones (newName) for this list. */
const KNOWN = new Map<string, boolean>(Object.entries({
  security: true,
  "trust of origins": true,
  "untrusted input": true,
  "prompt injection": true,
  "origin validation": true,
  privacy: true,
  "sql injection": true,
  "access control": true,
  "leaked keys": true,
  pii: true,
  "a check fails only on what it guards": false,
  "behavior callers rely on stays the same": false,
  correctness: false,
  "data people own": false,
  "docs are sales": false,
  "docs say what is true now": false,
  "follows the builder rules": false,
  "follows the repo's agents.md": false,
  "follows the repo's philosophy.md": false,
  "harnessd has no tests": false,
  "it is tested": false,
  "its size fits what it does": false,
  "no backwards compatibility": false,
  "one rule lives in one place": false,
  "one-way doors wait for a person": false,
  "review findings get an answer": false,
}));

/**
 * New names that plainly say security: whole words, and a few whole phrases ("trust of origins", "prompt injection",
 * "access control") where the bare word is too common ("trust", "injection", "access"). No stems.
 */
const SECURITY_WORDS =
  /\b(?:secure|security|insecure|secrets?|auth|authn|authz|authentication|authorization|tokens?|csp|xss|csrf|(?<!memory )leaks?|untrusted|(?:prompt|sql|code) injection|trust of origins|privacy|pii|access control|leaked|credentials?|permissions?|encryption|sandbox)\b/i;

const keyOf = (name: string) => name.trim().replace(/\s+/g, " ").replace(/[.:;]+$/, "").toLowerCase();

/**
 * How filing treats an unwritten hunch's own name for its principle: security (refused while the philosophy has
 * SECURE_LINE), known (files), or new (files, marked for the gardener to classify).
 */
export function classifyName(restsOn: string): "security" | "known" | "new" {
  const known = KNOWN.get(keyOf(restsOn));
  if (known !== undefined) return known ? "security" : "known";
  return SECURITY_WORDS.test(restsOn) ? "security" : "new";
}
