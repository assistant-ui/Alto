import { Image01Icon, Note01Icon, TextIcon } from "@hugeicons/core-free-icons";
import { GooeyPlus } from "alto-ui/kit";

export default function Gooey() {
  return (
    <div style={{ width: 174 }}>
      <GooeyPlus
        label="Add"
        actions={[
          { icon: Note01Icon, label: "Note", onSelect: () => {} },
          { icon: TextIcon, label: "Text", onSelect: () => {} },
          { icon: Image01Icon, label: "Picture", onSelect: () => {} },
        ]}
      />
    </div>
  );
}
