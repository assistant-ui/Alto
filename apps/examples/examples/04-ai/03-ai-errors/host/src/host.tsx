import { useState } from "react";
import { AiError, type AiErrorCode, type AiService } from "@assistant-ui/appos-host";
import { AppOSApp } from "@assistant-ui/appos-host/react";
import { echoModel } from "./echo-model";

const FAILURES = new Map<AiErrorCode, string>([
  ["rate-limited", "Too many requests. Try again in 20 s."],
  ["unavailable", "AI is down for maintenance."],
  ["provider", "The model provider returned an error."],
]);

// A service fails a call by throwing an AiError: the app gets its code and message.
export default function Host() {
  const [failWith, setFailWith] = useState<AiErrorCode>();
  const ai: AiService = (request) => {
    if (failWith) throw new AiError(failWith, FAILURES.get(failWith)!);
    return echoModel(request);
  };
  return (
    <>
      <div className="toolbar" role="radiogroup" aria-label="Next call">
        Calls:
        <label>
          <input type="radio" name="fail" checked={!failWith} onChange={() => setFailWith(undefined)} /> answer
        </label>
        {[...FAILURES.keys()].map((code) => (
          <label key={code}>
            <input type="radio" name="fail" checked={failWith === code} onChange={() => setFailWith(code)} /> {code}
          </label>
        ))}
      </div>
      <AppOSApp src="/apps/ai-errors.wbn" services={{ ai }} permissions={{ ai: "granted" }} style={{ flex: 1 }} />
    </>
  );
}
