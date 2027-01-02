/**
 * What the app's page holds that a newer build's page wouldn't have: the shell asks before it moves the frame to an
 * update (workers/dashboard/src/apps/updates/build-moves.ts) and moves it at a quiet moment. It asks too before the page
 * goes: as its tab sleeps or is closed, at a sign-out (saved-work.ts beside it), and for a new version of Alto (pwa.ts).
 * The answer is how long ago the person last touched the page, and one fixed word for what still waits, never what it is:
 *
 *   typing     a key's composition, or a frame of the app's own has the keyboard (nothing in it is seen from here)
 *   drag       a pointer is down, or something is dragged
 *   text       a field the person was in holds text not known to be saved
 *   call       a fetch or XMLHttpRequest other than GET or HEAD is running, or a streamed answer to one
 *   unsent     the person did something while the file's host was out of reach or didn't take their sign-in, or a socket
 *              hasn't sent all it has
 *   recording  a microphone, camera or screen track is live
 *   picking    the browser's file picker is open
 *   playing    sound or video with sound is playing, in the document or not (new Audio())
 *
 * `owes`: the page keeps text of theirs that no host took yet, though no field may show it any more: the page alone has
 * it, and sends it again. For CALL_MAX_MS after it was last sent; one its host refused for good too, as long. Also while
 * something is `unsent` as above, when `waiting` names another thing first (a field's text, a sound). `dropped`:
 * all of it is text whose field went and that was never seen sent: the person may have thrown it away. `text`: a field
 * shows text not known to be saved, which `waiting` leaves out while something else holds the page (sound, a recording).
 *
 * `placed`: the person has a place in the page that a new page loses: the caret in a field, or an open menu or dialog with
 * the keyboard. What they type next goes there, however long they think first. `idle` counts from when it came there, if
 * that is later; inject.ts takes that back for a caret it put there for the app (putCaret). `untouched`: the app put it
 * there itself, and nobody has touched the page since it opened.
 *
 * `loading` (blank.ts, not the shell): the page waits for something from the network (`awaited`).
 *
 * Where it can't tell, it says something waits: the person has the notice's Update. Kept free of imports and of
 * anything outside it: it is stringified into the page (inject.ts), before the app's own scripts.
 */
export function watchUse(painted: () => boolean): () => { idle: number; waiting?: string; owes: boolean; dropped?: true; text?: true; placed?: true; untouched?: true; loading: boolean } {
  /** A call or a press not seen to end counts as going on this long at most. */
  const CALL_MAX_MS = 10 * 60_000;
  /** An answer that started and has no record of its end after this long counts as over: not every load gets one. */
  const RECORD_MAX_MS = 30_000;
  /** What the person did this soon before the host went out of reach may not have got there either. */
  const BEFORE_LOST_MS = 10_000;
  /** Shorter text than this counts as saved only as a whole JSON value: a body may be the same few letters by chance. */
  const CARRIED_MIN = 4;
  /** The most commands a socket sent that wait for their answer. */
  const MAX_COMMANDS = 1000;
  /** How many commands their host didn't take are remembered. */
  const MAX_REFUSED = 20;
  /** How long the page has to show what its host just said on a socket. */
  const SHOWN_MS = 100;
  /** An editor may still be reading what was pasted or dropped this long after. */
  const PASTED_MS = 2000;
  /** No longer call body than this is searched for the text. */
  const CARRIED_MAX = 4 * 1024 * 1024;

  // What the person does.
  let touched = -Infinity;
  /** The last act that can change something: a key, or a press let go. */
  let acted = -Infinity;
  let down = false;
  let dragging = false;
  let composing = false;
  const on = (types: string[], fn: (e: Event) => void) => {
    for (const type of types) window.addEventListener(type, (e) => e.isTrusted && fn(e), { capture: true, passive: true });
  };
  const touch = () => void (touched = performance.now());
  const act = () => void (acted = touched = performance.now());
  /** Not in a sheet of the SDK's (Sign in to continue): no press there changes anything of the app's. */
  const inSheet = (e: Event) => e.target instanceof Element && e.target.hasAttribute("data-alto-sheet");
  on(["wheel", "touchmove", "dragover"], touch);
  on(["keydown", "input", "paste", "drop"], (e) => (inSheet(e) ? touch() : act()));
  on(["pointerdown"], (e) => (inSheet(e) ? touch() : act(), (down = true)));
  on(["pointerup", "pointercancel"], (e) => (inSheet(e) ? touch() : act(), (down = false)));
  // A press let go outside the frame, or a drag of something that left the page meanwhile: that ends with no dragend here.
  on(["pointermove"], (e) => (e as PointerEvent).buttons === 0 && (down = dragging = false));
  on(["dragstart"], () => (dragging = true));
  on(["dragend"], () => (act(), (dragging = down = false)));
  on(["compositionstart"], () => (composing = true));
  on(["compositionend"], () => (act(), (composing = false)));

  // The fields the person was in. One rule: a field waits while it holds text not known to be saved, whoever put it there
  // (typing, an editor's own paste or shortcut, an app that puts a refused message back). Known to be saved: what it held
  // as they came to it; any text that got to a host or this device's storage whole; and what a saved text became as a
  // host spoke while they wrote nothing in it (someone else's edit). The one exception: a field they left with its text saved,
  // that the page has since used for something else (another layer's number). Where none of that is sure, it waits.
  type Kept = { saved: string; /** Until when the person may last have written in it. While they haven't, what the page puts there is as it loaded it. */ wrote?: number; /** When it was last empty: the same words sent before then aren't these. */ since: number; /** What it held as they left it; none while they are in it. */ left?: string };
  const fields = new Map<HTMLElement, Kept>();
  const fieldOf = (e: Event): HTMLElement | undefined => {
    const el = e.composedPath()[0];
    if (el instanceof HTMLTextAreaElement) return el;
    if (el instanceof HTMLInputElement) return /^(text|email|url|tel|number|password)$/.test(el.type) && el.getAttribute("role") !== "searchbox" ? el : undefined;
    let host = el instanceof HTMLElement ? el : el instanceof Text ? el.parentElement : null;
    if (!host?.isContentEditable) return undefined;
    while (host.parentElement?.isContentEditable) host = host.parentElement;
    return host;
  };
  const textOf = (el: HTMLElement) => (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? el.value : (el.textContent ?? ""));
  /** Whether it holds no text, by the first it finds. */
  const isEmpty = (el: HTMLElement) => {
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) return !el.value;
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_CDATA_SECTION);
    while (texts.nextNode()) if ((texts.currentNode as Text).data) return false;
    return true;
  };
  const isNumber = (text: string) => /^[+-]?\d+(\.\d+)?$/.test(text);
  const waits = (now: string, { saved, left }: Kept) => {
    if (!now.trim() || now === saved) return false;
    return !left || left !== saved || (!(isNumber(now) && isNumber(left)) && (now.includes(left) || left.includes(now)));
  };
  /**
   * Text not known to be saved whose field went, when that field was last empty (`since`) and when it went (`went`): an
   * app that shows it again in a new field (a draft per channel) hasn't saved it since.
   */
  const gone = new Map<string, { since: number; went: number }>();
  /** What commands their host didn't take held: an app may put it back in a field nobody wrote in since. */
  let refused: { body: string; at: number }[] = [];
  /** What a host or this device took since the first of those: text of one that was tried again and saved. */
  let taken: { whole: string; at: number }[] = [];
  /** Since when text a page shows is known not to be saved, if it is. */
  const unsaved = (text: string) => (text.trim() ? (gone.get(text)?.since ?? (text.length >= CARRIED_MIN && !isNumber(text) && refused.some((r) => holds(r.body, text) && !taken.some((t) => t.at >= r.at && holds(t.whole, text))) ? performance.now() : undefined)) : undefined);
  /** Brings what is known of the fields up to now. It runs twice for every key, so it reads no text but where it must: a document's is long. */
  const catchUp = () => {
    if (gone.size || refused.length)
      for (const el of document.querySelectorAll<HTMLElement>("textarea, input, [contenteditable]")) {
        const at = fields.get(el)?.wrote ? undefined : unsaved(textOf(el));
        if (at !== undefined) fields.set(el, { saved: "", since: at, wrote: at });
      }
    for (const [el, kept] of fields) {
      if (kept.wrote) continue;
      kept.saved = textOf(el);
      if (kept.left !== undefined) kept.left = kept.saved;
    }
    for (const [el, kept] of fields) {
      const editable = el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement || el.isContentEditable;
      if (el.isConnected && editable) continue;
      const now = textOf(el);
      fields.delete(el);
      if (waits(now, kept)) gone.set(now, { since: kept.since, went: performance.now() });
    }
  };
  /** The fields whose text would be lost now. */
  const drafts = () => {
    catchUp();
    const out: { el: HTMLElement; kept: Kept; now: string }[] = [];
    for (const [el, kept] of fields) {
      const now = textOf(el);
      if (waits(now, kept)) out.push({ el, kept, now });
    }
    return out;
  };
  /** Whether a key may write: one that only moves the caret doesn't. */
  const writes = (e: Event) => !/^(Arrow|Home|End|Page|Shift|Control|Alt|Meta|Tab|Escape|CapsLock)/.test((e as KeyboardEvent).key);
  /** The text before the last Enter in rich text, and where. */
  let key: { text: string; at: number; el?: HTMLElement } = { text: "", at: -Infinity };
  on(["focusin"], (e) => {
    const el = fieldOf(e);
    if (!el) return;
    catchUp();
    const now = textOf(el);
    const kept = fields.get(el);
    // Enter may split a block: the rest of its text is in this one now, and isn't saved as such.
    if (key.el && key.el !== el && el.isContentEditable && performance.now() - key.at < 200 && now && key.text.endsWith(now)) fields.set(el, { saved: "", since: key.at, wrote: key.at });
    else if (kept && waits(now, kept)) kept.left = undefined;
    // One written in before stays so: what was sent from it may be put back.
    else fields.set(el, { saved: now, since: performance.now(), wrote: kept?.wrote });
  });
  on(["focusout"], (e) => {
    const el = fieldOf(e);
    const kept = el && fields.get(el);
    if (kept) kept.left = textOf(el);
  });
  // Before a change: a field that is empty has nothing saved, though the same words were sent from it before.
  on(["keydown", "beforeinput", "paste", "cut", "drop"], (e) => {
    const el = fieldOf(e);
    if (!el) return;
    if (e.type === "keydown") key = { text: "", at: performance.now(), ...((e as KeyboardEvent).key === "Enter" && el.isContentEditable && { text: textOf(el), el }) };
    catchUp();
    if (!fields.has(el) || isEmpty(el)) fields.set(el, { saved: textOf(el), since: performance.now(), wrote: fields.get(el)?.wrote });
    // An arrow steps a number.
    const steps = el instanceof HTMLInputElement && /^Arrow(Up|Down)$/.test((e as KeyboardEvent).key ?? "");
    if (e.type !== "keydown" || steps || writes(e)) fields.get(el)!.wrote = performance.now() + (e.type === "paste" || e.type === "drop" ? PASTED_MS : 0);
  });
  /** The field that has the caret, or had it last: a button's press may write there. */
  let caret: HTMLElement | undefined;
  on(["focusin"], (e) => void (caret = fieldOf(e) ?? caret));
  on(["click"], (e) => {
    const kept = caret && fields.get(caret);
    if (!kept || !(e.target instanceof Element) || !e.target.closest("button, [role]") || caret!.contains(e.target)) return;
    catchUp();
    kept.wrote = performance.now();
  });
  on(["input"], (e) => {
    const el = fieldOf(e);
    // Nothing said it was coming: all of it may be new.
    if (!el) return;
    if (!fields.has(el)) fields.set(el, { saved: "", since: performance.now() });
    const kept = fields.get(el)!;
    kept.wrote = Math.max(kept.wrote ?? 0, performance.now());
  });
  /** Whether a body has the number `text` shows, as the field rounds it, or as a share of 1 where it shows percent. */
  const numberIn = (whole: string, text: string) => {
    const digits = text.split(".")[1]?.length ?? 0;
    const shown = Number(text).toFixed(digits);
    return (whole.match(/(?<![\w.])-?\d+(\.\d+)?(?![\w.])/g) ?? []).some((n) => Number(n).toFixed(digits) === shown || (Number(n) * 100).toFixed(digits) === shown);
  };
  /** Whether `whole`, a call's body, holds `text` whole, as JSON writes it (once, or as JSON in JSON). */
  const holds = (whole: string, text: string) => {
    if (text.length > whole.length) return false;
    if (whole === text) return text.length >= CARRIED_MIN;
    const json = JSON.stringify(text);
    if (isNumber(text) && numberIn(whole, text)) return true;
    return [json, JSON.stringify(json).slice(1, -1)].some((value) => {
      // A value, not a key of the same letters.
      for (let at = whole.indexOf(value); at >= 0; at = whole.indexOf(value, at + 1)) if (!/^\s*:/.test(whole.slice(at + value.length, at + value.length + 8))) return true;
      return false;
    });
  };
  /** A body a host or this device's storage took, sent at `at`: the text it holds is saved. */
  const settle = (whole: string, at: number) => {
    if (refused.length) taken = [...taken.slice(1 - MAX_REFUSED), { whole, at }];
    for (const { el, kept, now } of drafts()) {
      if (at < kept.since) continue;
      const input = el instanceof HTMLInputElement;
      const has = (text: string) => (input || !isNumber(text) ? holds(whole, text) : whole.includes(JSON.stringify(text)));
      if (has(now)) kept.saved = now;
      else if (kept.left && has(kept.left)) kept.saved = kept.left;
    }
    for (const [text, { since }] of gone) if (at >= since && holds(whole, text)) gone.delete(text);
  };
  /** A call's body, on its way: what to call once it got there; undefined when it can hold none of the person's text. */
  const carries = (body: unknown): (() => void) | undefined => {
    if (!fields.size && !gone.size) return undefined;
    const at = performance.now();
    // Reading one takes a moment: that is done once it got there.
    if (body instanceof Blob) return body.size <= CARRIED_MAX ? () => void body.text().then((sent) => settle(sent, at), () => {}) : undefined;
    let whole: string | undefined;
    if (typeof body === "string" && body.length <= CARRIED_MAX) whole = body;
    else if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) whole = body.byteLength <= CARRIED_MAX ? new TextDecoder().decode(body as BufferSource) : undefined;
    // A form's values, as JSON. One sent as text has a "=" and no space or quote. So may an address they wrote: the whole
    // stays beside the values. jQuery's serialize() ends a line with \r\n, a field with \n.
    if (body instanceof FormData || body instanceof URLSearchParams || (whole?.includes("=") && !/[\s"]/.test(whole)))
      whole = JSON.stringify([whole, ...new URLSearchParams(whole ?? (body as URLSearchParams)).values()].map((value) => value?.replace(/\r\n/g, "\n")));
    if (!whole || whole.length > CARRIED_MAX) return undefined;
    const sent = whole;
    return () => settle(sent, at);
  };
  /**
   * The commands that hold text the person wrote and that no host took yet, and when each was last sent: no field may
   * show it any more, and the page alone keeps it and sends it again. `beside`, of one that only may hold their text
   * (mayBeTheirs): the texts not known to be saved then. Once none of them is, it is owed no longer.
   */
  const owed = new Map<string, { at: number; beside?: string[] }>();
  const unsavedNow = () => new Set([...gone.keys(), ...drafts().map((d) => d.now)]);
  const theirs = (body: string) => [...gone.keys(), ...[...fields.keys()].map(textOf)].some((text) => text.trim() && holds(body, text));
  /**
   * Whether a command may hold text of theirs that isn't recognised in it: an app may send it trimmed, cut in parts or
   * with other line ends. While any text isn't known to be saved, every command with words in it may.
   */
  const mayBeTheirs = (body: string) => owed.size < MAX_COMMANDS && (gone.size > 0 || drafts().length > 0) && /:\s*"[^"]|[[,]\s*"[^"]+"\s*[\],]/.test(body);
  /** Whether the page keeps text of theirs that no host has, in the last CALL_MAX_MS: in a command, or gone with its field. */
  const owes = (now: number) => {
    const left = owed.size ? unsavedNow() : undefined;
    for (const [body, { at, beside }] of owed) if (now - at >= CALL_MAX_MS || (beside && !beside.some((text) => left!.has(text)))) owed.delete(body);
    return owed.size > 0 || [...gone.values()].some(({ went }) => now - went < CALL_MAX_MS);
  };
  let hearing = false;
  /** The host spoke again meanwhile: the page has SHOWN_MS from then. */
  let again = false;
  /** A host spoke: a saved text that changes now, with the person writing nothing in it, is as the host has it. */
  const heard = () => {
    if (hearing) return void (again = true);
    if (!fields.size) return;
    const at = performance.now();
    const before = [...fields].flatMap(([el, kept]) => (kept.saved.trim() && textOf(el) === kept.saved ? [{ el, kept, text: kept.saved }] : []));
    if (!before.length) return;
    hearing = true;
    const look = () => {
      if (again) {
        again = false;
        return void setTimeout(look, SHOWN_MS);
      }
      hearing = false;
      for (const { el, kept, text } of before) {
        if (kept.saved !== text || (kept.wrote ?? 0) > at) continue;
        kept.saved = textOf(el);
        if (kept.left !== undefined) kept.left = kept.saved;
      }
    };
    setTimeout(look, SHOWN_MS);
  };

  /**
   * The Statewire commands (@alto-os/sdk/statewire) one client sent. The host answers each by its number, and only a
   * result saved its text: one rejected, failed, crashed, or answered by nobody saved nothing.
   */
  const commandsOf = () => {
    const waiting = new Map<string, { arrived?: () => void; body: string }>();
    const read = (data: unknown): { protocol?: unknown; seq?: unknown; type?: unknown; params?: unknown }[] | undefined => {
      if (typeof data !== "string" || !data.includes('"cmd":')) return undefined;
      try {
        const { cmd } = JSON.parse(data) as { cmd?: unknown };
        return Array.isArray(cmd) ? cmd : undefined;
      } catch {
        return undefined;
      }
    };
    const numberOf = (c: { protocol?: unknown; seq?: unknown }) => `${String(c.protocol)} ${String(c.seq)}`;
    return {
      waits: () => waiting.size > 0,
      clear: () => waiting.clear(),
      /** A frame on its way; false when it holds no commands. */
      sent(data: unknown): boolean {
        const its = read(data);
        if (!its) return false;
        for (const c of its) {
          const body = JSON.stringify(c.params) ?? "";
          const arrived = carries(body);
          // Sent again, it is still owed, though no field is left to hold its text: its answer counts all the same.
          const had = owed.get(body);
          const sure = had ? !had.beside : !!arrived && theirs(body);
          const due = sure || !!had || (!!arrived && mayBeTheirs(body));
          if (arrived || due) waiting.set(numberOf(c), { arrived, body });
          if (due) owed.set(body, { at: performance.now(), ...(!sure && { beside: [...unsavedNow()] }) });
        }
        // The oldest of those nobody answers go (a cursor's, many a second).
        for (const oldest of waiting.keys()) {
          if (waiting.size <= MAX_COMMANDS) break;
          waiting.delete(oldest);
        }
        return true;
      },
      answered(data: unknown) {
        for (const c of (waiting.size && read(data)) || []) {
          const its = waiting.get(numberOf(c));
          if (!its || c.type === undefined || c.type === "applied") continue;
          waiting.delete(numberOf(c));
          if (c.type === "result") {
            owed.delete(its.body);
            its.arrived?.();
          } else {
            refused = [...refused.slice(1 - MAX_REFUSED), { body: its.body, at: performance.now() }];
            // It only may have held what is still all in its fields, which hold the page themselves.
            const beside = owed.get(its.body)?.beside;
            const shown = beside && new Set(drafts().map((d) => d.now));
            if (beside?.every((text) => shown!.has(text))) owed.delete(its.body);
          }
        }
      },
    };
  };
  // Over HTTP a client's commands go in its attach (/sw/stream) and its frames (/sw/frames), and the answers come on the
  // stream: frames name its lease, the attach its client id.
  const clients = new Map<string, ReturnType<typeof commandsOf>>();
  const leases = new Map<string, ReturnType<typeof commandsOf>>();
  /** A frame too large for one request goes in parts (@alto-os/sdk's inParts): those before its last, for each page's latest try. */
  const parts = new Map<string, { attempt: string | null; bodies: BufferSource[] }>();
  /** The stream as it is, each chunk handed on at once; its lines are read only while a command waits for its answer. */
  const readAnswers = (res: Response, commands: ReturnType<typeof commandsOf>): Response => {
    let decoder = new TextDecoder();
    /** The line so far; undefined in the middle of one whose start wasn't read. */
    let line: string | undefined = "";
    const read = (chunk: Uint8Array) => {
      heard();
      if (!commands.waits()) {
        decoder = new TextDecoder();
        line = chunk[chunk.length - 1] === 10 ? "" : undefined;
        return;
      }
      const lines = decoder.decode(chunk, { stream: true }).split("\n");
      lines[0] = line === undefined ? "" : line + lines[0];
      const whole = lines.length > 1;
      const rest = lines.pop()!;
      for (const l of lines) if (l.startsWith("data:")) commands.answered(l.slice(5));
      line = (line === undefined && !whole) || rest.length > CARRIED_MAX ? undefined : rest;
    };
    const body = res.body!.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, out) {
          try {
            read(chunk);
          } catch {
            // The stream goes on: its text waits.
          }
          out.enqueue(chunk);
        },
      }),
    );
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  };

  // Calls. The answers themselves are untouched, but for Statewire's stream (readAnswers): the browser's own record of a
  // load says when a streamed one ended. An XMLHttpRequest says that itself.
  type Load = { url: string; at: number; over?: true; signal?: AbortSignal | null; aborted?: () => void };
  const calls = new Set<Load>();
  /**
   * What the page waits for, of every kind that can bring it something (`loading`):
   *   fetch           until the browser's record of the load says that its answer ended, it is aborted, or RECORD_MAX_MS
   *                   after the answer started; until it starts where no record comes: a streamed one, data: and blob:
   *   XMLHttpRequest  from send to its end
   *   WebSocket, EventSource  until the first message, or closed
   * Only until the page has painted: nobody asks after that, and a page that runs for hours keeps nothing here.
   */
  const awaited = new Set<object>();
  /**
   * Every fetch of the last CALL_MAX_MS whose record hasn't come, oldest first, over or not: a record comes after an abort
   * too (not in WebKit), and after a short answer. Without its own load here, it would end another one to the same URL.
   */
  const unrecorded = new Set<Load>();
  /** The record of a load that was aborted or failed comes at once, or never (WebKit). */
  const STOPPED_RECORD_MS = 2000;
  /** Loads that started this close together can't be told apart by a record's start. */
  const SAME_MS = 2;
  let recorded = false;
  /** Whose record it is: the load that started last before it, by the browser's clock of whole milliseconds. */
  const loadOf = (entry: PerformanceEntry): Load | undefined => {
    const fit = [...unrecorded].filter((l) => l.url === entry.name && l.at <= entry.startTime + 1);
    const last = fit.at(-1);
    return last && (fit.find((l) => l.over && last.at - l.at < SAME_MS) ?? last);
  };
  /** A load is over, wherever it is kept: its record came, it failed, or the page aborted it. */
  const ended = (load: Load) => {
    load.over = true;
    awaited.delete(load);
    calls.delete(load);
    if (load.aborted) load.signal?.removeEventListener("abort", load.aborted);
  };
  /** Aborted or failed: its record still finds it for a moment. */
  const stopped = (load: Load) => {
    ended(load);
    setTimeout(() => unrecorded.delete(load), STOPPED_RECORD_MS);
  };
  const waitFor = (what: object) => {
    if (!painted()) return void awaited.add(what);
    awaited.clear();
  };
  /** When the file's host was first out of reach, or first refused the sign-in, until an answer or a socket from it. */
  let lost: number | undefined;
  /** Whether the person did something that may not have got there. */
  const cutOff = () => lost !== undefined && acted > lost - BEFORE_LOST_MS;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const load = loadOf(entry);
        if (!load) continue;
        // WebKit makes one request of an XMLHttpRequest and a fetch to the same URL, and records it as the first's: what
        // the fetch waited for may be here. A record of another kind says nothing more, and never ends a call.
        if ((entry as PerformanceResourceTiming).initiatorType !== "fetch") {
          awaited.delete(load);
          continue;
        }
        unrecorded.delete(load);
        ended(load);
      }
    }).observe({ type: "resource" });
    recorded = true;
  } catch {
    // Without it a streamed answer counts for CALL_MAX_MS.
  }
  window.fetch = new Proxy(window.fetch, {
    apply(target, self, args: Parameters<typeof fetch>) {
      const load: Load = { url: "", at: performance.now() };
      const answer = Reflect.apply(target, self, args) as Promise<Response>;
      waitFor(load);
      answer.then(
        (res) => {
          const type = res.headers.get("content-type") ?? "";
          if (awaited.has(load) && recorded && /^https?:/.test(load.url) && res.body && !/event-stream|ndjson/i.test(type)) {
            setTimeout(() => awaited.delete(load), RECORD_MAX_MS);
          } else awaited.delete(load);
          if (!res.body || !/event-stream|ndjson|text\/plain|octet-stream/i.test(type)) calls.delete(load);
          // WebKit keeps no record of an aborted load. The page gets nothing more of it, and can't send it again: what it
          // carried is saved or not as its answer said (carries), and moving the page changes nothing at its host.
          if (load.signal?.aborted) return stopped(load);
          if (!awaited.has(load) && !calls.has(load)) return ended(load);
          load.aborted = () => stopped(load);
          load.signal?.addEventListener("abort", load.aborted);
        },
        () => stopped(load),
      );
      try {
        const [input, init] = args;
        const req = input instanceof Request ? input : undefined;
        const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
        const url = new URL(req ? req.url : String(input), document.baseURI);
        url.hash = "";
        load.url = url.href;
        for (const old of unrecorded) {
          if (load.at - old.at < CALL_MAX_MS) break;
          unrecorded.delete(old);
        }
        if (recorded && /^https?:/.test(load.url)) unrecorded.add(load);
        load.signal = init?.signal === undefined ? req?.signal : init.signal;
        // A call to a file's host has the app's token (@alto-os/sdk's directFetch).
        const headers = new Headers(init?.headers ?? req?.headers);
        const toHost = headers.has("authorization");
        // Statewire's stream stays open for as long as the page does.
        const stream = url.pathname.endsWith("/sw/stream");
        const counts = method !== "GET" && method !== "HEAD" && !stream;
        // Its frames are carried by their commands' answers, never by the call's own.
        const frames = url.pathname.endsWith("/sw/frames");
        const part = url.pathname.endsWith("/sw/part");
        const arrived = counts && !frames && !part ? carries(init?.body) : undefined;
        const id = headers.get("Statewire-Client-Id") ?? "";
        const commands = stream ? (clients.get(id) ?? commandsOf()) : frames ? leases.get(headers.get("Statewire-Lease") ?? "") : undefined;
        const body = init?.body;
        const page = url.searchParams.get("page") ?? "";
        const attempt = url.searchParams.get("try");
        const its = parts.get(page);
        const before = its?.attempt === attempt ? its.bodies : [];
        if (part && (body instanceof ArrayBuffer || ArrayBuffer.isView(body))) {
          before[Number(url.searchParams.get("n"))] = body as BufferSource;
          parts.set(page, { attempt, bodies: before });
        } else if (commands) {
          parts.delete(page);
          const decoder = new TextDecoder();
          const start = before.map((bytes) => decoder.decode(bytes, { stream: true })).join("");
          commands.sent(body instanceof ArrayBuffer || ArrayBuffer.isView(body) ? start + decoder.decode(body as BufferSource) : body);
        }
        if (counts) calls.add(load);
        answer.then(
          (res) => {
            if (toHost) lost = res.status === 401 ? (lost ?? performance.now()) : undefined;
            if (res.ok) arrived?.();
          },
          (error: unknown) => {
            if (toHost && (error as { name?: unknown } | null)?.name === "TypeError") lost ??= performance.now();
          },
        );
        if (stream && commands) {
          clients.set(id, commands);
          return answer.then((res) => {
            if (!res.ok || !res.body) return res;
            const lease = res.headers.get("Statewire-Lease");
            for (const [old, its] of leases) if (its === commands) leases.delete(old);
            if (lease) leases.set(lease, commands);
            return readAnswers(res, commands);
          });
        }
      } catch {
        // Arguments fetch itself refuses.
      }
      return answer;
    },
  });
  const firstWord = (from: WebSocket | EventSource) => {
    waitFor(from);
    for (const type of ["message", "close"]) from.addEventListener(type, () => awaited.delete(from), { once: true });
  };
  window.EventSource = new Proxy(window.EventSource, {
    construct(target, args, self) {
      const source = Reflect.construct(target, args, self) as EventSource;
      firstWord(source);
      return source;
    },
  });
  /**
   * What an XMLHttpRequest was last opened for. If that changes something: `load` from send() to its end, and `arrived`
   * (carries) until it is answered.
   */
  type Asked = { method: string; load?: Load; arrived?: () => void };
  const asked = new WeakMap<XMLHttpRequest, Asked>();
  const over = (its: Asked) => {
    if (its.load) ended(its.load);
    its.load = its.arrived = undefined;
  };
  /** By its state, whatever the event: a listener of the app's may have aborted it by now (0), or used it again. */
  const howFar = ({ currentTarget }: Event) => {
    const xhr = currentTarget as XMLHttpRequest;
    const its = asked.get(xhr)!;
    if (xhr.status >= 200 && xhr.status < 300) {
      its.arrived?.();
      its.arrived = undefined;
    }
    if (xhr.readyState === 4 || xhr.readyState === 0) over(its);
  };
  XMLHttpRequest.prototype.open = new Proxy(XMLHttpRequest.prototype.open, {
    apply(target, xhr: XMLHttpRequest, args: Parameters<XMLHttpRequest["open"]>) {
      const before = asked.get(xhr);
      // First: a listener of the event this brings may send.
      asked.set(xhr, { method: args[0] });
      try {
        Reflect.apply(target, xhr, args);
      } catch (error) {
        if (before) asked.set(xhr, before);
        throw error;
      }
      // One that still ran is over, and no event says so.
      if (before) over(before);
    },
  });
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...args: Parameters<typeof send>) {
    waitFor(this);
    if (awaited.has(this)) this.addEventListener("loadend", () => awaited.delete(this), { once: true });
    const its = asked.get(this);
    // The browser refuses a second while one runs, and that one goes on.
    const starts = its && !its.load && !/^(get|head)$/i.test(its.method);
    if (starts) {
      // The second for an app that keeps the first from others.
      for (const type of ["readystatechange", "loadend"]) listen.call(this, type, howFar);
      its.arrived = carries(args[0]);
      calls.add((its.load = { url: "", at: performance.now() }));
    }
    try {
      send.apply(this, args);
    } catch (error) {
      awaited.delete(this);
      if (starts) over(its);
      throw error;
    }
  };
  /** An EventSource says nothing as it closes. */
  const loading = () => [...awaited].some((a) => !(a instanceof EventSource && a.readyState === 2));
  const sockets = new Set<WebSocket>();
  window.WebSocket = new Proxy(window.WebSocket, {
    construct(target, args, self) {
      const ws = Reflect.construct(target, args, self) as WebSocket;
      sockets.add(ws);
      firstWord(ws);
      ws.addEventListener("open", () => void (lost = undefined));
      ws.addEventListener("close", () => sockets.delete(ws));
      // The file's (Statewire's), after it had answered: its host may have ended it with the sign-in, and nothing is asked over HTTP then.
      let spoke = false;
      ws.addEventListener("close", () => {
        if (spoke && ws.protocol.startsWith("statewire.") && ![...sockets].some((s) => s.readyState === 1 && s.protocol === ws.protocol)) lost ??= performance.now();
      });
      // What a socket sent got there once the host says anything after it: one whose network went still takes data.
      let sent: (() => void)[] = [];
      const commands = commandsOf();
      ws.addEventListener("message", ({ data }) => {
        spoke = true;
        const got = sent;
        sent = [];
        for (const arrived of got) arrived();
        commands.answered(data);
        heard();
      });
      ws.addEventListener("close", () => {
        sent = [];
        commands.clear();
      });
      const send = ws.send;
      ws.send = function (data) {
        send.call(ws, data);
        if (ws.readyState !== 1 || commands.sent(data)) return;
        const arrived = carries(data);
        if (arrived) sent.push(arrived);
      };
      return ws;
    },
  });

  // What the page stores on this device: a document kept in this browser.
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    setItem.call(this, key, value);
    carries(String(value))?.();
  };
  for (const name of ["put", "add"] as const) {
    const store = IDBObjectStore.prototype[name];
    IDBObjectStore.prototype[name] = function (this: IDBObjectStore, ...args: Parameters<typeof store>) {
      const request = store.apply(this, args);
      if (fields.size || gone.size) {
        const [value] = args as [unknown];
        const kept = (value && typeof value === "object" ? Object.values(value) : [value]).flatMap((v) => (typeof v === "string" ? [carries(JSON.stringify(v))] : []));
        if (kept.some(Boolean)) this.transaction.addEventListener("complete", () => kept.forEach((done) => done?.()));
      }
      return request;
    };
  }

  // Recording.
  const tracks = new Set<MediaStreamTrack>();
  const media = navigator.mediaDevices as MediaDevices | undefined;
  for (const name of ["getUserMedia", "getDisplayMedia"] as const) {
    const ask = media?.[name];
    if (!ask) continue;
    media[name] = async (...args: Parameters<typeof ask>) => {
      const stream = await ask.apply(media, args);
      for (const track of stream.getTracks()) tracks.add(track);
      return stream;
    };
  }

  // Sound. What plays in the document is found there (waiting). What script starts may be outside it (new Audio()) or in a
  // shadow root: it is kept here, only for as long as it plays, as a game may make one for each effect.
  const started = new Set<HTMLMediaElement>();
  /** Plays, or waits for more to play. One without a source, whose file failed or (in Chrome) whose stream is over isn't `paused` either. */
  const plays = (m: HTMLMediaElement) => !m.paused && !m.ended && !m.error && (m.networkState === 1 || m.networkState === 2) && (m.srcObject as MediaStream | null)?.active !== false;
  const changed = ({ currentTarget }: Event) => {
    started.add(currentTarget as HTMLMediaElement);
    for (const m of started) if (!plays(m)) started.delete(m);
  };
  // The browser's own: an app's subclass may have another.
  const listen = EventTarget.prototype.addEventListener;
  const follow = (m: unknown) => {
    if (m instanceof HTMLMediaElement) for (const type of ["play", "playing", "pause", "ended", "emptied", "error"]) listen.call(m, type, changed, true);
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    follow(this);
    return play.apply(this, args);
  };
  const autoplay = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "autoplay")!;
  Object.defineProperty(HTMLMediaElement.prototype, "autoplay", {
    ...autoplay,
    set(on: boolean) {
      follow(this);
      autoplay.set!.call(this, on);
    },
  });

  // The browser's file picker, which takes the keyboard from the page: from the press that opens it to its answer.
  let picking = -Infinity;
  const picks = (input: HTMLInputElement) => {
    if (input.type !== "file" || input.disabled) return;
    picking = performance.now();
    for (const type of ["change", "cancel"]) input.addEventListener(type, () => (touch(), (picking = -Infinity)), { once: true });
  };
  for (const name of ["click", "showPicker"] as const) {
    const open = HTMLInputElement.prototype[name];
    if (!open) continue;
    HTMLInputElement.prototype[name] = function () {
      open.call(this);
      picks(this);
    };
  }
  // None opened, as the app said no to the press: the next key or press in the page says so.
  on(["pointerdown", "keydown"], () => (picking = -Infinity));
  on(["click"], (e) => {
    const at = e.composedPath()[0];
    const input = at instanceof HTMLInputElement ? at : at instanceof Element ? at.closest("label")?.control : undefined;
    if (input instanceof HTMLInputElement) picks(input);
  });

  /** A socket hasn't sent all it has, or was cut off with a change of theirs. */
  const unsent = () => cutOff() || [...sockets].some((ws) => ws.readyState === 1 && ws.bufferedAmount > 0);
  const waiting = (now: number): string | undefined => {
    if (composing) return "typing";
    if (now - picking < CALL_MAX_MS) return "picking";
    // A press may end where the page doesn't see it: over a tab that came in front meanwhile, in the browser's own menu.
    if ((down || dragging) && now - touched < CALL_MAX_MS) return "drag";
    if (document.hasFocus() && document.activeElement instanceof HTMLIFrameElement) return "typing";
    for (const track of tracks) {
      if (track.readyState === "live") return "recording";
      tracks.delete(track);
    }
    for (const call of calls) {
      if (now - call.at < CALL_MAX_MS) return "call";
      ended(call);
    }
    for (const m of [...started, ...document.querySelectorAll<HTMLMediaElement>("audio, video")]) if (plays(m) && !m.muted && m.volume > 0) return "playing";
    // Last, what the app itself may know better (alto.onRestart): none of the above hides behind it.
    if (drafts().length) return "text";
    return unsent() ? "unsent" : undefined;
  };
  const placed = () => {
    if (!document.hasFocus()) return false;
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    if (at instanceof HTMLInputElement) return !/^(button|checkbox|color|file|image|radio|range|reset|submit)$/.test(at.type);
    if (at instanceof HTMLTextAreaElement || (at instanceof HTMLElement && at.isContentEditable)) return true;
    return !!at?.closest("[role=menu], [role=listbox], [role=dialog], [role=alertdialog], dialog, [aria-haspopup][aria-expanded=true]");
  };
  /** Since when: an app may put the caret there itself as it opens, and the person thinks about the first word. */
  let placedAt = -Infinity;
  on(["focusin", "focus"], () => void (placedAt = performance.now()));
  return () => {
    const now = performance.now();
    // First: it finds the fields that went, whose text owes() counts.
    const why = waiting(now);
    const held = owes(now);
    const left = unsent();
    const place = placed();
    // One that came without a word of it counts from now.
    if (place && placedAt === -Infinity) placedAt = now;
    return { idle: now - (place ? Math.max(touched, placedAt) : touched), waiting: why, owes: held || left, ...(held && !owed.size && !left && { dropped: true as const }), ...(drafts().length > 0 && { text: true as const }), ...(place && { placed: true as const, ...(touched === -Infinity && { untouched: true as const }) }), loading: loading() };
  };
}
