// A document on a link of its own: its text is the cloud's, which takes one only over the text this page saw last
// (LiveText.saveOver). Where somebody else changed it meanwhile, what is typed here is laid together with theirs first
// (alto-ui/lay): what each of them wrote stays. This device keeps a copy to open with until the cloud's text comes, and
// with it what the cloud may not have yet.
import { type LiveText } from "@alto-os/sdk";
import { layDocument } from "alto-ui/lay";
import { holds } from "alto-ui/rebase";
import { lineEnds } from "./host-doc";
import { loadDoc, saveDoc } from "./store";

const WAITING = "Not sent yet. Waiting for the cloud…";
const OPENING = "Waiting for this document…";

export interface LinkedPage {
  id: () => string;
  text: () => string;
  setText: (next: string) => void;
  /** `next`: what was typed here over `base`, laid over `theirs`. */
  applyText: (next: string, base: string, theirs: string) => void;
  nameFile: () => void;
  message: () => string;
  say: (next: string, ms?: number) => void;
  waits: () => boolean;
  flush: (now?: boolean) => Promise<boolean>;
}

export function createLinkedDoc(page: LinkedPage, deviceSaveMs: number) {
  /** The cloud copy, once this document is a live file. */
  let live: LiveText | undefined;
  /**
   * False while a live file's text isn't known yet (its cloud copy hasn't come; this device's copy shows meanwhile): an
   * empty-looking document then may not be empty, so Import opens a new one.
   */
  let known = true;
  /** Settles when the document turns out to be on a link of its own, whose text may take long to come. */
  let linkWaits!: () => void;
  const waiting = new Promise<void>((r) => (linkWaits = r));

  /** The cloud's text as it was last heard here; before it comes, the one this device's copy was typed over. */
  let there = "";
  /** A text on its way to the cloud, until it is there. */
  let sent: string | undefined;
  let settling: ReturnType<typeof setTimeout> | undefined;
  /** The copy here, about to be written with what was just typed. */
  let copying: ReturnType<typeof setTimeout> | undefined;

  const unsent = () => page.text() !== there || sent !== undefined;

  /** Whether the document can take what is typed now: its text came, and the line isn't down. */
  const reached = () => !!live && known && live.status.state !== "offline";

  const copyHere = (leaving = false) =>
    void saveDoc(page.id(), page.text(), unsent() ? { over: there, ...(sent !== undefined && { sent }) } : undefined, leaving).catch(() => {});

  /** What the text here was typed over, for a text of the cloud's: the one sent last where that one has it, which its answer didn't say. */
  const over = (theirs: string) => (sent !== undefined && holds(there, sent, lineEnds(theirs)) ? sent : there);

  /** The text sent is in the cloud, once nothing waits for an answer: a refused one is `sent` no more. */
  function took(file: LiveText) {
    if (!known || file.saving || sent === undefined) return;
    there = sent;
    sent = undefined;
    copyHere();
  }

  /** Says where the text is: in the cloud, or only here. True once the cloud has it. */
  function settle(file: LiveText): boolean {
    clearTimeout(settling);
    const waited = sent !== undefined;
    took(file);
    if (waited && !file.saving && unsent() && !page.waits() && reached()) void page.flush(true);
    const now = file.status;
    if (now.state === "offline") page.say(now.message, 0);
    else if (!unsent()) page.say("Saved");
    // What the cloud refused says why (onStatus); what is being typed goes in a moment.
    else if (now.state !== "error" && !page.waits() && page.message() !== WAITING) page.say(WAITING, 0);
    if (known && file.saving) settling = setTimeout(() => settle(file), 250);
    return !unsent();
  }

  /** The cloud's text, someone else's, for a text here typed over `base`: what was typed since is laid over it, and sent. */
  function hear(theirs: string, base = sent ?? there) {
    theirs = lineEnds(theirs);
    const text = page.text();
    const next = text === base ? theirs : layDocument(base, text, theirs);
    there = theirs;
    sent = undefined;
    if (next !== text) page.applyText(next, base, theirs);
    copyHere();
    if (unsent() && !page.waits() && reached()) void page.flush(true);
  }

  /** A save of it: the cloud first, as nothing after a wait is carried out once the page goes. True once the cloud has it. */
  async function send(): Promise<boolean> {
    const file = live!;
    took(file);
    // One at a time: what is typed until it is answered goes out over that answer (settle).
    if (reached() && !file.saving && page.text() !== there) {
      const mine = (sent = page.text());
      void file.saveOver(mine).then((theirs) => theirs && hear(theirs.text, theirs.maybe ? over(theirs.text) : there));
    }
    copyHere();
    page.nameFile();
    for (let i = 0; file.saving && i < 20; i++) await new Promise((r) => setTimeout(r, 100));
    return settle(file);
  }

  /**
   * Opens it: the cloud's text, or while that is slow or out of reach this device's copy, until it comes. With no copy it
   * isn't open before: an empty box would pass for the document.
   */
  async function start(file: LiveText) {
    live = file;
    known = false;
    linkWaits();
    file.onChange((theirs) => hear(theirs));
    file.onStatus((s) => {
      if (s.state === "offline" || s.state === "error") page.say(s.state === "error" && unsent() ? `Not saved. ${s.message}` : s.message, 0);
      else if (s.state === "live" && page.message().startsWith("Can't reach")) page.say("Back online");
      // Refused, it never got there.
      if (s.state === "error" && !file.saving) sent = undefined;
      if (s.state === "live" && known && unsent() && !file.saving) void page.flush(true);
    });
    const copy = await loadDoc(page.id()).catch(() => undefined);
    if (copy) {
      page.setText(lineEnds(copy.text));
      there = lineEnds(copy.unsent?.over ?? copy.text);
      sent = copy.unsent?.sent && lineEnds(copy.unsent.sent);
    }
    const came = file.loaded().then((theirs) => {
      known = true;
      if (page.message() === WAITING || page.message() === OPENING) page.say("");
      hear(theirs, over(theirs));
    });
    const slow = new Promise<void>((r) => setTimeout(r, 1500));
    if (page.text().trim() || copy?.unsent) return Promise.race([came, slow]);
    void slow.then(() => !known && !page.message() && page.say(OPENING, 0));
    return came;
  }

  return {
    get live() {
      return live;
    },
    get known() {
      return known;
    },
    get copying() {
      return !!copying;
    },
    waiting,
    unsent,
    reached,
    copyHere,
    scheduleCopy() {
      copying ??= setTimeout(() => {
        copying = undefined;
        copyHere();
      }, deviceSaveMs);
    },
    send,
    start,
  };
}
