import { PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { IconButton, VoiceBar } from "alto-ui/kit";
import { Orb } from "alto-ui/kit/orb";
import { useEffect, useState } from "react";

export default function Speaking() {
  const [muted, setMuted] = useState(true);
  const [silent, setSilent] = useState(false);
  const [level, setLevel] = useState(0);
  // In an app, how loud the voice is.
  useEffect(() => {
    if (silent) return setLevel(0);
    const timer = setInterval(() => setLevel(Math.random()), 160);
    return () => clearInterval(timer);
  }, [silent]);
  return (
    <VoiceBar muted={muted} silent={silent} level={level} onMute={setMuted} onSilence={setSilent} onOpen={() => {}} actions={<IconButton icon={PencilEdit02Icon} label="New chat" />}>
      <Orb seed="mochi" size={28} radius={14} />
    </VoiceBar>
  );
}
