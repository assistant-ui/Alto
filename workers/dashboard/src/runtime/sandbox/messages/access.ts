import type { Access } from "../../backend/access";
import { accountNow, onAccount } from "../../../account/session";
import type { Role } from "../../../lib/live-workers/model";
import type { LiveFile } from "../../../files/livefile/records";
import { tellRefused } from "../../../lib/guest";
import { DAY_OVER } from "../../../../../../packages/protocol/src/guest-calls";
import type { FramePost } from "../sandbox-frame";
import type { EmbedOf } from "../embeds";
import type { LaunchHandlers, AccessProblem } from "../sandbox";

/** How long a draft made without an account may not answer before anything is said. */
const LATE_MS = 10_000;
/** What keeps a file not read yet from opening until something changes; the rest passes, and an app may show what it kept of the file meanwhile. */
const SHUT = new Set<AccessProblem | null>(["signed-out", "not-member", "missing"]);

export function frameAccess({ liveFile, embed, onAccess, onRestart, startNow, post, signal }: {
  liveFile?: LiveFile;
  embed?: EmbedOf;
  onAccess?: LaunchHandlers["onAccess"];
  onRestart?: () => void;
  startNow(): Promise<void>;
  post: FramePost;
  signal: AbortSignal;
}) {
  // What the backend calls last found about the person's access (onAccess).
  let problem: AccessProblem | null = null;
  // Whether the frame's file has answered it.
  let read = false;
  const unread = () => !read && !!liveFile?.actor && SHUT.has(problem);
  const found = (next: AccessProblem | null) => {
    if (next === problem) return;
    problem = next;
    onAccess?.(next, unread(), startNow);
  };

  // Signed in since, from another tab: signed out is over, though the app may make no call whose answer says so.
  let signedIn = accountNow().status === "signed-in";
  const offAccount = onAccount(() => {
    const was = signedIn;
    signedIn = accountNow().status === "signed-in";
    if (!signedIn || was) return;
    // The app gave up on a file it couldn't read: it starts over.
    if (problem === "signed-out" && unread()) onRestart?.();
    else if (problem === "signed-out" || problem === "sign-in-required") found(null);
  });
  let late: ReturnType<typeof setTimeout> | undefined;

  // The person's role in each LiveWorker this frame's calls reached, as the last answer said (null: not on it). The
  // first role heard is no change; a role after none (granted) is, and so is none after anything.
  const roles = new Map<string, Role | null>();
  const heard = (liveWorker: string, heardRole: Role | null) => {
    // A file another app shows hears itself a viewer at most, as its host caps its calls (embed.role).
    const role = heardRole && embed?.role ? "viewer" : heardRole;
    const was = roles.get(liveWorker);
    roles.set(liveWorker, role);
    if (role !== was && (role === null || was !== undefined)) post({ type: "alto:access", actor: liveWorker, role });
  };

  function answered(access: Access) {
    // The person's role in a LiveWorker, as each answer from it says, or none once one finds them not on
    // it (revoked, or they left elsewhere): the page hears each change (alto.onAccess).
    if (access.liveWorker && (access.role || access.state === "not-member")) heard(access.liveWorker, access.role ?? null);
    // And the shell says what's wrong over the frame (AppView): signed out, the wrong account, no answer.
    // Only about the file's own LiveWorkers and one it would make (an app that only lists files signed out says nothing); any
    // answer clears signed out and unreachable, and only one from the file's clears not a member and missing, or
    // anything found while the file never opened (unread): a list that answers signed out says nothing of it.
    // The app's server (route handlers) isn't the file: it sets and clears only its own sign-in-required,
    // never the file's access (not a member, unreachable), which only the file's own calls decide.
    if (access.server) {
      if (access.state === "signed-out") found("sign-in-required");
      else if (access.state === "ok" && problem === "sign-in-required") found(null);
      return;
    }
    // The day's end for a draft made without an account: read-only first, then shut. Its page keeps what it has.
    if (liveFile?.guest && access.liveWorker === liveFile.actor && (access.day || access.role)) tellRefused(liveFile.id, access.day || access.role === "viewer" ? { code: "guest-day", message: DAY_OVER } : undefined);
    const own = !!access.liveWorker && [liveFile?.actor, ...(liveFile?.actors ?? [])].includes(access.liveWorker);
    if (access.day) {
      // The file answers: whatever was said over it, or was about to be, goes, as with any answer of its own.
      if (own) {
        late = void clearTimeout(late);
        found(null);
      }
      return;
    }
    if (own && access.state === "ok") read = true;
    // The cloud may not know for a moment what a draft may do: its page asks again (alto-ui's begun.ts openFile), and
    // nothing is said until that lasts.
    if (own && liveFile?.guest && access.state === "no-answer") return void (late ??= setTimeout(() => signal.aborted || read || found("no-answer"), LATE_MS));
    if (own) late = void clearTimeout(late);
    if (access.state !== "ok") {
      // Once it is read, its app has its own words for a lost connection and a file deleted meanwhile.
      if (read && (access.state === "missing" || access.state === "no-answer")) return;
      if (own || (access.making && access.state === "signed-out")) found(access.state);
    } else if (own || (!unread() && !["not-member", "missing", "needs-account", "needs-start"].includes(problem ?? ""))) found(null);
  }

  return {
    get problem() { return problem; },
    found,
    answered,
    dispose() {
      offAccount();
      clearTimeout(late);
    },
  };
}
