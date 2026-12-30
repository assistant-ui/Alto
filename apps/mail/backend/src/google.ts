// Gmail, read-only (gmail.readonly), through the person's Google account signed in from this file: the sign-in is
// Alto's apps' one Google sign-in (Calendar's too), with Gmail's scope and API (GMAIL).
// Below: Gmail's messages, as Mail shows them.
import type { GoogleAccount, GoogleApp } from "../../../shared/google/account";
import { gmail } from "../../../shared/google/clients";
import { COMMON_FOLDERS, MailError, type MailAccount, type MailBody, type MailFolder, type MailList, type MailMessage, type MailPart, type MailSource, type MailSummary } from "./types";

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
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const charset = /charset="?([^";\s]+)/i.exec(contentType ?? "")?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

type Words = { text?: string; html?: string };
const isWords = (p: MailPart): p is Words => !p.message;

/** Plain text as HTML, for words that stand in for an HTML form. */
const asHtml = (text = "") => `<div style="white-space:pre-wrap">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</div>`;

/**
 * One of several forms of the same words (alternative), or a body and what it uses (related): the first form with HTML,
 * with the first plain one as its text. A message inside only one of the forms is kept.
 */
function oneForm(forms: MailPart[][]): MailPart[] {
  const html = forms.find((f) => f.some((p) => isWords(p) && p.html !== undefined));
  const text = forms.find((f) => f.some((p) => isWords(p) && p.text !== undefined));
  let one = html ?? text ?? [];
  if (html && text && html !== text) {
    const plain = text.flatMap((p) => (isWords(p) && p.text !== undefined ? [p.text] : [])).join("\n");
    const first = html.findIndex(isWords);
    one = html.map((p, i) => (isWords(p) ? { html: p.html ?? asHtml(p.text), ...(i === first && { text: plain }) } : p));
  }
  if (one.some((p) => p.message)) return one;
  return [...one, ...(forms.find((f) => f.some((p) => p.message)) ?? []).filter((p) => p.message)];
}

/**
 * What a message says, in order, and its files. Its words can come in several parts, as with a file put between two
 * paragraphs. A message inside it (one it forwards, one that couldn't be delivered) can be anybody's: it is a part of
 * its own, with its own parts and files, never mixed with the words around it.
 * What this returns is kept: a change to it takes a new MESSAGES in index.ts.
 */
function bodyOf(root: Part | undefined): MailBody {
  const attachments: MailBody["attachments"] = [];
  const walk = (p: Part): MailPart[] => {
    const type = (p.mimeType ?? "").toLowerCase();
    if (p.filename) {
      attachments.push({ filename: p.filename, ...(p.mimeType && { mimeType: p.mimeType }), ...(typeof p.body?.size === "number" && { size: p.body.size }) });
      return [];
    }
    if (type === "message/rfc822" || type === "message/global") {
      const inner = p.parts?.[0];
      const said = (name: string) => header(inner, name);
      return [{ message: { from: said("From"), subject: said("Subject"), date: said("Date"), ...bodyOf(inner) } }];
    }
    if (p.body?.data && type === "text/plain") return [{ text: decodeBody(p.body.data, header(p, "Content-Type")) }];
    if (p.body?.data && type === "text/html") return [{ html: decodeBody(p.body.data, header(p, "Content-Type")) }];
    const parts = (p.parts ?? []).map(walk).filter((said) => said.length);
    // Under any other type (mixed, report, signed), every part, in order.
    return /^multipart\/(alternative|related)$/.test(type) ? oneForm(parts) : parts.flat();
  };
  return { parts: root ? walk(root) : [], attachments };
}

/**
 * A body as one plain text, where a line says where each message inside starts and ends. Mail's page before Dec 30, 2026
 * shows only this, so it says something for words that came as HTML only.
 */
function textOf({ parts }: MailBody): string {
  const words = parts.flatMap((p) => (isWords(p) && p.text !== undefined ? [p.text] : []));
  const said = parts.map((p) => {
    if (!p.message) return p.text ?? "";
    const { from, subject } = p.message;
    return `\n---------- A message inside this one starts. It says it is from: ${from ?? "nobody"}. Subject: ${subject ?? "none"} ----------\n\n${textOf(p.message)}\n\n---------- The message inside ends ----------\n`;
  });
  if (!words.length) said.unshift("(These words came with formatting only. Reload Mail to see them.)");
  return said.filter(Boolean).join("\n");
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
    const body = bodyOf(m.payload);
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
      ...body,
      text: textOf(body),
      thread,
      url: `https://mail.google.com/mail/u/${encodeURIComponent(account)}/#all/${own}`,
    };
  }
}
