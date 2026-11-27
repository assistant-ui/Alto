// An app's CLI at its files' addresses through the dashboard worker (dashboard/cli.ts, docs/cli.md): the Board's
// extension reaches appOS's own answer, for programs and browsers alike, and decided by the URL alone; any other
// extension stays the agents' address. The package itself is tests/unit/remote-cli.test.ts.
import { expect, test } from "@playwright/test";
import { DASHBOARD } from "./apps";
import { uniq } from "./agent";

test("cli.json and cli.tgz at a .board address are appOS's own answer, for a program and a browser's page load alike", async () => {
  const address = `${DASHBOARD}/nobody-${uniq()}/Plan.board`;
  const browser = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "sec-fetch-site": "none", cookie: "a=b", accept: "text/html" };
  for (const headers of [{}, browser]) {
    for (const file of ["cli.json", "cli.tgz"]) {
      const res = await fetch(`${address}/${file}`, { headers });
      expect(res.headers.get("access-control-allow-origin"), file).toBe("*");
      expect(res.headers.get("cache-control"), file).toBe("no-cache");
      // Until the Board's store build ships a CLI it has none; after, the package names the address it was asked at.
      if (res.status === 404) expect((await res.json()).error).toBe("no-cli");
      else {
        expect(res.status, file).toBe(200);
        if (file === "cli.json") expect((await res.json()).address).toBe(address);
      }
    }
  }
  expect((await fetch(`${address}/cli.json`, { method: "POST" })).status).toBe(405);
});

test("any other extension, or none, is the address as before: the agents' 401", async () => {
  for (const path of [`/nobody-${uniq()}/Plan.md/cli.tgz`, `/nobody-${uniq()}/Plan/cli.json`]) {
    const res = await fetch(`${DASHBOARD}${path}`);
    expect(res.status, path).toBe(401);
    expect(res.headers.get("www-authenticate"), path).toContain("resource_metadata=");
  }
});
