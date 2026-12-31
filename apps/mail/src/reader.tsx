import type { LiveWorker } from "@alto-os/sdk";
import { Button } from "alto-ui";
import { ago } from "alto-ui/ago";
import { shortDay } from "alto-ui/by-day";
import { Boundary } from "alto-ui/boundary";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { useMinute } from "alto-ui/use-minute";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { callDirect } from "../../shared/direct";
import type { InnerMessage, Kept, Late, MailBody, MailMessage, MailPart } from "../backend/src/index";
import { keptGet, keptPut } from "./kept";
import { safeMailHtml } from "./safe-html";

export const shortDate = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : shortDay(d.getTime());
};
const fullDate = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
/** "Ann Lee <ann@x.com>" → "Ann Lee". */
export const nameOf = (from: string) => from.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || from;

// ---- A message's body

/** An email as the text that came with it. */
const Words = ({ parts }: { parts: OwnWords[] }) => <pre className="whitespace-pre-wrap font-sans text-body">{parts.flatMap((p) => p.text ?? []).join("\n") || "(No text)"}</pre>;

/** Words of the message's own sender. */
type OwnWords = Exclude<MailPart, { message: InnerMessage }>;

const STYLE = ":host{display:block;color:#111;background:#fff;font:14px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}.mail-body{padding:0 16px;overflow-x:auto}.mail-first{padding-top:16px}.mail-last{padding-bottom:16px}img{max-width:100%;height:auto}table{max-width:100%}:where([data-whole]){overflow-wrap:break-word;word-break:keep-all}:where([data-whole] table:not([data-whole])){overflow-wrap:anywhere;word-break:normal}";

/** One part of an email in a shadow root: its styles stay inside, and nothing in it can load or run. As words where its HTML shows nothing, or is too much to draw. */
function drawn({ html, text }: OwnWords) {
  const read = html === undefined ? undefined : safeMailHtml(html);
  const tooMuch = !!read && "tooMuch" in read;
  const safe = tooMuch ? undefined : read;
  const words = text || (tooMuch ? read.words : "");
  const body = document.createElement("div");
  body.className = "mail-body";
  if (safe) body.append(safe.body);
  else {
    const plain = document.createElement("div");
    plain.style.whiteSpace = "pre-wrap";
    plain.textContent = words;
    body.append(plain);
  }
  // contain keeps what the part draws in its own place (position:fixed, a z-index, a margin that pulls it up). On a
  // light-DOM wrapper: the email's own CSS can restyle the host (:host, !important) but never its ancestors, nor the
  // ruler: as wide as the email, whatever happens in it.
  const box = document.createElement("div");
  box.style.contain = "content";
  const ruler = document.createElement("div");
  const host = document.createElement("div");
  box.append(ruler, host);
  const style = document.createElement("style");
  style.textContent = STYLE;
  const root = host.attachShadow({ mode: "open" });
  root.append(style, body);
  if (safe) root.adoptedStyleSheets = safe.sheets;
  // A table with headings keeps its words whole, unless it, the email or a box in between would then scroll or be cut off further sideways.
  const fit = new ResizeObserver(() => {
    for (const table of body.querySelectorAll<HTMLElement>("table:has(> * > tr > th)")) {
      delete table.dataset.whole;
      const boxes: HTMLElement[] = [];
      for (let box: HTMLElement | null = table; box; box = box.parentElement) boxes.push(box);
      const over = () => boxes.map((box) => box.scrollWidth - box.clientWidth);
      const before = over();
      table.dataset.whole = "";
      if (over().some((now, i) => now > before[i]!)) delete table.dataset.whole;
    }
  });
  return { box, body, ruler, fit, words, tooMuch, formatted: !!safe, blocked: safe?.blocked ?? 0 };
}

/** What one sender wrote, part after part on one sheet. As its text, where no HTML in it shows anything. */
function MailHtml({ parts }: { parts: OwnWords[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [blocked, setBlocked] = useState(0);
  const [tooMuch, setTooMuch] = useState<"words" | "nothing">();
  const [words, setWords] = useState<OwnWords[]>();
  useLayoutEffect(() => {
    const read = parts.map(drawn);
    const shows = read.some((p) => p.formatted);
    const all = shows ? read.filter((p) => p.formatted || p.words) : [];
    all[0]?.body.classList.add("mail-first");
    all.at(-1)?.body.classList.add("mail-last");
    setWords(shows ? undefined : read.map((p) => ({ text: p.words })));
    const refused = read.filter((p) => p.tooMuch);
    setTooMuch(!refused.length ? undefined : refused.every((p) => p.words) ? "words" : "nothing");
    setBlocked(all.reduce((sum, p) => sum + p.blocked, 0));
    ref.current!.replaceChildren(...all.map((p) => p.box));
    for (const p of all) p.fit.observe(p.ruler);
    return () => all.forEach((p) => p.fit.disconnect());
  }, [parts]);
  return (
    <>
      {blocked > 0 && <p className="px-1 pb-2 text-meta text-muted-foreground">{blocked === 1 ? "1 image or style wasn't loaded" : `${blocked} images or styles weren't loaded`}, so the sender can't see you opened it.</p>}
      {tooMuch && <p className="px-1 pb-2 text-meta text-muted-foreground">{words ? "This email" : "A part of this email"} {tooMuch === "words" ? "is too much to draw here, so only its words are shown." : "can't be shown here. Open it in Gmail to see it."}</p>}
      {words && !(tooMuch && words.every((p) => !p.text)) && <Words parts={words} />}
      {/* So tall at most, and it scrolls: no part can push what comes after it out of reach. */}
      <div ref={ref} hidden={!!words} className="max-h-[20000px] overflow-x-hidden overflow-y-auto rounded-lg border" />
    </>
  );
}

const hasText = (p: OwnWords) => !!p.text?.trim();
/** A part that came both ways, so there is another way to show it. */
const hasBoth = (parts: MailPart[]): boolean => parts.some((p) => (p.message ? hasBoth(p.message.parts) : p.html !== undefined && hasText(p)));

/** What a message says, and its files: its sender's words, each run of them as one, and each message inside in a frame. As text, a part that came only as HTML stays formatted. */
function Body({ body, asText, depth = 0 }: { body: MailBody; asText: boolean; depth?: number }) {
  const runs = useMemo(() => {
    const runs: (OwnWords[] | InnerMessage)[] = [];
    for (const p of body.parts) {
      const last = runs.at(-1);
      if (p.message) runs.push(p.message);
      else {
        if (asText && p.text === "") continue;
        const own = asText && hasText(p) ? { text: p.text } : p;
        if (Array.isArray(last)) last.push(own);
        else runs.push([own]);
      }
    }
    return runs.length ? runs : [[]];
  }, [body, asText]);
  return (
    <div className="flex flex-col gap-3">
      {runs.map((run, i) =>
        !Array.isArray(run) ? (
          <Inside key={i} message={run} asText={asText} depth={depth + 1} />
        ) : !run.some((p) => p.html !== undefined) ? (
          <Words key={i} parts={run} />
        ) : (
          <div key={i}>
            <Boundary of={run} instead={<Words parts={run} />}>
              <MailHtml parts={run} />
            </Boundary>
          </div>
        ),
      )}
      {body.attachments.length > 0 && (
        <ul className="text-meta text-muted-foreground">
          {body.attachments.map((a, i) => (
            <li key={i}>
              {a.filename}
              {a.size ? ` · ${Math.max(1, Math.round(a.size / 1024))} KB` : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A header as an inner message has it, cut where it would only push what comes after it away. */
const cut = (words = "") => (words.length > 300 ? `${words.slice(0, 300)}…` : words);

/**
 * A message inside another, which can be anybody's. The frame and who it says it is from are the page's own, outside
 * the email's HTML, so no email can hide them. Deep ones take no more of the width.
 */
function Inside({ message, asText, depth }: { message: InnerMessage; asText: boolean; depth: number }) {
  return (
    <section aria-label="Message inside this one" className={`border bg-muted py-3 ${depth > 3 ? "border-x-0" : "rounded-lg px-3"}`}>
      <div className="pb-3 text-meta text-muted-foreground">
        <p>Message inside this one</p>
        <p className="text-body text-foreground">{message.from ? `It says it is from ${cut(message.from)}` : "It doesn't say who it is from"}</p>
        <p>Subject: {cut(message.subject) || "(No subject)"}</p>
        {fullDate(message.date) && <p>{fullDate(message.date)}</p>}
      </div>
      {/* No real email goes so deep, and React and the browser have an end. */}
      {depth > 20 ? <p>There are more messages inside. Open it in Gmail to see them.</p> : <Body body={message} asText={asText} depth={depth} />}
    </section>
  );
}

/** Its parts, or its one HTML and text from a backend of before Dec 30, 2026. */
const bodyOf = (m: MailMessage & { text?: string; html?: string }): MailBody => (m.parts ? { parts: m.parts, attachments: m.attachments } : { parts: [{ text: m.text, html: m.html }], attachments: m.attachments });

function MessageBody({ message }: { message: MailMessage }) {
  const [asText, setAsText] = useState(false);
  // The same body, though the message comes twice (this browser's copy, then the file's): it isn't drawn again.
  const said = JSON.stringify(bodyOf(message));
  const body = useMemo(() => JSON.parse(said) as MailBody, [said]);
  return (
    <div>
      {hasBoth(body.parts) && (
        <div className="flex justify-end pb-1">
          <Button variant="ghost" size="sm" onClick={() => setAsText(!asText)}>
            {asText ? "Show formatted" : "Show plain text"}
          </Button>
        </div>
      )}
      <Body body={body} asText={asText} />
    </div>
  );
}

// ---- One message and its thread

function useMessage(worker: LiveWorker, id: string | undefined) {
  const [shown, setShown] = useState<{ id: string; message: MailMessage; late?: Late }>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    if (!id) return;
    let live = true;
    setProblem(undefined);
    void keptGet<{ message: MailMessage }>(worker.id, `message:${id}`).then((k) => live && k && setShown((s) => (s?.id === id ? s : { id, ...k })));
    callDirect<Kept<{ message: MailMessage; late?: Late }>>(worker, "message", id)
      .then((r) => {
        if (!live) return;
        setShown({ id, message: r.message, ...(r.late && { late: r.late }) });
        void keptPut(worker.id, `message:${id}`, { message: r.message });
      })
      .catch((e) => live && setProblem(errorText(e)));
    return () => {
      live = false;
    };
  }, [worker, id]);
  return { message: shown?.id === id ? shown : undefined, problem };
}

export function Reader({ worker, id, onOpen, onBack }: { worker: LiveWorker; id: string; onOpen: (id: string) => void; onBack: () => void }) {
  useMinute();
  const { message: shown, problem } = useMessage(worker, id);
  const m = shown?.message;
  const page = useRef<HTMLElement>(null);
  // What was pressed to open it is gone: a row of the list, where there is room for one of the two, or of the thread before.
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (at === document.body || !at?.checkVisibility()) page.current!.focus();
  }, [id]);
  // Nothing at all came: what is shown is this browser's copy.
  const late = shown?.late ?? (problem ? { why: problem } : undefined);
  return (
    <article ref={page} tabIndex={-1} aria-label="Message" className="min-w-0 flex-1 overflow-y-auto px-gutter pb-10 outline-none [overflow-wrap:anywhere]">
      <div className="sticky top-0 z-[1] flex items-center gap-2 bg-background py-2 md:hidden">
        <Button variant="ghost" size="sm" onClick={onBack}>
          Back
        </Button>
      </div>
      {!m && <p role={problem ? "alert" : undefined} className="py-6 text-center text-muted-foreground">{problem ?? "Opening…"}</p>}
      {m && (
        <>
          <h2 className="pt-4 text-title">{m.subject || "(No subject)"}</h2>
          <div className="py-3 text-meta text-muted-foreground">
            <p className="text-body text-foreground">{m.from}</p>
            {m.to && <p>To {m.to}</p>}
            {m.cc && <p>Cc {m.cc}</p>}
            <p>
              {fullDate(m.date)}
              {m.account && ` · ${m.account}`}
              {m.url && (
                <>
                  {" · "}
                  <a className="underline underline-offset-2" href={m.url} target="_blank" rel="noopener noreferrer">
                    Open in {m.id.startsWith("microsoft") ? "Outlook" : "Gmail"}
                  </a>
                </>
              )}
            </p>
          </div>
          <MessageBody key={m.id} message={m} />
          {(m.thread.length > 1 || late) && (
            <section className="pt-6">
              <h3 className="pb-1 text-meta font-medium text-muted-foreground">This thread{m.thread.length > 1 && ` (${m.thread.length})`}</h3>
              {late && <ErrorLine className="text-meta">{late.at ? `Last updated ${ago(late.at)}. ` : "It may have more messages. "}{late.why}</ErrorLine>}
              {m.thread.length > 1 && m.thread.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`block w-full border-b py-2 text-left ${t.id === m.id ? "font-medium" : "hover:bg-muted"}`}
                  onClick={() => t.id !== m.id && onOpen(t.id)}
                  aria-current={t.id === m.id}
                >
                  <span className="flex gap-2 text-meta">
                    <span className="min-w-0 flex-1 truncate">{nameOf(t.from)}</span>
                    <span className="text-muted-foreground">{shortDate(t.date)}</span>
                  </span>
                  <span className="block truncate text-meta text-muted-foreground">{t.snippet}</span>
                </button>
              ))}
            </section>
          )}
        </>
      )}
    </article>
  );
}
