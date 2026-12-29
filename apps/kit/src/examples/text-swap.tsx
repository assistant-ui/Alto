import { TextSwap } from "alto-ui/kit";
import { useState } from "react";

const STEPS = ["Save", "Saving", "Saved to your files"];

export default function Swap() {
  const [step, setStep] = useState(0);
  return (
    <button type="button" className="muted-btn" onClick={() => setStep((step + 1) % STEPS.length)}>
      <TextSwap>{STEPS[step]!}</TextSwap>
    </button>
  );
}
