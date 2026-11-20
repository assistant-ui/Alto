// The Lightbox app's model (apps/lightbox/src/model.ts): a source's registry
// and pins as sent, frames and their pages, the layout, the camera, what loads.
import { describe, expect, it } from "vitest";
import {
  bounds,
  decodeLaunch,
  fit,
  framePoint,
  frameSrc,
  framesFor,
  keepLoaded,
  layout,
  normalizeUrl,
  panBy,
  parsePins,
  parseRegistry,
  pinsByScene,
  toCanvas,
  visible,
  zoomAt,
  type Scene,
} from "../../apps/lightbox/src/model";

const SOURCE = "https://home.example/lightbox/~tok/";
const scene = (id: string, surface: string, more: Partial<Scene> = {}): Scene => ({ id, surface, title: id, page: `harness/${surface.toLowerCase()}.html`, ...more });

describe("parseRegistry", () => {
  it("keeps good scenes once, drops broken ones and absolute pages, and the links", () => {
    const r = parseRegistry({
      name: "nomOS",
      feedback: "feedback",
      pins: "pins",
      scenes: [
        { id: "a.one", surface: "A", title: "One", page: "harness/a.html?x=1", devices: ["desktop", "tv"], schemes: ["dark"], phoneQuery: "phone" },
        { id: "a.one", surface: "A", title: "Again", page: "harness/a.html" },
        { id: "a.two", surface: "A", title: "Two" },
        { id: "a.evil", surface: "A", title: "Evil", page: "https://elsewhere.example/x.html" },
        { id: "a.proto", surface: "A", title: "Proto", page: "//elsewhere.example/x.html" },
        { id: "a.js", surface: "A", title: "JS", page: "javascript:alert(1)" },
        null,
      ],
    });
    expect(r).toEqual({ name: "nomOS", feedback: "feedback", pins: "pins", scenes: [{ id: "a.one", surface: "A", title: "One", page: "harness/a.html?x=1", devices: ["desktop"], schemes: ["dark"], phoneQuery: "phone" }] });
    expect(parseRegistry({ scenes: [] }).name).toBe("Scenes");
    expect(() => parseRegistry({})).toThrow(/no scenes/);
  });
});

describe("frames", () => {
  it("a frame's page is on the source, with the phone's query and the scheme", () => {
    const s = scene("cal.week", "Calendar", { page: "harness/calendar.html?view=week", phoneQuery: "phone" });
    expect(frameSrc(SOURCE, s, "desktop", "dark")).toBe("https://home.example/lightbox/~tok/harness/calendar.html?view=week&scheme=dark");
    expect(frameSrc(SOURCE, s, "phone", "light")).toBe("https://home.example/lightbox/~tok/harness/calendar.html?view=week&phone&scheme=light");
    expect(frameSrc(SOURCE, scene("b.b", "Board"), "phone", "light")).toBe("https://home.example/lightbox/~tok/harness/board.html?scheme=light");
  });

  it("each device and scheme a scene has; a scene without the picked scheme keeps its own", () => {
    const a = scene("a.one", "A");
    const b = scene("a.two", "A", { devices: ["desktop"], schemes: ["dark"] });
    expect(framesFor([a, b], ["light"]).map((f) => f.id)).toEqual(["a.one@desktop-light", "a.one@phone-light", "a.two@desktop-dark"]);
    expect(framesFor([a, b], ["light", "dark"]).map((f) => f.id)).toEqual(["a.one@desktop-light", "a.one@phone-light", "a.one@desktop-dark", "a.one@phone-dark", "a.two@desktop-dark"]);
  });

  it("layout: a section per surface in order, rows wrap, nothing overlaps", () => {
    const scenes = [...Array.from({ length: 12 }, (_, i) => scene(`a.${i}`, "A")), scene("b.0", "B"), scene("c.0", "C", { devices: ["phone"] })];
    const sections = layout(scenes, ["light", "dark"]);
    expect(sections.map((s) => s.surface)).toEqual(["A", "B", "C"]);
    const all = sections.flatMap((s) => s.frames);
    expect(all).toHaveLength(framesFor(scenes, ["light", "dark"]).length);
    for (const [i, a] of all.entries())
      for (const b of all.slice(i + 1)) expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height, `${a.id} overlaps ${b.id}`).toBe(false);
    expect(new Set(sections[0]!.frames.map((f) => f.y)).size).toBeGreaterThan(1);
    for (const [i, s] of sections.entries()) if (i) expect(s.y).toBeGreaterThan(sections[i - 1]!.y + sections[i - 1]!.height);
  });
});

describe("camera", () => {
  it("zoom keeps the point under the pointer, pan moves by screen pixels, fit shows the whole rect", () => {
    const c = { x: 100, y: 50, zoom: 0.5 };
    const before = toCanvas(c, 300, 200);
    const z = zoomAt(c, 300, 200, 2);
    expect(z.zoom).toBe(1);
    expect(toCanvas(z, 300, 200)).toEqual(before);
    expect(zoomAt(c, 0, 0, 1e9).zoom).toBe(4);
    expect(panBy(c, 10, -20)).toEqual({ x: 80, y: 90, zoom: 0.5 });
    const r = { x: 1000, y: 0, width: 2000, height: 1000 };
    const f = fit(r, 1048, 1048, 24);
    expect(f.zoom).toBe(0.5);
    const tl = toCanvas(f, 24, 0);
    const br = toCanvas(f, 1024, 1048);
    expect(tl.x <= r.x && br.x >= r.x + r.width && tl.y <= r.y && br.y >= r.y + r.height).toBe(true);
  });

  it("only frames on screen load; the cap keeps the newest others", () => {
    const rects = [
      { id: "in", x: 0, y: 0, width: 100, height: 100 },
      { id: "near", x: 1100, y: 0, width: 100, height: 100 },
      { id: "far", x: 5000, y: 0, width: 100, height: 100 },
    ];
    expect(visible({ x: 0, y: 0, zoom: 1 }, 1000, 800, rects, 200).map((r) => r.id)).toEqual(["in", "near"]);
    expect(visible({ x: 0, y: 0, zoom: 0.1 }, 1000, 800, rects, 0).map((r) => r.id)).toEqual(["in", "near", "far"]);
    expect(keepLoaded(["a", "b"], ["b", "c", "d"], 3)).toEqual(["a", "b", "c"]);
    expect(keepLoaded(["a", "b", "c"], ["d"], 2)).toEqual(["a", "b", "c"]);
    expect(bounds([])).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });

  it("a click on a frame shown at any size is a point in the frame's own pixels", () => {
    expect(framePoint({ left: 100, top: 50, width: 144, height: 90 }, { width: 1440, height: 900 }, 172, 95)).toEqual({ x: 720, y: 450 });
  });
});

describe("pins", () => {
  it("keeps placeable pins with their state; links only http(s)", () => {
    const pins = parsePins({
      pins: [
        { id: "p1", scene: "a.one", device: "phone", scheme: "dark", x: 10, y: 20, comment: "Tighter", at: "2026-11-20T10:00:00Z", state: "done", label: "Done", url: "https://home.example/?thread=t_1" },
        { id: "p2", scene: "a.one", device: "desktop", scheme: "light", x: 1, y: 2, comment: "Later", at: "2026-11-20T11:00:00Z", state: "weird", url: "javascript:alert(1)" },
        { id: "p3", scene: "a.one", device: "tv", scheme: "light", x: 1, y: 2, comment: "No" },
        { id: "p4", scene: "a.one", device: "phone", scheme: "light", x: "1", y: 2, comment: "No" },
      ],
    });
    expect(pins.map((p) => [p.id, p.state, p.label, p.url])).toEqual([
      ["p1", "done", "Done", "https://home.example/?thread=t_1"],
      ["p2", "open", "Open", undefined],
    ]);
    expect(parsePins(null)).toEqual([]);
    const groups = pinsByScene([scene("a.one", "A"), scene("a.two", "A")], pins);
    expect(groups.map((g) => [g.scene.id, g.pins.map((p) => p.id)])).toEqual([["a.one", ["p2", "p1"]]]);
  });
});

describe("sources", () => {
  it("a typed URL: http(s), its folder, no query or fragment; a file link's data decodes to one", () => {
    expect(normalizeUrl(" https://example.com/scenes ")).toBe("https://example.com/scenes/");
    expect(normalizeUrl("https://example.com/scenes/lightbox.json?x#y")).toBe("https://example.com/scenes/");
    expect(normalizeUrl("http://localhost:3300/")).toBe("http://localhost:3300/");
    expect(normalizeUrl("javascript:alert(1)")).toBeUndefined();
    expect(normalizeUrl("not a url")).toBeUndefined();
    expect(decodeLaunch(Buffer.from("http://localhost:3300/").toString("base64url"))).toBe("http://localhost:3300/");
    expect(decodeLaunch(undefined)).toBeUndefined();
    expect(decodeLaunch("!!")).toBeUndefined();
  });
});
