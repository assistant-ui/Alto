import { useEffect, useRef, useState } from "react";
import { Checkbox } from "alto-ui/kit";
import { ScrollFade } from "alto-ui/kit/scroll-fade";
import { Dialog, dialogActions } from "../../components/dialog";
import { AppIcon } from "../../components/app-icon";
import { answerOwnerPrompt, type OwnerPrompt } from "./owner-prompts";
import { answerDeletePrompt, type DeletePrompt } from "../../files/trash/delete-question";
import { hostInSentence } from "../../files/location";
import { answerHomePrompt, type HomePrompt, type WithoutQuestion } from "../../files/opening/host-question";
import { signInAgain } from "../live-workers/saved-hosts";
import { gb } from "../../../../cloud/files/storage/blobs";
import { useArmed } from "../../components/use-armed";
import { noticeLine } from "../../components/looks";
import { Name } from "../../components/file-name";

/** A line of the files in a folder that is deleted. */
const folderRow = "flex items-center gap-2.5 min-h-8 cursor-pointer";
/** As the kit's Confirm is. */
const confirm = "[--dialog-width:400px] [--dialog-gutter:20px] rounded-[20px] text-ui leading-ui [&_h2]:text-[length:15px] [&_h2]:leading-5 [&_h2]:font-medium [&_.notice-line]:mt-2 [&_button]:outline-none!";

/**
 * "Delete Plan?": an app deletes a file (alto.files.delete: the Files app any file, another app one of its own). Alto
 * asks, in the start page's words for what Delete does to that file, under the app that asked. Escape or Cancel: no.
 * A folder that isn't empty has its files listed, each ticked to go with it.
 */
function DeleteDialog({ prompt }: { prompt: DeletePrompt }) {
  const armed = useArmed();
  const files = prompt.files ?? [];
  const [kept, setKept] = useState<string[]>([]);
  const all = kept.length === 0;
  return (
    <Dialog
      role="alertdialog"
      className={confirm}
      onClose={() => answerDeletePrompt(prompt.id, false)}
      heading={prompt.title}
      {...(prompt.appName !== undefined &&
        prompt.appKey !== undefined && {
          icon: <AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />,
          description: (
            <p>
              {prompt.appName} asks. {prompt.publisher}
            </p>
          ),
        })}
    >
      <p className={noticeLine}>{prompt.text}</p>
      {prompt.by !== undefined && <SignedOutIn by={prompt.by} />}
      {files.length > 0 && (
        <fieldset className="m-0 mt-3 p-0 border-0 min-w-0">
          <legend className="sr-only">Files that go with it</legend>
          {files.length > 1 && (
            <label className={`${folderRow} text-muted-foreground`}>
              <Checkbox checked={all} mixed={!all && kept.length < files.length} onChange={() => setKept(all ? files.map((f) => f.key) : [])} />
              {files.length - kept.length} of {files.length} files
            </label>
          )}
          <ScrollFade className="max-h-[min(280px,40dvh)] -mx-1.5 px-1.5">
            {files.map((f) => (
              <label key={f.key} className={folderRow}>
                <Checkbox checked={!kept.includes(f.key)} onChange={(on) => setKept(on ? kept.filter((k) => k !== f.key) : [...kept, f.key])} />
                <span className="flex-none inline-flex [--icon:20px] [&_.icon-tile]:rounded-xs">
                  <AppIcon name={f.app.name} icon={f.app.icon} appKey={f.app.key} />
                </span>
                <span className="min-w-0 truncate"><Name>{f.title}</Name></span>
                {f.inside && <span className="flex-none max-w-[40%] ml-auto truncate text-muted-foreground text-caption"><Name>{f.inside}</Name></span>}
              </label>
            ))}
          </ScrollFade>
        </fieldset>
      )}
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answerDeletePrompt(prompt.id, false)}>
          Cancel
        </button>
        <button type="button" className={prompt.harmless ? undefined : "danger"} disabled={!armed} onClick={() => answerDeletePrompt(prompt.id, true, files.flatMap((f) => (kept.includes(f.key) ? [] : [f.key])))}>
          {prompt.action}
          {files.length > kept.length && ` and ${files.length - kept.length} ${files.length - kept.length === 1 ? "file" : "files"}`}
        </button>
      </div>
    </Dialog>
  );
}

/** Counts down to `by`, to see; a screen reader hears it once, with the question. */
function SignedOutIn({ by }: { by: number }) {
  const left = () => Math.max(0, Math.ceil((by - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(left);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(left()), 250);
    return () => clearInterval(timer);
  }, [by]);
  return <p className={noticeLine}>You'll be signed out in {seconds} {seconds === 1 ? "second" : "seconds"}.</p>;
}

const hostList = (hosts: string[], type: "conjunction" | "disjunction") => new Intl.ListFormat("en", { type }).format(hosts);

/**
 * "laptop is out of reach": the app that opens may have its file there. It shows while the host is still being asked, and
 * goes by itself once the file is found. Escape or Not now: the app isn't opened.
 */
function WithoutHostDialog({ prompt }: { prompt: Extract<HomePrompt, { question: WithoutQuestion }> }) {
  const [{ missing, signedOut, without, there }, setQuestion] = useState(prompt.question);
  const [looking, setLooking] = useState(true);
  const shown = useRef(true);
  const [error, setError] = useState<string>();
  const one = missing.length === 1;
  const names = missing.map(hostInSentence);
  /** The host to sign in to again, once no other is being asked. */
  const out = looking ? undefined : signedOut[0];
  /** Follows the hosts being asked: the question changes as they answer, and goes when there is nothing to ask. */
  const look = async (again: boolean) => {
    setLooking(true);
    for (let anew = again; ; anew = false) {
      const now = await prompt.look(anew).catch(() => "silent" as const);
      if (!shown.current) return;
      if (now === "silent") return setLooking(false);
      if (!now) return answerHomePrompt(prompt.id, "without");
      setQuestion(now);
    }
  };
  useEffect(() => {
    shown.current = true;
    void look(false);
    return () => void (shown.current = false);
  }, []);
  return (
    <Dialog
      onClose={() => answerHomePrompt(prompt.id, undefined)}
      heading={
        looking
          ? `Looking for your ${prompt.app.name} file`
          : // One question at a time: once signed in again, the app asks about the others.
            out
            ? `You're signed out of ${hostList(signedOut.map(hostInSentence), "conjunction")}`
            : `${hostList(names, "conjunction").replace(/^the /, "The ")} ${one ? "is" : "are"} out of reach`
      }
      icon={<AppIcon name={prompt.app.name} icon={prompt.app.icon} appKey={prompt.app.key} />}
    >
      <p className={noticeLine}>
        {out ? (
          `Your ${prompt.app.name} file may be ${one ? "there" : "on one of them"}. ${there ? `There is also one on ${there}, and you keep both.` : "If you start a new one now, you keep both."}`
        ) : (
          <>
            {looking ? `It may be on ${hostList(names, "disjunction")}. No answer yet.` : `Your ${prompt.app.name} file may be on ${one ? "it" : "one of them"}.`} {there ? `There is also one on ${there}. ` : ""}Go on without {one ? names[0] : "them"}, and Alto tells you if {one ? "it has" : "they have"} one when {one ? "it's" : "they're"} back. You keep both.
          </>
        )}
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" onClick={() => answerHomePrompt(prompt.id, undefined)}>
          Not now
        </button>
        {!out && (
          <button type="button" className="ghost" autoFocus disabled={looking} onClick={() => void look(true)}>
            {looking ? "Looking…" : "Try again"}
          </button>
        )}
        <button type="button" className={out && "ghost"} onClick={() => answerHomePrompt(prompt.id, "without")}>
          {without}
        </button>
        {out && (
          <button type="button" autoFocus onClick={() => void signInAgain(out, `/a/${prompt.app.bundleId}`).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))}>
            Sign in again
          </button>
        )}
      </div>
      {error && <p className={noticeLine} role="alert">{error}</p>}
    </Dialog>
  );
}

/** "Stickies has two files": a host that was out of reach is back, with a file of the app from before. */
function OtherFileDialog({ prompt }: { prompt: Extract<HomePrompt, { opens: string }> }) {
  const { name } = prompt.app;
  return (
    <Dialog onClose={() => answerHomePrompt(prompt.id, undefined)} heading={`${name} has two files`} icon={<AppIcon name={name} icon={prompt.app.icon} appKey={prompt.app.key} />}>
      <p className={noticeLine}>
        {name} opens the one on {prompt.opens}. There is another on {prompt.other}. Both stay, and Library lists them.
      </p>
      <div className={dialogActions}>
        <button type="button" className="ghost" onClick={() => answerHomePrompt(prompt.id, "other")}>
          Open the other
        </button>
        <button type="button" autoFocus onClick={() => answerHomePrompt(prompt.id, undefined)}>
          OK
        </button>
      </div>
    </Dialog>
  );
}

/**
 * Alto's question to a file's owner about that file; the app only asked. Escape or Don't allow: no, and the app may ask
 * again.
 * - "Allow connections from the open web to <file>?": anyone may then send requests to the file, at its address, its
 *   webhook URL or a URL it signed; the app decides who gets in.
 * - "Let <app> keep up to <amount> of files in <file>?": more room for its blobs, within what its host gives.
 * - "Fork <file> into your fork of <app>?": a copy of the file's data becomes a file of that app, a fork of the
 *   file's app that the person made on this device (file-fork.ts; never an app that only says it is a fork).
 */
function OwnerDialog({ prompt }: { prompt: OwnerPrompt }) {
  const armed = useArmed();
  const answer = (allow: boolean) => answerOwnerPrompt(prompt.id, allow);
  const room = prompt.storage;
  return (
    <Dialog
      onClose={() => answer(false)}
      heading={
        prompt.fork
          ? `Fork ${prompt.fileName} into your fork of ${prompt.appName}?`
          : room
            ? `Let ${prompt.appName} keep up to ${gb(room.bytes)} of files in ${prompt.fileName}?`
            : `Allow connections from the open web to ${prompt.fileName}?`
      }
      icon={<AppIcon name={prompt.appName} icon={prompt.icon} appKey={prompt.appKey} />}
      description={<p>{prompt.publisher}</p>}
    >
      {prompt.fork ? (
        <>
          <p className={noticeLine}>You made this fork on this device. It will read everything in {prompt.fileName}.</p>
          <p className={noticeLine}>It gets a copy. {prompt.fileName} stays as it is, and its sign-ins and the people it is shared with aren't copied.</p>
        </>
      ) : room ? (
        <>
          <p className={noticeLine}>It has room for {gb(room.has)} now.</p>
          <p className={noticeLine}>You can take it back in App info. Nothing is deleted then: {prompt.appName} can't add more until it is back under the limit.</p>
        </>
      ) : (
        <>
          <p className={noticeLine}>
            Anyone on the internet can then send requests to this file, at its address or at links {prompt.appName} makes for it.{" "}
            {prompt.appName} decides who gets in, for example with access tokens it gives out. Alto doesn't check them.
          </p>
          <p className={noticeLine}>You can close it again in App info or Files.</p>
        </>
      )}
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer(false)}>
          {prompt.fork ? "Cancel" : "Don't allow"}
        </button>
        <button type="button" disabled={!armed} data-owner-allow onClick={() => answer(true)}>
          {prompt.fork ? "Fork" : "Allow"}
        </button>
      </div>
    </Dialog>
  );
}

export { DeleteDialog, WithoutHostDialog, OtherFileDialog, OwnerDialog };
