import { MinusSignIcon, PlusSignIcon } from "@hugeicons/core-free-icons";
import { IconButton, NumberPop } from "alto-ui/kit";
import { useState } from "react";

export default function Number() {
  const [guests, setGuests] = useState(98);
  return (
    <>
      <IconButton icon={MinusSignIcon} label="Fewer" onClick={() => setGuests(guests - 1)} />
      <span style={{ fontSize: 15, fontWeight: 500 }}>
        <NumberPop value={guests} />
      </span>
      <IconButton icon={PlusSignIcon} label="More" onClick={() => setGuests(guests + 1)} />
    </>
  );
}
