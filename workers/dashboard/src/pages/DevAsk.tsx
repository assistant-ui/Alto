import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { AskAI, type AskItem } from "../components/AskAI";
import type { WireMessage } from "../lib/dev-assistant";

/** A tool call as a line of the conversation: what was done, or what couldn't be. */
function did(name: string, input: Record<string, unknown>, error?: string): AskItem {
  const path = typeof input.path === "string" ? input.path.replace(/^\/?/, "/") : "a file";
  const [done, tried] =
    name === "create_dev_app" ? [`Created ${String(input.name ?? "an app")}`, "create the app"]
    : name === "write_file" ? [`Wrote ${path}`, `write ${path}`]
    : name === "read_file" ? [`Read ${path}`, `read ${path}`]
    : name === "delete_file" ? [`Deleted ${path}`, `delete ${path}`]
    : name === "list_files" ? ["Looked at the files", "list the files"]
    : name === "open_app" ? ["Opened the app", "open the app"]
    : name === "get_app_logs" ? ["Read the logs", "read the logs"]
    : ["Looked at your apps", "list your apps"];
  return error ? { kind: "error", text: `Couldn't ${tried}: ${error}` } : { kind: "did", text: done };
}

/**
 * The Developer page's assistant, a critter in its bottom right corner: it that makes and changes dev apps
 * (lib/dev-assistant.ts). The conversation lasts as long as the page.
 */
export function DevAsk({ app }: { app?: { id: string; name: string } }) {
  const navigate = useNavigate();
  const [items, setItems] = useState<AskItem[]>([]);
  const [busy, setBusy] = useState(false);
  const messages = useRef<WireMessage[]>([]);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const add = (item: AskItem) => setItems((all) => [...all, item]);
  async function ask(text: string) {
    const stop = (running.current = new AbortController());
    add({ kind: "user", text });
    setBusy(true);
    try {
      const { askDevAssistant } = await import("../lib/dev-assistant");
      await askDevAssistant(text, messages.current, {
        open: app,
        navigate,
        signal: stop.signal,
        // The answer grows in its last line; text after a tool call starts a new one.
        text: (delta) =>
          setItems((all) => {
            const last = all[all.length - 1];
            return last?.kind === "assistant" ? [...all.slice(0, -1), { kind: "assistant", text: last.text + delta }] : [...all, { kind: "assistant", text: delta }];
          }),
        tool: ({ name, input, error }) => add(did(name, input, error)),
      });
    } catch (e) {
      // The shell's refusal is worded for an app: the assistant's own says where its switch is.
      const denied = (e as { code?: unknown }).code === "denied";
      if (!stop.signal.aborted)
        add({ kind: "error", text: denied ? "The assistant can't use AI until you allow it. If you closed the question, reload the page to see it again. If you answered Don't allow, turn it on in Settings, under App permissions." : e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AskAI
      title="Assistant"
      greeting={app ? `What should ${app.name} do next?` : "What do you want to make?"}
      suggestions={app ? ["Explain how this app works", "Add a dark mode", "Fix the errors in the logs"] : ["Make a to-do list", "Make a pomodoro timer", "Make a tip calculator"]}
      placeholder={app ? "Ask for a change" : "Describe an app"}
      items={items}
      busy={busy}
      onSubmit={(text) => void ask(text)}
      onStop={() => running.current?.abort()}
    />
  );
}
