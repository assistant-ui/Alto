import { Sandbox } from "alto-ui/kit/sandbox";
import { Game } from "./noughts/game";
import styles from "./noughts/game.css?raw";
import game from "./noughts/game.tsx?raw";
import icon from "./noughts/icon.svg";
import win from "./noughts/win.ts?raw";

const FILES = [
  { path: "src/game.tsx", text: game },
  { path: "src/game.css", text: styles },
  { path: "src/rules/win.ts", text: win },
  { path: "package.json", text: `{\n  "name": "noughts",\n  "type": "module",\n  "dependencies": {\n    "react": "^19.0.0"\n  }\n}\n` },
];

export default function TryAnApp() {
  return (
    <Sandbox icon={icon} files={FILES} foot="What you do here stays out of your files">
      <Game />
    </Sandbox>
  );
}
