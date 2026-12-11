// @vitest-environment happy-dom
// Bakeoff's page before its file's state comes (AUI-743): it says the runs are loading, and when the state can't come,
// why and Try again, never an empty page under the header, and reports that to appOS (AUI-757). The page as it runs (apps/bakeoff/src/main.tsx), on a
// LiveWorker whose Statewire stream answers as the test says, through statewire's own client.
import { act } from "react";
import { StatewireHttp } from "statewire/http";
import { afterEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** How the file's stream answers, and what its _info says. */
const file = vi.hoisted(() => ({
  stream: (): Promise<Response> => new Promise(() => {}),
  info: (): Promise<unknown> => Promise.resolve({}),
  /** What the page reported to appOS (appos.reportError). */
  reported: [] as unknown[][],
}));

vi.mock("@assistant-ui/appos", async (original) => {
  const real = await original<typeof import("@assistant-ui/appos")>();
  const worker = { path: "/actor/home.example.com-Bakeoff-k", info: () => file.info() };
  const reportError = (...a: unknown[]) => void file.reported.push(a);
  return { ...real, appos: { ...real.appos, reportError, liveFile: async () => ({ actor: worker.path }), liveWorkers: { open: async () => worker } } };
});
vi.mock("appos-statewire/client", () => ({
  cloudTransport: () => StatewireHttp({ url: "https://host.test/sw", fetch: () => file.stream() }),
}));

async function page(): Promise<HTMLElement> {
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
  await act(async () => {
    await import("../../apps/bakeoff/src/main");
  });
  return document.getElementById("root")!;
}

async function settle(root: HTMLElement, text: string) {
  await vi.waitFor(() => expect(root.textContent).toContain(text), { timeout: 3000 });
}

afterEach(() => {
  document.body.innerHTML = "";
  file.reported = [];
});

describe("Bakeoff's page before the runs come", () => {
  it("says they're loading while the stream hasn't answered", async () => {
    file.stream = () => new Promise(() => {});
    const root = await page();
    await settle(root, "Loading the runs…");
    expect(root.querySelector("h1")?.textContent).toBe("Bakeoff");
  });

  it("says why when the stream stops, in the file's own words, with Try again", async () => {
    file.stream = async () => Response.json({ error: "no-actor", message: "This file was deleted." }, { status: 404 });
    const { CloudError } = await import("@assistant-ui/appos");
    file.info = () => Promise.reject(new CloudError("no-actor", "This file was deleted.", 404));
    const root = await page();
    await settle(root, "The runs didn't load.");
    await settle(root, "This file was deleted.");
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toContain("Try again");
  });

  it("reports the stop to appOS, with the words it shows", async () => {
    file.stream = async () => Response.json({ error: "no-actor", message: "This file was deleted." }, { status: 404 });
    const { CloudError } = await import("@assistant-ui/appos");
    const why = new CloudError("no-actor", "This file was deleted.", 404);
    file.info = () => Promise.reject(why);
    const root = await page();
    await settle(root, "This file was deleted.");
    expect(file.reported).toEqual([["runs-didnt-load", why]]);
  });

  it("says it's trying again while the host doesn't answer", async () => {
    file.stream = async () => Response.json({ error: "no-host", message: "home.example.com didn't answer." }, { status: 503, headers: { "retry-after": "1" } });
    const root = await page();
    await settle(root, "Can't reach this file. Trying again…");
  });
});
