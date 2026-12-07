// Bakeoff's page for a craft run (apps/bakeoff/src/main.tsx, craft.tsx), against the file's own LiveWorker in memory:
// the page's Statewire stream and its worker.fetch reach the real host (backend/src/host.ts), and a runner reports on
// the run through the same host's commands. The composer queues a craft run, a card's answer reaches the runner at its
// next report, and a check's pictures come through the LiveWorker.
//
// The DOM is happy-dom's, set up here rather than with @vitest-environment: that would transform the backend for the
// browser, where its "cloudflare:workers" import (mocked below) can't resolve.
import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { act } from "react";
import { StatewireHttp } from "statewire/http";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { builtinEnvironments } from "vitest/runtime";
import type { Report } from "../../apps/bakeoff/backend/src/craft";
import { PAGE, bakeoff as bakeoffOf, cleanups, dir, memoryBlobs, page as runner, type File } from "./bakeoff-harness";

const dom = await builtinEnvironments["happy-dom"].setup(globalThis, {});
afterAll(() => dom.teardown(globalThis));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A file with blob storage (where a check's pictures and the app go). */
const bakeoff = () => bakeoffOf(new DatabaseSync(":memory:"), memoryBlobs());

/** The file the next page opens, and what pages handed appOS to install. */
const at = vi.hoisted(() => ({ file: undefined as unknown as File, installed: [] as ArrayBuffer[] }));
/** A request to `file` as its owner, from the page. Each page keeps the file it opened, so one left from an earlier test never reaches the next one's. */
const toFile = (file: File, url: string, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  for (const [k, v] of Object.entries(PAGE)) headers.set(k, v);
  return file.fetch(new Request(url, { ...init, headers }));
};

// The page's LiveWorker is the file, reached as its owner.
vi.mock("appos-client", async (original) => {
  const real = await original<typeof import("appos-client")>();
  const path = "/actor/home.example.com-Bakeoff-k";
  const open = async () => {
    const file = at.file;
    return { path, info: async () => ({}), fetch: (sub: string, init?: RequestInit) => toFile(file, `https://actor.local${sub}`, init) };
  };
  return { ...real, appos: { ...real.appos, reportError: () => {}, install: async (bundle: ArrayBuffer) => void at.installed.push(bundle), liveFile: async () => ({ actor: path }), liveWorkers: { open } } };
});
vi.mock("appos-statewire/client", () => ({
  cloudTransport: () => {
    const file = at.file;
    return StatewireHttp({ url: "https://actor.local/sw", fetch: (url, init) => toFile(file, String(url), init) });
  },
}));

afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
  document.body.innerHTML = "";
  at.installed = [];
});

/** The page at `path`, on `file`. */
async function page(file: File, path = "/"): Promise<HTMLElement> {
  at.file = file;
  history.replaceState(null, "", path);
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
  await act(async () => {
    await import("../../apps/bakeoff/src/main");
  });
  return document.getElementById("root")!;
}

const until = <T,>(find: () => T | null | undefined | false, timeout = 3000) =>
  vi.waitFor(
    () => {
      const found = find();
      if (!found) throw new Error("not yet");
      return found;
    },
    { timeout },
  );
const byText = (root: ParentNode, selector: string, text: string) => [...root.querySelectorAll<HTMLElement>(selector)].find((e) => e.textContent?.trim() === text);
const click = (el: HTMLElement) => act(async () => el.click());
const type = (el: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(async () => {
    // React tracks the value it set; the native setter makes the change one it sees.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
/** Picks `option` in the composer's picker labelled `label` (a Radix menu, opened from the keyboard). */
async function pick(root: HTMLElement, label: string, option: string) {
  const trigger = until(() => [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label")?.startsWith(`${label}:`)));
  await act(async () => (await trigger).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await click(await until(() => byText(document.body, '[role="menuitemradio"]', option)));
}

/** A 1×1 PNG, as a check's picture. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** A running craft run with a question, an approval and a check with two pictures. */
async function craftRun(file: File, extra: Partial<Report> = {}) {
  const r = runner(file);
  await r.until((s) => Array.isArray(s?.runs));
  const { id } = await r.commands.craft("A landing page like this one", "https://example.com/shop", "clean", "local");
  expect((await r.commands.claim("mini", ["claude-code"], ["craft"])).run?.id).toBe(id);
  for (const name of ["round-1-screenshot-1440.png", "round-1-screenshot-390.png"]) await r.commands.addImage(id, name, 0, PNG);
  const report: Report = {
    status: "needs_you",
    label: "Needs you",
    step: "build",
    note: "Two things to settle before it builds.",
    questions: [
      { id: "q1", kind: "question", title: "Which theme?", choices: ["Light", "Dark"], text: true },
      { id: "a1", kind: "approval", title: "Run npm install?", detail: "npm install in the project", choices: [], text: false },
    ],
    checks: [{ round: 1, check: "Looks like the target", passed: false, similarity: 72.4, note: "The header is taller.", images: ["round-1-screenshot-1440.png", "round-1-screenshot-390.png"], claims: [{ title: "Same headline", passed: true }, { title: "Same footer", passed: false, detail: "Missing links" }] }],
    ...extra,
  };
  await r.commands.progress(id, report);
  return { id, r, report };
}

describe("Bakeoff's craft runs", () => {
  it("queues a craft run from the composer, and picking appOS Cloud makes it Clean room", async () => {
    const file = bakeoff();
    const root = await page(file);
    await click(await until(() => byText(root, '[aria-label="Job"] button', "Craft")));
    // No agent, model or effort for Craft Anything: it runs its own.
    expect(root.querySelector('[aria-label^="Agent:"]')).toBeNull();
    await type(await until(() => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Prompt"]')), "A shop like this one");
    await type(root.querySelector<HTMLInputElement>('input[aria-label="Web address"]')!, "example.com/shop");
    await pick(root, "Mode", "Deep");
    await pick(root, "Run on", "appOS Cloud");
    expect(root.querySelector('[aria-label^="Mode:"]')?.getAttribute("aria-label")).toBe("Mode: Clean room");
    await click(root.querySelector<HTMLElement>('button[aria-label="Run"]')!);

    const r = runner(file);
    const run = (await r.until((s) => !!s?.runs.length))!.runs[0]!;
    expect(run).toMatchObject({ id: 1, prompt: "A shop like this one", craft: { target: "https://example.com/shop", mode: "clean" }, on: "cloud" });
    // The page went to the new run, which says what it is in place of an agent.
    await until(() => location.pathname === "/runs/1");
    const facts = await until(() => root.querySelector('section[aria-label="Prompt"]')?.textContent?.includes("appOS Cloud") && root.querySelector('section[aria-label="Prompt"]')!.textContent!);
    expect(facts).toContain("Craft Anything");
    expect(facts).toContain("Clean room");
    expect(root.querySelector<HTMLAnchorElement>('section[aria-label="Prompt"] a[target="_blank"]')?.href).toBe("https://example.com/shop");
  });

  it("shows the host's refusal when the composer's craft run can't be queued", async () => {
    const file = bakeoff();
    const root = await page(file);
    await click(await until(() => byText(root, '[aria-label="Job"] button', "Craft")));
    await type(await until(() => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Prompt"]')), "A shop");
    await type(root.querySelector<HTMLInputElement>('input[aria-label="Web address"]')!, "ftp://example.com");
    await click(root.querySelector<HTMLElement>('button[aria-label="Run"]')!);
    await until(() => root.textContent?.includes(`"ftp://example.com" isn't a web address (http or https).`));
  });

  it("answers a card's choice and an approval, which reach the runner at its next report", async () => {
    const file = bakeoff();
    const { id, r, report } = await craftRun(file);
    const root = await page(file, `/runs/${id}`);
    const question = await until(() => root.querySelector<HTMLElement>('[role="group"][aria-label="Which theme?"]'));
    await click(byText(question, "button", "Dark")!);
    await until(() => question.textContent?.includes("Dark · Sends at Craft Anything's next look"));
    const approval = root.querySelector<HTMLElement>('[role="group"][aria-label="Run npm install?"]')!;
    expect(approval.textContent).toContain("npm install in the project");
    await click(byText(approval, "button", "Always allow")!);
    await until(() => approval.textContent?.includes("Always allowed"));

    const { answers } = await r.commands.progress(id, report);
    expect(answers).toEqual([
      { id: "q1", choice: "Dark" },
      { id: "a1", allow: true, always: true },
    ]);
    await until(() => question.textContent?.includes("Dark · Sent"));
  });

  it("sends a typed answer and a refusal, and keeps questions Craft Anything stopped waiting on as earlier ones", async () => {
    const file = bakeoff();
    const { id, r, report } = await craftRun(file);
    const root = await page(file, `/runs/${id}`);
    const question = await until(() => root.querySelector<HTMLElement>('[role="group"][aria-label="Which theme?"]'));
    await type(question.querySelector<HTMLInputElement>('input[aria-label="Answer"]')!, "Sepia, please");
    await click(byText(question, "button", "Send")!);
    await click(byText(root.querySelector<HTMLElement>('[role="group"][aria-label="Run npm install?"]')!, "button", "Don't allow")!);
    await until(() => root.textContent?.includes("Not allowed"));
    expect((await r.commands.progress(id, report)).answers).toEqual([
      { id: "q1", text: "Sepia, please" },
      { id: "a1", allow: false },
    ]);
    await r.commands.progress(id, { ...report, questions: report.questions.slice(1) });
    const earlier = await until(() => byText(root, "summary", "1 earlier question"));
    expect(earlier.parentElement!.textContent).toContain("Which theme? · Sepia, please");
    expect(root.querySelector('[role="group"][aria-label="Which theme?"]')).toBeNull();
  });

  it("marks the step Craft Anything is on, and shows a check's similarity, claims and pictures through the LiveWorker", async () => {
    const file = bakeoff();
    const { id } = await craftRun(file);
    const root = await page(file, `/runs/${id}`);
    const current = await until(() => root.querySelector('[aria-label="Steps"] [aria-current="step"]'));
    expect(current.textContent).toBe("Build");
    const check = root.querySelector<HTMLElement>('article[aria-label="Round 1: Looks like the target"]')!;
    expect(check.textContent).toContain("72% similar");
    expect(check.textContent).toContain("Didn't pass");
    expect(check.textContent).toContain("Same footer · Missing links");
    const pictures = await until(() => {
      const imgs = [...check.querySelectorAll("img")];
      return imgs.length === 2 && imgs;
    });
    expect(pictures.map((i) => [i.alt, i.src.startsWith("blob:")])).toEqual([
      ["Round 1, 1440 px", true],
      ["Round 1, 390 px", true],
    ]);
    expect([...check.querySelectorAll("figcaption")].map((f) => f.textContent)).toEqual(["1440 px", "390 px"]);
  });

  it("says a picture didn't load when the LiveWorker hasn't got it", async () => {
    const file = bakeoff();
    const { id, r } = await craftRun(file);
    // A check naming a picture the runner never sent.
    await r.commands.progress(id, { status: "checking", label: "Checking", step: "check", questions: [], checks: [{ round: 2, check: "Looks like the target", passed: true, note: "", images: ["round-2-screenshot-1440.png"], claims: [] }] });
    const root = await page(file, `/runs/${id}`);
    const check = await until(() => root.querySelector<HTMLElement>('article[aria-label="Round 2: Looks like the target"]'));
    await until(() => check.textContent?.includes("Didn't load"));
    expect(check.querySelector("img")).toBeNull();
  });

  it("lists a craft run by Craft Anything and its target's host, takes no answers once it ends, installs the app it made with Open, and runs it again with its job", async () => {
    const file = bakeoff();
    const { id, r } = await craftRun(file);
    await r.commands.addApp(id, 0, PNG, { name: "Shop", did: "did:key:z6MktfJVjN5zNWygy5ns8djv4CrD9w8he7xNnoXdZKo9uzHz" });
    await r.commands.finish(id, "done", []);
    const list = await page(file);
    const row = await until(() => list.querySelector<HTMLElement>(`a[href="/runs/${id}"]`));
    expect(row.textContent).toContain("Craft Anything");
    expect(row.textContent).toContain("example.com");
    expect(row.textContent).not.toContain("Claude Code");

    const root = await page(file, `/runs/${id}`);
    // A finished run takes no answers: the cards it left open are earlier ones.
    await until(() => byText(root, "summary", "2 earlier questions"));
    expect(root.querySelector('[role="group"][aria-label="Which theme?"]')).toBeNull();
    const bar = root.querySelector("header")!;
    await click(await until(() => byText(bar, "button", "Open")));
    expect(byText(bar, "button", "Play")).toBeUndefined();
    // Open hands appOS the app the run made, as the file serves it.
    await until(() => at.installed.length === 1);
    expect(Buffer.from(at.installed[0]!).toString("base64")).toBe(PNG);
    await click(bar.querySelector<HTMLElement>('button[aria-label="Run again"]')!);
    const again = await until(() => root.querySelector<HTMLElement>('form[aria-label="New run"]'));
    expect(byText(again, '[aria-label="Job"] button', "Craft")?.getAttribute("aria-pressed")).toBe("true");
    expect(again.querySelector<HTMLInputElement>('input[aria-label="Web address"]')?.value).toBe("https://example.com/shop");
    expect(again.querySelector<HTMLTextAreaElement>('textarea[aria-label="Prompt"]')?.value).toBe("A landing page like this one");
  });
});
