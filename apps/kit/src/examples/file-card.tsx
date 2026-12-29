import { FileZipIcon, Globe02Icon, Video01Icon } from "@hugeicons/core-free-icons";
import { FileCard } from "alto-ui/kit";

const open = () => {};

export default function Files() {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(132px, 1fr))", gap: 16, width: "100%" }}>
      <FileCard name="Brand-kit.zip" icon={FileZipIcon} onClick={open} />
      <FileCard name="Launch-page.html" icon={Globe02Icon} onClick={open} />
      <FileCard name="walkthrough-v3.mov" icon={Video01Icon} onClick={open} />
    </div>
  );
}
