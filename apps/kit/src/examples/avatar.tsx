import { UserGroupIcon } from "@hugeicons/core-free-icons";
import { Avatar } from "alto-ui/kit";

const PICTURE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path fill="#f3c9a5" d="M0 0h40v40H0z"/><circle cx="20" cy="16" r="7" fill="#7a4a2b"/><path fill="#345cae" d="M6 40a14 14 0 0 1 28 0z"/></svg>')}`;

export default function Avatars() {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <Avatar name="Ana Sousa" size={20} />
      <Avatar name="Ben Okafor" size={24} />
      <Avatar name="Mina Cole" image={PICTURE} size={36} />
      <Avatar name="The team" icon={UserGroupIcon} size={36} />
      <Avatar name="Theo Park" size={56} />
    </div>
  );
}
