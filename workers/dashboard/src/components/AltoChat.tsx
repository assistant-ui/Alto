// Alto's chat in the shell (Sidebar.tsx): the assistant, docked in the pane `slot` (a floating panel or the sidebar) while there is one. It is the
// Developer page's assistant (pages/DevAsk.tsx useDevAssistant), with the same
// conversations (lib/chats.ts). An app it makes or opens doesn't take the page: it is in Developer, with the person's drafts.
// Its runtime outlasts the pane, so an answer goes on while the sidebar is away.
// A module of its own, loaded when the sidebar first opens, as it brings the assistant's runtime.
import { createPortal } from "react-dom";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { DevAsk, useDevAssistant } from "../pages/DevAsk";
import { ChatComposer } from "../pages/DevChat";

export default function AltoChat({ slot, ...docked }: { slot: HTMLElement | null; open: boolean; onClose: () => void; closeIcon: "sidebar-right" | "cancel-01"; onDock?: () => void }) {
  const assistant = useDevAssistant(true);
  // The Chat page's composer: attach, the model, dictate and send.
  const composer = <ChatComposer placeholder="Describe an app" model={assistant.model} onModel={assistant.setModel} gateway={assistant.gateway} />;
  return (
    <AssistantRuntimeProvider runtime={assistant.runtime}>
      {slot && createPortal(<DevAsk title="Alto" onNew={assistant.startNew} docked={{ ...docked, composer }} />, slot)}
    </AssistantRuntimeProvider>
  );
}
