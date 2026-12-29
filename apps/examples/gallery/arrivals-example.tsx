import { useState } from "react";

const cases = {
  own: { name: "App only", tip: "Jo has the same app and a separate Practice file. Add a guest at either door." },
  editor: { name: "Editor access", tip: "Jo opened Festival as an editor. Either door can change the same count." },
  viewer: { name: "Viewer access", tip: "Jo can see Festival. Try sending a change from the south door as a viewer." },
} as const;

type Access = keyof typeof cases;

/** A local illustration. Each number belongs to a file, even while nobody has it open. */
export function ArrivalsExample() {
  const [access, setAccess] = useState<Access>("own");
  const [festival, setFestival] = useState(12);
  const [practice, setPractice] = useState(0);
  const [message, setMessage] = useState("");
  const separate = access === "own";
  function add(jo: boolean) {
    if (jo && access === "viewer") {
      setMessage(`Jo is a viewer. The worker refused the change. Festival still has ${festival} guests.`);
    } else if (jo && separate) {
      setPractice(practice + 1);
      setMessage(`Jo added one arrival to Practice. Festival still has ${festival} guests.`);
    } else {
      setFestival(festival + 1);
      const who = jo ? "Jo (editor)" : "You (owner)";
      setMessage(`${who} added one arrival to Festival. ${separate ? "Practice stays separate." : "Both doors now show " + (festival + 1) + "."}`);
    }
  }
  function reset() {
    setAccess("own");
    setFestival(12);
    setPractice(0);
    setMessage("");
  }
  return (
    <figure className="doc-tour arrivals-demo">
      <figcaption>What did you send Jo?</figcaption>
      <div className="arrivals-choices" role="group" aria-label="What Jo gets">
        {(Object.keys(cases) as Access[]).map((key) =>
          <button key={key} type="button" aria-pressed={access === key} onClick={() => { setAccess(key); setMessage(""); }}>{cases[key].name}</button>,
        )}
      </div>
      <div className="arrivals-map">
        <div className="arrivals-doors">
          <div>
            <strong>You</strong>
            North door
            <span>{festival}</span>
            <button type="button" aria-label="Add guest at the north door" onClick={() => add(false)}>Add guest</button>
          </div>
          <div>
            <strong>Jo</strong>
            South door
            <span>{separate ? practice : festival}</span>
            {access === "viewer"
              ? <button type="button" aria-label="Try to add a guest as a viewer" onClick={() => add(true)}>Try to add</button>
              : <button type="button" aria-label="Add guest at the south door" onClick={() => add(true)}>Add guest</button>}
          </div>
        </div>
        <div className="arrivals-files" data-shared={!separate || undefined}>
          <div>Festival<span>Yours · Alto cloud</span></div>
          {separate && <div>Practice<span>Jo’s own file</span></div>}
        </div>
      </div>
      <div className="arrivals-detail">
        <div role="status" aria-atomic="true">{message || cases[access].tip}</div>
        <div className="arrivals-note"><span>{separate ? "Local demo · Nothing saved" : "Simulated Statewire sync"}</span> <button type="button" onClick={reset}>Reset</button></div>
      </div>
    </figure>
  );
}
