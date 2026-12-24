import { openQuickOpen } from "../lib/sandbox";
import { IconButton } from "./Button";

/** Search, in a bar: beside the sidebar's toggle, and on a phone at the header's end and in the sheet. `onPick`: also puts the sheet away. */
export const SearchButton = ({ onPick }: { onPick?: () => void }) => (
  <IconButton label="Search" tip="Search" shortcut="mod+k" icon="search-01" onClick={() => (onPick?.(), openQuickOpen())} />
);
