// What an agent said and did, drawn by trajectory-ui (@assistant-ui/trajectory) in the kit's look (transcript.css): watch.tsx
// loads this as an agent's conversation is opened, so Chat starts without it. A message comes as a finished tree, its
// Markdown read, its commands folded and its code colored on the host it is from: nothing here reads or runs what an
// agent wrote, and no picture is loaded from it. A link opens in a tab of its own, by a press.
// "trajectory-next" is @assistant-ui/trajectory at a commit of its own (apps/chat/vendor, assistant-ui/assistant-ui#12010),
// for Chat alone. It goes, and the name with it, once a version on npm draws single messages.
import "./transcript.css";
import { TrajectoryMessage, TrajectoryMessages, type MessageTree } from "trajectory-next/react/tree";
import type { ReactNode } from "react";

/** Round the list of `messages`, for what they say of each other. `scroller`: what scrolls them. */
export const Transcript = ({ messages, scroller, children }: { messages: MessageTree[]; scroller: HTMLElement | null; children: ReactNode }) => (
  <TrajectoryMessages messages={messages} scroller={scroller}>
    {children}
  </TrajectoryMessages>
);

export const Drawn = ({ message }: { message: MessageTree }) => <TrajectoryMessage message={message} className="chat-agent" />;
