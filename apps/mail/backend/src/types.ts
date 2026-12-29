// What Mail reads, whatever it reads it from: one small interface, MailSource, with one source today.
//
//   google.ts  the person's Gmail, through the publisher's Google OAuth client or their own, read-only (gmail.readonly),
//              its tokens sealed in this file (apps/shared/google).
//
// Every source only reads. None has a call that sends, drafts, labels, archives, deletes or marks mail read.

/** One message in a list. `id` is "<account's connection>:<provider id>". */
export interface MailSummary {
  id: string;
  threadId?: string;
  date?: string;
  from: string;
  to?: string;
  subject: string;
  snippet?: string;
  labels?: string[];
  unread?: boolean;
  /** The account it is in (an address). */
  account?: string;
}

/** One message to read. `html` is the message's HTML as the source has it: the page sanitizes it before showing it. */
export interface MailMessage extends MailSummary {
  cc?: string;
  replyTo?: string;
  text: string;
  html?: string;
  attachments: { filename: string; mimeType?: string; size?: number }[];
  /** The thread's messages (this one among them), oldest first, headers only. */
  thread: MailSummary[];
  /** The message in its provider's own web app. */
  url?: string;
}

export interface MailAccount {
  account: string;
  kind: string;
  label?: string;
}

/** A place in the mailbox: a label, a folder, or a saved query. `query` is what list() is asked with. */
export interface MailFolder {
  id: string;
  name: string;
  query: string;
}

export interface MailList {
  messages: MailSummary[];
  /** More match than were listed: list()'s `after` for the next page. */
  after?: string;
  /** Accounts that couldn't answer, and why. */
  skipped?: { account: string; error: string }[];
}

export interface MailSource {
  readonly kind: "google";
  accounts(): Promise<MailAccount[]>;
  folders(): Promise<MailFolder[]>;
  /** Newest first. `query` is in the provider's search syntax ("in:inbox", "from:x", words); `after`: an answer's own. */
  list(query: string, limit: number, after?: string): Promise<MailList>;
  message(id: string): Promise<MailMessage>;
}

/** An error whose message is fine to show the person (no mail in it). */
export class MailError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The places every mailbox has, in Gmail's search syntax. */
export const COMMON_FOLDERS: MailFolder[] = [
  { id: "inbox", name: "Inbox", query: "in:inbox" },
  { id: "starred", name: "Starred", query: "is:starred" },
  { id: "important", name: "Important", query: "is:important" },
  { id: "sent", name: "Sent", query: "in:sent" },
  { id: "all", name: "All mail", query: "" },
];
