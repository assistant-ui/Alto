// What a community is, for its host (host.ts) and its page (../../src/main.tsx) alike. Plain, so the page takes it
// without the host's code.

/** The person's role on the file, as Alto grants it: the owner, an editor (a member or an admin), a viewer (a guest). */
export type Role = "owner" | "editor" | "viewer";

/** The community itself: its name (the file's title), what it is about, and the channel new members land in. */
export type Community = { name: string; about: string; welcome: string; at: number };

/** A group of channels in the sidebar, in `pos` order. */
export type Category = { id: string; name: string; pos: number };

/**
 * A channel of messages. `category` is null for one above every category. `adminsOnly`:
 * only the owner and admins post in it. `slow`: slow mode, the seconds one person waits between two messages in it (0:
 * none; the owner and admins never wait). `last`: its newest message, for unread (its `n` against the reader's marker).
 */
export type Channel = {
  id: string;
  name: string;
  topic: string;
  category: string | null;
  pos: number;
  adminsOnly: boolean;
  slow: number;
  at: number;
  last?: { id: string; n: number; author: string };
};

/**
 * Someone who is or was on the file: their id, name and picture (Alto's profiles), their role (null once they left or
 * were removed: kept so their messages keep a name), whether they are an admin, and when they joined.
 */
export type Member = { id: string; name?: string; image?: string; role: Role | null; admin: boolean; joinedAt?: number };

/**
 * Someone an admin removed: the file refuses them until the owner lets them back in. `onFile`: Alto still has them on
 * it, which only the owner can end (their page does, alto.liveWorkers.revoke).
 */
export type Removed = { name?: string; at: number; onFile: boolean };

/** A message pinned in its channel. */
export type Pin = { channel: string; message: string; by: string; at: number };

/**
 * The page's state. `reads`: read markers by user, then by stream (a channel's id): the `n` of the newest message they
 * have read. Each page receives only its own person's (the host's read filter). `here`: who has the community open now.
 * `removed`: who was removed, by id, for the owner's pages alone (null for anyone else's).
 */
export type State = {
  community: Community;
  categories: Category[];
  channels: Channel[];
  members: Member[];
  pins: Pin[];
  reads: Record<string, Record<string, number>>;
  here: string[];
  removed: Record<string, Removed> | null;
};

/** The words a reply quotes: the start of the message it answers and how many files it has, or that it was deleted. */
export type Quote = { id: string; author: string; authorKind: AuthorKind; text: string; files?: number; deleted?: true };

/**
 * A file on a message; its bytes are at /files/<id> (files.ts). `type` is what its bytes are: a picture's, or
 * application/octet-stream for everything else. `w`, `h`: a picture's size, to keep its room while it loads; one
 * without them is shown as any other file.
 */
export type Attachment = { id: string; name: string; type: string; size: number; w?: number; h?: number };

export type AuthorKind = "person" | "agent" | "system";

/** One emoji on a message, and who reacted with it, the first one first. */
export type Reaction = { emoji: string; users: string[] };

/**
 * One message. `n` orders them (the file's own count). A system message's `text` is what happened ("joined", "left",
 * "removed") and its `author` who it happened to. `deleted`: kept as "Message deleted" because a reply quotes it.
 */
export type Message = {
  id: string;
  n: number;
  channel: string;
  authorKind: AuthorKind;
  author: string;
  text: string;
  at: number;
  editedAt?: number;
  replyTo?: string;
  reply?: Quote;
  reactions?: Reaction[];
  files?: Attachment[];
  deleted?: true;
};

/** A stream's document: its newest messages, oldest first, and whether older ones are kept (history reads them). */
export type Stream = { messages: Message[]; more: boolean };

/** The protocol a stream's document is keyed under (by its channel's id): Statewire's default, the page's own. */
export const STREAM_PROTOCOL = "default";

/** How many of a stream's newest messages its document holds, and the most history answers at once. */
export const STREAM_SIZE = 100;

export const LIMITS = { channels: 100, categories: 20, chars: 4000, name: 32, categoryName: 40, communityName: 60, about: 300, topic: 300, reactions: 20, pins: 50, files: 10, fileBytes: 25 * 1024 * 1024, fileName: 120 } as const;

/** Slow mode's waits, in seconds; 0 is off. */
export const SLOW = [0, 5, 30, 60, 300] as const;

/** A file is sent in parts of this many bytes, the most one request carries. */
export const FILE_PART = 1024 * 1024;

/** A thing's id, which whoever makes it picks: letters, digits, dashes and underscores. */
export const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** A channel's name as it is kept: lowercase, a dash for each run of spaces, only letters, digits, dashes and underscores. */
export function channelName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_-]/gu, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * A file's name as it is kept: no folders, and none of the characters that hide or turn around what it says (control
 * and direction marks); a long one loses its middle, never its extension.
 */
export function fileName(raw: string): string {
  const name = [...raw.replace(/^.*[/\\]/s, "").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").trim().replace(/^\.+$/, "")];
  if (name.length > LIMITS.fileName) name.splice(LIMITS.fileName - 21, name.length - LIMITS.fileName + 1, "…");
  return name.join("") || "file";
}
