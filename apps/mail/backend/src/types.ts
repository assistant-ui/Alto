// What Mail reads, whatever it reads it from: one small interface, MailSource, with two sources today.
//
//   host.ts    the host's own mail (env.appos.host.call("mail.*")): nomOS offers it, every account it already syncs,
//              with no sign-in in this app.
//   google.ts  the person's own Gmail, through their own Google OAuth client (bring your own: its id and secret, from
//              their own Google Cloud project), read-only (gmail.readonly), its tokens sealed in this file (vault.ts).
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
  /** More match than were listed. */
  more?: boolean;
  /** Accounts that couldn't answer, and why. */
  skipped?: { account: string; error: string }[];
}

export interface MailSource {
  readonly kind: "host" | "google";
  accounts(): Promise<MailAccount[]>;
  folders(): Promise<MailFolder[]>;
  /** Newest first. `query` is in the provider's search syntax ("in:inbox", "from:x", words). */
  list(query: string, limit: number): Promise<MailList>;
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

/** The places every source has: they read the same in Gmail's and Outlook's search (nomOS maps in: for Outlook). */
export const COMMON_FOLDERS: MailFolder[] = [
  { id: "inbox", name: "Inbox", query: "in:inbox" },
  { id: "starred", name: "Starred", query: "is:starred" },
  { id: "important", name: "Important", query: "is:important" },
  { id: "sent", name: "Sent", query: "in:sent" },
  { id: "all", name: "All mail", query: "" },
];
