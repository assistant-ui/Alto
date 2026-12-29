import { BubbleChatQuestionIcon, HelpCircleIcon, Idea01Icon, Refresh01Icon, UserIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useState, type CSSProperties } from "react";
import "./widget.css";
import "./ai-tips.css";

/** `icon` and `color`: its sign. Without them it is a yellow light bulb. */
export type Tip = { title: string; text: string; icon?: IconSvgElement; color?: "yellow" | "blue" | "purple" | "green" | "pink" };
const TIPS: Tip[] = [
  { title: "Show it one you like", text: "One good example says more than a page of rules." },
  { title: "Say who it's for", text: "“For my grandmother” changes every word of the answer.", icon: UserIcon, color: "blue" },
  { title: "Ask what it's unsure of", text: "You find the weak spots before somebody else does.", icon: HelpCircleIcon, color: "purple" },
  { title: "Let it ask you first", text: "End with “ask me anything you need”. It often does.", icon: BubbleChatQuestionIcon, color: "green" },
  { title: "Start over", text: "A fresh chat beats arguing with one that went wrong.", icon: Refresh01Icon, color: "pink" },
];

export default function AiTips({ tips = TIPS }: { tips?: Tip[] }) {
  const [turned, setTurned] = useState(0);
  const at = turned % tips.length;
  return (
    <button type="button" className="widget tips" aria-label={`Tip ${at + 1} of ${tips.length}: ${tips[at]!.title}. ${tips[at]!.text} Press for the next.`} onClick={() => setTurned(turned + 1)}>
      {tips.map(({ title, text, icon = Idea01Icon, color = "yellow" }, i) => {
        const under = (i - at + tips.length) % tips.length;
        return (
          <span key={title} className="tips-card" data-color={color} data-first={under === 0 || undefined} data-left={(turned > 0 && under === tips.length - 1) || undefined} style={{ "--i": Math.min(under, 3) } as CSSProperties}>
            <i>
              <HugeiconsIcon icon={icon} size={22} />
            </i>
            <small>Tip {i + 1}</small>
            <strong>{title}</strong>
            <span>{text}</span>
          </span>
        );
      })}
      <span className="tips-dots" data-color={tips[at]!.color ?? "yellow"}>
        {tips.map(({ title }, i) => (
          <i key={title} data-on={i === at || undefined} />
        ))}
      </span>
    </button>
  );
}
