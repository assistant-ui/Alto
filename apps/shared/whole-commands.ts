import type { Statewire } from "statewire";
import { StatewireReject, type StatewireHost } from "statewire/host";
import type { Atomic } from "./statewire-app";

/**
 * The platform's refusal for want of room, as people read it; undefined for any other error. For a change that went back
 * whole: nobody has to look whether it was saved.
 */
export function notSaved(e: unknown): StatewireReject | undefined {
  const [, full] = /^storage-full: (.+)/s.exec(e instanceof Error ? e.message : "") ?? [];
  return full ? new StatewireReject(`This change wasn't saved. ${full}`, { code: "storage-full" }) : undefined;
}

/**
 * A file's commands, each kept whole or not at all. The host refuses a write there is no room for wherever a command is
 * by then: its rows from before that go back (`atomic`), and so does the state, so whoever sends it again starts from
 * what the file has. Its events never go out (statewire/mcp). `back`: what the host shows beside the state is read again.
 * A command's own refusal (StatewireReject) keeps what it did before it. What a command cleans up as it throws anything
 * else goes back too: that waits for the command to be over (a microtask). Of an async command only what comes before its
 * first await is in here, and a refusal there is its promise's: it wraps the rows that belong together in `atomic`.
 */
export function wholeCommands<T extends Statewire.Commands>(file: { atomic: Atomic }, ctl: StatewireHost.StateCtl, commands: T & ThisType<StatewireHost.Ctx>, back?: () => void): T {
  const whole = (run: (...args: never[]) => unknown) =>
    function (this: StatewireHost.Ctx, ...args: never[]) {
      const before = ctl.snapshot();
      let out: unknown;
      let refused: StatewireReject | undefined;
      try {
        file.atomic(() => {
          try {
            out = run.apply(this, args);
          } catch (e) {
            if (!(e instanceof StatewireReject)) throw e;
            refused = e;
          }
        });
      } catch (e) {
        if (ctl.snapshot() !== before) ctl.apply([{ op: "replace", path: [], value: before }]);
        back?.();
        throw notSaved(e) ?? e;
      }
      if (refused) throw refused;
      return out;
    };
  return Object.fromEntries(Object.entries(commands).map(([name, run]) => [name, whole(run)])) as T;
}
