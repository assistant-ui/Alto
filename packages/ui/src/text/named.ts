// One way to list names in a message.
import { showMarks } from "./hidden-marks";

/** Names in a message: three at most, then how many more. */
export const named = (names: string[]) => showMarks(names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));
