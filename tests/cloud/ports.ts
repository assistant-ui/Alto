// The cloud suites' ports (playwright.cloud.config.ts), all from one base so
// runs side by side (other worktrees, other agents) never share a server:
//   base       the dashboard
//   base + 1   the sandbox and the cloud (one wrangler process; apps on <key>.localhost)
//   base + 2   the dashboard's wrangler inspector
//   base + 3   the sandbox's wrangler inspector
//   base + 4   held by the run while it lasts, so two runs never take one base
//   base + 54  mock accounts (mock-accounts.ts)
// APPOS_TEST_PORT_BASE sets the base. The default, 10071, gives the usual
// 10071, 10072 and 10125.
import { connect, createServer, type Server } from "node:net";

export const DEFAULT_PORT_BASE = 10071;

export function portsFor(base: number) {
  return { dashboard: base, sandbox: base + 1, dashboardInspector: base + 2, sandboxInspector: base + 3, lock: base + 4, accounts: base + 54 };
}

/** This run's ports. The config sets APPOS_TEST_PORT_BASE before it starts the servers and the test workers. */
export const ports = portsFor(Number(process.env.APPOS_TEST_PORT_BASE || DEFAULT_PORT_BASE));
export const DASHBOARD = `http://localhost:${ports.dashboard}`;
export const MOCK = `http://localhost:${ports.accounts}`;

const held: Server[] = [];

/**
 * For a run that names no base: the first one from the default up, in steps
 * of 100, whose ports are all free. This process holds its lock port until it
 * exits, so a run that starts next to this one moves on to the next base.
 */
export async function reservePortBase(): Promise<number> {
  for (let base = DEFAULT_PORT_BASE; base < DEFAULT_PORT_BASE + 2000; base += 100) {
    const { lock, ...rest } = portsFor(base);
    const server = await listen(lock);
    if (!server) continue;
    const free = await Promise.all(Object.values(rest).map(isFree));
    if (free.every(Boolean)) {
      held.push(server.unref());
      return base;
    }
    server.close();
  }
  throw new Error(`No free ports for the cloud suites from ${DEFAULT_PORT_BASE} up. Set APPOS_TEST_PORT_BASE to a base whose ports are free (base to base + 4, and base + 54).`);
}

function listen(port: number): Promise<Server | undefined> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(undefined));
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

/** Bindable, and nothing answers on it over IPv4 or IPv6 (localhost may be either). */
export async function isFree(port: number) {
  const server = await listen(port);
  if (!server) return false;
  await new Promise((resolve) => server.close(resolve));
  return !(await answers(port, "127.0.0.1")) && !(await answers(port, "::1"));
}

function answers(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}
