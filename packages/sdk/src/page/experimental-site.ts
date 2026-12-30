import { CloudError } from "./cloud-error.ts";
import { getHello } from "./hello.ts";
import { ask, PERSON_MS } from "./shell-ask.ts";

/**
 * alto.experimental.site: what the website that embeds this app offers it (services.unstable_tools of @alto-os/shell).
 * Experimental: it may change or go at any time, without notice.
 *
 *   const shop = alto.experimental.site<ShopTools>();
 *   const orders = await shop.call("listOrders", { limit: 20 });
 *
 * Any website can embed an app: what is sent goes to whoever does, and what comes back is their word. Send nothing the
 * person wouldn't tell that website.
 *
 * `ShopTools`, for the types alone: `typeof` the site's own tools, or a function for each,
 * `{ listOrders(input: { limit: number }): Order[] }`.
 */
export const experimentalSite = <T extends object = Record<string, (input?: any) => any>>(): Site<T> => ({
  async tools() {
    if (!(await onSite())) return [];
    return ask<{ tools: OfferedBySite[] }>("alto:experimental-site", { op: "list" }).then(({ tools }) => tools, (e) => {
      if (e instanceof CloudError && e.code === "unavailable") return [];
      throw e;
    });
  },
  async call(tool, ...[input]) {
    if (!(await onSite())) throw notOffered();
    // The site may ask the person first.
    return ask<{ output: Output<T[typeof tool]>; refused?: { code: string; message: string } }>("alto:experimental-site", { op: "call", tool, input }, PERSON_MS).then(({ output, refused }) => {
      if (refused) throw new CloudError(refused.code, refused.message);
      return output;
    }, (e) => {
      throw e instanceof CloudError && e.code === "unavailable" ? notOffered() : e;
    });
  },
});

interface Site<T> {
  /** What the site offers now. Empty in Alto, in a tab of its own, and on a site that offers nothing. */
  tools(): Promise<OfferedBySite[]>;
  /**
   * Calls one of them. Rejects with a CloudError whose message can be shown: "not-offered" (also in Alto, and in a tab of
   * its own), "needs-user-gesture" (call it from the person's press), "invalid-input", "rate-limited" (too many at
   * once), "failed", or a code of the site's own.
   */
  call<K extends keyof T & string>(tool: K, ...input: undefined extends Input<T[K]> ? [input?: Input<T[K]>] : [input: Input<T[K]>]): Promise<Output<T[K]>>;
}
interface OfferedBySite {
  name: string;
  description?: string;
  /** Only right after the person pressed in this app. */
  needsPress?: true;
}
type Input<F> = F extends (input: infer I) => unknown ? I : F extends { inputSchema?: { "~standard": { types?: { input: infer I } } } } ? I : undefined;
type Output<F> = F extends (input: any) => infer O ? Awaited<O> : F extends { outputSchema?: { "~standard": { types?: { output: infer O } } } } ? O : undefined;

const notOffered = () => new CloudError("not-offered", "This app works with a website that offers it this, and there is none here.");
/** Whether a website runs this page. Alto answers no, and a tab of its own has nobody to ask. */
const onSite = () =>
  getHello().then(({ site }) => site === true, (e) => {
    if (e instanceof CloudError && e.code === "no-shell") return false;
    throw e;
  });
