import { Tags } from "alto-ui/kit";
import { useState } from "react";

export default function Labels() {
  const [tags, setTags] = useState(["Travel", "Lisbon", "Spring"]);
  return (
    <div style={{ width: "min(340px, 100%)" }}>
      <Tags tags={tags} onChange={setTags} />
    </div>
  );
}
