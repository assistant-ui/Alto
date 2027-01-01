import type { Access } from "../../backend/access";
import { accountNow, onAccount, onSignIn } from "../../../account/session";
import { personHere, personKnown } from "../../../account/person-here";
import { CLOUD, parseLiveWorkerId, type Role } from "../../../../../../packages/protocol/src/live-workers";
import { getLiveFile, type LiveFile } from "../../../files/livefile/records";
import { DRAFT_DAY_OVER, tellLost, tellRefused } from "../../../lib/guest";
import { DRAFT_ANSWER } from "../../../../../../packages/protocol/src/guest-calls";
import type { FramePost } from "../../../../../../packages/shell/src/sandbox-frame";
import type { EmbedOf } from "../../../../../../packages/shell/src/embeds";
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
  // Whether the frame's file has answered it, and whom: refused as not on it since, that same person was taken off it
  // (lost), where another account never was on it. The sign-in's cookie says whom a file answers, and the file of somebody
  // who was here before may answer while this page still reads who is signed in (account/early.ts). So the person is who is
  // here (personHere: signed in, or here last until that is read), and whoever the sign-in then turns out to be (early).
  // With the sign-in never read, here last stands at both ends: the same browser was let in, and then wasn't. One only out
  // of reach for a moment changes nobody: they are known (personKnown).
  let read = false;
  let readAs: string | null | undefined;
  let early = false;
  // A file with no LiveWorker as its frame starts: its page has all that is in it, whether it has answered yet or not.
  const begins = !liveFile?.actor;
  const unread = () => !read && !!liveFile?.actor && SHUT.has(problem);
  const found = (next: AccessProblem | null) => {
    if (next === problem) return;
    problem = next;
    onAccess?.(next, unread(), startNow, (next === "not-member" || next === "missing") && read && readAs === personHere());
  };

  // Signed in since, from another tab: signed out is over, though the app may make no call whose answer says so.
  let signedIn = accountNow().status === "signed-in";
  const offAccount = onAccount(() => {
    if (early && personKnown()) {
      early = false;
      readAs = personHere();
    }
    const was = signedIn;
    signedIn = accountNow().status === "signed-in";
    // The sign-in ended while the file was open: said over it at once, as the app may only find that it can't connect.
    if (was && read && accountNow().status === "signed-out" && parseLiveWorkerId(liveFile?.actor)?.host === CLOUD) found("signed-out");
    if (!signedIn || was) return;
    // The app gave up on a file it couldn't read: it starts over.
    if (problem === "signed-out" && unread()) onRestart?.();
    else if (problem === "signed-out" || problem === "sign-in-required") found(null);
  });
  // Or signed in anew with no word of the end to this page, which had them for signed in all along.
  const offAgain = onSignIn((now) => now === "signed-in" && signedIn && (problem === "signed-out" || problem === "sign-in-required") && (unread() ? onRestart?.() : found(null)));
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

  /** Whether the file is someone else's, as it answered this person. A file another app shows says a viewer's role of any. */
  const othersFile = () => {
    const role = liveFile?.actor && !embed ? roles.get(liveFile.actor) : undefined;
    return !!role && role !== "owner";
  };

  function answered(access: Access) {
    // The person's role in a LiveWorker, as each answer from it says, or none once one finds them not on
    // it (revoked, or they left elsewhere): the page hears each change (alto.onAccess).
    if (access.liveWorker && (access.role || access.state === "not-member")) heard(access.liveWorker, access.role ?? null);
    // An app that lets no viewer in says no to the very call that finds the role changed. Nothing is wrong with the file.
    if (access.state === "refused") return;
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
    if (liveFile?.guest && access.liveWorker === liveFile.actor && (access.day || access.role)) tellRefused(liveFile.id, access.day || access.role === "viewer" ? { code: DRAFT_ANSWER.day, message: DRAFT_DAY_OVER } : undefined);
    const own = !!access.liveWorker && [liveFile?.actor, ...(liveFile?.actors ?? [])].includes(access.liveWorker);
    if (access.day) {
      // The file answers: whatever was said over it, or was about to be, goes, as with any answer of its own.
      if (own) {
        late = void clearTimeout(late);
        found(null);
      }
      return;
    }
    if (own && access.state === "ok") {
      read = true;
      readAs = personHere();
      early = !personKnown();
    }
    if (own && liveFile?.guest && (read || begins) && access.state !== "ok") tellLost(liveFile.id);
    // The cloud may not know for a moment what a draft may do: its page asks again (alto-ui's begun.ts openFile), and
    // nothing is said until that lasts.
    if (own && liveFile?.guest && access.state === "no-answer") return void (late ??= setTimeout(() => signal.aborted || read || found("no-answer"), LATE_MS));
    if (own) late = void clearTimeout(late);
    if (access.state !== "ok") {
      // Once it is read, its app has its own words for a lost connection, and for the person's own file deleted meanwhile.
      if (read && (access.state === "no-answer" || (access.state === "missing" && !othersFile()))) return;
      // So does a draft made in this page without an account: signing in makes it anew from there (guest-files.ts signInFrom).
      // Unless an account took it since, in another tab: its record says so before this page hears of that sign-in.
      if (own && begins && !signedIn && liveFile?.guest && access.state === "missing") return void getLiveFile(liveFile.id).catch(() => undefined).then((now) => read || signal.aborted || found(!now?.guest ? "missing" : problem === "no-answer" ? null : problem));
      if (own || (access.making && access.state === "signed-out")) found(access.state);
    } else if (own || (!unread() && !["not-member", "missing", "needs-account", "needs-start"].includes(problem ?? ""))) found(null);
  }

  return {
    get problem() { return problem; },
    found,
    answered,
    dispose() {
      offAccount();
      offAgain();
      clearTimeout(late);
    },
  };
}
