import { Add01Icon, Camera01Icon, File01Icon, Image01Icon } from "@hugeicons/core-free-icons";
import { AskBar, IconButton, Item, Menu } from "alto-ui/kit";
import { useEffect, useState } from "react";

export default function Ask() {
  const [answering, setAnswering] = useState(false);
  useEffect(() => {
    if (!answering) return;
    const done = setTimeout(() => setAnswering(false), 3000);
    return () => clearTimeout(done);
  }, [answering]);
  return (
    <div style={{ width: "min(340px, 100%)" }}>
      <AskBar
        add={
          <Menu label="Add" side="top" trigger={<IconButton icon={Add01Icon} label="Add" size={20} />}>
            <Item icon={Image01Icon}>Photo</Item>
            <Item icon={Camera01Icon}>Camera</Item>
            <Item icon={File01Icon}>File</Item>
          </Menu>
        }
        onSend={() => setAnswering(true)}
        onSpeak={() => {}}
        onStop={answering ? () => setAnswering(false) : undefined}
      />
    </div>
  );
}
