import assert from "node:assert/strict";
import { test } from "node:test";
import { TomlError, trustedHash, withTrustedHooks } from "./codex-toml.js";

const STOP = "board@agentbase:hooks/codex-hooks.json:stop:0:0";
const START = "board@agentbase:hooks/codex-hooks.json:session_start:0:0";
const OLD = "board@agentbase:hooks/codex-hooks.json:notification:0:0";

test("the trusted hash is a hook's current hash up to its /: the whole string shows the hook modified", () => {
  assert.equal(trustedHash("sha256:aaa/sha256:bbb"), "sha256:aaa");
  assert.equal(trustedHash("sha256:aaa"), "sha256:aaa");
});

test("an empty or missing config gets one [hooks.state] table per hook, the form Codex's /hooks writes", () => {
  assert.equal(withTrustedHooks("", { [STOP]: "sha256:s" }), `[hooks.state."${STOP}"]\ntrusted_hash = "sha256:s"\n`);
});

// Lookalikes of our tables inside strings and arrays, another plugin's hook state, comments, odd spacing.
const SEED = `# Codex settings, by hand
model = "gpt-x" # inline comment
notes = """
[hooks.state."${STOP}"]
trusted_hash = "not a table: a string"
"""
literal = '''
[hooks.state."${START}"]'''
paths = [
  [ "a", "b" ],
  "c", # a comment in an array
]
point = { x = 1, y = "}" }
when = 1979-05-27 07:32:00Z

[projects."/Users/ada/code"]
trust_level = "trusted"

[hooks.state."other@market:hooks/hooks.json:stop:0:0"]
trusted_hash = "sha256:theirs"

[[profiles.list]]
name = "one"
`;

test("everything else in the file stays byte for byte, and a second run changes nothing", () => {
  const once = withTrustedHooks(SEED, { [STOP]: "sha256:s", [START]: "sha256:t" });
  assert.ok(once.startsWith(SEED.trimEnd()), once);
  assert.equal(once.slice(SEED.trimEnd().length), `\n\n[hooks.state."${STOP}"]\ntrusted_hash = "sha256:s"\n\n[hooks.state."${START}"]\ntrusted_hash = "sha256:t"\n`);
  assert.equal(withTrustedHooks(once, { [STOP]: "sha256:s", [START]: "sha256:t" }), once);
});

test("a hook's entry that is there gets its new hash in place, its other settings kept", () => {
  const before = `model = "x"\n\n[hooks.state."${STOP}"]\nenabled = false\ntrusted_hash = "sha256:old" # was\n\n[tui]\ntheme = "dark"\n`;
  const after = withTrustedHooks(before, { [STOP]: "sha256:new" });
  assert.equal(after, before.replace("sha256:old", "sha256:new"));
  assert.equal(withTrustedHooks(after, { [STOP]: "sha256:new" }), after);
});

test("a table with no trusted_hash gets one under its name; dotted keys are set where they are", () => {
  assert.equal(withTrustedHooks(`[hooks.state."${STOP}"]\nenabled = true\n\n[x]\n`, { [STOP]: "sha256:s" }), `[hooks.state."${STOP}"]\ntrusted_hash = "sha256:s"\nenabled = true\n\n[x]\n`);
  const dotted = `[hooks.state]\n"${STOP}".trusted_hash = 'sha256:old'\n"${STOP}".enabled = true\n`;
  assert.equal(withTrustedHooks(dotted, { [STOP]: "sha256:s" }), `[hooks.state]\n"${STOP}".trusted_hash = "sha256:s"\n"${STOP}".enabled = true\n`);
  const root = `hooks.state."${STOP}".trusted_hash = "sha256:old"\n`;
  assert.equal(withTrustedHooks(root, { [STOP]: "sha256:s" }), `hooks.state."${STOP}".trusted_hash = "sha256:s"\n`);
});

test("a board hook that is gone loses its entry (and the blank line it leaves); other plugins' entries stay", () => {
  const before = `a = 1\n\n[hooks.state."${OLD}"]\ntrusted_hash = "sha256:o"\n\n[hooks.state."other@m:x:0:0"]\ntrusted_hash = "sha256:keep"\n\n[hooks.state."${STOP}"]\ntrusted_hash = "sha256:s"\n`;
  assert.equal(withTrustedHooks(before, { [STOP]: "sha256:s" }), `a = 1\n\n[hooks.state."other@m:x:0:0"]\ntrusted_hash = "sha256:keep"\n\n[hooks.state."${STOP}"]\ntrusted_hash = "sha256:s"\n`);
  // An inline table of ours can't be edited in place: it is written again as a table.
  const inline = `[hooks.state]\n"${STOP}" = { trusted_hash = "sha256:old" }\n"other@m:x:0:0" = { trusted_hash = "k" }\n`;
  assert.equal(withTrustedHooks(inline, { [STOP]: "sha256:s" }), `[hooks.state]\n"other@m:x:0:0" = { trusted_hash = "k" }\n\n[hooks.state."${STOP}"]\ntrusted_hash = "sha256:s"\n`);
});

test("a file Board can't read as TOML, or hooks written as one inline table, is refused rather than written", () => {
  assert.throws(() => withTrustedHooks(`model = "unclosed\n`, { [STOP]: "sha256:s" }), TomlError);
  assert.throws(() => withTrustedHooks(`[hooks\nx = 1\n`, { [STOP]: "sha256:s" }), TomlError);
  assert.throws(() => withTrustedHooks(`hooks = { state = {} }\n`, { [STOP]: "sha256:s" }), /one inline table/);
  assert.throws(() => withTrustedHooks(`[hooks]\nstate = {}\n`, { [STOP]: "sha256:s" }), /one inline table/);
});
