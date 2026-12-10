// Riff's /embed (apps/riff/src/lib/embed.ts): what a parent page may send it.
import { describe, expect, it } from "vitest";
import { readEmbedMessage } from "../../apps/riff/src/lib/embed";

const file = {
  subjects: [{ id: "plan", title: "Q3 plan", summary: "Hire two.", status: "resolved" }],
  timeline: [
    { kind: "span", at: 0, subjectId: "plan" },
    { kind: "point", at: 4, subjectId: "plan", text: "Hire two engineers" },
  ],
};
const message = (over: Record<string, unknown> = {}) => ({
  type: "riff:embed",
  title: "  Planning  ",
  segments: [
    { id: "0", start: 0, end: 4, speaker: 0, text: "Let's plan Q3." },
    { start: 4, end: 9, speaker: 1, text: "Two hires." },
  ],
  subjectsText: JSON.stringify(file),
  speakerName: "Simon",
  ...over,
});

describe("readEmbedMessage", () => {
  it("lays out a conversation", () => {
    const s = readEmbedMessage(message());
    expect(s).not.toBe("invalid");
    if (!s || s === "invalid") return;
    expect(s.title).toBe("Planning");
    expect(s.speakerName).toBe("Simon");
    expect(s.transcript.map((t) => t.id)).toEqual(["0", "1"]);
    expect(s.subjects).toEqual([{ id: "plan", title: "Q3 plan", summary: "Hire two.", status: "resolved", spans: [{ start: 0, end: 9 }] }]);
    expect(s.timeline).toHaveLength(2);
  });

  it("ignores other messages", () => {
    expect(readEmbedMessage(null)).toBeNull();
    expect(readEmbedMessage("riff:embed")).toBeNull();
    expect(readEmbedMessage({ type: "appos:location", path: "/" })).toBeNull();
  });

  it("refuses what doesn't check out", () => {
    expect(readEmbedMessage(message({ subjectsText: "not json" }))).toBe("invalid");
    expect(readEmbedMessage(message({ subjectsText: JSON.stringify({ subjects: [], timeline: [{ kind: "span", at: 0, subjectId: "nope" }] }) }))).toBe("invalid");
    expect(readEmbedMessage(message({ segments: [{ start: -1, end: 0, text: "x" }] }))).toBe("invalid");
    expect(readEmbedMessage(message({ title: 3 }))).toBe("invalid");
    expect(readEmbedMessage(message({ segments: Array.from({ length: 20_001 }, () => ({ start: 0, end: 1, text: "" })) }))).toBe("invalid");
  });

  it("falls back for a missing title and speaker name", () => {
    const s = readEmbedMessage(message({ title: " ", speakerName: undefined }));
    expect(s && s !== "invalid" && [s.title, s.speakerName]).toEqual(["Untitled", "You"]);
  });
});
