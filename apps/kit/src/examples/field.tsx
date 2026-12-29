import { ChoiceField, DatePicker, Field, FieldSet, TextField } from "alto-ui/kit";
import { useState } from "react";

export default function Trip() {
  const [name, setName] = useState("Four days in Lisbon");
  const [site, setSite] = useState("lisbon");
  const [who, setWho] = useState<"team" | "me">("team");
  const [day, setDay] = useState<string | null>("2027-05-14");
  const [email, setEmail] = useState("ana@");
  return (
    <div style={{ width: "min(320px, 100%)" }}>
      <FieldSet legend="Trip" about="What everybody on it sees.">
        <Field label="Name">
          <TextField value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Address" hint="Where its page is.">
          <TextField before="https://" after=".example.com" value={site} onChange={(e) => setSite(e.target.value)} />
        </Field>
        <Field label="Who can open it">
          <ChoiceField value={who} options={[{ value: "team", label: "Everyone on the team" }, { value: "me", label: "Only me" }]} onChange={setWho} />
        </Field>
        <Field label="First day" optional>
          <DatePicker value={day} onChange={setDay} />
        </Field>
        <Field label="Email" hint="For the tickets." error={/^\S+@\S+\.\S+$/.test(email) ? undefined : "Add an email, like ana@example.com"}>
          <TextField type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
      </FieldSet>
    </div>
  );
}
