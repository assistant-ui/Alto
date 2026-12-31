import type { FileEvents } from "@alto-os/sdk/statewire";
import type { StatewireHost } from "statewire/host";
import type { Atomic } from "./statewire-app";

/** The least time between two `changed` events of a page's: it edits as a person types. */
const CHANGED_MS = 1000;

/** Tells of a file's `changed` as a person writes, at most once a second, and never of a change that wasn't kept. */
export class ChangedSoon {
  #told = 0;
  #later: ReturnType<typeof setTimeout> | undefined;
  constructor(
    private readonly events: FileEvents,
    private readonly transaction: Atomic,
  ) {}

  /** An agent's edit at once, told apart as its own; the page's at once after a quiet second, else once the second is up. */
  changed(payload: () => Record<string, unknown>, by: StatewireHost.Caller): void {
    const tell = (from?: StatewireHost.Caller) => {
      this.#told = Date.now();
      this.events.emit("changed", payload(), from);
    };
    const wait = this.#told + CHANGED_MS - Date.now();
    if (by.connection?.endpoint === "mcp" || wait <= 0) tell(by);
    else
      this.#later ??= setTimeout(() => {
        this.#later = undefined;
        tell();
      }, wait);
  }

  /** `work`'s rows, all or none. Where none, nobody is told later of a change that isn't there. */
  atomic(work: () => void): void {
    const [told, later] = [this.#told, this.#later];
    try {
      this.transaction(work);
    } catch (e) {
      if (this.#later !== later) clearTimeout(this.#later);
      this.#told = told;
      this.#later = later;
      throw e;
    }
  }
}
