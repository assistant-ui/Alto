"use client";

import { useState } from "react";

// Calls the route handler and streams its text.
export function Ask() {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  async function ask(form: FormData) {
    setBusy(true);
    setAnswer("");
    try {
      const res = await fetch("/api/hello", { method: "POST", body: JSON.stringify({ prompt: form.get("prompt") }) });
      if (!res.ok || !res.body) throw new Error(`${res.status} ${await res.text()}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let r = await reader.read(); !r.done; r = await reader.read()) setAnswer((a) => a + r.value);
    } catch (error) {
      setAnswer(`Error: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form action={ask} style={{ marginTop: 24 }}>
      <input name="prompt" defaultValue="Say hello in five words." style={{ width: "70%" }} />
      <button disabled={busy}>Ask</button>
      <p data-testid="answer">{answer}</p>
    </form>
  );
}
