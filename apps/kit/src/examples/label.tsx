import { Checkbox, Label, Switch, TextField } from "alto-ui/kit";
import { useState } from "react";

export default function Labels() {
  const [news, setNews] = useState(true);
  const [agreed, setAgreed] = useState(false);
  const [name, setName] = useState("");
  return (
    <div style={{ display: "grid", justifyItems: "start", gap: 16, width: "min(264px, 100%)" }}>
      <Label>
        <Switch on={news} onChange={setNews} />
        Email me what is new
      </Label>
      <Label>
        <Checkbox checked={agreed} onChange={setAgreed} />
        Share it with the team
      </Label>
      <div style={{ display: "grid", gap: 6, width: "100%" }}>
        <Label htmlFor="shown-name" hint="Optional">Display name</Label>
        <TextField id="shown-name" label="Display name" placeholder="Ana Ruiz" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
    </div>
  );
}
