// "Start Claude Code on Mac mini?": the person's assistant starts an agent (host-calls.ts). They picked the computer, the agent and the
// model in the app; here Alto says them again itself, with the first words as they go and the folder, and what it means:
// nothing asks them again before the agent does something on that computer.
// "Go on with Claude Code on Mac mini?": the same for a conversation that ended, which a new agent reads whole. It says which
// one and when it ended, and has no folder to pick: the agent works where the last one did.
import { useEffect, useRef, useState } from "react";
import { AppIcon } from "../../components/app-icon";
import { QuotedName } from "../../components/file-name";
import { Dialog, dialogActions } from "../../components/dialog";
import { errorLine, noticeLine } from "../../components/looks";
import { useArmed } from "../../components/use-armed";
import { NotConfirmed } from "../../account/identity/device-key";
import { PROVIDER_NAMES } from "../../../../cloud/agents/sessions/protocol";
import { newFolderIn } from "../sessions/session-client";
import { keepPick, lastPick } from "../sessions/agent-start";
import { answerStartSheet, type StartSheet } from "./host-calls";
import { plainly } from "../../lib/plainly";

/** The moment a conversation ended, to the second and with its time zone: what is signed is this very moment. */
const endedOn = (at: string) => new Date(at).toLocaleString("en-US", { dateStyle: "long", timeStyle: "long" });

export function StartSheetDialog({ sheet }: { sheet: StartSheet }) {
  const { host, app, goesOn } = sheet;
  const agent = PROVIDER_NAMES[sheet.provider] ?? sheet.provider;
  const armed = useArmed();
  const gone = useRef(new AbortController());
  const answered = useRef(false);
  // The last one was on another computer: none here.
  const [folder, setFolder] = useState(() => (lastPick().host === host.id ? (lastPick().folder ?? "") : ""));
  const [busy, setBusy] = useState(false);
  const [waits, setWaits] = useState(false);
  const [error, setError] = useState<string>();
  /** Not confirmed here: the computer can ask instead. */
  const [unconfirmed, setUnconfirmed] = useState(false);
  const answer = (thread: string | null) => {
    if (answered.current) return;
    answered.current = true;
    if (thread === null) gone.current.abort();
    answerStartSheet(sheet.id, thread);
  };
  // Taken away unanswered, as when the app is the assistant no more: what was starting ends too.
  useEffect(() => {
    gone.current = new AbortController();
    return () => void (answered.current || gone.current.abort());
  }, []);
  const start = (asksThere = false) => {
    if (!armed || busy) return;
    setBusy(true);
    setError(undefined);
    setUnconfirmed(false);
    const at = goesOn ? "" : folder.trim();
    sheet.start({ ...(at ? { folder: at } : {}), asksThere, waits: () => setWaits(true), gone: gone.current.signal }).then(
      (thread) => {
        if (!goesOn) keepPick({ host: host.id, ...(at ? { folder: at } : {}) });
        answer(thread);
      },
      (e: unknown) => {
        if (answered.current) return;
        setError(e instanceof Error ? e.message : String(e));
        setUnconfirmed(e instanceof NotConfirmed);
        setWaits(false);
        setBusy(false);
      },
    );
  };
  const text = plainly(sheet.text);
  const lines = text.split("\n").length;
  /** Whether some of it may stand out of sight in its box. */
  const long = lines > 6 || text.length > 300;
  const how = [sheet.model, sheet.effort && `${sheet.effort} effort`].filter(Boolean).join(", ");
  return (
    <Dialog onClose={() => answer(null)} heading={`${goesOn ? "Go on with" : "Start"} ${agent} on ${host.name}?`} icon={<AppIcon name={sheet.appName} icon={sheet.icon} appKey={sheet.appKey} />} description={<p>{app} asks. {sheet.publisher}</p>}>
      <p className={noticeLine}>
        {agent} acts on its own: it runs commands and changes files on {host.name} without asking you first. {app} shows this conversation, and what you write to it there goes to the agent at once.
      </p>
      {goesOn && (
        <p className={noticeLine}>
          <span>
            <QuotedName max={80}>{goesOn.name}</QuotedName>: this conversation ended on {endedOn(goesOn.ended)}. The agent will remember everything it read there.{goesOn.folder && ` It works in ${goesOn.folder}.`}
          </span>
        </p>
      )}
      <p className={noticeLine}>Your {goesOn ? "next" : "first"} words{how && ` (${how})`}{long && `, ${sheet.text.length.toLocaleString("en-US")} characters in ${lines.toLocaleString("en-US")} ${lines === 1 ? "line" : "lines"}: scroll to read them all`}:</p>
      <blockquote className="m-0 mt-2 px-3 py-2 rounded-md bg-muted max-h-40 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>{text}</blockquote>
      <form
        className="mt-4 flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
      >
        {!goesOn && (
          <label className="flex flex-col gap-1.5">
            <span className="text-muted-foreground">Folder on {host.name}</span>
            <input type="text" className="w-full box-border" placeholder={newFolderIn(host)} autoComplete="off" spellCheck={false} value={folder} disabled={busy} onChange={(e) => setFolder(e.target.value)} />
          </label>
        )}
        {busy && <p className={noticeLine} role="status">{waits ? `${host.name} asks too: say yes there.` : `Starting on ${host.name}…`}</p>}
        {error && <p className={errorLine} role="alert">{error}</p>}
        <div className={dialogActions}>
          <button type="button" className="ghost" autoFocus onClick={() => answer(null)}>
            Cancel
          </button>
          {unconfirmed && (
            <button type="button" className="ghost" disabled={busy} onClick={() => start(true)}>
              Ask on {host.name}
            </button>
          )}
          <button type="submit" disabled={!armed || busy}>
            {goesOn ? "Go on" : "Start"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
