// What a candidate is, and the rules of the funnel they move through: New, Screened, Interviewing, Offer, or Rejected and
// Archived. The file's store (backend/src/store.ts) and the page both read it. Nothing here sends anything.
import { showMarks } from "alto-ui/hidden-marks";
import type { Happened } from "./progress";

/** Whether a person's name is there: something was given for it, and it isn't their mail address. */
export const hasName = (name: string | undefined): name is string => !!name?.trim() && !name.includes("@");
/** "Hi Jane,", or "Hi," when no name is there or its first word isn't a first name ("Doe, Jane", "Dr. Jane Doe"): letters alone, and never an address, as they wrote it themselves. */
const greeting = (name: string | undefined) => {
  const first = hasName(name) && !name.includes(",") ? name.normalize("NFC").trim().split(/\s+/)[0]! : "";
  return /^\p{L}[\p{L}\p{M}'’-]{0,39}$/u.test(first) && !/\p{Default_Ignorable_Code_Point}/u.test(first) ? `Hi ${first},` : "Hi,";
};
/** How a candidate reads anywhere but in a message to them: their name, else their address. */
export const candidateLabel = (c: { name?: string; email?: string }) => showMarks(c.name || c.email || "No name");

export type HiringStage = "new" | "screened" | "interviewing" | "offer" | "rejected" | "archived";

export const HIRING_STAGES: readonly { id: HiringStage; label: string; open: boolean }[] = [
  { id: "new", label: "New", open: true },
  { id: "screened", label: "Screened", open: true },
  { id: "interviewing", label: "Interviewing", open: true },
  { id: "offer", label: "Offer", open: true },
  { id: "rejected", label: "Rejected", open: false },
  { id: "archived", label: "Archived", open: false },
];
export const STAGE_IDS = HIRING_STAGES.map((s) => s.id);
export const OPEN_STAGES: readonly HiringStage[] = HIRING_STAGES.filter((s) => s.open).map((s) => s.id);
/** The stages a candidate waits on a person's decision in. */
export const HIRING_WAITING: ReadonlySet<HiringStage> = new Set(["new", "screened"]);
/** Who did something: a person on the page, an agent through the file's tools, or nobody (an application that came in by itself). */
export type HiringActor = "person" | "agent" | "auto";

export type HiringRole = {
  id: string;
  title: string;
  url: string;
  summary: string;
  location?: string;
  type?: string;
  comp?: string;
  /** Still listed when the roles were last read. */
  open: boolean;
  firstSeenAt: string;
  syncedAt: string;
};

/** What a candidate can be aiming at besides a listed role. */
export const ROLE_BUCKETS: readonly { id: string; title: string }[] = [
  { id: "internship", title: "Internship" },
  { id: "general", title: "Open application" },
];

export type HiringLinkKind = "github" | "linkedin" | "x" | "site";
export type HiringLink = { kind: HiringLinkKind; url: string };

/** A file they sent (a resume). `attachment`: its bytes are in this file (backend/src/files.ts). `mailId`: the mail it came with. */
export type HiringFile = { name: string; type?: string; size?: number; mailId?: string; attachment?: string; text?: string };

/** How far along they are, read from their roles: a student or intern, then junior through staff and up. */
export const HIRING_LEVELS = ["Student", "Junior", "Mid-level", "Senior", "Staff+"] as const;
export type HiringLevel = (typeof HIRING_LEVELS)[number];

/** Who they are at a glance, read from what they sent. Every field may be missing; nothing is guessed. */
export type HiringProfile = {
  /** "City, Country", or just the country. */
  location?: string;
  level?: HiringLevel;
  /** Professional years (full-time equivalent), when their roles say. */
  years?: number;
  /** Where they've worked, newest first (at most 3). */
  roles: { org: string; title?: string }[];
  /** Where they studied, newest first (at most 2). */
  schools: { name: string; degree?: string }[];
  /** Their best work: a GitHub repository or a site or demo they sent, each with a line on what it is (at most 4). */
  projects: { name: string; url?: string; about: string }[];
  /** Degrees aside: certifications, awards, publications (at most 5). */
  credentials: string[];
  at: string;
};

/** "Junior · ~1 yr", "Senior · 8 yrs", "Student", "~2 yrs"; empty when neither is known. */
export function experienceLine(p: Pick<HiringProfile, "level" | "years">) {
  const y = p.years;
  const years = y === undefined ? "" : y < 1 ? "<1 yr" : `${Number.isInteger(y) ? "" : "~"}${Math.round(y)} ${Math.round(y) === 1 ? "yr" : "yrs"}`;
  return [p.level, years].filter(Boolean).join(" · ");
}

/** The card's line: where they are, how experienced, and where they work now (or studied). */
export function profileLine(p: HiringProfile) {
  const now = p.roles[0] ? `${p.roles[0].title ? `${p.roles[0].title} at ` : ""}${p.roles[0].org}` : p.schools[0]?.name;
  return [p.location, experienceLine(p), now].filter(Boolean).join(" · ");
}

/** One message in the conversation: theirs, or a reply. */
export type HiringMessage = { at: string; from: "candidate" | "person"; text: string; subject?: string; mailId?: string; link?: string };

export type HiringSource = "gmail" | "outlook" | "linkedin" | "beeper" | "other";

export type Candidate = {
  /** HC-1, HC-2… */
  key: string;
  name: string;
  email?: string;
  /** A phone, a handle, or the chat it came in (LinkedIn). */
  contact?: string;
  /** A listed role's id, or a bucket (internship, general). */
  role: string;
  /** What they asked for, in their words (a subject line, a sentence). */
  aim: string;
  source: HiringSource;
  /** The account it reached, or the chat network's name. */
  account?: string;
  /** Where they are (a city, a country), when known: their mail, resume or profile says so. */
  location?: string;
  /** The first message in Gmail or Outlook itself. */
  mailLink?: string;
  receivedAt: string;
  /** The first message: its mail id and its link, or the chat it came in and the chat's network (a reply's channel). */
  mailId?: string;
  chatId?: string;
  network?: string;
  link?: string;
  subject?: string;
  /** The first message's id in an archive of whoever brings them in. */
  archiveId?: string;
  links: HiringLink[];
  files: HiringFile[];
  /** Who they are at a glance (location, experience, roles, schools, projects, credentials), read from what they sent. */
  profile?: HiringProfile;
  /** The screening note: who they are, the signal, the fit. The agent writes it. */
  summary?: { text: string; by: HiringActor; at: string; /** What makes them strong, in one line, and where it can be seen. */ proof?: { text: string; url?: string } };
  stage: HiringStage;
  stageAt: string;
  /** When they came to the first call; null: not since screening. The store sets it (atFirst). */
  firstAt?: string | null;
  stageBy: HiringActor;
  /** When a person asked for a screening; cleared when the note lands. */
  screenRequestedAt?: string;
  /** When a person asked for a rejection, the Outbox item it was drafted in, and when it was sent (they're Rejected then). */
  rejection?: { requestedAt?: string; outbox?: string; at?: string; /** When it goes out by itself, once it is approved. */ goesAt?: string; sentAt?: string };
  /** When a person wanted what waits to go out to them, a no or an invite, stopped; until it is. */
  stopAt?: string;
  /** The invite a person asked for on the page, until it is in the Outbox. `standard`: in the file's own words, which they said yes to with that. Others are theirs, or changed. */
  inviteAsked?: { at: string; to: string; subject?: string; text: string; standard?: true };
  /** The invite a person wrote last, once it isn't asked for any more: kept until one is sent, as it may not be filed, or be taken back. */
  inviteWords?: { subject?: string; text: string };
  /** What a person asked that couldn't be done, and why, until that is asked again or done. */
  refused?: Partial<Record<HiringAsk, { why: string; at: string }>>;
  /** The invite in the Outbox: its item there, and when it was sent. */
  interview?: { outbox: string; at: string; /** When it goes out by itself. */ goesAt?: string; sentAt?: string };
  /** What happened with them, by its time: where they stand comes from it (progress.ts). */
  happened?: Happened[];
  /** Where the person and their agent talk about them: an address. */
  conversation?: string;
  notes?: string;
  messages: HiringMessage[];
  createdAt: string;
  createdBy: HiringActor;
};

/** What a person asks for with a candidate. */
export const HIRING_ASKS = ["screen", "reject", "invite", "stop"] as const;
export type HiringAsk = (typeof HIRING_ASKS)[number];

/** A candidate as the list has them, without what they wrote. `rev` is another one after each change. */
export type Listed = Omit<Candidate, "messages" | "notes" | "inviteAsked" | "inviteWords"> & { inviteAskedAt?: string; /** Of one who is decided: how their notes begin. */ reason?: string; rev: number };

/** What is this file's own. `agent`: the agent's name. `links`: the job pages. `booking`: where an invited one picks a time. `calls`: the first and the second call; `invite`: the words that invite to it, after the greeting, and how the person signs. `offer`: what they get after it. `sorts`: the agent decides who comes to the person: those with proof in their note, or whom it says are ready. `approve`: each invite and no waits in the Outbox for the person's OK, and the page has no button that sends by itself. */
export type HiringSettings = { agent?: string; links?: { label: string; url: string }[]; booking?: string; signature?: string; calls?: { name: string; minutes?: number; invite?: string }[]; offer?: string; sorts?: boolean; approve?: boolean };

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};
/** The hosts of our own pages, which are never a candidate's. */
export const ownHosts = (settings: HiringSettings, roles: readonly Pick<HiringRole, "url">[]) => [...new Set([...(settings.links ?? []), ...roles, { url: settings.booking ?? "" }].map(({ url }) => hostOf(url)).filter(Boolean))];

/** Someone asking for a job, an internship or a role, in their own words. */
const ASKS: readonly RegExp[] = [
  /\binternships?\b/i,
  /\b(?:job )?application (?:for|to)\b/i,
  /\bapplying (?:for|to)\b/i,
  /\b(?:my|attached(?: is)?(?: my)?|the) (?:resume|résumé|cv)\b/i,
  /\b(?:resume|résumé|cv) (?:is )?attached\b/i,
  /\b(?:any|open|current) (?:roles?|positions?|openings?|opportunit(?:y|ies))\b/i,
  /\b(?:are|r) (?:you|u|y'?all|you guys) (?:currently |still )?hiring\b/i,
  /\bconsider(?:ed)?(?: me)? for\b/i,
  /\b(?:looking|seeking|searching) for (?:a |an )?(?:[\w-]+ ){0,3}(?:roles?|jobs?|positions?|internships?|opportunit(?:y|ies))\b/i,
  /\b(?:seeking|seek) (?:a |an )?(?:[\w-]+ ){0,3}(?:roles?|jobs?|positions?|internships?)\b/i,
  /\bjoin(?:ing)? (?:your|the) team\b/i,
  /\bopen to relocat/i,
  /\b(?:positions?|roles?) (?:and|or) internships?\b/i,
  /\bhow I (?:could|can|might) (?:contribute|join|fit in|be (?:a )?part)\b/i,
];

/** The sentence an ask is in (for chats, which have no subject), trimmed. */
export function askLine(text: string): string {
  const sentences = text.split(/\r?\n\r?\n/).flatMap((part) => part.replace(/\s+/g, " ").trim().split(/(?<=[.!?]) /)).filter(Boolean);
  const hit = sentences.find((s) => ASKS.some((r) => r.test(s))) ?? sentences[0] ?? "";
  return hit.length > 140 ? `${hit.slice(0, 139).trimEnd()}…` : hit;
}

/** A name that may be a page of theirs, with what ends a sentence after it. */
const HOST = /\.(?:com|io|dev|me|ai|app|co|org|net|in|sh|xyz|tech|site|page|so)-*$/i;
const SKIP_HOSTS = /(?:^|\.)(?:google\.com|gmail\.com|googleusercontent\.com|outlook\.com|live\.com|office\.com|microsoft\.com|aka\.ms|calendly\.com|cal\.com|zoom\.us|w3\.org|schema\.org|gstatic\.com|apple\.com|icloud\.com)$/i;

/** A Google redirect's target (`google.com/url?q=…`), else the link as is. */
function unwrap(url: string) {
  try {
    const u = new URL(url);
    if (/(?:^|\.)google\.com$/.test(u.hostname) && u.pathname === "/url") return u.searchParams.get("q") ?? url;
  } catch {}
  return url;
}

/** The most an address kept here has of characters. */
export const MAX_URL = 2000;

/** GitHub, LinkedIn, X and personal sites they linked to (bare `github.com/x` too), at most 8, each once, and none of `ours` (hosts). */
export function linksIn(text: string, ours: readonly string[] = []): HiringLink[] {
  const found: HiringLink[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/(?:https?:\/\/)?([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*)(\/[^\s<>()"'\],]*)?/gi)) {
    const [whole, name, path = ""] = m;
    // A mail address has a host in it, too, and a path with an @ is somebody's name somewhere.
    if (whole.length > MAX_URL || text[m.index - 1] === "@" || text[m.index + whole.length] === "@" || path.includes("@") || !HOST.test(name!)) continue;
    let end = whole.length;
    while (".,;:!?-".includes(whole[end - 1]!)) end--;
    let url = unwrap(whole.slice(0, end));
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      continue;
    }
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    let kind: HiringLinkKind;
    if (host === "github.com") {
      if (!/^\/[\w.-]+/.test(u.pathname)) continue;
      kind = "github";
    } else if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
      if (!/^\/(?:in|pub)\//.test(u.pathname)) continue;
      kind = "linkedin";
    } else if (host === "x.com" || host === "twitter.com") {
      if (!/^\/\w+/.test(u.pathname)) continue;
      kind = "x";
    } else {
      if (SKIP_HOSTS.test(host) || ours.some((o) => host === o || host.endsWith(`.${o}`)) || /\.(?:png|jpe?g|gif|svg|pdf)$/i.test(u.pathname)) continue;
      kind = "site";
    }
    const clean = `https://${host}${u.pathname.replace(/\/+$/, "")}${kind === "site" ? u.search : ""}`;
    // Written out, an address can be many times as long as it stood there.
    if (clean.length > MAX_URL) continue;
    const id = clean.toLowerCase();
    if (seen.has(id)) continue;
    seen.add(id);
    found.push({ kind, url: clean });
    if (found.length >= 8) break;
  }
  return found;
}

/** Links merged: new ones after the ones kept, each once. */
export function mergeLinks(a: readonly HiringLink[], b: readonly HiringLink[]): HiringLink[] {
  const out = [...a];
  for (const l of b) if (!out.some((x) => x.url.toLowerCase() === l.url.toLowerCase())) out.push(l);
  return out;
}

/** A role's or bucket's title. */
export function roleTitle(id: string, roles: readonly Pick<HiringRole, "id" | "title">[]) {
  return roles.find((r) => r.id === id)?.title ?? ROLE_BUCKETS.find((b) => b.id === id)?.title ?? id;
}

export const SOURCE_LABELS: Record<HiringSource, string> = { gmail: "Gmail", outlook: "Outlook", linkedin: "LinkedIn", beeper: "Chat", other: "Other" };

/**
 * The invite to the call they come to (`second`: the second one), written for the editor: the person changes it, then
 * sends. `to`: how it reaches them; empty where there is no mail, chat or address to reply to. `subject`: only of a mail.
 */
export function interviewDraft(c: Pick<Candidate, "name" | "subject" | "aim" | "mailId" | "chatId" | "email">, { booking, signature, calls }: HiringSettings, second = false) {
  const own = calls?.[second ? 1 : 0]?.invite;
  const when = booking ? `Pick any time that works for you here:\n${booking}` : "When would suit you?";
  const words = second ? `Thanks for the call. I'd like to talk again. When would suit you?` : `Thanks for applying. Happy to do a quick 15-minute intro call. ${when}`;
  return {
    to: c.email ?? (c.mailId ? "their mail" : c.chatId ? "their chat" : ""),
    ...((c.mailId || (c.email && !c.chatId)) && { subject: `Re: ${(c.mailId && c.subject) || c.aim}` }),
    text: `${greeting(c.name)}\n\n${own ?? `${words}${signature ? `\n\n${signature}` : ""}`}`,
  };
}
