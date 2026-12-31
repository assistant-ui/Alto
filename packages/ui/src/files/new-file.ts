import { alto } from "@alto-os/sdk";

/** How long a press waits for Alto. An answer that never comes would else end the button: the SDK waits a day. */
const WAIT_MS = 10_000;
let asked = 0;

/** alto.newLiveFile() for a button: pressed again before Alto answered, it is the same press, and makes no second file. */
export async function newFile(): Promise<void> {
  const now = performance.now();
  if (asked && now - asked < WAIT_MS) return;
  asked = now;
  try {
    await alto.newLiveFile();
  } finally {
    if (asked === now) asked = 0;
  }
}
