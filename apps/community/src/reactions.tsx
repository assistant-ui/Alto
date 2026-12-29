// A message's reactions: a pill for each emoji under it, with how many people and, under the pointer, who; and the
// picker that puts any emoji on it. The person's own press shows at once, before the file answers.
import { SmilePlusIcon } from "@hugeicons/core-free-icons";
import { IconButton, NumberPop, Pop, Tip } from "alto-ui/kit";
import { useState } from "react";
import type { Reaction } from "../shared/community";

/** The picker's own, by what they are for. Any other is typed or pasted. */
const EMOJI = "👍 👎 ❤️ 😂 😮 😢 🙏 🎉 🔥 👀 ✅ ❌ 💯 🚀 👏 🙌 😀 😄 😅 🙂 😉 😍 🥰 😎 🤔 😐 😴 😭 😡 🤯 🥳 🤝 💪 👋 ✌️ 🤞 💡 ⭐ ✨ ❓ ❗ 🐛 🛠️ 📌 ☕ 🍕 🎂 🌈".split(" ");

/** The reactions with the person's own presses the file hasn't answered yet (`waiting`: emoji, and on or off). */
export function useReactions(reactions: Reaction[] | undefined, me: string | undefined, react: (emoji: string, on: boolean) => Promise<unknown>) {
  const [waiting, setWaiting] = useState<Record<string, boolean>>({});
  const shown = (reactions ?? []).map((r) => ({ ...r, users: r.emoji in waiting ? [...r.users.filter((u) => u !== me), ...(waiting[r.emoji] && me ? [me] : [])] : r.users }));
  for (const [emoji, on] of Object.entries(waiting)) if (on && me && !shown.some((r) => r.emoji === emoji)) shown.push({ emoji, users: [me] });
  const toggle = (emoji: string, on: boolean) => {
    setWaiting((all) => ({ ...all, [emoji]: on }));
    void react(emoji, on).finally(() =>
      setWaiting((all) => {
        const { [emoji]: last, ...rest } = all;
        // A later press of the same one waits for its own answer.
        return last === on ? rest : all;
      }),
    );
  };
  return { shown: shown.filter((r) => r.users.length), toggle };
}

export function Reactions({ shown, me, nameOf, onToggle }: { shown: Reaction[]; me?: string; nameOf: (id: string) => string; onToggle?: (emoji: string, on: boolean) => void }) {
  if (!shown.length) return null;
  return (
    <div className="reactions">
      {shown.map((r) => {
        const mine = !!me && r.users.includes(me);
        const names = r.users.slice(0, 10).map((u) => (u === me ? "You" : nameOf(u)));
        const who = `${[...names, ...(r.users.length > 10 ? [`${r.users.length - 10} more`] : [])].join(", ")} reacted with ${r.emoji}`;
        return (
          <Tip key={r.emoji} label={who} side="top">
            <button type="button" className="reaction" aria-label={who} aria-pressed={mine} aria-disabled={!onToggle || undefined} onClick={() => onToggle?.(r.emoji, !mine)}>
              <span aria-hidden>{r.emoji}</span>
              <NumberPop value={r.users.length} />
            </button>
          </Tip>
        );
      })}
    </div>
  );
}

export function ReactButton({ onPick }: { onPick: (emoji: string) => void }) {
  const [typed, setTyped] = useState("");
  return (
    <Pop label="React" align="end" trigger={<IconButton icon={SmilePlusIcon} label="React" />} onOpenChange={() => setTyped("")}>
      {(close) => (
        <form
          className="emoji"
          onSubmit={(e) => {
            e.preventDefault();
            if (!typed.trim()) return;
            onPick(typed.trim());
            close();
          }}
        >
          <div className="emoji-grid">
            {EMOJI.map((emoji) => (
              <button key={emoji} type="button" className="ib" aria-label={emoji} onClick={() => (onPick(emoji), close())}>
                {emoji}
              </button>
            ))}
          </div>
          <label className="field">
            <input autoComplete="off" aria-label="Another emoji" placeholder="Another emoji" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
        </form>
      )}
    </Pop>
  );
}
