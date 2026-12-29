// When a draft that an app writes (alto.drafts, app-drafts.ts) starts again. Its files are saved one by one, each at
// once, and don't fit together before the last of them. So the preview (pages/dev-workspace.tsx DevPreview) waits, in
// every tab, until the app is done: it reads the draft's log, or it has no answer of the person's model under way and
// saved nothing for a moment. A Web Lock says that it isn't yet, which goes with the tab that holds it.

/** How long after a write, or the end of a model's answer, the app is done if nothing follows. */
const QUIET_MS = 1000;
/** How long a draft takes to start again, before its log says how that went. */
const STARTS_MS = 1500;
/** The longest wait for a tab that never says it is done, such as one the system put to sleep. */
const LONGEST_MS = 5 * 60_000;

const lockOf = (id: string) => `alto:draft-written:${id}`;

/** The model's answers under way, by the DID of the app that asked. */
const answers = new Map<string, number>();
/** The drafts being written from this tab. */
const written = new Map<string, { by: string; done: () => void; quiet?: ReturnType<typeof setTimeout> }>();
/** When each was done last. */
const doneAt = new Map<string, number>();

function done(id: string): void {
  const w = written.get(id);
  if (!w) return;
  clearTimeout(w.quiet);
  written.delete(id);
  doneAt.set(id, Date.now());
  w.done();
}

function doneIfQuiet(id: string): void {
  const w = written.get(id);
  if (!w) return;
  clearTimeout(w.quiet);
  w.quiet = setTimeout(() => answers.has(w.by) || done(id), QUIET_MS);
}

/** The app `did` asks the person's model. The answer is over once what this returns is called. */
export function modelAnswers(did: string): () => void {
  answers.set(did, (answers.get(did) ?? 0) + 1);
  let over = false;
  return () => {
    if (over) return;
    over = true;
    const left = answers.get(did)! - 1;
    if (left) return void answers.set(did, left);
    answers.delete(did);
    for (const [id, w] of written) if (w.by === did) doneIfQuiet(id);
  };
}

/** Runs `write`, which the app `by` saves files of the draft with. */
export async function writing(id: string, by: string, write: () => Promise<void>): Promise<void> {
  const w = written.get(id);
  if (w) clearTimeout(w.quiet);
  else {
    let over = () => {};
    const until = new Promise<void>((done) => (over = done));
    written.set(id, { by, done: over });
    const held = new Promise<void>((held) => void navigator.locks.request(lockOf(id), () => (held(), until)));
    // Another tab may be writing it too: no file waits for that.
    await Promise.race([held, new Promise((r) => setTimeout(r, 100))]);
  }
  try {
    await write();
  } finally {
    doneIfQuiet(id);
  }
}

/** Starts the draft with what is saved, for the app to read its log, and waits until it has. */
export async function startNow(id: string): Promise<void> {
  done(id);
  await new Promise((r) => setTimeout(r, Math.max(0, (doneAt.get(id) ?? 0) + STARTS_MS - Date.now())));
}

/** Once no app is writing the draft, in any tab, or `signal` ends the wait. */
export async function whenWritten(id: string, signal: AbortSignal): Promise<void> {
  const wait = new AbortController();
  const end = () => wait.abort();
  signal.addEventListener("abort", end);
  const longest = setTimeout(end, LONGEST_MS);
  await navigator.locks?.request(lockOf(id), { mode: "shared", signal: wait.signal }, () => {}).catch(() => {});
  clearTimeout(longest);
  signal.removeEventListener("abort", end);
}
