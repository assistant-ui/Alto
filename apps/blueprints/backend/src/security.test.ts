// node --test apps/blueprints/backend/src/security.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyName } from "./security.ts";

test("past reviews' unwritten names are classified as listed", () => {
  for (const name of ["Security", "security", "Security.", "Trust of origins", "Untrusted input", "Prompt injection", "Origin validation", "Privacy", "SQL injection", "Access control", "Leaked keys", "PII"]) assert.equal(classifyName(name), "security", name);
  for (const name of ["A check fails only on what it guards", "Behavior callers rely on stays the same", "Correctness", "Data people own", "Docs are sales", "Docs say what is true now", "Follows the builder rules", "Follows the repo's AGENTS.md", "Follows the repo's PHILOSOPHY.md", "harnessd has no tests", "It is tested", "Its size fits what it does", "No backwards compatibility", "One rule lives in one place", "One-way doors wait for a person", "Review findings get an answer"]) {
    assert.equal(classifyName(name), "known", name);
  }
});

test("a new name that says security in a word is refused", () => {
  for (const name of ["Secure defaults", "Insecure defaults", "Secrets stay sealed", "Auth", "Authentication", "Authorization", "Token redaction", "CSP", "XSS", "CSRF", "Data leaks", "Credentials", "Permissions", "Encryption at rest", "Sandbox", "Code injection", "Untrusted HTML", "Privacy of drafts", "PII in logs", "Access control lists", "Leaked tokens"]) {
    assert.equal(classifyName(name), "security", name);
  }
});

test("any other new name files, for the gardener to classify: git origin names and earlier false positives among them", () => {
  for (const name of ["Authoring docs", "Author intent", "Dependency injection", "Tokenizer counts match", "Origins of a design", "Memory leaks", "Stable React keys", "Primary keys", "Function signature", "Session state survives a reload", "Origin checkouts stay untouched", "Origin checkout is read-only", "Check out origin main", "Verify origin main is green", "Origin checked out stays clean", "Checks origin main before landing", "Trust per principle", "Trusted builders land directly", "Constructor injection", "Trusted principles", "Trust over the last reviews", "Injection of a store into the actor", "Origin trustee", "Origin trustees sign off"]) {
    assert.equal(classifyName(name), "new", name);
  }
});

test("names that are Object.prototype's own keys are new, not security", () => {
  for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty"]) assert.equal(classifyName(name), "new", name);
});
