import { useState } from "react";
import { createRoot } from "react-dom/client";
import { appos } from "@assistant-ui/appos";

// Uncaught errors, rejections and files that fail to load are reported for the app by appOS's sandbox. An error the
// app catches and shows is reported with appos.reportError: a steady code for what failed, never what people wrote.
function App() {
  const [shown, setShown] = useState<string>();
  const [image, setImage] = useState(false);

  async function loadNotes() {
    try {
      const res = await fetch("/notes.json");
      if (!res.ok) throw new Error(`notes.json answered ${res.status}`);
      setShown(undefined);
    } catch (error) {
      setShown("Your notes didn't load.");
      appos.reportError("notes-didnt-load", error);
    }
  }

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 px-5 py-6">
      <h1 className="text-xl font-semibold">Error reports</h1>
      <p className="text-neutral-500 dark:text-neutral-400">Each button fails a different way.</p>
      <div className="flex flex-wrap gap-2">
        <button
          className="rounded-lg border border-neutral-200 bg-neutral-100 px-3 py-1.5 dark:border-neutral-800 dark:bg-neutral-900"
          onClick={() => {
            throw new Error("The click handler crashed");
          }}
        >
          Throw
        </button>
        <button className="rounded-lg border border-neutral-200 bg-neutral-100 px-3 py-1.5 dark:border-neutral-800 dark:bg-neutral-900" onClick={() => void Promise.reject(new Error("Background sync failed"))}>
          Reject
        </button>
        <button className="rounded-lg border border-neutral-200 bg-neutral-100 px-3 py-1.5 dark:border-neutral-800 dark:bg-neutral-900" onClick={() => setImage(true)}>
          Missing image
        </button>
        <button className="rounded-lg border border-neutral-200 bg-neutral-100 px-3 py-1.5 dark:border-neutral-800 dark:bg-neutral-900" onClick={loadNotes}>
          Load notes
        </button>
      </div>
      {image && <img src="/missing.png" alt="" width={1} height={1} />}
      {shown && <p className="text-red-600 dark:text-red-400">{shown}</p>}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
