/**
 * The time during which at least one of several things ran, each moment once however many ran at once. `now`: the clock.
 * The runner counts a draft's calls with it (app-runner.ts #guestTimed) and the app's own isolate its sockets' events
 * (facet/platform.ts #runs), which gets this function as text. So it reads nothing but its argument, and has no arrow
 * function in it: wrangler's bundler wraps one that is a property in a helper (__name) the text doesn't carry, and every
 * call then throws.
 */
export function overlap(now: () => number) {
  let running = 0;
  let since = 0;
  return {
    /** One begins. Whether another runs already. */
    begin(): boolean {
      if (running === 0) since = now();
      running++;
      return running > 1;
    },
    /** One ended: the ms that went by since the last end, or since the first of them began. */
    end(): number {
      const at = now();
      const ms = at > since ? at - since : 0;
      if (at > since) since = at;
      running--;
      return ms;
    },
    /** Since when what runs isn't counted yet, or undefined with nothing running. */
    since(): number | undefined {
      return running > 0 ? since : undefined;
    },
  };
}
