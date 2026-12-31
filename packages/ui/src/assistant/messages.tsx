import { alto } from "@alto-os/sdk";
import { Image01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { Fragment, lazy, memo, Suspense, useEffect, useRef, useState, type ComponentProps } from "react";
import { firstPress } from "../input/first-press";
import { useFoot } from "../input/use-foot";
import { Bubbles, ComposerFiles, Notice, Trace, TraceStep, type ComposerFile } from "../kit";
import { linkIcon } from "../kit/sign-menu";
import { showMarks } from "../text/hidden-marks";
import { isBusy, useAssistant, type Assistant, type Change, type Given, type Part, type Turn } from "./assistant";

/** The messages, at the newest words for as long as the person doesn't scroll away from them, fading at the head and the field. */
export function Messages({ assistant }: { assistant: Assistant }) {
  const turns = useAssistant(assistant, (a) => a.turns);
  const box = useRef<HTMLDivElement>(null);
  // A long answer is drawn a moment after its words came.
  const foot = useFoot(box, 24);
  const asking = useAssistant(assistant, (a) => a.asking);
  const writing = useWriting(turns) && !asking;
  useEffect(() => void markdown(), []);
  return (
    <div ref={box} className="chat-scroll" {...foot.handlers}>
      <div className="chat-messages" aria-busy={turns.some(isBusy)}>
        <Bubbles label="Messages" messages={[...turns.flatMap((t) => saidIn(assistant, t, t === turns.at(-1))), ...(asking ? [{ id: "asking", plain: true, text: <Approval assistant={assistant} change={asking} /> }] : [])]} typing={writing} />
      </div>
    </div>
  );
}

/** A change that waits for the person's word, with the words that go and come. */
const Approval = ({ assistant, change: { title, lines = [] } }: { assistant: Assistant; change: Change }) => (
  <div className="chat-ask" role="group" aria-label={`${title}?`}>
    <p>{title}?</p>
    {lines.length > 0 && (
      <div className="chat-ask-lines">
        {lines.map(({ was, now }, i) => (
          <Fragment key={i}>
            {was && was !== now && <del>{showMarks(was)}</del>}
            {now && <ins>{showMarks(now)}</ins>}
          </Fragment>
        ))}
      </div>
    )}
    <div className="chat-ask-foot">
      {/* The second press of two may be on the next change, which nobody read. */}
      <button type="button" className="outline-btn" onClick={firstPress(() => assistant.approve(false))}>
        Deny
      </button>
      <button type="button" className="outline-btn" onClick={() => assistant.approve(true, true)}>
        Approve all
      </button>
      <button type="button" className="solid-btn" onClick={firstPress(() => assistant.approve(true))}>
        Approve
      </button>
    </div>
  </div>
);

/** A message and its answer, in bubbles, with what isn't said between them: files, what it did, how it ended. `last`: nothing was said after it, so what it offers to do next can be done. */
function saidIn(assistant: Assistant, { id, words, files, parts, state, error }: Turn, last: boolean): ComponentProps<typeof Bubbles>["messages"] {
  // What it did, one after another, is one list.
  const pieces: (Part | Part[])[] = [];
  for (const part of parts) {
    const before = pieces.at(-1);
    if ("did" in part && Array.isArray(before)) before.push(part);
    else pieces.push("did" in part ? [part] : part);
  }
  const said: ComponentProps<typeof Bubbles>["messages"] = [];
  if (files) said.push({ id: `${id} files`, mine: true, plain: true, text: <ComposerFiles files={files.map(chipOf)} /> });
  if (words) said.push({ id, mine: true, text: <span className="chat-said">{words}</span> });
  pieces.forEach((piece, i) => {
    if (Array.isArray(piece))
      said.push({
        id: `${id} ${i}`,
        plain: true,
        text: <Trace>{piece.map((p, n) => "did" in p && <TraceStep key={n} icon={p.failed ? undefined : Tick02Icon} title={p.did} status={p.failed ? "failed" : undefined} />)}</Trace>,
      });
    else if ("text" in piece && piece.text.trim()) said.push({ id: `${id} ${i}`, text: <Words text={piece.text} /> });
  });
  if (state === "stopped") said.push({ id: `${id} end`, plain: true, text: <p className="chat-quiet">Stopped</p> });
  if (state === "cut")
    said.push({
      id: `${id} end`,
      plain: true,
      text: (
        <div className="chat-more">
          <p className="chat-quiet">It ran out of room before it was done.</p>
          {last && (
            <button type="button" className="outline-btn" onClick={() => assistant.send("Go on")}>
              Go on
            </button>
          )}
        </div>
      ),
    });
  if (error)
    said.push({
      id: `${id} error`,
      plain: true,
      text: (
        <Notice
          tone="problem"
          title={error.message}
          action={
            ["not-configured", "denied", "over-limit"].includes(error.code)
              ? { label: "Open Settings", run: () => void alto.openSettings().catch(() => {}) }
              : last && error.code !== "no-shell"
                ? [...(parts.some((p) => "did" in p && !p.failed) ? [{ label: "Go on", run: () => assistant.send("Go on") }] : []), { label: "Try again", run: () => assistant.again(id) }]
                : undefined
          }
        />
      ),
    });
  return said;
}

/** Whether it is at it while nothing else says so: before its first words, and when they stop coming for a second. */
function useWriting(turns: Turn[]): boolean {
  const parts = turns.find(isBusy)?.parts;
  const [quiet, setQuiet] = useState<Part[]>();
  useEffect(() => {
    const timer = setTimeout(() => setQuiet(parts), 1000);
    return () => clearTimeout(timer);
  }, [parts]);
  const last = parts?.at(-1);
  return !!parts && (!last || !("text" in last) || quiet === parts);
}

/** What draws Markdown is a good part of an app's code, so it comes once the chat is open. Until then, and without it, words are drawn as they were written. */
const markdown = () => import("../markdown/markdown").then((m) => ({ default: m.Markdown }), () => ({ default: Plain }));
const Markdown = lazy(markdown);
const Plain = ({ text }: { text: string }) => (
  <div className="prose">
    {text.trim().split(/\n{2,}/).map((words, i) => (
      <p key={i}>{words}</p>
    ))}
  </div>
);
const Words = memo(function Words({ text }: { text: string }) {
  return (
    <Suspense fallback={<Plain text={text} />}>
      <Markdown text={text} />
    </Suspense>
  );
});

/** What goes with a message, as the kit shows a file. */
export const chipOf = (f: Given, i: number): ComposerFile => ({
  id: String(i),
  name: f.name,
  icon: f.type === "image" ? Image01Icon : f.type === "link" ? linkIcon(f) : undefined,
  image: f.type === "image" ? f.data : f.type === "link" ? f.app.icon : undefined,
});
