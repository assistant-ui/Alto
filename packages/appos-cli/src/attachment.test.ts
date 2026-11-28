/**
 * Where `board attachment get <id>` looks for a file (attachment.ts, AUI-270), over fake clients: the workspace first (a
 * session thread's or an Inbox entry's file), then each attached board; --board names one place, INBOX the workspace.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { filePlaces, findAttachment, type AttachmentFile, type FilePlace } from "./attachment.js";
import type { Attached } from "./boards.js";
import { BoardClient, Refused } from "./client.js";

const file = (name: string): AttachmentFile => ({ bytes: new TextEncoder().encode(name), type: "image/png", name, size: name.length });
const missing = () => new Refused({ code: "not_found", status: 404, message: "No such file." });

/** A place that has these files (by id), or answers every request with this error; it notes each id it was asked for. */
function fake(has: Record<string, AttachmentFile> | Error, asked: string[] = []): FilePlace["client"] & { asked: string[] } {
  return {
    asked,
    attachment: async (id: string) => {
      asked.push(id);
      if (has instanceof Error) throw has;
      const found = has[id];
      if (!found) throw missing();
      return found;
    },
  };
}
const board = (prefix: string, client: FilePlace["client"]): Attached => ({ prefix, entry: { url: `https://x/${prefix}`, name: prefix }, client: client as BoardClient });

test("without --board: the workspace first, then each attached board in order", () => {
  const inbox = fake({});
  const aui = board("AUI", fake({}));
  const life = board("LIFE", fake({}));
  assert.deepEqual(filePlaces(undefined, [aui, life], inbox).map((p) => p.prefix), ["INBOX", "AUI", "LIFE"]);
  assert.deepEqual(filePlaces(undefined, [aui, life], undefined).map((p) => p.prefix), ["AUI", "LIFE"]);
  assert.deepEqual(filePlaces(undefined, [], inbox).map((p) => p.prefix), ["INBOX"]);
  assert.throws(() => filePlaces(undefined, [], undefined), /No board is attached here/);
});

test("--board INBOX is the workspace alone (any case); another prefix is that board alone", () => {
  const inbox = fake({});
  const aui = board("AUI", fake({}));
  const life = board("LIFE", fake({}));
  assert.deepEqual(filePlaces("INBOX", [aui, life], inbox).map((p) => p.prefix), ["INBOX"]);
  assert.deepEqual(filePlaces("inbox", [aui, life], inbox).map((p) => p.prefix), ["INBOX"]);
  assert.deepEqual(filePlaces("life", [aui, life], inbox).map((p) => p.prefix), ["LIFE"]);
  assert.throws(() => filePlaces("INBOX", [aui, life], undefined), /No workspace of yours is attached here\. Run: board workspace attach <url>/);
  assert.throws(() => filePlaces("TEAM", [aui, life], inbox), /No attached board has the prefix TEAM\. Attached: AUI, LIFE, INBOX \(your workspace\)\./);
});

test("a session thread's file is found in the workspace in one request, no board asked", async () => {
  const shot = file("Screenshot.png");
  const inbox = fake({ att_1: shot });
  const aui = fake({});
  const got = await findAttachment("att_1", filePlaces(undefined, [board("AUI", aui)], inbox));
  assert.equal(got.prefix, "INBOX");
  assert.equal(got.file, shot);
  assert.deepEqual(inbox.asked, ["att_1"]);
  assert.deepEqual(aui.asked, []);
});

test("a board's file: the workspace and the boards before it don't have it, so on to the one that does", async () => {
  const notes = file("notes.pdf");
  const inbox = fake({});
  const aui = fake({});
  const life = fake({ att_2: notes });
  const got = await findAttachment("att_2", filePlaces(undefined, [board("AUI", aui), board("LIFE", life)], inbox));
  assert.equal(got.prefix, "LIFE");
  assert.equal(got.file, notes);
  assert.deepEqual([inbox.asked, aui.asked, life.asked], [["att_2"], ["att_2"], ["att_2"]]);
});

test("a workspace that can't be asked (an older one, signed out, down) doesn't stop the boards being looked in", async () => {
  const notes = file("notes.pdf");
  // An Inbox from before the files route answers its own not-found; a board with no files, capability_off.
  const old = fake(new Refused({ code: "not-found", status: 404, message: "No Inbox route GET attachments/att_2." }));
  const off = fake(new Refused({ code: "capability_off", status: 409, message: "This board doesn't have attachments on." }));
  assert.equal((await findAttachment("att_2", [{ prefix: "INBOX", client: old }, { prefix: "AUI", client: off }, { prefix: "LIFE", client: fake({ att_2: notes }) }])).prefix, "LIFE");
  const down = fake(new Error("fetch failed"));
  assert.equal((await findAttachment("att_2", [{ prefix: "INBOX", client: down }, { prefix: "LIFE", client: fake({ att_2: notes }) }])).prefix, "LIFE");
});

test("nowhere: it says where it looked; a place that couldn't be asked is named with why", async () => {
  const none = await findAttachment("att_x", [{ prefix: "INBOX", client: fake({}) }, { prefix: "AUI", client: fake({}) }, { prefix: "LIFE", client: fake({}) }]).catch((e: unknown) => e);
  assert.ok(none instanceof Refused);
  assert.equal(none.code, "no_file");
  assert.equal(none.message, "No file with the id att_x in your workspace (INBOX), AUI or LIFE.");
  const partly = await findAttachment("att_x", [{ prefix: "INBOX", client: fake({}) }, { prefix: "LIFE", client: fake(new Error("fetch failed")) }]).catch((e: unknown) => e);
  assert.ok(partly instanceof Error && !(partly instanceof Refused));
  assert.equal(partly.message, "No file with the id att_x in your workspace (INBOX); LIFE couldn't be asked (fetch failed). Try again, or name the place with --board <PREFIX> (INBOX: your workspace).");
  // Nothing answered at all: that error itself (a sign-in to renew, say).
  const signedOut = new Error("Sign in: board login");
  assert.equal(await findAttachment("att_x", [{ prefix: "INBOX", client: fake(signedOut) }, { prefix: "LIFE", client: fake(signedOut) }]).catch((e: unknown) => e), signedOut);
});

test("one place named (--board): it has none says so; its other refusals are its own", async () => {
  const none = await findAttachment("nope", [{ prefix: "TEAM", client: fake({}) }]).catch((e: unknown) => e);
  assert.ok(none instanceof Refused);
  assert.equal(none.code, "no_file");
  assert.equal(none.message, "TEAM has no file with the id nope.");
  const inInbox = await findAttachment("nope", [{ prefix: "INBOX", client: fake({}) }]).catch((e: unknown) => e);
  assert.equal((inInbox as Refused).message, "Your workspace (INBOX) has no file with the id nope.");
  const off = new Refused({ code: "capability_off", status: 409, message: "This board doesn't have attachments on." });
  assert.equal(await findAttachment("att_1", [{ prefix: "TEAM", client: fake(off) }]).catch((e: unknown) => e), off);
});
