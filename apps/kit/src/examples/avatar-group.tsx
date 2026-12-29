import { AvatarGroup } from "alto-ui/kit";

const PEOPLE = ["Ana Sousa", "Theo Park", "Mina Cole", "Jun Ito", "Lea Roy", "Sam Diaz", "Noor Aziz"].map((name) => ({ name }));

export default function People() {
  return <AvatarGroup label="Going on this trip" people={PEOPLE} max={5} />;
}
