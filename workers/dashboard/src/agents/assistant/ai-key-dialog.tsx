import { useState } from "react";
import { AltoFace } from "../../components/alto-face";
import { AddKey, KeyWait } from "../../components/add-key";
import { Dialog, dialogActions, useHeld } from "../../components/dialog";
import { errorLine, noticeLine } from "../../components/looks";
import { useArmed } from "../../components/use-armed";
import type { KeyAsked } from "../../account/key-ask";
import { AI_KEY, answerKeyQuestion, saveAiKey, type KeyQuestion } from "./ai-key";

/** Where the dialog's focus starts, by the attribute itself, which it reads as it opens: else it is on the link before it. */
const first = (button: HTMLButtonElement | null) => button?.setAttribute("autofocus", "");

/** "Alto's assistant needs an AI key", before the first message goes off. Or the key's own window alone, which a press in the assistant's page opened (`opened`): the question comes only where that didn't come to a saved key, to try again. */
export function KeyDialog({ question: { id, asked: opened, who } }: { question: KeyQuestion }) {
  const [asked, setAsked] = useState<KeyAsked | undefined>(opened);
  const [saving, setSaving] = useState(false);
  const held = useHeld(saving);
  const [error, setError] = useState<string>();
  const armed = useArmed();
  const over = () => answerKeyQuestion(id);
  const save = (key: string) => {
    setSaving(true);
    setError(undefined);
    saveAiKey(key, who).then(() => answerKeyQuestion(id, true), (e: unknown) => {
      setError(`The key wasn't saved. ${e instanceof Error ? e.message : String(e)}`);
      setSaving(false);
    });
  };
  const wait = asked && <KeyWait label={AI_KEY.label} asked={asked} onKey={(key) => (setAsked(undefined), key === undefined ? over() : save(key))} />;
  if (asked?.window || (saving && opened?.window && !error)) return wait;
  return (
    <>
      {wait}
      <Dialog busy={held} running={saving} onClose={over} heading="Alto's assistant needs an AI key" icon={<AltoFace size={20} />}>
        <p className={noticeLine}>It answers with a key of your own, so you pay the AI company and nobody else.{!opened && " Your message is kept until then."}</p>
        <p className={`${noticeLine} [&_a]:text-inherit`}>
          <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">Where do I get one?</a>
        </p>
        {error && <p className={errorLine} role="alert">{error}</p>}
        <div className={dialogActions}>
          <button ref={first} type="button" className="ghost" disabled={held} onClick={over}>
            {saving && !held ? "Close" : "Not now"}
          </button>
          <AddKey label={AI_KEY.label} then={AI_KEY.then} disabled={!armed || saving} onKey={save} />
        </div>
      </Dialog>
    </>
  );
}
