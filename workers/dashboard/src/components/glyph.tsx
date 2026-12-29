// A location's icon, as Browse has it (apps/browse/src/pane.tsx placeIcon).
import { CloudIcon, LaptopIcon, ServerStack01Icon, SmartPhone01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { CLOUD } from "../lib/live-workers/model";
import { DEVICE } from "../files/location";

const touch = typeof matchMedia === "function" && matchMedia("(hover: none)").matches;

/** A host's icon: the device in the person's hands, the cloud, or a computer of someone's. */
const hostIcon = (host: string) => (host === DEVICE ? (touch ? SmartPhone01Icon : LaptopIcon) : host === CLOUD ? CloudIcon : ServerStack01Icon);

/** A host as that icon, in its text's color: on a file's card, in a row. */
export const HostIcon = ({ host, size = 16 }: { host: string; size?: number }) => <HugeiconsIcon icon={hostIcon(host)} size={size} aria-hidden />;
