// One application, beside the list: what it waits for, the screening note, what they wrote, and what was done with it.
import type { LiveWorker } from "@alto-os/sdk";
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { ago } from "alto-ui/ago";
import { showMarks } from "alto-ui/hidden-marks";
import { useProfiles } from "alto-ui/here";
import { Confirm, IconButton, Item, Line, Menu, Panel, Skeleton } from "alto-ui/kit";
import { useEffect, useState } from "react";
import type { By, Commands, Envelope, Fact, Whole } from "../../shared/collection";
import { DECIDE, read, STEPS, type Step } from "../shared/application";

const OUTCOMES = ["Hired", "Rejected", "Withdrawn"];
const DID: Record<string, (data: Fact["data"]) => string> = {
  add: () => "added it",
  screen: () => "wrote a screening note",
  decide: ({ step }) => (step === "hold" ? "put it on hold" : `decided to ${String(step)}`),
  close: ({ outcome }) => `closed it: ${String(outcome)}`,
};

type Props = { worker: LiveWorker; activity: Envelope; commands: { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<ReturnType<Commands[K]>> }; canEdit: boolean; me?: string; run: (work: () => Promise<unknown>) => Promise<boolean>; onClose: () => void };

export function Application({ worker, activity, commands, canEdit, me, run, onClose }: Props) {
  const { id, rev, waits, ended } = activity;
  const title = showMarks(activity.title);
  const [whole, setWhole] = useState<Whole>();
  const [sending, setSending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    let gone = false;
    commands.read(id).then(
      (now) => !gone && setWhole(now),
      (e: unknown) => void (gone || run(() => Promise.reject(e))),
    );
    return () => void (gone = true);
  }, [id, rev]);
  const known = useProfiles(worker, [...(whole?.facts ?? []).map((fact) => fact.by.user), ...(waits && waits.on !== "agent" ? [waits.on] : [])]);
  const who = ({ user, agent }: By) => {
    const name = known[user]?.name ?? "Someone";
    return user === me ? (agent ? "Your agent" : "You") : agent ? `${name}'s agent` : name;
  };

  /** Over the application as it is read here: `rev` is the one shown. */
  const act = async (name: string, input: Fact["data"]) => {
    setSending(true);
    await run(() => commands.act(name, id, input, { request: crypto.randomUUID(), rev: whole!.rev }));
    setSending(false);
  };
  // Until what came of the last press, or of somebody else's, is on the page.
  const busy = sending || whole?.rev !== rev;
  const it = read(whole?.data ?? {});
  const can = canEdit && !!whole && !ended;
  const decided = it.step === "interview" || it.step === "reject";
  const decide = (step: Step) => () => void act("decide", { step });
  return (
    <Panel
      name={title}
      about={[it.role, it.email].filter(Boolean).map(showMarks).join(" · ")}
      width={440}
      top={56}
      onClose={onClose}
      actions={
        canEdit &&
        whole && (
          <Menu label="More" align="end" width={200} trigger={<IconButton icon={MoreHorizontalIcon} label="More" disabled={busy} />}>
            {can && decided && (
              <>
                {STEPS.map((step) => (
                  <Item key={step} checked={it.step === step} onSelect={() => it.step !== step && decide(step)()}>
                    {DECIDE[step]}
                  </Item>
                ))}
                <Line />
              </>
            )}
            {can &&
              OUTCOMES.map((outcome) => (
                <Item key={outcome} onSelect={() => void act("close", { outcome })}>
                  Close as {outcome.toLowerCase()}
                </Item>
              ))}
            {can && <Line />}
            <Item danger onSelect={() => setDeleting(true)}>
              Delete
            </Item>
          </Menu>
        )
      }
      foot={
        can &&
        !decided && (
          <>
            {STEPS.toReversed().map((step) => (
              <button key={step} type="button" className={step === "interview" ? "solid-btn" : "outline-btn"} disabled={busy} onClick={decide(step)}>
                {DECIDE[step]}
              </button>
            ))}
          </>
        )
      }
    >
      {!whole ? (
        <div className="reading">
          <Skeleton width="90%" />
          <Skeleton width="70%" />
          <Skeleton width="40%" />
        </div>
      ) : (
        <>
          <p className="now">
            {ended ? `Closed: ${ended.outcome}` : waits ? waits.what : "Nobody has it"}
            <span>{ended ? `${who(ended.by)} closed it` : waits && (waits.on === "agent" ? "Waits on the agent" : waits.on === me ? "Waits on you" : `Waits on ${known[waits.on]?.name ?? "someone"}`)}</span>
          </p>
          {it.note && (
            <section>
              <h3>Screening note</h3>
              <p className="words">{showMarks(it.note)}</p>
            </section>
          )}
          {it.text && (
            <section>
              <h3>Application</h3>
              <p className="words">{showMarks(it.text)}</p>
            </section>
          )}
          <section>
            <h3>History</h3>
            <ol className="history">
              {whole.facts.map((fact) => (
                <li key={fact.n}>
                  <span>
                    {who(fact.by)} {DID[fact.name]?.(fact.data) ?? fact.name}
                  </span>
                  <time>{ago(fact.at)}</time>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
      <Confirm open={deleting} onOpenChange={setDeleting} title={`Delete ${title}?`} action="Delete" onAction={() => (setDeleting(false), onClose(), run(() => commands.remove(id)))}>
        The application, its note and its history are gone for everyone on the file, and this can't be undone. What was written about them elsewhere, such as a message or a card in your inbox, stays there.
      </Confirm>
    </Panel>
  );
}
