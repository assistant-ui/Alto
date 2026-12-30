// "Let Alto work in Groceries?": Alto's question before its assistant works in a file (file-access.ts), in one sentence. A file's and
// an app's names are others' words, so they come as names alone.
import { AltoFace } from "../../components/alto-face";
import { AppIcon } from "../../components/app-icon";
import { Dialog, dialogActions, dialogActionsMany } from "../../components/dialog";
import { noticeLine } from "../../components/looks";
import { useArmed } from "../../components/use-armed";
import { plainName } from "../../../../../packages/protocol/src/shown-name";
import { answerFileQuestion, type Answer, type FileQuestion } from "./file-access";

/** What the account says in the place of files it can't name (workers/cloud/agents/assistant-files.ts): Alto's words, and nobody's name. */
const UNNAMED = ["other files", "a file"];
/** A file's name in Alto's sentence, in quotation marks that it can't end itself: whoever shares a file can call it what reads as Alto's own words. */
const quoted = (name: string) => `“${plainName(name.replace(/[\p{Pi}\p{Pf}"＂〝〞〟❝❞″]/gu, "'"), 40)}”`;
/** Names in a sentence: “Trip”, “Trip” and “Budget”, “Trip”, “Budget” and 3 more. */
const namesOf = (all: string[]) => {
  const names = [...new Set(all)].map((name) => (UNNAMED.includes(name) ? name : quoted(name)));
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0]!;
};

export function FileQuestionDialog({ question: { id, file, yes, always, viewer, shared, both, from, sends, code } }: { question: FileQuestion }) {
  const armed = useArmed();
  const answer = (how?: Answer) => (!how || armed) && answerFileQuestion(id, how);
  const read = from.length > 0 && namesOf(from);
  const name = file && quoted(file.name);
  const [heading, words] = !file
    ? [`Let Alto make an app from ${read}?`, "An app can send what is in it anywhere."]
    : sends
      ? [`Let Alto do this in ${name}?`, "It can't be taken back, or goes beyond this file."]
      : [
          both ? `Let Alto work in ${name} and in ${read} together?` : yes ? `Let Alto work in ${name}?` : `Let Alto go on in ${name}?`,
          // Each flag has its own sentence, so that none drops another's: four at most.
          [
            yes && `It can read everything ${both ? `in ${name}` : "there"}${viewer ? "" : ", change what you can, and what it writes goes to the app"}.`,
            both
              ? viewer
                ? `What Alto read in ${read} may end up in ${name}.`
                : `${name} is shared: others see changes there at once, and what Alto read in ${read} may end up in it.`
              : [shared && !viewer && "Others may be able to open this file, and see a change at once.", read && `It has read ${read}, which may end up there.`].filter(Boolean).join(" "),
            code && "It can write code there, and code can send what is in it anywhere.",
            both && `What others write in ${name} can influence what Alto does in ${read}.`,
          ].filter(Boolean).join(" "),
        ];
  const two = !!file && !!both && !sends;
  return (
    <Dialog onClose={() => answer()} heading={heading} icon={file ? <AppIcon name={file.app} icon={file.icon} appKey={file.appKey} /> : <AltoFace size={20} />} description={file && <p>{file.app}. {file.publisher}</p>}>
      <p className={noticeLine}>{words}</p>
      {sends && <blockquote className="m-0 mt-2 px-3 py-2 rounded-md bg-muted max-h-60 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>{sends.tool}{"\n"}{sends.what}</blockquote>}
      <div className={two || (always && !sends) ? dialogActionsMany : dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer()}>
          Not now
        </button>
        <button type="button" className={always || two ? "ghost" : undefined} disabled={!armed} onClick={() => answer("file")}>
          {two ? `Only ${viewer ? "read" : "change"} ${name}` : yes && !sends ? "This file" : "Allow"}
        </button>
        {two && (
          <button type="button" className="ghost" disabled={!armed} onClick={() => answer("both")}>
            Work in both
          </button>
        )}
        {always && !sends && (
          <button type="button" disabled={!armed} onClick={() => answer("always")}>
            Always in {file!.app}
          </button>
        )}
      </div>
    </Dialog>
  );
}
