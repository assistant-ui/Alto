import type { LiveWorker } from "@alto-os/sdk";
import { ArrowLeft01Icon, Attachment01Icon } from "@hugeicons/core-free-icons";
import { ago } from "alto-ui/ago";
import { shortDay } from "alto-ui/by-day";
import { Boundary } from "alto-ui/boundary";
import { ErrorLine, Icon } from "alto-ui/kit";
import { useMinute } from "alto-ui/use-minute";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { callDirect, problemOf, type Problem } from "../../shared/direct";
import { ProblemButton } from "../../shared/problem-button";
import type { InnerMessage, Kept, Late, MailBody, MailMessage, MailPart, MailSummary } from "../backend/src/index";
import { keptGet, keptPut } from "./kept";
import { safeMailHtml } from "./safe-html";

const shortDate = (iso?: string) => {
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
const nameOf = (from: string) => from.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || from;

/** System labels worth a word; a user label's id (Label_123) says nothing, so it isn't shown. */
const LABEL_NAMES: Record<string, string> = { IMPORTANT: "Important", STARRED: "Starred", CATEGORY_PROMOTIONS: "Promotions", CATEGORY_SOCIAL: "Social", CATEGORY_UPDATES: "Updates", CATEGORY_FORUMS: "Forums", SENT: "Sent", DRAFT: "Draft" };

/** One message in the list, or in a thread where the subject is already above it. */
export function Row({ m, open, onOpen, inThread }: { m: MailSummary; open: boolean; onOpen: (row: HTMLElement) => void; inThread?: boolean }) {
  const unread = !inThread && m.unread;
  // In a thread only that one is a draft is said: unsaid, it reads as sent.
  const labels = (m.labels ?? []).filter((l) => !inThread || l === "DRAFT").map((l) => LABEL_NAMES[l]).filter(Boolean);
  return (
    <button type="button" className="mail-row" aria-current={open} data-unread={unread ? "" : undefined} onClick={(e) => onOpen(e.currentTarget)}>
      <span className="mail-sender">
        <span>{nameOf(m.from)}{unread && <span className="sr-only">, unread</span>}</span>
        <span className="mail-meta">{shortDate(m.date)}</span>
      </span>
      {!inThread && <span>{m.subject || "(No subject)"}</span>}
      <span className="mail-meta">
        {labels.length > 0 && <span>{labels.join(" · ")}:</span>}
        {m.snippet}
      </span>
    </button>
  );
}

// ---- A message's body

/** An email as the text that came with it. */
const Words = ({ parts }: { parts: OwnWords[] }) => <pre className="mail-words">{parts.flatMap((p) => p.text ?? []).join("\n") || "(No text)"}</pre>;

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
      {blocked > 0 && <p className="mail-meta">{blocked === 1 ? "1 image or style wasn't loaded" : `${blocked} images or styles weren't loaded`}, so the sender can't see you opened it.</p>}
      {tooMuch && <p className="mail-meta">{words ? "This email" : "A part of this email"} {tooMuch === "words" ? "is too much to draw here, so only its words are shown." : "can't be shown here. Open it in Gmail to see it."}</p>}
      {words && !(tooMuch && words.every((p) => !p.text)) && <Words parts={words} />}
      {/* So tall at most, and it scrolls: no part can push what comes after it out of reach. */}
      <div ref={ref} hidden={!!words} className="mail-html" />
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
    <div className="mail-body">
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
        <ul className="mail-meta">
          {body.attachments.map((a, i) => (
            <li key={i}>
              <Icon name={Attachment01Icon} />
              <span>{a.filename}{a.size ? ` · ${Math.max(1, Math.round(a.size / 1024))} KB` : ""}</span>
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
    <section aria-label="Message inside this one" className="mail-inside" data-deep={depth > 3 || undefined}>
      <div className="mail-meta">
        <p>Message inside this one</p>
        <p className="mail-from">{message.from ? `It says it is from ${cut(message.from)}` : "It doesn't say who it is from"}</p>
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
        <button className="tb mail-format" onClick={() => setAsText(!asText)}>
          {asText ? "Show formatted" : "Show plain text"}
        </button>
      )}
      <Body body={body} asText={asText} />
    </div>
  );
}

// ---- One message and its thread

function useMessage(worker: LiveWorker, id: string | undefined) {
  const [shown, setShown] = useState<{ id: string; message: MailMessage; late?: Late }>();
  const [problem, setProblem] = useState<Problem>();
  const [again, setAgain] = useState(0);
  /** The one a press asked to read again, until that read answers. */
  const [asked, setAsked] = useState<string>();
  useEffect(() => {
    if (!id) return;
    let live = true;
    setProblem(undefined);
    void keptGet<{ message: MailMessage }>(worker.id, `message:${id}`).then((k) => live && k && setShown((s) => (s?.id === id ? s : { id, ...k })));
    callDirect<Kept<{ message: MailMessage; late?: Late }>>(worker, "message", id)
      .then((r) => {
        if (!live) return;
        setAsked(undefined);
        setShown({ id, message: r.message, ...(r.late && { late: r.late }) });
        void keptPut(worker.id, `message:${id}`, { message: r.message });
      })
      .catch((e) => live && (setAsked(undefined), setProblem(problemOf(e))));
    return () => {
      live = false;
    };
  }, [worker, id, again]);
  // The line goes at the press, so a second one can't send the read twice.
  const retry = () => (setProblem(undefined), setAsked(id), setAgain((n) => n + 1));
  return { message: shown?.id === id ? shown : undefined, problem, reading: asked === id, retry };
}

export function Reader({ worker, id, onOpen, onBack }: { worker: LiveWorker; id: string; onOpen: (id: string) => void; onBack: () => void }) {
  useMinute();
  const { message: shown, problem, reading, retry } = useMessage(worker, id);
  const m = shown?.message;
  const page = useRef<HTMLElement>(null);
  // What was pressed to open it is gone: a row of the list, where there is room for one of the two, or of the thread before.
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (at === document.body || !at?.checkVisibility()) page.current!.focus();
  }, [id]);
  // This read failed: what is shown is from before it.
  const late = problem ? { at: shown?.late?.at, why: problem.text } : shown?.late;
  // Pressing its row again reads nothing. The button goes with the press, so the focus moves off it first.
  const wayOn = <ProblemButton problem={problem} onRetry={() => (page.current!.focus(), retry())} />;
  return (
    <article ref={page} tabIndex={-1} aria-label="Message" className="mail-reader">
      <div className="mail-back">
        <button className="tb" onClick={onBack}>
          <Icon name={ArrowLeft01Icon} />
          Back
        </button>
      </div>
      {!m && (
        <div className="mail-status">
          <p role={problem ? "alert" : undefined}>{problem?.text ?? "Opening…"}</p>
          {problem && wayOn}
        </div>
      )}
      {m && (
        <>
          <h2>{m.subject || "(No subject)"}</h2>
          <div className="mail-meta">
            {m.labels?.includes("DRAFT") && <p>Draft, not sent</p>}
            <p className="mail-from">{m.from}</p>
            {m.to && <p>To {m.to}</p>}
            {m.cc && <p>Cc {m.cc}</p>}
            <p>
              {fullDate(m.date)}
              {m.account && ` · ${m.account}`}
              {m.url && (
                <>
                  {" · "}
                  <a href={m.url} target="_blank" rel="noopener noreferrer">
                    Open in {m.id.startsWith("microsoft") ? "Outlook" : "Gmail"}
                  </a>
                </>
              )}
            </p>
          </div>
          <MessageBody key={m.id} message={m} />
          {(m.thread.length > 1 || late || reading) && (
            <section className="mail-thread">
              <h3>This thread{m.thread.length > 1 && ` (${m.thread.length})`}</h3>
              {reading ? (
                <p className="mail-meta">Opening…</p>
              ) : (
                late && (
                  <>
                    <ErrorLine>{late.at ? `Last updated ${ago(late.at)}. ` : "It may have more messages. "}{late.why}</ErrorLine>
                    {wayOn}
                  </>
                )
              )}
              {m.thread.length > 1 && (
                <div className="card">
                  {m.thread.map((t) => <Row key={t.id} m={t} inThread open={t.id === m.id} onOpen={() => t.id !== m.id && onOpen(t.id)} />)}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </article>
  );
}
