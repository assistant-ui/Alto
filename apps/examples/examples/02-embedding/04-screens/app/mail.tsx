import { useState } from "react";
import type { Message, Summary } from "./screens";

export function Compose({ input, save, cancel }: { input: Message; save?: (body: string) => Promise<void>; cancel?: () => Promise<void> }) {
  const [body, setBody] = useState(input.body);
  const [saved, setSaved] = useState(input.body);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");

  async function submit(action: () => Promise<void>) {
    setStatus("saving");
    try {
      await action();
      setSaved(body);
      setStatus("saved");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <article aria-label={input.subject} className="grid min-w-0 gap-3 p-4 wrap-anywhere">
      <header>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">To {input.to}</p>
        <h2 className="font-medium">{input.subject}</h2>
      </header>
      <textarea
        aria-label={`Message to ${input.to}`}
        className="w-full resize-y rounded-xl border border-neutral-300 p-3 text-base dark:border-neutral-700"
        rows={4}
        maxLength={2000}
        value={body}
        readOnly={!save || status === "saving"}
        onChange={(event) => {
          setBody(event.target.value);
          setStatus("idle");
        }}
      />
      <footer className="flex items-center gap-2 text-sm">
        {save ? (
          <>
            <span className="mr-auto" role="status">
              {status === "failed" ? "Couldn’t save. Try again." : status === "saved" ? "Saved" : body !== saved ? "Unsaved changes" : ""}
            </span>
            <button
              type="button"
              disabled={body === saved || status === "saving"}
              onClick={() => submit(() => save(body))}
              className="min-h-11 shrink-0 rounded-full bg-neutral-900 px-4 font-medium text-white disabled:opacity-50 dark:bg-white dark:text-black"
            >
              {status === "saving" ? "Saving…" : "Save draft"}
            </button>
          </>
        ) : (
          <p className="mr-auto text-neutral-500 dark:text-neutral-400">Read only</p>
        )}
        {cancel && (
          <button type="button" className="min-h-11 px-2" disabled={status === "saving"} onClick={() => submit(cancel)}>
            Cancel
          </button>
        )}
      </footer>
    </article>
  );
}

export function EmailList({ input, open }: { input: Summary[]; open?: (id: string) => void }) {
  return (
    <section className="min-w-0 p-4 wrap-anywhere">
      <h2 className="mb-2 font-medium">Saved drafts</h2>
      {input.length === 0 && <p>No drafts yet.</p>}
      <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
        {input.map(({ id, subject, preview }) => (
          <li key={id} className="py-2">
            {open ? (
              <button type="button" className="min-h-11 text-left underline underline-offset-4" onClick={() => open(id)}>
                {subject}
              </button>
            ) : (
              <p>{subject}</p>
            )}
            <p className="truncate text-sm text-neutral-500 dark:text-neutral-400">{preview || "Empty draft"}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const initial = [
  { id: "1", to: "Ada", subject: "The first proof", body: "I’ve added the new cover to the proof." },
  { id: "2", to: "Ben", subject: "Sunday’s photos", body: "My favorite is the one by the water." },
];

// In Mail these are ordinary React components. Each open draft keeps its own edits.
export function Mail() {
  const [drafts, setDrafts] = useState(initial);
  const [selected, select] = useState(initial[0].id);
  const summaries = drafts.map(({ id, subject, body }) => ({ id, subject, preview: body.slice(0, 120) }));
  return (
    <main className="mx-auto grid max-w-3xl wrap-anywhere sm:grid-cols-[2fr_3fr]">
      <EmailList input={summaries} open={select} />
      {drafts.map((draft) => (
        <div key={draft.id} hidden={draft.id !== selected} className="min-w-0">
          <Compose
            input={draft}
            save={async (body) => {
              setDrafts((all) => all.map((d) => (d.id === draft.id ? { ...d, body } : d)));
            }}
          />
        </div>
      ))}
    </main>
  );
}
