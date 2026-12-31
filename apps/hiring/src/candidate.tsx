// The card about one application, in another app (alto.card): what it takes to decide, live while it is open, and once it
// is answered what was decided. It names the application by its uid: which of the person's files it
// opens on isn't for it to say, and each has an A-3.
import "./styles.css";
import "./candidate.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { ago } from "alto-ui/ago";
import { errorText } from "alto-ui/error-text";
import { showMarks } from "alto-ui/hidden-marks";
import { ErrorLine } from "alto-ui/kit/error-line";
import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import type { Commands, State } from "../../shared/collection";
import type { Card } from "../backend/src/index";
import { DECIDE, STEPS, type Step } from "../shared/application";

/** The file on this device. While the card is locked it answers `application` and nothing else. */
let worker: LiveWorker | undefined;
/**
 * What goes to the app around the card with the answer. Inbox compares it with what its card says, to catch one that names
 * one person and points at another, and keeps none of it: a copy would outlive the application, which can be deleted for
 * good. So nothing that isn't compared.
 */
type Shown = { uid: string; title: string };
/** When this page told the app around it. The answered card takes this one's place at once: still here after a while, the answer didn't arrive. */
let toldAt = -Infinity;
const ARRIVES_MS = 10_000;
const EVERY_MS = 3000;

function Buttons({ card, id }: { card: Card; id?: string }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker!));
  const { commands } = useStatewire<State | undefined, Commands>({ transport });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const decide = async (step: Step) => {
    setSending(true);
    setError(undefined);
    try {
      const { repeated } = await commands.act("decide", { uid: card.uid }, { step }, { request: id, rev: card.rev });
      // Repeated: this card decided before, on another device, and nothing was done now. What the file says is read below.
      if (!repeated) tell(step);
    } catch (e) {
      setError(errorText(e));
    }
    setSending(false);
    await read!();
  };
  return (
    <>
      <Row>{(step) => ({ disabled: sending, onClick: () => void decide(step) })}</Row>
      {error && <ErrorLine>{error}</ErrorLine>}
    </>
  );
}

/** Not told where the browser has forgotten the press meanwhile (a slow connection): the SDK sends nothing then, and the card asks for another. */
const tell = (step: Step) => {
  if (navigator.userActivation?.isActive === false) return;
  toldAt = performance.now();
  alto.card.answer({ step });
};

const Row = ({ children }: { children?: (step: Step) => { disabled: boolean; onClick: () => void } }) => (
  <div className="decide">
    {[...STEPS].map((step) => (
      <button key={step} type="button" className={step === "interview" ? "solid-btn" : "outline-btn"} {...children?.(step)}>
        {DECIDE[step]}
      </button>
    ))}
  </div>
);

function Application({ card, id }: { card: Card; id?: string }) {
  const { title, role, note, waits, ended, decided, step, may } = card;
  const told = performance.now() - toldAt < ARRIVES_MS;
  const open = !told && !ended && step !== "interview" && step !== "reject";
  // Decided with this very card, whose answer didn't arrive.
  const lost = !told && id !== undefined && decided?.request === id ? decided : undefined;
  /** As the file says it now: somebody may have decided again since. */
  const record = async () => {
    const decided = (await read!())?.decided;
    if (decided && decided.request === id) tell(decided.step);
  };
  let now: ReactNode;
  if (ended) now = `Closed: ${ended.outcome}`;
  else if (decided && (told || lost || decided.step !== "hold")) now = `Decided in Hiring: ${DECIDE[decided.step]} · ${decided.who} · ${ago(decided.at)}`;
  else now = waits?.what ?? "Nobody has it";
  return (
    <main>
      <h1>{showMarks(title)}</h1>
      {role && <p className="role">{showMarks(role)}</p>}
      <p className="now">{now}</p>
      {note && <p className="words">{showMarks(note)}</p>}
      {lost ? (
        <div className="decide">
          <button type="button" className="outline-btn" onClick={() => void record()}>
            Record this answer
          </button>
        </div>
      ) : (
        // Locked, the buttons are only to be seen: the first press unlocks the card, and it starts again as the person.
        open && may && (worker!.roles[0] === "viewer" ? <Row /> : <Buttons card={card} id={id} />)
      )}
    </main>
  );
}

const root = createRoot(document.getElementById("root")!);
const say = (words: string) => root.render(<main><p className="role">{words}</p></main>);
/** Reads the application, and draws it. */
let read: (() => Promise<Card | null | undefined>) | undefined;

alto.card<"candidate", Shown | null, { step?: Step }>({
  live(entry, show, card) {
    read = async () => {
      try {
        const actor = (await alto.liveFile())?.actor;
        worker ??= actor ? await alto.liveWorkers.open(actor) : undefined;
        const one = worker ? await worker.call<Card | null>("application", entry?.id) : null;
        show(one && { uid: one.uid, title: one.title });
        if (one) root.render(<Application card={one} id={card?.id} />);
        else say("Open this application in Hiring first.");
        return one;
      } catch {
        if (!worker) say("Can't reach Hiring. Trying again…");
      }
    };
    const timer = setInterval(() => void read!(), EVERY_MS);
    void read();
    return () => clearInterval(timer);
  },
  draw({ shown, answer, frozen }) {
    if (!frozen) return;
    const step = STEPS.find((step) => step === answer?.step);
    // Not kept: the app around it shows its own.
    if (!shown?.uid || !step) return root.render(null);
    root.render(
      <main>
        <p className="now">Decided: {DECIDE[step]}</p>
      </main>,
    );
  },
});
