// "Let Alto work in Groceries?": Alto's question before its assistant works in a file (file-access.ts), in one sentence. A file's and
// an app's names are others' words, so they come as names alone.
import { AltoFace } from "../../components/alto-face";
import { AppIcon } from "../../components/app-icon";
import { Dialog, dialogActions } from "../../components/dialog";
import { noticeLine } from "../../components/looks";
import { useArmed } from "../../components/use-armed";
import { answerFileQuestion, type FileQuestion } from "./file-access";

/** Names in a sentence: "Trip", "Trip and Budget", "Trip, Budget and 3 more". */
const namesOf = (all: string[]) => {
  const names = [...new Set(all)];
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0]!;
};

export function FileQuestionDialog({ question: { id, file, yes, always, viewer, shared, from, sends } }: { question: FileQuestion }) {
  const armed = useArmed();
  const answer = (how?: "file" | "always") => (!how || armed) && answerFileQuestion(id, how);
  const read = from.length > 0 && namesOf(from);
  const [heading, words] = !file
    ? [`Let Alto make an app from ${read}?`, "An app can send what is in it anywhere."]
    : sends
      ? [`Let Alto do this in ${file.name}?`, "It can't be taken back, or goes beyond this file."]
      : yes
        ? [`Let Alto work in ${file.name}?`, `It can read everything there${viewer ? "" : ", change what you can, and what it writes goes to the app"}.${shared && !viewer ? " Others may be able to open this file, and see a change at once." : ""}${read ? ` It has read ${read}, which may end up there.` : ""}`]
        : [`Let Alto go on in ${file.name}?`, `It has read ${read}, which may end up there.`];
  return (
    <Dialog onClose={() => answer()} heading={heading} icon={file ? <AppIcon name={file.app} icon={file.icon} appKey={file.appKey} /> : <AltoFace size={20} />} description={file && <p>{file.app}. {file.publisher}</p>}>
      <p className={noticeLine}>{words}</p>
      {sends && <blockquote className="m-0 mt-2 px-3 py-2 rounded-md bg-muted max-h-60 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>{sends.tool}{"\n"}{sends.what}</blockquote>}
      <div className={dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer()}>
          Not now
        </button>
        <button type="button" className={always ? "ghost" : undefined} disabled={!armed} onClick={() => answer("file")}>
          {yes && !sends ? "This file" : "Allow"}
        </button>
        {always && !sends && (
          <button type="button" disabled={!armed} onClick={() => answer("always")}>
            Always in {file!.app}
          </button>
        )}
      </div>
    </Dialog>
  );
}
