import { useEffect, useState } from "react";
import { copyText } from "./clipboard";

/** Copies `text`, and for a moment has what a button says of it. */
export function useCopy(text: string) {
  const [said, setSaid] = useState<"Copied" | "Couldn't copy">();
  useEffect(() => {
    if (!said) return;
    const soon = setTimeout(() => setSaid(undefined), 1500);
    return () => clearTimeout(soon);
  }, [said]);
  // What was said of one text isn't of the next.
  useEffect(() => setSaid(undefined), [text]);
  return { said, copy: () => void copyText(text).then(() => setSaid("Copied"), () => setSaid("Couldn't copy")) };
}
