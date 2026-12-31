import { useState } from "react";
import { createRoot } from "react-dom/client";
import { alto, CloudError, type LanguageModel } from "@alto-os/sdk";

// The app asks for AI by capability, never by provider: whoever runs it (Alto, or a site embedding it) answers the
// call with its own model and keys. The app never sees a key.
function App() {
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string>();

  async function ask(form: FormData) {
    setAnswer("");
    setError(undefined);
    // A session is a conversation, in the browser's Prompt API shape; each Ask here starts a new one.
    let session: LanguageModel | undefined;
    try {
      session = await alto.LanguageModel.create();
      for await (const text of session.promptStreaming(String(form.get("prompt")))) setAnswer((a) => a + text);
    } catch (e) {
      // A failed call has a stable code: "denied", "rate-limited", "over-limit", "unavailable", …
      setError(e instanceof CloudError ? `${e.code}: ${e.message}` : String(e));
    } finally {
      session?.destroy();
    }
  }

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 px-5 py-6">
      <h1 className="text-xl font-semibold">Ask</h1>
      <form action={ask} className="flex gap-2">
        <input
          name="prompt"
          defaultValue="Hello from inside the sandbox"
          aria-label="Prompt"
          className="min-w-0 flex-1 rounded-lg border border-neutral-200 px-2.5 py-1.5 dark:border-neutral-800"
        />
        <button className="rounded-lg bg-blue-600 px-3 py-1.5 text-white dark:bg-blue-500">Ask</button>
      </form>
      {answer && (
        <p className="whitespace-pre-wrap rounded-xl border border-neutral-200 bg-neutral-100 px-3.5 py-3 dark:border-neutral-800 dark:bg-neutral-900">
          {answer}
        </p>
      )}
      {error && <p role="alert" className="text-red-600 dark:text-red-400">{error}</p>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
