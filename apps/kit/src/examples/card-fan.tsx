import { CardFan, Critter } from "alto-ui/kit";

export default function Fan() {
  return (
    <CardFan label="Critters">
      <Critter name="dash" size={56} />
      <Critter name="pip" size={56} />
      <Critter name="orb" size={56} />
    </CardFan>
  );
}
