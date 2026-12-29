import { ErrorShake } from "alto-ui/kit";
import { useState } from "react";

export default function Shake() {
  const [email, setEmail] = useState("");
  const [tries, setTries] = useState(0);
  const error = tries && !email.includes("@") ? "Add an email, like ana@example.com" : undefined;
  return (
    <form
      noValidate
      style={{ display: "grid", gap: 12, width: 232 }}
      onSubmit={(e) => {
        e.preventDefault();
        setTries(tries + 1);
      }}
    >
      <ErrorShake error={error} tries={tries}>
        <label className="field">
          <input type="email" aria-label="Email" aria-invalid={!!error} placeholder="Email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
      </ErrorShake>
      <button type="submit" className="solid-btn">Invite</button>
    </form>
  );
}
