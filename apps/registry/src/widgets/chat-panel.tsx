// For the Chat app (apps/chat), or any app with an assistant.
import { Call02Icon, CallEnd01Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bubbles, Critter, type CritterName } from "alto-ui/kit";
import { useFoot } from "alto-ui/use-foot";
import { Field } from "./field";
import { useGiven } from "./given";
import "./widget.css";
import "./chat-panel.css";

export type Said = { id: string; mine?: boolean; text: string };
const START: Said[] = [
  { id: "1", text: "Your train leaves at 14:20 now. Should I move lunch to noon?" },
  { id: "2", mine: true, text: "Yes, please!" },
  { id: "3", text: "Done. Ana knows, and she's bringing cake." },
];
const SAMPLE = ["On it.", "Good idea. I'll tell you when it's done.", "I'm only a sample, but I'd love to."];
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

export type ChatPanelProps = {
  name?: string;
  critter?: CritterName;
  /** The critter's color, its own without one. */
  color?: string;
  /** The talk's own id. With another one it is a new talk, and an answer still on its way to the one before is dropped: so it is there before the talk's first message is sent, not made by onSend. */
  talk?: string;
  /** What was said so far. An app that saves each message gives them all back here, the answer too; one that keeps nothing leaves it as it was. */
  start?: Said[];
  /** Takes what was asked and all that was said before, and gives back the answer. */
  onSend?: (text: string, before: Said[]) => Promise<string>;
  /** New chat was pressed. An app that keeps the talk answers with another `talk` and an empty `start`. */
  onNew?: () => void;
  onCall?: (calling: boolean) => void;
};

export default function ChatPanel({ name = "Iggy", critter = "orb", color, talk: id, start, onSend, onNew, onCall }: ChatPanelProps) {
  const [said, setSaid] = useGiven(start, undefined, START);
  const [writing, setWriting] = useState(false);
  const [seconds, setSeconds] = useState<number>();
  const calling = seconds !== undefined;
  const log = useRef<HTMLDivElement>(null);
  const foot = useFoot(log, 24);
  /** Which talk this is: an answer to one that was cleared is dropped. */
  const talk = useRef(0);
  useLayoutEffect(() => {
    talk.current++;
    setWriting(false);
    setSaid(() => start ?? START);
    foot.toFoot();
  }, [id]);
  const given = useRef("");
  given.current = JSON.stringify(start);
  useEffect(() => {
    if (!calling) return;
    const timer = setInterval(() => setSeconds((was) => (was ?? 0) + 1), 1000);
    return () => clearInterval(timer);
  }, [calling]);

  const send = async (text: string) => {
    const [mine, before] = [talk.current, given.current];
    const count = said.filter((one) => one.mine).length;
    setSaid(() => [...said, { id: `you ${said.length}`, mine: true, text }]);
    setWriting(true);
    foot.toFoot();
    let answer: string;
    let failed = false;
    try {
      answer = onSend ? await onSend(text, said) : await new Promise((done) => setTimeout(done, 1500, SAMPLE[count % SAMPLE.length]));
    } catch {
      failed = true;
      answer = "That didn't go through. Try again in a moment.";
    }
    if (talk.current !== mine) return;
    setWriting(false);
    // An app that has saved the question since saves the answer too.
    if (failed || given.current === before) setSaid((was) => [...was, { id: `them ${was.length}`, text: answer }]);
  };

  return (
    <div className="widget is-card chat-panel">
      <header>
        <button type="button" aria-label="New chat" title="New chat" onClick={() => (talk.current++, setSaid(() => []), setWriting(false), onNew?.())}>
          <HugeiconsIcon icon={PencilEdit02Icon} size={18} />
        </button>
        <span data-busy={writing || calling || undefined}>
          <Critter name={critter} color={color} size={56} />
          <span role="status">{calling ? clock(seconds) : name}</span>
        </span>
        <button type="button" aria-label={calling ? "End the call" : `Call ${name}`} title={calling ? "End the call" : `Call ${name}`} data-end={calling || undefined} onClick={() => (setSeconds(calling ? undefined : 0), onCall?.(!calling))}>
          <HugeiconsIcon icon={calling ? CallEnd01Icon : Call02Icon} size={18} />
        </button>
      </header>
      <div ref={log} {...foot.handlers} className="chat-panel-log">
        <Bubbles label={name} messages={said} typing={writing} />
      </div>
      <Field label={`Message ${name}`} busy={writing} onSend={send} />
    </div>
  );
}
