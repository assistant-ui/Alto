// One candidate: the agent's screening note, their profile, GitHub, links, files and messages, with Move, Interview, and what
// the agent is asked for. Nothing is sent from here: an invite and a rejection wait in the Outbox for the person.
import type { LiveWorker } from "@alto-os/sdk";
import { Button, cn, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, Input, Textarea, Tooltip, TooltipContent, TooltipTrigger } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { showMarks } from "alto-ui/hidden-marks";
import { ErrorLine } from "alto-ui/kit/error-line";
import { ArrowLeft, ArrowUpRight, AtSign, Check, ChevronDown, CodeXml, FileText, Globe, Loader2, Mail, MessageSquare, Send, Sparkles, UserRound, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Statewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { candidateLabel, HIRING_ASKS, HIRING_STAGES, interviewDraft, ownHosts, roleTitle, SOURCE_LABELS, stageLabel, type Candidate, type HiringAsk, type HiringFile, type HiringLink, type HiringMessage, type HiringSettings, type HiringSource, type HiringStage, type Listed } from "../shared/hiring";
import { GithubSection } from "./github";
import { agentOf, ago, day, first, LoadingRows, Minute, NameMissing, SourceIcon, StageDot } from "./parts";
import { ProfileSection } from "./profile";
import type { Say, Undo } from "./undo";

function linkIcon(l: HiringLink) {
  return l.kind === "github" ? CodeXml : l.kind === "linkedin" ? UserRound : l.kind === "x" ? AtSign : Globe;
}
const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
const kb = (n?: number) => (n === undefined ? "" : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Where an application that came in by itself is from, after "added <date>". */
const ADDED_FROM: Record<HiringSource, string> = { gmail: " from your mail", outlook: " from your mail", linkedin: " from LinkedIn", beeper: " from your chats", other: "" };
const REFUSED: Record<HiringAsk, string> = { screen: "They weren't screened.", reject: "The rejection wasn't drafted.", invite: "The invite isn't in the Outbox." };
/** As a small button looks, for what stands in its place. */
const IN_OUTBOX = "inline-flex h-control items-center gap-1 px-2.5 text-meta font-medium whitespace-nowrap";

/** Gives the person a file's bytes to save. Never as the type it says it has: a stranger sent it, and a browser that opens it would run it as this app. */
async function saveFile(worker: LiveWorker, f: HiringFile) {
  const res = await worker.fetch(`/files/${f.attachment}`);
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? "Try again.");
  const url = URL.createObjectURL(new Blob([await res.arrayBuffer()], { type: "application/octet-stream" }));
  Object.assign(document.createElement("a"), { href: url, download: f.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The invite to a 15-minute intro call, written out: the person edits it and presses Send, which gives it to the agent for the Outbox, as their words. */
function InviteEditor({ c, settings, onClose, onSend }: { c: Candidate; settings: HiringSettings; onClose: () => void; onSend: (text: string, subject?: string) => Promise<unknown> }) {
  const [fresh] = useState(() => interviewDraft(c, settings));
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
      <Textarea value={text} onChange={(e) => setText(e.target.value)} aria-label="Message" className="min-h-40" data-hiring-invite-text />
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
          Send
        </Button>
      </div>
    </form>
  );
}

/** `c`: the candidate as the list has them, at once. What they wrote comes after, from the file, and again whenever they change. */
export function CandidatePage({ c, state, worker, commands, undo, say, onBack, onMove }: { c: Listed; state: State; worker: LiveWorker; commands: Statewire<State, Commands>["commands"]; undo: Undo; say: Say; onBack: () => void; onMove: (c: Listed, stage: HiringStage) => void }) {
  const { roles, settings } = state;
  const [whole, setWhole] = useState<Candidate>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"screen" | "reject" | null>(null);
  const [inviting, setInviting] = useState(false);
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

  const act = async (what: "screen" | "reject") => {
    setBusy(what);
    try {
      await (what === "screen" ? commands.askScreen(c.key) : commands.askReject(c.key));
      say(what === "screen" ? `Asked ${agent} to screen ${candidateLabel(c)}` : first(`${agent} will draft a rejection for ${candidateLabel(c)} into the Outbox`, settings));
      // The agent starts on it at once (the rejection itself waits in the Outbox).
      undo.did(what === "screen" ? `Screen ${candidateLabel(c)}` : `Reject ${candidateLabel(c)}`);
    } catch (e) {
      say(`Couldn't ask ${agent}. ${errorText(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const invite = async (text: string, subject?: string) => {
    await commands.askInvite(c.key, text, subject);
    setInviting(false);
    const no = c.rejection?.outbox && !c.rejection.sentAt ? ` Their rejection (${c.rejection.outbox}) still waits there: cancel it.` : "";
    say(first(`${agent} will put the invite to ${candidateLabel(c)} into the Outbox.${no}`, settings));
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

          <div className="flex flex-wrap items-center gap-1.5" data-hiring-actions>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" data-hiring-move>
                  <StageDot stage={c.stage} />
                  {stageLabel(c.stage)}
                  <ChevronDown className="opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-48">
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Move to</DropdownMenuLabel>
                {HIRING_STAGES.map((s) => (
                  <DropdownMenuItem key={s.id} onSelect={() => onMove(c, s.id)} data-hiring-move-to={s.id}>
                    <StageDot stage={s.id} />
                    <span className="flex-1">{s.label}</span>
                    {c.stage === s.id && <Check className="size-3.5" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" variant="secondary" onClick={() => void act("screen")} disabled={!!busy || (!!c.screenRequestedAt && !c.summary)} data-hiring-screen>
              {busy === "screen" ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {c.screenRequestedAt && !c.summary ? "Screening requested" : c.summary ? "Screen again" : `Ask ${agent} to screen`}
            </Button>
            {c.interview?.outbox ? (
              <span className={IN_OUTBOX} data-hiring-invited>
                {c.interview.sentAt ? "Invite sent" : "Invite in Outbox"}
                <span className="text-muted-foreground tabular-nums">{c.interview.sentAt ? day(c.interview.sentAt) : c.interview.outbox}</span>
              </span>
            ) : c.inviteAskedAt ? (
              <span className="px-1 text-xs text-muted-foreground" data-hiring-invite-pending>
                {first(agent, settings)} is putting the invite into the Outbox (<Minute>{(now) => ago(c.inviteAskedAt!, now)}</Minute>)
              </span>
            ) : (
              (c.stage === "new" || c.stage === "screened" || c.stage === "interviewing") && (
                <Button size="sm" variant="secondary" onClick={() => setInviting((x) => !x)} aria-expanded={inviting} data-hiring-interview>
                  <Mail />
                  Interview
                </Button>
              )
            )}
            {c.rejection?.outbox ? (
              <span className={IN_OUTBOX} data-hiring-rejection>
                {c.rejection.sentAt ? "Rejection sent" : "Rejection in Outbox"}
                <span className="text-muted-foreground tabular-nums">{c.rejection.sentAt ? day(c.rejection.sentAt) : c.rejection.outbox}</span>
              </span>
            ) : c.rejection?.requestedAt ? (
              <span className="px-1 text-xs text-muted-foreground" data-hiring-rejection-pending>
                {first(agent, settings)} is drafting a rejection (<Minute>{(now) => ago(c.rejection!.requestedAt!, now)}</Minute>)
              </span>
            ) : (
              <Button size="sm" variant="destructive" onClick={() => void act("reject")} disabled={!!busy} data-hiring-reject>
                {busy === "reject" ? <Loader2 className="animate-spin" /> : <X />}
                Reject
              </Button>
            )}
          </div>

          {HIRING_ASKS.map((what) => {
            const no = c.refused?.[what];
            return (
              no && (
                <p key={what} role="status" className="-mt-3 text-xs text-pretty text-amber-700 dark:text-amber-400" data-hiring-refused={what}>
                  {REFUSED[what]} {showMarks(no.why)}
                </p>
              )
            );
          })}

          {inviting && whole && !c.interview?.outbox && !c.inviteAskedAt && <InviteEditor c={whole} settings={settings} onClose={() => setInviting(false)} onSend={invite} />}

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
            {stageLabel(c.stage)} since {day(c.stageAt)}
            {c.stageBy === "agent" ? ` (${agent})` : ""} · added {day(c.createdAt)}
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
