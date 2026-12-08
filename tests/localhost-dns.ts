// Browsers resolve <name>.localhost to loopback themselves; Node asks the OS, and a CI runner's resolver once
// failed for <id>.localhost while plain localhost (from /etc/hosts) worked. Both Playwright configs import this,
// so in the runner and every test worker a Node lookup of <name>.localhost (fetch, Playwright's request fixture)
// answers what localhost answers.
import dns from "node:dns";

const isSubdomain = (hostname: string) => /\.localhost\.?$/i.test(hostname);
const { lookup } = dns;
const { lookup: lookupAsync } = dns.promises;

dns.lookup = ((hostname: string, ...rest: unknown[]) =>
  (lookup as (...args: unknown[]) => void)(isSubdomain(hostname) ? "localhost" : hostname, ...rest)) as typeof dns.lookup;
dns.promises.lookup = ((hostname: string, ...rest: unknown[]) =>
  (lookupAsync as (...args: unknown[]) => Promise<unknown>)(isSubdomain(hostname) ? "localhost" : hostname, ...rest)) as typeof dns.promises.lookup;
