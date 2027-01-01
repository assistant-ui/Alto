// A copy of assistant-ui/tracehub src/protocol/harness.ts at 4f66f2eb5ff8d1ece9b65dfb40a76047b5e7b69b: change it there, then pnpm tracehub:sync.
// Text an agent's harness wrote into the user's side of a session: a CI
// event, a task notification, a reminder, a command's output. It is not
// what the person typed, so it reads as the system's. A message counts
// only when it starts with one of these wrappers, closed; a tag a person
// wrote mid-text leaves the message theirs.

export interface HarnessEvent {
  // What kind of event, in words: "CI monitor".
  label: string;
  // One line of what it says.
  summary: string;
}

const LABELS: Record<string, string> = {
  "ci-monitor-event": "CI monitor",
  "task-notification": "Task notification",
  "system-reminder": "System reminder",
  "command-name": "Command",
  "command-message": "Command",
  "command-args": "Command",
  "local-command-stdout": "Command output",
  "local-command-stderr": "Command output",
  "local-command-caveat": "Command output",
  "bash-input": "Shell",
  "bash-stdout": "Shell output",
  "bash-stderr": "Shell output",
  "user-prompt-submit-hook": "Hook",
};

const WRAPPER = /^\s*<([a-z]+(?:-[a-z]+)+)(?:\s[^>]*)?>/;
const INTERRUPT = /^\s*\[Request interrupted by user[^\]]*\]\s*$/;
const HOOK =
  /^\s*(Stop|SubagentStop|PreToolUse|PostToolUse|UserPromptSubmit|SessionStart|PreCompact|Notification) hook (?:feedback|blocking error)[^:\n]*:/;

const oneLine = (text: string) =>
  text
    .replace(/<[^>]+>/g, " ")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .find(Boolean) ?? "";

const inner = (text: string, tag: string) =>
  new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(text)?.[1];

function summaryOf(tag: string, text: string): string {
  if (tag === "task-notification")
    return oneLine(inner(text, "summary") ?? inner(text, "status") ?? "");
  if (tag.startsWith("command-")) {
    const name = inner(text, "command-name")?.trim();
    const args = inner(text, "command-args")?.trim();
    if (name) return [name, args].filter(Boolean).join(" ");
  }
  return oneLine(inner(text, tag) ?? text);
}

// T3 Code opens a message that one of its agents sent into another
// agent's thread with this note: the person did not write it.
const T3_NOTE =
  /^\s*\[T3 Code: [^\]\n]* sent this message, not the user\.\]\s*/;

// Who sent a user message through the harness, when an agent did, and the
// message without the harness's note.
export function relayedMessage(
  text: string,
): { from: string; text: string } | undefined {
  const note = T3_NOTE.exec(text);
  return note
    ? { from: "T3 Code", text: text.slice(note[0].length) }
    : undefined;
}

// The event a user message is, when the harness wrote it.
export function harnessEvent(text: string): HarnessEvent | undefined {
  if (INTERRUPT.test(text))
    return { label: "Interrupted", summary: "Request interrupted by user" };
  const hook = HOOK.exec(text);
  if (hook)
    return {
      label: "Hook",
      summary: oneLine(text.slice(hook[0].length)) || `${hook[1]} hook`,
    };
  const tag = WRAPPER.exec(text)?.[1];
  const label = tag && LABELS[tag];
  if (!tag || !label || !text.includes(`</${tag}>`)) return undefined;
  return { label, summary: summaryOf(tag, text) };
}
