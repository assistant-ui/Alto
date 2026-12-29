import { ArrowLeft02Icon, ArrowRight02Icon } from "@hugeicons/core-free-icons";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import { IconButton } from "./controls/icon-button";
import "./way-bar.css";

/** Back and forward through what was open, and the name of what is now. ⌘[ and ⌘] do it too. Without `onBack` or `onForward` there is nothing that way. */
export function WayBar({ onBack, onForward, children }: { onBack?: () => void; onForward?: () => void; children: ReactNode }) {
  const press = useEffectEvent((e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
    const go = e.key === "[" ? onBack : e.key === "]" ? onForward : undefined;
    if (!go) return;
    e.preventDefault();
    go();
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => press(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
  return (
    <nav className="way-bar" aria-label="Back and forward">
      <IconButton icon={ArrowLeft02Icon} label="Back" shortcut="mod+[" disabled={!onBack} onClick={onBack} />
      <IconButton icon={ArrowRight02Icon} label="Forward" shortcut="mod+]" disabled={!onForward} onClick={onForward} />
      <span aria-live="polite">{children}</span>
    </nav>
  );
}
