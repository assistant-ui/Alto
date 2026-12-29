// What an agent said and did, drawn by trajectory-ui (@assistant-ui/trajectory) in the kit's look (transcript.css): watch.tsx
// loads this as an agent's conversation is opened, so Chat starts without it. A message comes as a finished tree, its
// Markdown read, its commands folded and its code colored on the host it is from: nothing here reads or runs what an
// agent wrote, and no picture is loaded from it.
// "trajectory-next" is @assistant-ui/trajectory at a commit of its own (apps/chat/vendor, assistant-ui/assistant-ui#12010),
// for Chat alone. It goes, and the name with it, once a version on npm draws single messages.
import "./transcript.css";
import { alto } from "@alto-os/sdk";
import { TrajectoryMessage, TrajectoryMessages, type MessageTree } from "trajectory-next/react/tree";
import type { MouseEvent, ReactNode } from "react";

/** A link opens in the person's browser, through Alto, which opens https pages and little else: the page itself goes nowhere. */
const follow = (e: MouseEvent, onProblem: (problem: string) => void) => {
  const link = (e.target as Element).closest?.<HTMLAnchorElement>("a[href]");
  if (!link) return;
  e.preventDefault();
  void alto.openExternal(link.href).catch(() => onProblem("Alto can't open this link. You can copy its address instead."));
};

/** Round the list of `messages`, for what they say of each other. `scroller`: what scrolls them. */
export const Transcript = ({ messages, scroller, onProblem, children }: { messages: MessageTree[]; scroller: HTMLElement | null; onProblem: (problem: string) => void; children: ReactNode }) => (
  <TrajectoryMessages messages={messages} scroller={scroller}>
    <div className="chat-transcript" onClick={(e) => follow(e, onProblem)}>{children}</div>
  </TrajectoryMessages>
);

export const Drawn = ({ message }: { message: MessageTree }) => <TrajectoryMessage message={message} className="chat-agent" />;
