// Gmail, read-only (gmail.readonly), through the person's Google account signed in from this file: the sign-in is
// appOS's apps' one Google sign-in (apps/shared/google/account.ts, Calendar's too), with Gmail's scope and API (GMAIL).
// Below: Gmail's messages, as Mail shows them.
import type { GoogleAccount, GoogleApp } from "../../../shared/google/account";
import { gmail } from "../../../shared/google/clients";
import { COMMON_FOLDERS, MailError, type MailAccount, type MailFolder, type MailList, type MailMessage, type MailSource, type MailSummary } from "./types";

/** What Mail reads of Google. */
export const GMAIL: GoogleApp = {
  app: "Mail",
  service: "Gmail",
  client: gmail,
  api: "https://gmail.googleapis.com/gmail/v1/users/me",
  whoami: { path: "/profile", field: "emailAddress" },
  notFound: "Gmail has no such message.",
};

// ---- Reading Gmail's messages

type Part = { partId?: string; mimeType?: string; filename?: string; headers?: { name: string; value: string }[]; body?: { size?: number; data?: string; attachmentId?: string }; parts?: Part[] };
type GmailMessage = { id: string; threadId?: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: Part };

const header = (p: Part | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;

/** Gmail's base64url body, decoded in the part's charset (UTF-8 when it names none Workers know). */
function decodeBody(data: string, contentType: string | undefined): string {
  const bin = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const charset = /charset="?([^";\s]+)/i.exec(contentType ?? "")?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** The message's text and HTML bodies (the first of each that isn't a file), and its files. */
export function bodiesOf(root: Part | undefined) {
  let text: string | undefined;
  let html: string | undefined;
  const attachments: MailMessage["attachments"] = [];
  const walk = (p: Part) => {
    const type = (p.mimeType ?? "").toLowerCase();
    if (p.filename) {
      attachments.push({ filename: p.filename, ...(p.mimeType && { mimeType: p.mimeType }), ...(typeof p.body?.size === "number" && { size: p.body.size }) });
      return;
    }
    if (p.body?.data && type === "text/plain" && text === undefined) text = decodeBody(p.body.data, header(p, "Content-Type"));
    else if (p.body?.data && type === "text/html" && html === undefined) html = decodeBody(p.body.data, header(p, "Content-Type"));
    for (const c of p.parts ?? []) walk(c);
  };
  if (root) walk(root);
  return { text, html, attachments };
}

function summaryOf(m: GmailMessage, account: string): MailSummary {
  const p = m.payload;
  const date = m.internalDate ? new Date(Number(m.internalDate)).toISOString() : header(p, "Date");
  return {
    id: `gmail:${m.id}`,
    ...(m.threadId && { threadId: m.threadId }),
    ...(date && { date }),
    from: header(p, "From") ?? "",
    ...(header(p, "To") && { to: header(p, "To") }),
    subject: header(p, "Subject") ?? "",
    ...(m.snippet && { snippet: decodeEntities(m.snippet) }),
    labels: m.labelIds ?? [],
    ...(m.labelIds?.includes("UNREAD") && { unread: true }),
    account,
  };
}

/** Gmail's snippets come HTML-escaped. */
const decodeEntities = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e] ?? _);

const GMAIL_ID = /^[A-Za-z0-9]{6,64}$/;
const META = ["From", "To", "Subject", "Date"].map((h) => `metadataHeaders=${h}`).join("&");

export class GoogleSource implements MailSource {
  readonly kind = "google";
  constructor(private readonly google: GoogleAccount) {}

  async #account() {
    return (await this.google.account()) ?? "Gmail";
  }

  async accounts(): Promise<MailAccount[]> {
    return [{ account: await this.#account(), kind: "google" }];
  }

  async folders(): Promise<MailFolder[]> {
    const r = (await this.google.get("/labels")) as { labels?: { id: string; name: string; type?: string }[] };
    const own = (r.labels ?? []).filter((l) => l.type === "user").sort((a, b) => a.name.localeCompare(b.name));
    return [...COMMON_FOLDERS, ...own.map((l) => ({ id: `label:${l.id}`, name: l.name, query: `label:${l.name.replace(/[\s"]+/g, "-")}` }))];
  }

  async list(query: string, limit: number, after?: string): Promise<MailList> {
    const account = await this.#account();
    const q = new URLSearchParams({ maxResults: String(limit), ...(query && { q: query }), ...(after && { pageToken: after }) });
    const r = (await this.google.get(`/messages?${q}`)) as { messages?: { id: string }[]; nextPageToken?: string };
    const messages = await Promise.all((r.messages ?? []).map((m) => this.google.get(`/messages/${m.id}?format=metadata&${META}`) as Promise<unknown> as Promise<GmailMessage>));
    return { messages: messages.map((m) => summaryOf(m, account)), ...(r.nextPageToken && { after: r.nextPageToken }) };
  }

  async message(id: string): Promise<MailMessage> {
    const own = id.startsWith("gmail:") ? id.slice(6) : "";
    if (!GMAIL_ID.test(own)) throw new MailError("invalid", "That isn't a Gmail message id.");
    const account = await this.#account();
    const m = (await this.google.get(`/messages/${own}?format=full`)) as unknown as GmailMessage;
    const { text, html, attachments } = bodiesOf(m.payload);
    let thread: MailSummary[] = [];
    if (m.threadId && GMAIL_ID.test(m.threadId)) {
      const t = (await this.google.get(`/threads/${m.threadId}?format=metadata&${META}`).catch(() => ({}))) as { messages?: GmailMessage[] };
      thread = (t.messages ?? []).map((x) => summaryOf(x, account));
    }
    const cc = header(m.payload, "Cc");
    const replyTo = header(m.payload, "Reply-To");
    return {
      ...summaryOf(m, account),
      ...(cc && { cc }),
      ...(replyTo && { replyTo }),
      text: text ?? "",
      ...(html && { html }),
      attachments,
      thread,
      url: `https://mail.google.com/mail/u/${encodeURIComponent(account)}/#all/${own}`,
    };
  }
}
