import { AlertCircleIcon, Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { useCopy } from "../use-copy";
import { IconButton } from "./controls/icon-button";

/** A button that copies and shows whether it did: its tooltip closes on the press, and touch has none. */
export function CopyButton({ text, label = "Copy", size }: { text: string; label?: string; size?: number }) {
  const { said, copy } = useCopy(text);
  return <IconButton swap size={size} icon={said === "Copied" ? Tick02Icon : said ? AlertCircleIcon : Copy01Icon} label={said ?? label} onClick={copy} />;
}
