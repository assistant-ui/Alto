// The host's own mail: env.appos.host.call("mail.accounts" | "mail.search" | "mail.message"), which nomOS offers to
// this app alone (nomOS apps/web/server/appos-host/mail-calls.ts), over every account nomOS already syncs. Read-only
// on nomOS's side too: those three are the only mail calls it has. A host without them answers unknown_call.
import { COMMON_FOLDERS, MailError, type MailAccount, type MailFolder, type MailList, type MailMessage, type MailSource, type MailSummary } from "./types";

export type Host = { call(name: string, payload: unknown): Promise<unknown> };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown) => (typeof v === "string" ? v : undefined);

/** A host's answer, or its refusal thrown (a host answers { refused, message }; the cloud's way throws its own). */
async function ask(host: Host, name: string, payload: unknown): Promise<Record<string, unknown>> {
  const a = await host.call(name, payload);
  if (isObj(a) && typeof a.refused === "string") throw new MailError(a.refused, s(a.message) ?? "The host's mail didn't answer.");
  if (!isObj(a)) throw new MailError("bad-answer", "The host's mail answered nothing.");
  return a;
}

/** Whether this host offers mail: it answers mail.accounts rather than unknown_call. */
export async function hostHasMail(host: Host | undefined): Promise<boolean> {
  if (!host) return false;
  try {
    const a = await host.call("mail.accounts", {});
    return !(isObj(a) && a.refused === "unknown_call");
  } catch (e) {
    return !(e instanceof Error && /unknown_call|no-service|no such/i.test(`${(e as { code?: string }).code ?? ""} ${e.message}`));
  }
}

function summary(m: Record<string, unknown>): MailSummary {
  return {
    id: String(m.id),
    ...(s(m.threadId) && { threadId: s(m.threadId) }),
    ...(s(m.date) && { date: s(m.date) }),
    from: s(m.from) ?? "",
    ...(s(m.to) && { to: s(m.to) }),
    subject: s(m.subject) ?? "",
    ...(s(m.snippet) && { snippet: s(m.snippet) }),
    ...(Array.isArray(m.labels) && { labels: m.labels.filter((l): l is string => typeof l === "string") }),
    ...(m.unread === true && { unread: true }),
    ...(s(m.account) && { account: s(m.account) }),
  };
}

export class HostSource implements MailSource {
  readonly kind = "host";
  constructor(private readonly host: Host) {}

  async accounts(): Promise<MailAccount[]> {
    const a = await ask(this.host, "mail.accounts", {});
    return (Array.isArray(a.accounts) ? a.accounts : []).filter(isObj).map((x) => ({ account: s(x.account) ?? s(x.connection) ?? "", kind: s(x.kind) ?? "", ...(s(x.label) && { label: s(x.label) }) }));
  }

  async folders(): Promise<MailFolder[]> {
    return COMMON_FOLDERS;
  }

  async list(query: string, limit: number): Promise<MailList> {
    const a = await ask(this.host, "mail.search", { ...(query && { query }), limit });
    // An account the person switched mail off for is a choice, not a failure: not said.
    const skipped = Array.isArray(a.skipped) ? a.skipped.filter(isObj).filter((x) => x.reason !== "off").map((x) => ({ account: s(x.account) ?? s(x.connection) ?? "", error: s(x.error) ?? "" })) : [];
    return {
      messages: (Array.isArray(a.messages) ? a.messages : []).filter(isObj).map(summary),
      ...(a.more === true && { more: true }),
      ...(skipped.length && { skipped }),
    };
  }

  async message(id: string): Promise<MailMessage> {
    const a = await ask(this.host, "mail.message", { id });
    const m = isObj(a.message) ? a.message : {};
    return {
      ...summary(m),
      ...(s(m.cc) && { cc: s(m.cc) }),
      ...(s(m.replyTo) && { replyTo: s(m.replyTo) }),
      text: s(m.text) ?? "",
      ...(s(m.html) && { html: s(m.html) }),
      attachments: (Array.isArray(m.attachments) ? m.attachments : []).filter(isObj).map((f) => ({ filename: s(f.filename) ?? "file", ...(s(f.mimeType) && { mimeType: s(f.mimeType) }), ...(typeof f.size === "number" && { size: f.size }) })),
      thread: (Array.isArray(m.thread) ? m.thread : []).filter(isObj).map(summary),
      ...(s(m.url)?.startsWith("https://") && { url: s(m.url) }),
    };
  }
}
