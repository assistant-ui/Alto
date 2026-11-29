// The shell's Open and New dialogs (src/lib/picker.ts): where they start for an app.
import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import type { LiveWorkerHost } from "../../src/lib/live-workers/hosts";

const saved = new Map<string, string>();
vi.stubGlobal("window", new EventTarget());
vi.stubGlobal("localStorage", {
  getItem: (k: string) => saved.get(k) ?? null,
  setItem: (k: string, v: string) => void saved.set(k, String(v)),
  removeItem: (k: string) => void saved.delete(k),
});

const { lastPlace, rememberPlace, titled } = await import("../../src/lib/picker");
const { isServerHost, registerLiveWorkerHost, setDefaultLiveWorkerHost } = await import("../../src/lib/live-workers/hosts");

const host = (id: string, alwaysOn?: boolean) => ({ id, alwaysOn, create: async () => ({ id: "" }), list: async () => [], files: async () => [], fetch: async () => new Response() }) as unknown as LiveWorkerHost;

beforeEach(() => {
  saved.clear();
  setDefaultLiveWorkerHost(undefined);
});

it("starts where the app's last file was made or picked, per app", () => {
  expect(lastPlace("did:key:za")).toBeUndefined();
  rememberPlace("did:key:za", { host: "cloud", folder: "f1" });
  expect(lastPlace("did:key:za")).toEqual({ host: "cloud", folder: "f1" });
  expect(lastPlace("did:key:zb")).toBeUndefined();
});

it("not after the default host changed, nor on a host that's gone", () => {
  const off = registerLiveWorkerHost(host("mini.test"));
  rememberPlace("did:key:za", { host: "mini.test", folder: "" });
  expect(lastPlace("did:key:za")).toEqual({ host: "mini.test", folder: "" });
  // Settings' "New files go here" wins after a change.
  setDefaultLiveWorkerHost("mini.test");
  expect(lastPlace("did:key:za")).toBeUndefined();
  setDefaultLiveWorkerHost(undefined);
  expect(lastPlace("did:key:za")).toEqual({ host: "mini.test", folder: "" });
  off();
  expect(lastPlace("did:key:za")).toBeUndefined();
});

it("junk in storage, or storage that throws, means the default host's top", () => {
  saved.set("appos:picker-places", "{nope");
  expect(lastPlace("did:key:za")).toBeUndefined();
  rememberPlace("did:key:za", { host: "cloud", folder: "" });
  expect(lastPlace("did:key:za")).toEqual({ host: "cloud", folder: "" });
  saved.set("appos:picker-places", JSON.stringify({ "did:key:za": { host: 3 } }));
  expect(lastPlace("did:key:za")).toBeUndefined();
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  });
  expect(() => rememberPlace("did:key:za", { host: "cloud", folder: "" })).not.toThrow();
  expect(lastPlace("did:key:za")).toBeUndefined();
});

it("a server host is the cloud or a host that says it's always on, whatever its name; any other is a device", () => {
  const off = [registerLiveWorkerHost(host("mac-mini.local", true)), registerLiveWorkerHost(host("home.example.com")), registerLiveWorkerHost(host("box.example.org:8443", false))];
  try {
    for (const h of ["cloud", "mac-mini.local"]) expect(isServerHost(h), h).toBe(true);
    for (const h of ["home.example.com", "box.example.org:8443", "nas.lan"]) expect(isServerHost(h), h).toBe(false);
  } finally {
    for (const f of off) f();
  }
});

it("names a file made through New after what was typed there, not the app's own name", () => {
  const app = { name: "CodeStorage" };
  expect(titled(app, "Gearbox")).toEqual({ title: "Gearbox" });
  expect(titled(app, "CodeStorage")).toEqual({});
  expect(titled(app, undefined)).toEqual({});
});
