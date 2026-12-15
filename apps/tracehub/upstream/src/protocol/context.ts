// A copy of assistant-ui/tracehub src/protocol/context.ts at e5ddbad8f94445b78a6d579c72264dc815c64c68: change it there, then pnpm tracehub:sync.
export interface ContextMessage {
  id: string;
  author: string;
  text: string;
  at: string;
  // Only when it differs from the conversation's.
  url?: string;
  // The API emptied the text because it looks sensitive.
  withheld?: true;
  // The text in English, when it is in another language (set on read).
  translation?: { from: string; text: string };
}

export interface ContextConversation {
  // "<provider>:<id>", or "manual:<16 hex>" for messages read from a file.
  ref: string;
  title?: string;
  url?: string;
  messages: ContextMessage[];
}

// What a provider prints, and what `context add --from` reads.
export interface ContextEntry {
  id?: string;
  author: string;
  text: string;
  at: string;
  source: { kind: string; url?: string; label?: string };
}

const MAX_TEXT = 32_000;
const MAX_MESSAGES = 1000;
export const MAX_CONVERSATIONS = 20;

export const PROVIDER_NAME = /^[a-z][a-z0-9-]{0,39}$/;
// No leading "-", so an id can never pass for a flag of the provider.
const CONTEXT_ID = /^[A-Za-z0-9._:/#@][A-Za-z0-9._:/#@-]{0,199}$/;
const MESSAGE_ID = /^[A-Za-z0-9._:/#@-]{1,200}$/;

interface ContextRef {
  provider: string;
  id: string;
}

export function parseContextRef(raw: string): ContextRef | undefined {
  const at = raw.indexOf(":");
  if (at < 0) return undefined;
  const provider = raw.slice(0, at);
  const id = raw.slice(at + 1);
  return PROVIDER_NAME.test(provider) && CONTEXT_ID.test(id)
    ? { provider, id }
    : undefined;
}

const isString = (value: unknown): value is string => typeof value === "string";
const isTime = (value: unknown): value is string =>
  isString(value) && !Number.isNaN(Date.parse(value));
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseUrl(value: unknown): string | undefined {
  if (!isString(value)) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function parseAuthor(value: unknown): string | undefined {
  return isString(value) && value.trim() && value.length <= 100
    ? value.trim()
    : undefined;
}

function parseMessage(raw: unknown): ContextMessage | undefined {
  if (!isObject(raw)) return undefined;
  const { id, text, at, url } = raw;
  const author = parseAuthor(raw["author"]);
  if (!isString(id) || !MESSAGE_ID.test(id) || !author) return undefined;
  if (!isString(text) || !isTime(at)) return undefined;
  if (url !== undefined && !parseUrl(url)) return undefined;
  const href = parseUrl(url);
  return {
    id,
    author,
    text: text.slice(0, MAX_TEXT),
    at: new Date(at).toISOString(),
    ...(href ? { url: href } : {}),
  };
}

function parseConversation(raw: unknown): ContextConversation | undefined {
  if (!isObject(raw) || !isString(raw["ref"])) return undefined;
  const ref = raw["ref"];
  if (!parseContextRef(ref)) return undefined;
  const { title, url } = raw;
  if (title !== undefined && !isString(title)) return undefined;
  if (url !== undefined && !parseUrl(url)) return undefined;
  if (!Array.isArray(raw["messages"])) return undefined;
  if (raw["messages"].length > MAX_MESSAGES) return undefined;
  const messages = raw["messages"].map(parseMessage);
  if (!messages.every((m) => m !== undefined)) return undefined;
  const ids = new Set(messages.map((m) => m!.id));
  if (ids.size !== messages.length) return undefined;
  const href = parseUrl(url);
  return {
    ref,
    ...(title ? { title: title.slice(0, 200) } : {}),
    ...(href ? { url: href } : {}),
    messages: messages as ContextMessage[],
  };
}

// A list of conversations with distinct refs.
export function parseContext(raw: unknown): ContextConversation[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_CONVERSATIONS) return undefined;
  const parsed = raw.map(parseConversation);
  if (!parsed.every((c) => c !== undefined)) return undefined;
  const conversations = parsed as ContextConversation[];
  return new Set(conversations.map((c) => c.ref)).size === conversations.length
    ? conversations
    : undefined;
}

// A provider's output, or the file of `context add --from`. Entries
// without an id need one from `idOf` (the CLI hashes their content).
export function parseContextEntries(
  raw: unknown,
  idOf: (entry: Omit<ContextEntry, "id">) => string,
): (ContextEntry & { id: string })[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_MESSAGES) return undefined;
  const entries: (ContextEntry & { id: string })[] = [];
  for (const item of raw) {
    if (!isObject(item) || !isObject(item["source"])) return undefined;
    const { text, at, source } = item as Record<string, unknown> & {
      source: Record<string, unknown>;
    };
    const author = parseAuthor(item["author"]);
    if (!author || !isString(text) || !isTime(at)) return undefined;
    const kind = source["kind"];
    if (!isString(kind) || !PROVIDER_NAME.test(kind)) return undefined;
    if (source["url"] !== undefined && !parseUrl(source["url"]))
      return undefined;
    if (source["label"] !== undefined && !isString(source["label"]))
      return undefined;
    const url = parseUrl(source["url"]);
    const label = isString(source["label"])
      ? source["label"].slice(0, 200)
      : "";
    const entry: Omit<ContextEntry, "id"> = {
      author,
      text: text.slice(0, MAX_TEXT),
      at: new Date(at).toISOString(),
      source: { kind, ...(url ? { url } : {}), ...(label ? { label } : {}) },
    };
    const id = item["id"] === undefined ? idOf(entry) : item["id"];
    if (!isString(id) || !MESSAGE_ID.test(id)) return undefined;
    entries.push({ id, ...entry });
  }
  return new Set(entries.map((e) => e.id)).size === entries.length
    ? entries
    : undefined;
}

// Conversations by ref, each message once by id (a later one replaces),
// in time order; the title and url of the latest.
export function mergeConversations(
  lists: ContextConversation[][],
): ContextConversation[] {
  const byRef = new Map<string, ContextConversation>();
  for (const list of lists)
    for (const c of list) {
      const known = byRef.get(c.ref);
      const messages = new Map(
        (known?.messages ?? []).map((m) => [m.id, m] as const),
      );
      for (const m of c.messages) messages.set(m.id, m);
      const title = c.title ?? known?.title;
      const url = c.url ?? known?.url;
      byRef.set(c.ref, {
        ref: c.ref,
        ...(title ? { title } : {}),
        ...(url ? { url } : {}),
        messages: [...messages.values()].sort((a, b) =>
          a.at.localeCompare(b.at),
        ),
      });
    }
  return [...byRef.values()];
}
