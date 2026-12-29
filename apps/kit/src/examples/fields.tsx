import { Search01Icon } from "@hugeicons/core-free-icons";
import { NumberField, TextField, useDraft } from "alto-ui/kit";
import { useState } from "react";

export default function Fields() {
  const [search, setSearch] = useState("Quarterly planning notes");
  const [email, setEmail] = useState("ana@");
  const [tries, setTries] = useState(0);
  const [size, setSize] = useState(16);
  const [note, setNote] = useState("Meet at arrivals");
  // Saves as it is typed. In an app, `save` is the file's command.
  const draft = useDraft(note, async (text) => (setNote(text), true));
  const error = tries && !/^\S+@\S+\.\S+$/.test(email) ? "Add an email, like ana@example.com" : undefined;
  return (
    <div style={{ display: "grid", gap: 12, width: 264 }}>
      <TextField label="Search" icon={Search01Icon} placeholder="Search the library" autoComplete="off" clear value={search} onChange={(e) => setSearch(e.target.value)} />
      <form
        noValidate
        style={{ display: "grid", gridTemplateColumns: "1fr auto", alignItems: "start", gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          setTries(tries + 1);
        }}
      >
        <TextField label="Email" type="email" placeholder="Email" autoComplete="off" error={error} tries={tries} value={email} onChange={(e) => setEmail(e.target.value)} />
        <button type="submit" className="solid-btn">Invite</button>
      </form>
      <NumberField label="Size" unit="px" value={size} min={8} max={96} onChange={setSize} />
      <label className="field">
        <textarea aria-label="Note" {...draft} />
      </label>
    </div>
  );
}
