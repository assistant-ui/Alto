import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { IconSwap } from "alto-ui/kit";
import { useState } from "react";

export default function Swap() {
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" className="ib" aria-label={copied ? "Copied" : "Copy"} onClick={() => setCopied(!copied)}>
      <IconSwap name={copied ? Tick02Icon : Copy01Icon} />
    </button>
  );
}
