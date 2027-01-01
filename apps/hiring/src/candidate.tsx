// One candidate: the agent's screening note, their profile, GitHub, links, files and messages, with Move, Interview, and what
// the agent is asked for. Nothing is sent from here: an invite and a rejection wait in the Outbox for the person.
import type { LiveWorker } from "@alto-os/sdk";
import { Button, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, Input, Textarea, Tooltip, TooltipContent, TooltipTrigger } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { showMarks } from "alto-ui/hidden-marks";
import { ErrorLine } from "alto-ui/kit/error-line";
import { ArrowLeft, ArrowUpRight, AtSign, Check, ChevronDown, CodeXml, Ellipsis, FileText, Globe, Loader2, MessageSquare, Send, Sparkles, UserRound, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Statewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { candidateLabel, HIRING_ASKS, interviewDraft, OPEN_STAGES, ownHosts, roleTitle, SOURCE_LABELS, type Candidate, type HiringAsk, type HiringFile, type HiringLink, type HiringMessage, type HiringSettings, type HiringSource, type Listed } from "../shared/hiring";
import { inviteWaits, placeName, spotName, spotOf, SPOTS, type Spot } from "../shared/progress";
import { Calls, DecideButtons, Line, Proof, Stands, type Decide } from "./decide";
import { GithubSection } from "./github";
import { agentOf, ago, day, first, LoadingRows, Minute, NameMissing, SourceIcon } from "./parts";
import { ProfileSection } from "./profile";
import type { Say, Undo } from "./undo";

function linkIcon(l: HiringLink) {
  return l.kind === "github" ? CodeXml : l.kind === "linkedin" ? UserRound : l.kind === "x" ? AtSign : Globe;
}
const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
const kb = (n?: number) => (n === undefined ? "" : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Where an application that came in by itself is from, after "added <date>". */
const ADDED_FROM: Record<HiringSource, string> = { gmail: " from your mail", outlook: " from your mail", linkedin: " from LinkedIn", beeper: " from your chats", other: "" };
const REFUSED: Record<HiringAsk, string> = { screen: "They weren't screened.", reject: "The rejection wasn't drafted.", invite: "The invite isn't in the Outbox.", stop: "The no wasn't stopped." };

/** Gives the person a file's bytes to save. Never as the type it says it has: a stranger sent it, and a browser that opens it would run it as this app. */
async function saveFile(worker: LiveWorker, f: HiringFile) {
  const res = await worker.fetch(`/files/${f.attachment}`);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? "Try again.");
  const url = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: "application/octet-stream" }));
  Object.assign(document.createElement("a"), { href: url, download: f.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The invite to the call they come to, written out, with room for a line of the person's own on top. They write it and press the button, which gives it to the agent for the Outbox, as their words. */
function InviteEditor({ c, settings, onClose, onSend }: { c: Candidate; settings: HiringSettings; onClose: () => void; onSend: (text: string, subject?: string) => Promise<unknown> }) {
  const [fresh] = useState(() => {
    const draft = interviewDraft(c, settings, spotOf(c) !== "screening");
    return { ...draft, text: draft.text.replace("\n\n", "\n\n\n\n") };
  });
  // One that wasn't filed starts from their words again.
  const [draft] = useState({ ...fresh, ...c.inviteWords });
  const [subject, setSubject] = useState(draft.subject ?? "");
  const [text, setText] = useState(draft.text);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setSending(true);
    setError(null);
    try {
      await onSend(text, draft.subject === undefined ? undefined : subject);
    } catch (e) {
      setError(errorText(e));
      setSending(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-2 rounded-xl border border-foreground/[0.08] bg-card p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && draft.to && !sending) void send();
      }}
      data-hiring-invite
    >
      <p className="flex gap-1.5 text-xs text-muted-foreground">
        <span className="w-12 shrink-0">To</span>
        <span className="min-w-0 truncate text-foreground" data-hiring-invite-to>
          {draft.to || "no address"}
        </span>
      </p>
      {draft.subject !== undefined && <Input value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" data-hiring-invite-subject />}
      <Textarea value={text} onChange={(e) => setText(e.target.value)} aria-label="Message" autoFocus ref={(el) => void (el && !el.dataset.placed && ((el.dataset.placed = "1"), el.setSelectionRange(text.indexOf("\n\n") + 2, text.indexOf("\n\n") + 2)))} className="min-h-64" data-hiring-invite-text />
      {error && <ErrorLine className="text-xs">{error}</ErrorLine>}
      <div className="flex items-center justify-end gap-1.5">
        {c.inviteWords && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="mr-auto"
            onClick={() => {
              setSubject(fresh.subject ?? "");
              setText(fresh.text);
            }}
            disabled={sending}
            data-hiring-invite-fresh
          >
            Start over
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={sending}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={sending || !text.trim() || !draft.to} data-hiring-invite-send>
          {sending ? <Loader2 className="animate-spin" /> : <Send />}
          Put into the Outbox
        </Button>
      </div>
    </form>
  );
}

/** `c`: the candidate as the list has them, at once. What they wrote comes after, from the file, and again whenever they change. */
export function CandidatePage({ c, state, worker, commands, undo, say, onBack, onMove, decide }: { c: Listed; state: State; worker: LiveWorker; commands: Statewire<State, Commands>["commands"]; undo: Undo; say: Say; onBack: () => void; onMove: (c: Listed, spot: Spot) => void; decide: Decide }) {
  const { roles, settings } = state;
  const [whole, setWhole] = useState<Candidate>();
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  /** The menu's Invite opened the editor. */
  const opens = useRef(false);
  const ours = useMemo(() => ownHosts(settings, roles), [settings, roles]);
  const agent = agentOf(settings);
  useEffect(() => {
    let gone = false;
    commands.read(c.key).then(
      (one) => !gone && (setWhole(one), setError(null)),
      (e: unknown) => !gone && setError(errorText(e)),
    );
    return () => void (gone = true);
  }, [c.key, c.rev, commands]);

  const screen = async () => {
    try {
      await commands.askScreen(c.key);
      say(`Asked ${agent} to screen ${candidateLabel(c)}`);
      undo.did(`Screen ${candidateLabel(c)}`);
    } catch (e) {
      say(`Couldn't ask ${agent}. ${errorText(e)}`);
    }
  };
  const invite = async (text: string, subject?: string) => {
    // A line that was left empty leaves no gap.
    await commands.decide(c.key, "next", { text: text.replace(/\n{3,}/g, "\n\n"), ...(subject && { subject }) });
    setInviting(false);
    say(`The invite to ${candidateLabel(c)} waits for your OK in the Outbox`);
    undo.did(`Invite ${candidateLabel(c)}`);
  };
  /** Where the mail is that a file came with: the link its message was kept with. */
  const mailOf = (mailId: string | undefined) => (mailId ? (whole?.messages.find((m) => m.mailId === mailId && m.link)?.link ?? (c.mailId === mailId ? (c.link ?? c.mailLink) : undefined)) : undefined);
  const save = (f: HiringFile) => saveFile(worker, f).catch((e: unknown) => say(`Couldn't open ${f.name}. ${errorText(e)}`));
  const files = whole?.files ?? c.files;

  return (
    <div className="flex h-full min-h-0 flex-col" data-hiring-detail={c.key}>
      <header className="flex h-12 shrink-0 items-center gap-1.5 pr-3 pl-[calc(0.75rem+var(--mark-space,0px))]">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-sm" variant="ghost" className="-ml-1 text-muted-foreground" onClick={onBack} aria-label="Back to Hiring" data-hiring-back>
              <ArrowLeft />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Back to Hiring</TooltipContent>
        </Tooltip>
        <h1 className="min-w-0 flex-1 truncate text-15 font-semibold tracking-tight">{candidateLabel(c)}</h1>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-2xl flex-col gap-5 px-4 pt-2 pb-12">
          {error && <ErrorLine className="rounded-lg bg-destructive/10 px-3 py-2 text-sm">{error}</ErrorLine>}
          <div className="flex flex-col gap-1">
            <p className="text-15 leading-snug text-pretty" data-hiring-aim>
              {showMarks(c.aim)}
            </p>
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
              <span className="font-medium text-foreground/80">{roleTitle(c.role, roles)}</span>
              <span aria-hidden>·</span>
              <span className="flex items-center gap-1">
                <SourceIcon c={c} />
                {SOURCE_LABELS[c.source] ?? "Other"}
                {c.account && c.source !== "linkedin" ? ` · ${c.account}` : ""}
              </span>
              <span aria-hidden>·</span>
              <time dateTime={c.receivedAt}>{day(c.receivedAt)}</time>
            </p>
            <NameMissing c={c} />
            {(c.email || c.contact) && (
              <p className="truncate text-xs text-muted-foreground" data-hiring-contact>
                {[c.email, c.contact].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>

          <Stands c={c} settings={settings}>
            {(s) => (
              <div className="flex flex-col gap-3 rounded-xl border border-foreground/[0.08] bg-card px-3.5 py-3" data-hiring-actions>
                <div className="flex min-w-0 items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-muted-foreground">{placeName(s.place, settings)}</p>
                    <Line s={s} settings={settings} className="text-15 leading-snug" />
                    {c.reason && <p className="mt-1 text-sm text-pretty text-foreground/80">{showMarks(c.reason)}</p>}
                    <Calls c={c} settings={settings} />
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon-sm" variant="ghost" className="-mr-1.5 text-muted-foreground" aria-label="More to do" data-hiring-move>
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="w-56"
                      // With the editor it opened, the keyboard goes there: the menu had kept it until now.
                      onCloseAutoFocus={(e) => {
                        const editor = opens.current && document.querySelector<HTMLElement>("[data-hiring-invite-text]");
                        opens.current = false;
                        if (editor) (e.preventDefault(), editor.focus());
                      }}
                    >
                      {!c.screenRequestedAt && (
                        <DropdownMenuItem onSelect={() => void screen()} data-hiring-screen>
                          <Sparkles />
                          {c.summary ? "Screen again" : `Ask ${agent} to screen`}
                        </DropdownMenuItem>
                      )}
                      {s.place === "screening" && !s.press && !inviteWaits(c) && !c.inviteAskedAt && (!settings.approve || whole) && (
                        <DropdownMenuItem onSelect={() => (settings.approve ? ((opens.current = true), setInviting(true)) : void decide(c, "next"))} data-hiring-invite-anyway>
                          <Send />
                          Invite
                        </DropdownMenuItem>
                      )}
                      {!settings.approve && s.press !== "screened" && s.press !== "called" && !c.rejection && OPEN_STAGES.includes(c.stage) && (
                        <DropdownMenuItem onSelect={() => void decide(c, "no")} data-hiring-reject>
                          <X />
                          No
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Put them at</DropdownMenuLabel>
                      {SPOTS.map((spot) => (
                        <DropdownMenuItem key={spot} onSelect={() => onMove(c, spot)} data-hiring-move-to={spot}>
                          <span className="flex-1">{spotName(spot, settings)}</span>
                          {spotOf(c) === spot && <Check className="size-3.5" />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {s.press === "screened" && <Proof c={c} />}
                {!settings.approve && (s.press === "screened" || s.press === "called") && !inviting && <DecideButtons c={c} s={s} settings={settings} decide={decide} missed onWords={whole && (() => setInviting(true))} />}
                {settings.approve && (s.press === "screened" || s.press === "called") && !inviting && (
                  <div className="flex flex-wrap items-center gap-1.5" data-hiring-approve>
                    {s.press === "screened" && (
                      <Button size="sm" variant="secondary" onClick={() => setInviting(true)} disabled={!whole} data-hiring-interview>
                        Interview
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" onClick={() => void decide(c, "no")} data-hiring-reject>
                      Reject
                    </Button>
                  </div>
                )}
                {!settings.approve && s.press === "no" && (
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => void decide(c, "stop")} data-hiring-stop>
                      Stop it
                    </Button>
                    <span className="text-xs text-muted-foreground">Until then nothing is sent.</span>
                  </div>
                )}
              </div>
            )}
          </Stands>

          {HIRING_ASKS.map((what) => {
            const no = c.refused?.[what];
            return (
              no && (
                <p key={what} role="status" className="-mt-2 text-xs text-pretty text-amber-700 dark:text-amber-400" data-hiring-refused={what}>
                  {REFUSED[what]} {showMarks(no.why)}
                </p>
              )
            );
          })}

          {inviting && whole && !inviteWaits(c) && !c.inviteAskedAt && <InviteEditor c={whole} settings={settings} onClose={() => setInviting(false)} onSend={invite} />}

          <Section title="Screening">
            {c.summary ? (
              <div className="rounded-xl border border-foreground/[0.08] bg-card px-3.5 py-3" data-hiring-summary>
                <p className="text-sm leading-relaxed whitespace-pre-wrap text-pretty">{c.summary.text}</p>
                <p className="mt-2 flex items-center gap-1 text-11 text-muted-foreground">
                  <Sparkles className="size-3" aria-hidden />
                  {c.summary.by === "person" ? "Your note" : `Written by ${agent}`} · {day(c.summary.at)}
                </p>
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-foreground/[0.1] px-3.5 py-3 text-sm text-muted-foreground">
                {c.screenRequestedAt ? <Minute>{(now) => first(`${agent} is on it (asked ${ago(c.screenRequestedAt!, now)}).`, settings)}</Minute> : "Not screened yet."}
              </p>
            )}
          </Section>

          <ProfileSection c={c} />

          <GithubSection c={c} whole={whole} ours={ours} ask={commands.github} />

          {c.links.length > 0 && (
            <Section title="Links">
              <ul className="flex flex-col divide-y divide-foreground/[0.06] rounded-xl border border-foreground/[0.08]" data-hiring-links>
                {c.links.map((l) => {
                  const Icon = linkIcon(l);
                  return (
                    <li key={l.url}>
                      <a href={l.url} target="_blank" rel="noreferrer noopener" className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm hover:bg-foreground/[0.03]">
                        <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{shortUrl(l.url)}</span>
                        <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      </a>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          {files.length > 0 && (
            <Section title={files.length === 1 ? "Resume" : "Files"}>
              <ul className="flex flex-col gap-1.5" data-hiring-files>
                {files.map((f) => (
                  <li key={f.attachment ?? `${f.mailId}/${f.name}`} className="rounded-xl border border-foreground/[0.08]">
                    <div className="flex min-w-0 items-center gap-2 px-3 py-2">
                      <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-sm">{showMarks(f.name)}</span>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{kb(f.size)}</span>
                      {f.attachment ? (
                        <Button size="xs" variant="ghost" onClick={() => void save(f)}>
                          Open
                        </Button>
                      ) : (
                        mailOf(f.mailId) && (
                          <Button size="xs" variant="ghost" asChild>
                            <a href={mailOf(f.mailId)} target="_blank" rel="noreferrer noopener">
                              Open
                            </a>
                          </Button>
                        )
                      )}
                    </div>
                    {f.text && (
                      <details className="group/resume border-t border-foreground/[0.06]">
                        <summary className="flex cursor-pointer list-none items-center gap-1 px-3 py-1.5 text-xs text-muted-foreground select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
                          <ChevronDown className="size-3.5 -rotate-90 transition-transform group-open/resume:rotate-0" aria-hidden />
                          Text
                        </summary>
                        <pre className="max-h-96 overflow-y-auto px-3 pb-3 font-sans text-xs leading-relaxed whitespace-pre-wrap text-foreground/85">{f.text}</pre>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section title={`Messages${whole?.messages.length ? ` · ${whole.messages.length}` : ""}`}>
            {!whole ? (
              !error && <LoadingRows />
            ) : whole.messages.length ? (
              <ol className="flex flex-col gap-2" data-hiring-messages>
                {whole.messages.map((m, i) => (
                  <Message key={`${m.at}:${i}`} name={m.from === "person" ? "You" : candidateLabel(c)} m={m} />
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">No messages kept.</p>
            )}
          </Section>

          {whole?.notes && (
            <Section title="Notes">
              <p className="text-sm whitespace-pre-wrap text-muted-foreground">{whole.notes}</p>
            </Section>
          )}

          <p className="text-11 text-muted-foreground">
            <Stands c={c} settings={settings}>{(s) => `${placeName(s.place, settings)} since ${day(s.at)}`}</Stands> · added {day(c.createdAt)}
            {c.createdBy === "auto" ? ADDED_FROM[c.source] : c.createdBy === "agent" ? ` by ${agent}` : ""}
          </p>
        </div>
      </div>
      {c.conversation && <ThreadBar href={c.conversation} name={candidateLabel(c)} agent={agent} />}
    </div>
  );
}

/** The way into the conversation about them, where a composer would be: what the person writes there goes to the agent. */
function ThreadBar({ href, name, agent }: { href: string; name: string; agent: string }) {
  const called = name.split(/\s+/)[0] || name;
  return (
    <div className="shrink-0 px-3 pt-1.5 pb-2" data-hiring-thread-bar>
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className="mx-auto flex h-11 w-full max-w-2xl items-center gap-2.5 rounded-2xl border border-foreground/[0.1] bg-card px-3.5 text-left text-15 text-muted-foreground shadow-xs outline-none transition-colors hover:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <MessageSquare className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">Message {agent} about {called}…</span>
        <span className="shrink-0 text-xs max-sm:hidden">Conversation</span>
        <ArrowUpRight className="size-4 shrink-0" aria-hidden />
      </a>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Message({ name, m }: { name: string; m: HiringMessage }) {
  const [full, setFull] = useState(false);
  const long = m.text.length > 600;
  const text = useMemo(() => (long && !full ? `${m.text.slice(0, 600).trimEnd()}…` : m.text), [m.text, long, full]);
  return (
    <li className={cn("rounded-xl border px-3.5 py-2.5", m.from === "person" ? "border-transparent bg-foreground/[0.04]" : "border-foreground/[0.08] bg-card")}>
      <div className="flex min-w-0 items-baseline gap-2 text-xs">
        <span className="shrink-0 font-medium">{name}</span>
        {m.subject && <span className="min-w-0 flex-1 truncate text-muted-foreground">{showMarks(m.subject)}</span>}
        <time className="ml-auto shrink-0 text-muted-foreground tabular-nums" dateTime={m.at}>
          {day(m.at)}
        </time>
      </div>
      <p className="mt-1.5 text-sm leading-relaxed break-words whitespace-pre-wrap text-foreground/90">{text}</p>
      <div className="mt-1 flex items-center gap-3">
        {long && (
          <button type="button" onClick={() => setFull((x) => !x)} className="text-xs text-muted-foreground hover:text-foreground">
            {full ? "Show less" : "Show all"}
          </button>
        )}
        {m.link && (
          <a href={m.link} target="_blank" rel="noreferrer noopener" className="text-xs text-muted-foreground hover:text-foreground">
            {m.mailId ? "Open in Mail" : "Open"}
          </a>
        )}
      </div>
    </li>
  );
}
