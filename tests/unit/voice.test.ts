// The shell's voice (src/lib/capabilities/voice.ts): which provider serves, the fallback to this device when an
// ElevenLabs key is missing or refused, and the on-device recognizer's run (the shell's mic track, the watchdog, the
// loop that ends as soon as it starts, the online retry). A stand-in SpeechRecognition and mic; fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapabilityError } from "../../src/lib/capabilities/errors";
import {
  AVAILABLE_TIMEOUT_MS,
  QUICK_ENDS,
  START_TIMEOUT_MS,
  VOICE_PROVIDERS,
  serveVoice,
  type Mic,
  type VoiceDeps,
  type VoiceEvent,
  type VoiceProvider,
} from "../../src/lib/capabilities/voice";

type Behavior = (rec: FakeRecognition, n: number) => void;

class FakeRecognition extends EventTarget {
  static all: FakeRecognition[] = [];
  static behavior: Behavior = () => {};
  static available: ((o: { langs: string[]; processLocally: boolean }) => Promise<string>) | undefined;
  static install = vi.fn(async () => true);
  lang = "";
  continuous = false;
  interimResults = false;
  processLocally = false;
  startedWith: unknown[] = [];
  stopped = false;
  constructor() {
    super();
    FakeRecognition.all.push(this);
  }
  start(...args: unknown[]) {
    this.startedWith = args;
    FakeRecognition.behavior(this, FakeRecognition.all.length);
  }
  stop() {
    this.stopped = true;
    setTimeout(() => this.dispatchEvent(new Event("end")), 0);
  }
  abort() {
    this.stop();
  }
  fire(type: string, extra: Record<string, unknown> = {}) {
    this.dispatchEvent(Object.assign(new Event(type), extra));
  }
  say(transcript: string, isFinal: boolean) {
    this.fire("result", { resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal })] });
  }
}

// What start(track) gets; the test checks it's this one.
let track: EventTarget;

const fakeMic = (): Mic => ({
  stream: { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream,
  audio: {} as AudioContext,
  level: () => 0,
  close: vi.fn(),
});

function fakePort() {
  const events: VoiceEvent[] = [];
  const port = {
    onmessage: null as ((e: MessageEvent) => Promise<void>) | null,
    postMessage: (e: VoiceEvent) => events.push(e),
    start() {},
    close: vi.fn(),
  };
  return { port, events, send: (data: unknown) => port.onmessage!({ data } as MessageEvent) };
}

const device = VOICE_PROVIDERS.find((p) => p.id === "device")!;

function deps(over: Partial<VoiceDeps> = {}): VoiceDeps {
  return { providers: VOICE_PROVIDERS, choice: async () => "device", openMic: async () => fakeMic(), notice: vi.fn(), ...over };
}

async function serve(d: VoiceDeps = deps()) {
  const { port, events, send } = fakePort();
  const stop = serveVoice(port as unknown as MessagePort, "did:test", async () => true, d);
  await send({ op: "start", options: { language: "en-US" } });
  return { events, stop, port, words: () => events.filter((e) => e.event === "final").map((e) => (e as { text: string }).text) };
}

const errorOf = (events: VoiceEvent[]) => events.find((e) => e.event === "error") as { code: string; message: string } | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  FakeRecognition.all = [];
  track = Object.assign(new EventTarget(), { kind: "audio", stop: vi.fn() });
  FakeRecognition.behavior = (rec) => {
    setTimeout(() => rec.fire("start"), 10);
    setTimeout(() => rec.say("hello", false), 50);
    setTimeout(() => rec.say("hello world", true), 100);
  };
  FakeRecognition.available = undefined;
  Object.assign(globalThis, { SpeechRecognition: FakeRecognition });
});

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as Record<string, unknown>).SpeechRecognition;
});

describe("on this device", () => {
  it("listens to the shell's mic track, so the browser doesn't open a second capture", async () => {
    const { events, words } = await serve();
    await vi.advanceTimersByTimeAsync(200);
    expect(FakeRecognition.all).toHaveLength(1);
    expect(FakeRecognition.all[0]!.startedWith[0]).toBe(track);
    expect(events.find((e) => e.event === "listening")).toMatchObject({ provider: "device" });
    expect(words()).toEqual(["hello world"]);
    expect(errorOf(events)).toBeUndefined();
  });

  it("doesn't wait past AVAILABLE_TIMEOUT_MS for the browser to say whether the language runs on the device", async () => {
    FakeRecognition.available = () => new Promise(() => {});
    const { port, events, send } = fakePort();
    serveVoice(port as unknown as MessagePort, "did:test", async () => true, deps());
    const started = send({ op: "start", options: { language: "en-US" } });
    await vi.advanceTimersByTimeAsync(AVAILABLE_TIMEOUT_MS + 10);
    await started;
    expect(events.find((e) => e.event === "listening")).toMatchObject({ provider: "device", onDevice: false });
    expect(FakeRecognition.all).toHaveLength(1);
  });

  it("ends with an error that says so when the recognizer never starts", async () => {
    FakeRecognition.behavior = () => {};
    const { events } = await serve();
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS + 10);
    expect(errorOf(events)).toMatchObject({ code: "unavailable", message: expect.stringContaining("didn't start") });
    expect(events.at(-1)).toEqual({ event: "end" });
  });

  it("ends with an error when recognition keeps stopping as soon as it starts, instead of restarting forever", async () => {
    FakeRecognition.behavior = (rec) => {
      setTimeout(() => rec.fire("start"), 5);
      setTimeout(() => rec.fire("end"), 20);
    };
    const { events } = await serve();
    await vi.advanceTimersByTimeAsync(500);
    expect(FakeRecognition.all).toHaveLength(QUICK_ENDS);
    expect(errorOf(events)).toMatchObject({ code: "provider", message: expect.stringContaining("Settings → AI & voice") });
  });

  it("keeps going across the ends after a silence", async () => {
    FakeRecognition.behavior = (rec, n) => {
      setTimeout(() => rec.fire("start"), 5);
      if (n === 4) setTimeout(() => rec.say("still here", true), 50);
      else setTimeout(() => rec.fire("end"), 8000);
    };
    const { events, words } = await serve();
    await vi.advanceTimersByTimeAsync(3 * 8000 + 100);
    expect(errorOf(events)).toBeUndefined();
    expect(FakeRecognition.all).toHaveLength(4);
    expect(FakeRecognition.all.every((r) => r.startedWith[0] === track)).toBe(true);
    expect(words()).toEqual(["still here"]);
  });

  it("retries with the online service when on-device recognition isn't allowed", async () => {
    FakeRecognition.available = async () => "available";
    FakeRecognition.behavior = (rec) => {
      setTimeout(() => rec.fire("start"), 5);
      if (rec.processLocally) {
        setTimeout(() => rec.fire("error", { error: "service-not-allowed" }), 10);
        setTimeout(() => rec.fire("end"), 11);
      } else setTimeout(() => rec.say("online words", true), 50);
    };
    const { events, words } = await serve();
    await vi.advanceTimersByTimeAsync(200);
    expect(FakeRecognition.all.map((r) => r.processLocally)).toEqual([true, false]);
    expect(errorOf(events)).toBeUndefined();
    expect(words()).toEqual(["online words"]);
  });

  it("says the speech service isn't available, not that the mic is blocked, when the online service is refused too", async () => {
    FakeRecognition.behavior = (rec) => {
      setTimeout(() => rec.fire("error", { error: "service-not-allowed" }), 10);
      setTimeout(() => rec.fire("end"), 11);
    };
    const { events } = await serve();
    await vi.advanceTimersByTimeAsync(100);
    expect(errorOf(events)).toMatchObject({ code: "unavailable", message: expect.stringContaining("speech recognition service") });
  });

  it("says the mic is blocked for not-allowed", async () => {
    FakeRecognition.behavior = (rec) => setTimeout(() => rec.fire("error", { error: "not-allowed" }), 10);
    const { events } = await serve();
    await vi.advanceTimersByTimeAsync(100);
    expect(errorOf(events)).toMatchObject({ code: "denied" });
  });

  it("stops the recognizer and the mic on stop", async () => {
    const mic = fakeMic();
    const { stop } = await serve(deps({ openMic: async () => mic }));
    stop();
    expect(FakeRecognition.all[0]!.stopped).toBe(true);
    expect(mic.close).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS * 2);
    expect(FakeRecognition.all).toHaveLength(1);
  });
});

describe("ElevenLabs picked", () => {
  const elevenlabs = (start: VoiceProvider["start"], unavailable: () => Promise<string | null> = async () => null): VoiceProvider => ({
    id: "elevenlabs",
    label: "ElevenLabs",
    unavailable,
    start,
  });

  it("dictates on this device when no key is set, and the shell's notice names Settings → AI & voice", async () => {
    const notice = vi.fn();
    const start = vi.fn();
    const noKey = elevenlabs(start, async () => "No ElevenLabs key is set in appOS Settings → AI & voice.");
    const { events, words } = await serve(deps({ providers: [device, noKey], choice: async () => "elevenlabs", notice }));
    await vi.advanceTimersByTimeAsync(200);
    expect(start).not.toHaveBeenCalled();
    expect(events.find((e) => e.event === "listening")).toMatchObject({ provider: "device" });
    expect(words()).toEqual(["hello world"]);
    expect(notice).toHaveBeenCalledWith(expect.stringMatching(/Settings → AI & voice.*on this device/));
  });

  it("dictates on this device when ElevenLabs refuses the key", async () => {
    const notice = vi.fn();
    const refused = elevenlabs(async () => {
      throw new CapabilityError("not-configured", "ElevenLabs refused the key in appOS Settings → AI & voice.");
    });
    const { events, words } = await serve(deps({ providers: [device, refused], choice: async () => "elevenlabs", notice }));
    await vi.advanceTimersByTimeAsync(200);
    expect(errorOf(events)).toBeUndefined();
    expect(words()).toEqual(["hello world"]);
    expect(notice).toHaveBeenCalledWith(expect.stringContaining("ElevenLabs refused the key"));
  });

  it("ends with the key error when this device can't recognize speech either", async () => {
    delete (globalThis as Record<string, unknown>).SpeechRecognition;
    const notice = vi.fn();
    const refused = elevenlabs(async () => {
      throw new CapabilityError("not-configured", "ElevenLabs refused the key in appOS Settings → AI & voice.");
    });
    const { events } = await serve(deps({ providers: [device, refused], choice: async () => "elevenlabs", notice }));
    expect(errorOf(events)).toMatchObject({ code: "not-configured", message: expect.stringContaining("Settings → AI & voice") });
    expect(notice).not.toHaveBeenCalled();
  });

  it("doesn't fall back for other ElevenLabs failures", async () => {
    const down = elevenlabs(async () => {
      throw new CapabilityError("provider", "ElevenLabs didn't give a transcription token (500).");
    });
    const { events } = await serve(deps({ providers: [device, down], choice: async () => "elevenlabs" }));
    expect(errorOf(events)).toMatchObject({ code: "provider" });
    expect(FakeRecognition.all).toHaveLength(0);
  });
});
