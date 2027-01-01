// Resumable frame-upload engine and Tracelake HTTP remote clients.
import { createHash, randomUUID } from "node:crypto";
import { bearer, forgetToken } from "../../../packages/cli/src/auth.ts";
import { fileFetch } from "./file-grant.ts";
import { limitOf, nextFrame, startOf, wholeHash, type Wholes } from "./frames.ts";
import { projectOf, sessionsOf, type LocalFile } from "./local-stores.ts";

/** An Antigravity conversation changed this recently is still running: its store waits for the next run. */
const SETTLE_MS = 2 * 60_000;

/** What the importer asks of the Tracelake file: its routes (backend/src/index.ts). */
export interface Remote {
  held(machine: string): Promise<{ files: { agent: string; path: string; size: number; tail: string; upload?: string }[]; dropped?: { agent: string; session: string }[]; stored: number; blobs: number }>;
  /**
   * Answers the size after the frame, { offset } on conflict (resume a log, yield a whole file), or { dropped }
   * when its session was deleted.
   */
  append(machine: string, file: LocalFile, offset: number, frame: Buffer, upload?: string): Promise<{ size: number } | { offset: number } | { dropped: true }>;
}

export class Full extends Error {}
/** The file won't take this machine name: not a name, or another member imports under it. */
export class NameRefused extends Error {}

export interface Report {
  sessions: number;
  files: number;
  changed: number;
  raw: number;
  sent: number;
  frames: number;
  skipped: number;
  full?: string;
  /** When the file was full: about how many raw bytes this machine still had to send (from sizes, before compressing). */
  left?: number;
}

/** The raw bytes past what the file holds, over every session since `since`: what a full file still lacks room for. */
function pendingRaw(files: LocalFile[], held: Map<string, { size: number }>, since?: number): number {
  let n = 0;
  for (const session of sessionsOf(files, since)) for (const f of session) n += Math.max(0, f.size - (held.get(`${f.agent}\n${f.path}`)?.size ?? 0));
  return n;
}

/**
 * Sends every file's new bytes, sessions newest first. Stops at the first refusal that says the Tracelake file is full
 * (Report.full); any other failure throws, and a rerun resumes.
 */
export async function importAll(remote: Remote, local: LocalFile[], options: { machine: string; since?: number; say?: (line: string) => void; wholes?: Wholes; sending?: () => unknown }): Promise<Report> {
  const wholes = options.wholes ?? {};
  const say = options.say ?? (() => {});
  const now = Date.now();
  const { files: heldList, dropped = [] } = await remote.held(options.machine);
  options.sending?.();
  // Sessions deleted on the page: nothing of them is sent, nor counted as still to send.
  const deleted = new Set(dropped.map((d) => `${d.agent}\n${d.session}`));
  const files = local.filter((f) => !deleted.has(`${f.agent}\n${f.session}`));
  const held = new Map(heldList.map((h) => [`${h.agent}\n${h.path}`, h]));
  const report: Report = { sessions: 0, files: 0, changed: 0, raw: 0, sent: 0, frames: 0, skipped: 0 };
  for (const session of sessionsOf(files, options.since)) {
    report.sessions++;
    let sessionRaw = 0;
    for (const file of session) {
      report.files++;
      if (file.agent === "antigravity-cli" && now - Math.max(...session.map((f) => f.mtime)) < SETTLE_MS) {
        report.skipped++;
        continue;
      }
      let limit = limitOf(file);
      const was = held.get(`${file.agent}\n${file.path}`);
      // The file holds more than this scan saw: another run sent what the file has grown by since. Look again before
      // sending it whole, which would put the older bytes back.
      if (was && was.size > limit) limit = limitOf(file, true);
      let start = startOf(file, limit, was);
      const key = `${file.agent}\n${file.path}`;
      if (!file.log && start > 0) {
        // Held whole and as sent (its time, else its bytes, the same): nothing to send. Otherwise all of it again.
        const sent = wholes[key];
        const same = start === limit && !!was?.upload && was.upload === sent?.upload && sent.size === limit && (sent.mtime === file.mtime || sent.hash === wholeHash(file.abs, limit));
        if (same && sent.mtime !== file.mtime) wholes[key] = { ...sent, mtime: file.mtime };
        start = same ? limit : 0;
      }
      if (start >= limit) continue;
      report.changed++;
      // The bytes of a file sent whole, as sent.
      const upload = file.log ? undefined : randomUUID();
      const whole = upload ? createHash("sha256") : undefined;
      for (let guard = 0; start < limit && guard < 100_000; guard++) {
        const { raw, frame, bytes } = nextFrame(file, start, limit);
        let answer;
        try {
          answer = await remote.append(options.machine, file, start, frame, upload);
        } catch (error) {
          if (error instanceof Full) {
            report.full = error.message;
            report.left = pendingRaw(files, held, options.since);
            return report;
          }
          throw error;
        }
        if ("dropped" in answer || (!file.log && "offset" in answer)) {
          // Deleted on the page, or a whole file refused. Restarting here could make two uploads replace each other forever.
          report.changed--;
          break;
        }
        if ("offset" in answer) {
          // The file holds another length than asked after (another run, or a frame it lost): go from what it holds.
          if (answer.offset > limit) limit = limitOf(file, true);
          start = answer.offset ? startOf(file, limit, { size: answer.offset, tail: await heldTail(remote, options.machine, file) }) : 0;
          continue;
        }
        start += raw;
        whole?.update(bytes);
        if (upload && whole && start >= limit) {
          wholes[key] = { upload, size: limit, mtime: file.mtime, hash: whole.digest("hex") };
        }
        // What the file holds now, so what is still to send (pendingRaw) counts from it, a file sent again from 0 too.
        held.set(key, { agent: file.agent, path: file.path, tail: "", ...held.get(key), size: start });
        report.frames++;
        report.raw += raw;
        report.sent += frame.length;
        sessionRaw += raw;
      }
    }
    if (sessionRaw) say(`${session[0]!.agent} ${session[0]!.session.slice(0, 8)} ${projectOf(session[0]!)}: +${mb(sessionRaw)}`);
  }
  return report;
}

/** The tail hash the file holds for one file, asked again after it refused an offset. */
async function heldTail(remote: Remote, machine: string, file: LocalFile): Promise<string> {
  const { files } = await remote.held(machine);
  return files.find((h) => h.agent === file.agent && h.path === file.path)?.tail ?? "";
}

export const mb = (n: number) => `${(n / 1e6).toFixed(n < 1e7 ? 2 : 0)} MB`;

/** The Tracelake file at its CLI URL, signed in as the Alto CLI is: its routes over HTTP. */
export function remoteAt(url: string): Remote {
  const entry = { url, name: "tracelake" };
  return remoteOver(async (path, init = {}) => {
    for (let attempt = 0; ; attempt++) {
      const token = await bearer(entry, fetch);
      const res = await fetch(`${url}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` } });
      if (res.status === 401 && attempt === 0) {
        forgetToken(entry);
        continue;
      }
      return res;
    }
  });
}

/** The file's routes over any way of calling them (`call` sends a request to one of its paths): what each answer means. */
function remoteOver(call: (path: string, init?: RequestInit) => Promise<Response>): Remote {
  const fail = async (res: Response) => {
    const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
    return new (body.error === "bad-machine" || body.error === "not-yours" ? NameRefused : Error)(`Tracelake answered ${res.status}${body.message ? `: ${body.message}` : ""}`);
  };
  return {
    async held(machine) {
      const res = await call(`/api/files?machine=${encodeURIComponent(machine)}`);
      if (!res.ok) throw await fail(res);
      return (await res.json()) as Awaited<ReturnType<Remote["held"]>>;
    },
    async append(machine, file, offset, frame, upload) {
      const q = new URLSearchParams({ machine, agent: file.agent, path: file.path, offset: String(offset) });
      if (upload) q.set("upload", upload);
      const res = await call(`/api/append?${q}`, { method: "POST", headers: { "content-type": "application/zstd" }, body: new Uint8Array(frame) });
      if (res.status === 409) return { offset: Number(((await res.json()) as { size?: number }).size ?? 0) };
      if (res.status === 410) return { dropped: true };
      if (res.status === 507) throw new Full(((await res.json().catch(() => ({}))) as { message?: string }).message ?? "The Tracelake file is full.");
      if (!res.ok) throw await fail(res);
      return (await res.json()) as { size: number };
    },
  };
}

/** The Tracelake file at `resource` (`<address>/api`), signed in to that file alone (file-grant.ts). */
export const remoteOfFile = (resource: string): Remote => {
  const call = fileFetch(resource);
  return remoteOver((path, init) => call(path.replace(/^\/api/, ""), init));
};
