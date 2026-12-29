import { Critter } from "alto-ui/kit";

export default function Critters() {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 16 }}>
      <Critter name="pip" size={64} label="Pip" />
      <Critter name="dash" size={64} label="Dash" />
      <Critter name="orb" size={64} label="Orb" />
      <Critter name="duo" size={64} label="Duo" />
      <Critter name="arch" size={64} label="Arch" />
    </div>
  );
}
