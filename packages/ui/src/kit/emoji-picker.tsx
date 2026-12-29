// An emoji for a page, a list or a folder. From Pages.
import { Delete02Icon } from "@hugeicons/core-free-icons";
import { Icon } from "./icons";
import "./emoji-picker.css";

/** Faces, marks, work, places, nature, food, play and animals. */
export const EMOJI = "😀 😊 😎 🥳 🤔 👋 🤝 🙌 ❤️ 🔥 ⭐ ✨ 🎉 💡 📌 🎯 📝 📚 📖 📅 ✅ 📈 💼 💰 💻 🛠️ 🔬 🧪 🔒 🔑 💬 📣 🚀 🧭 🗺️ ✈️ 🏠 🏝️ ⛰️ 🌍 🌱 🌸 🌳 🌈 ☀️ 🌙 ❄️ 🌊 ☕ 🍕 🍎 🥑 🍰 🍷 🎵 🎨 🎬 📷 🎮 ⚽ 🏃 🧘 🐶 🐱 🦊 🐻 🐝 🦋 🐢 🐳 🦉 🌵".split(" ");

/** For a `Pop`. `value`: the one it is now, "" for none, and with one there is a button to take it off. */
export const EmojiPicker = ({ label = "Emoji", value, onPick }: { label?: string; value: string; onPick: (emoji: string) => void }) => (
  <div className="emojis">
    <div role="group" aria-label={label}>
      {EMOJI.map((emoji) => (
        <button key={emoji} type="button" aria-pressed={emoji === value} onClick={() => onPick(emoji)}>
          {emoji}
        </button>
      ))}
    </div>
    {value && (
      <button type="button" className="mi is-danger" onClick={() => onPick("")}>
        <Icon name={Delete02Icon} />
        Remove
      </button>
    )}
  </div>
);
