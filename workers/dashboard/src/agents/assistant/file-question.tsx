// "Let Alto work in Groceries?": Alto's question before its assistant works in a file (file-access.ts), in one sentence. A file's and
// an app's names are others' words, so they come as names alone.
import { Fragment, type ReactNode } from "react";
import { AltoFace } from "../../components/alto-face";
import { AppIcon } from "../../components/app-icon";
import { Dialog, dialogActions, dialogActionsMany } from "../../components/dialog";
import { noticeLine } from "../../components/looks";
import { useArmed } from "../../components/use-armed";
import { plainName } from "../../../../../packages/protocol/src/shown-name";
import { answerFileQuestion, type Answer, type FileQuestion } from "./file-access";

/**
 * A file's name in Alto's sentence. Whoever shares a file can call it what reads as Alto's own words, so it is an element of its own, on a
 * ground of its own, which ends where the page ends it whatever stands in it. The marks say so to who has it read out, and none in the name closes them.
 */
const Name = ({ children }: { children: string }) => <bdi className="px-1 py-px rounded-xs font-medium box-decoration-clone [background:color-mix(in_srgb,currentColor_10%,transparent)]">“{plainName(children.replace(/\p{Quotation_Mark}/gu, "'"), 40)}”</bdi>;
/**
 * Names in a sentence: “Trip”, “Trip” and “Budget”, “Trip”, “Budget” and 3 more. `unnamed`: the last is no name (AssistantAsk). Those are said
 * in Alto's own words, and never as part of a count: how many they are isn't known.
 */
function Names({ all, unnamed }: { all: string[]; unnamed?: true }) {
  const names = [...new Set(unnamed ? all.slice(0, -1) : all)];
  const shown = names.length > (unnamed ? 2 : 3) ? names.slice(0, 2) : names;
  const said: ReactNode[] = shown.map((name) => <Name>{name}</Name>);
  if (unnamed) said.push("other files");
  else if (shown.length < names.length) said.push(`${names.length - shown.length} more`);
  return said.map((one, i) => (
    <Fragment key={i}>
      {i > 0 && (i === said.length - 1 ? " and " : ", ")}
      {one}
    </Fragment>
  ));
}

export function FileQuestionDialog({ question: { id, file, yes, always, viewer, shared, both, from, unnamed, sends, code } }: { question: FileQuestion }) {
  const armed = useArmed();
  const answer = (how?: Answer) => (!how || armed) && answerFileQuestion(id, how);
  const read = from.length > 0 && <Names all={from} unnamed={unnamed} />;
  const name = file && <Name>{file.name}</Name>;
  const heading = !file ? <>Let Alto make an app from {read}?</> : sends ? <>Let Alto do this in {name}?</> : both ? <>Let Alto work in {name} and in {read} together?</> : yes ? <>Let Alto work in {name}?</> : <>Let Alto go on in {name}?</>;
  // Each flag has its own sentence, so that none drops another's: four at most.
  const words: ReactNode[] = !file
    ? ["An app can send what is in it anywhere."]
    : sends
      ? ["It can't be taken back, or goes beyond this file."]
      : [
          yes && <>It can read everything {both ? <>in {name}</> : "there"}{viewer ? "" : ", change what you can, and what it writes goes to the app"}.</>,
          both ? (
            viewer ? (
              <>What Alto read in {read} may end up in {name}.</>
            ) : (
              <>{name} is shared: others see changes there at once, and what Alto read in {read} may end up in it.</>
            )
          ) : (
            shared && !viewer && "Others may be able to open this file, and see a change at once."
          ),
          !both && read && <>It has read {read}, which may end up there.</>,
          code && "It can write code there, and code can send what is in it anywhere.",
          both && <>What others write in {name} can influence what Alto does in {read}.</>,
        ];
  const two = !!file && !!both && !sends;
  return (
    <Dialog onClose={() => answer()} heading={heading} icon={file ? <AppIcon name={file.app} icon={file.icon} appKey={file.appKey} /> : <AltoFace size={20} />} description={file && <p>{file.app}. {file.publisher}</p>}>
      <p className={noticeLine}>
        {/* One element: the row would set each name on its own. */}
        <span>
          {words.filter(Boolean).map((sentence, i) => (
            <Fragment key={i}>
              {i > 0 && " "}
              {sentence}
            </Fragment>
          ))}
        </span>
      </p>
      {sends && <blockquote className="m-0 mt-2 px-3 py-2 rounded-md bg-muted max-h-60 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>{sends.tool}{"\n"}{sends.what}</blockquote>}
      <div className={two || (always && !sends) ? dialogActionsMany : dialogActions}>
        <button type="button" className="ghost" autoFocus onClick={() => answer()}>
          Not now
        </button>
        <button type="button" className={always || two ? "ghost" : undefined} disabled={!armed} onClick={() => answer("file")}>
          {two ? <span>Only {viewer ? "read" : "change"} {name}</span> : yes && !sends ? "This file" : "Allow"}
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
