import { ArrowLeft01Icon, BulbIcon, Calendar03Icon, HelpCircleIcon, MailReply01Icon, NoteIcon, Scissor01Icon, BookOpen01Icon, Target02Icon, TranslateIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useState } from "react";
import "./widget.css";
import "./quick-prompts.css";

/** `icon`: its sign, a light bulb without one. */
export type Prompt = { title: string; prompt: string; icon?: IconSvgElement };
const PROMPTS: Prompt[] = [
  { title: "Make this shorter", prompt: "Make this half as long. Keep every fact, and keep my voice.", icon: Scissor01Icon },
  { title: "Explain it simply", prompt: "Explain this as if I'm new to it, with one everyday example.", icon: BulbIcon },
  { title: "Reply to this email", prompt: "Write a short, warm reply. Ask me first if you're unsure what I want to say.", icon: MailReply01Icon },
  { title: "Plan my week", prompt: "Here is what I have to do this week. Put it in order, and say what can wait.", icon: Calendar03Icon },
  { title: "Find the weak spots", prompt: "Read this as a skeptic would. What are its three weakest points?", icon: Target02Icon },
  { title: "Sum up a meeting", prompt: "From these notes, list what was decided, who does what, and what is still open.", icon: NoteIcon },
  { title: "Read it for me", prompt: "Sum this up in five lines, then tell me the one part I should read myself.", icon: BookOpen01Icon },
  { title: "Quiz me", prompt: "Ask me five questions about this, one at a time, and explain what I get wrong.", icon: HelpCircleIcon },
  { title: "Say it in Portuguese", prompt: "Translate this into natural Portuguese, as a friend would say it.", icon: TranslateIcon },
];
const ROWS = 3;

/** `onPrompt`: takes the prompt, for a chat of your own. Without it, it is copied. */
export default function QuickPrompts({ title = "Start with a prompt", prompts = PROMPTS, onPrompt }: { title?: string; prompts?: Prompt[]; onPrompt?: (prompt: string) => void }) {
  const [open, setOpen] = useState<Prompt>();
  const [last, setDone] = useState<Prompt>();
  const done = !!open && last === open;
  const show = (one?: Prompt) => (setOpen(one), setDone(undefined));
  const rows = Array.from({ length: ROWS }, (_, row) => prompts.filter((_, i) => i % ROWS === row));
  return (
    <div className="widget is-card quick-prompts" data-open={!!open || undefined}>
      <p className="quick-prompts-title" aria-hidden={!!open}>{title}</p>
      <div className="quick-prompts-rows" inert={!!open}>
        {rows.map((row, i) => (
          <div key={i} className="quick-prompts-row">
            {/* Twice, so that it goes round with no end. */}
            {[0, 1].map((time) => (
              <div key={time} aria-hidden={time === 1 || undefined}>
                {row.map((one) => (
                  <button key={one.title} type="button" tabIndex={time ? -1 : undefined} onClick={() => show(one)}>
                    <HugeiconsIcon icon={one.icon ?? BulbIcon} size={16} />
                    {one.title}
                  </button>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
      {open && (
        <div className="quick-prompts-open">
          <button type="button" onClick={() => show()}>
            <HugeiconsIcon icon={ArrowLeft01Icon} size={18} />
            {open.title}
          </button>
          <p>{open.prompt}</p>
          <button type="button" data-main onClick={async () => (onPrompt ? (onPrompt(open.prompt), setDone(open)) : (await copy(open.prompt)) && setDone(open))}>
            {onPrompt ? (done ? "Sent" : "Use") : done ? "Copied" : "Copy"}
          </button>
        </div>
      )}
    </div>
  );
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // A framed page isn't given the clipboard, but may still copy what is selected.
    const area = document.body.appendChild(Object.assign(document.createElement("textarea"), { value: text }));
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  }
}
