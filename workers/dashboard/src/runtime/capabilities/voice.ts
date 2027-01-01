// The "voice" capability: live transcription for apps (alto.voice in
// @alto-os/sdk). The shell holds the microphone, not the app's frame, so it
// works without delegating the mic into the sandbox, and the app gets text
// only, never audio.
//
// Providers are a registry, picked by the user in Settings → AI & voice:
// "device" (the browser's own speech recognition, on-device where the
// browser can) and "elevenlabs" (realtime Scribe with the user's key).
//
// Port protocol. App → shell: { op: "start", options: { language?,
// keyterms? } }, { op: "stop" }. Shell → app: { event: "listening",
// provider, onDevice, downloading? }, { event: "level", level }, { event: "partial",
// text, start } (text "" clears it), { event: "final", text, start, end,
// speaker? }, { event: "error", code, message }, { event: "end" }. Times
// are seconds since listening started. On the app's stop, the words heard so
// far still arrive as finals before "end".
import { CapabilityError } from "./errors";
import { loadAiSettings, type VoiceChoice } from "./settings";

type VoiceEvent =
  | { event: "listening"; provider: string; onDevice: boolean; downloading?: boolean }
  | { event: "level"; level: number }
  | { event: "partial"; text: string; start: number }
  | { event: "final"; text: string; start: number; end: number; speaker?: number }
  | { event: "error"; code: string; message: string }
  | { event: "end" };

interface VoiceOptions {
  language: string;
  keyterms: string[];
}

/** What a provider gets: the mic stream, the clock, and where to send events. */
interface VoiceContext {
  stream: MediaStream;
  /** The shell's mic track. A recognizer that can take one listens to it rather than opening a second capture. */
  track: MediaStreamTrack;
  audio: AudioContext;
  now: () => number;
  /** The session ended, even if the provider is still finishing a stop. */
  over: () => boolean;
  emit: (e: VoiceEvent) => void;
  /** Ends the session with an error. */
  fail: (code: string, message: string) => void;
}

interface VoiceProvider {
  id: VoiceChoice;
  label: string;
  /** Null when it can run here, else why not. */
  unavailable(): Promise<string | null>;
  /** Starts listening; returns a stop function, which resolves once the last words heard were emitted. */
  start(ctx: VoiceContext, options: VoiceOptions): Promise<() => Promise<void>>;
}

/** Where the user picks and sets up transcription; every message that needs them there names it. */
const VOICE_SETTINGS = "Alto Settings → AI & voice";

// --- This browser: Web Speech

type SpeechRecognitionCtor = {
  new (): SpeechRecognitionLike;
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
  install?: (o: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
};
interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  start(track?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
}

const speechCtor = () =>
  ((globalThis as Record<string, unknown>).SpeechRecognition ??
    (globalThis as Record<string, unknown>).webkitSpeechRecognition) as SpeechRecognitionCtor | undefined;

/** How long the browser gets to say whether a language runs on the device. Past it, its online service serves. */
const AVAILABLE_TIMEOUT_MS = 1500;
/** How long a recognizer gets to start listening before the session ends with an error. */
const START_TIMEOUT_MS = 5000;
/** A recognizer that ends this soon after starting, having heard nothing, QUICK_ENDS times in a row, isn't working. */
const QUICK_END_MS = 1000;
const QUICK_ENDS = 3;
/** How long a stopped provider gets to deliver the words it heard last. */
const STOP_WAIT_MS = 1500;

function within<T>(p: Promise<T>, ms: number, otherwise: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((resolve) => (timer = setTimeout(() => resolve(otherwise), ms)))]).finally(() => clearTimeout(timer));
}

/**
 * Whether recognition can run on this device for `lang` now. When the browser can download the language pack, it
 * starts that in the background and says no for now: the browser's online service serves this session, and the next
 * one runs on the device. A browser that doesn't answer in AVAILABLE_TIMEOUT_MS gets the online service too.
 */
async function onDevice(SR: SpeechRecognitionCtor, lang: string): Promise<{ local: boolean; downloading: boolean }> {
  if (!SR.available) return { local: false, downloading: false };
  try {
    const state = await within(SR.available({ langs: [lang], processLocally: true }), AVAILABLE_TIMEOUT_MS, "no answer");
    if (state === "available") return { local: true, downloading: false };
    if ((state === "downloadable" || state === "downloading") && SR.install) {
      void SR.install({ langs: [lang], processLocally: true }).catch(() => {});
      return { local: false, downloading: true };
    }
  } catch {
    // Older builds throw for unknown options.
  }
  return { local: false, downloading: false };
}

const device: VoiceProvider = {
  id: "device",
  label: "This browser",
  async unavailable() {
    const SR = speechCtor();
    if (!SR) return `This browser has no speech recognition. Pick ElevenLabs in ${VOICE_SETTINGS}.`;
    return null;
  },
  async start(ctx, { language }) {
    const SR = speechCtor()!;
    const probe = await onDevice(SR, language);
    let local = probe.local;
    const downloading = probe.downloading;
    let stopped = false;
    /** Stopping: the recognizer running delivers its last results, and no new one starts. */
    let finished: (() => void) | undefined;
    let partialStart: number | null = null;
    let current: SpeechRecognitionLike | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let quickEnds = 0;
    const fail = (code: string, message: string) => {
      if (stopped) return;
      stopped = true;
      clearTimeout(watchdog);
      current?.abort();
      ctx.fail(code, message);
    };
    // Recognition ends by itself (after a silence, or when the browser's service drops it), so a session is a run of
    // recognizers, each on the shell's mic track. Without the track, Chrome opens a second capture of its own, which
    // can fail beside the shell's.
    const begin = () => {
      // Ended while this was starting: without the track the browser would open the microphone itself.
      if (ctx.track.readyState === "ended") return;
      const rec = new SR();
      current = rec;
      rec.lang = language;
      rec.continuous = true;
      rec.interimResults = true;
      if (local) rec.processLocally = true;
      const began = ctx.now();
      let heard = false;
      let retryOnline = false;
      const mine = () => !stopped && current === rec;
      const listening = () => clearTimeout(watchdog);
      rec.addEventListener("start", listening);
      rec.addEventListener("audiostart", listening);
      rec.addEventListener("result", (ev) => {
        if (!mine()) return;
        heard = true;
        const e = ev as unknown as { resultIndex: number; results: ArrayLike<{ isFinal: boolean } & ArrayLike<{ transcript: string }>> };
        // The draft is every interim result still in the list, not only those that changed: a change to the second
        // keeps the first. Finals go out once, when they change.
        let interim = "";
        for (let i = 0; i < e.results.length; i++) {
          const r = e.results[i]!;
          const text = r[0]?.transcript.trim() ?? "";
          if (!r.isFinal) interim += `${text} `;
          else if (i >= e.resultIndex) {
            if (text) ctx.emit({ event: "final", text, start: partialStart ?? ctx.now(), end: ctx.now() });
            partialStart = null;
          }
        }
        interim = interim.trim();
        // A draft withdrawn without a final takes its start with it: the next words start their own line.
        if (interim) partialStart ??= ctx.now();
        else partialStart = null;
        ctx.emit({ event: "partial", text: interim, start: partialStart ?? ctx.now() });
      });
      rec.addEventListener("error", (ev) => {
        if (!mine()) return;
        const code = (ev as unknown as { error: string }).error;
        if (code === "no-speech" || code === "aborted") return;
        // The on-device model isn't allowed here after all (Chrome says so this way): the online service serves.
        if (code === "service-not-allowed" && local) {
          local = false;
          retryOnline = true;
          return;
        }
        if (code === "not-allowed") fail("denied", "The browser blocked the microphone for speech recognition. Allow it in the site settings.");
        else if (code === "service-not-allowed")
          fail("unavailable", `This browser's speech recognition service isn't available here. Pick ElevenLabs in ${VOICE_SETTINGS}.`);
        else if (code === "network")
          fail("unavailable", `Speech recognition needs its online service in this browser, and it can't be reached. Pick ElevenLabs in ${VOICE_SETTINGS}.`);
        else if (code === "audio-capture") fail("unavailable", "Speech recognition couldn't get the microphone. Check it's connected and not in use.");
        else if (code === "language-not-supported") fail("unavailable", `Speech recognition doesn't support ${language} here.`);
        else fail("provider", `Speech recognition stopped (${code}).`);
      });
      rec.addEventListener("end", () => {
        if (!mine()) return;
        clearTimeout(watchdog);
        if (finished) return finished();
        // The next recognizer starts fresh: a draft this one never finalized is gone.
        if (partialStart !== null) {
          partialStart = null;
          ctx.emit({ event: "partial", text: "", start: ctx.now() });
        }
        if (!retryOnline) {
          quickEnds = !heard && (ctx.now() - began) * 1000 < QUICK_END_MS ? quickEnds + 1 : 0;
          if (quickEnds >= QUICK_ENDS)
            return fail("provider", `Speech recognition keeps stopping as soon as it starts in this browser. Try again, or pick ElevenLabs in ${VOICE_SETTINGS}.`);
        }
        begin();
      });
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        if (mine()) fail("unavailable", `Speech recognition didn't start in this browser. Try again, or pick ElevenLabs in ${VOICE_SETTINGS}.`);
      }, START_TIMEOUT_MS);
      try {
        rec.start(ctx.track);
      } catch {
        // A browser that rejects the track gets its own capture.
        try {
          rec.start();
        } catch (err) {
          fail("provider", `Speech recognition couldn't start (${(err as Error)?.name ?? err}).`);
        }
      }
    };
    begin();
    if (!stopped) ctx.emit({ event: "listening", provider: device.id, onDevice: local, ...(downloading ? { downloading: true } : {}) });
    let stopping: Promise<void> | undefined;
    return () =>
      (stopping ??= within(new Promise<void>((resolve) => {
        finished = resolve;
        clearTimeout(watchdog);
        current?.stop();
      }), STOP_WAIT_MS, undefined).finally(() => {
        stopped = true;
        current?.abort();
      }));
  },
};

// --- ElevenLabs realtime Scribe, with the user's key

const SCRIBE_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
const TOKEN_URL = "https://api.elevenlabs.io/v1/single-use-token/realtime_scribe";
const UNREACHED = "Couldn't reach ElevenLabs. A VPN, firewall or ad blocker may block api.elevenlabs.io.";
const SAMPLE_RATE = 16000;
/** The worklet's chunks are 100 ms; while a socket reconnects, up to 30 s of them wait for the next one. */
const CHUNK_S = 0.1;
const MAX_PENDING_CHUNKS = 300;

type ScribeWord = { text: string; start?: number; end?: number; type: string; speaker_id?: string };

function toBase64(pcm: Int16Array) {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const elevenlabs: VoiceProvider = {
  id: "elevenlabs",
  label: "ElevenLabs (your key)",
  async unavailable() {
    return (await loadAiSettings()).elevenlabsKey ? null : `No ElevenLabs key is set in ${VOICE_SETTINGS}.`;
  },
  async start(ctx, { language, keyterms }) {
    const key = (await loadAiSettings()).elevenlabsKey;
    if (!key) throw new CapabilityError("not-configured", `No ElevenLabs key is set in ${VOICE_SETTINGS}.`);
    await ctx.audio.audioWorklet.addModule("/voice/pcm-worklet.js");
    const source = ctx.audio.createMediaStreamSource(ctx.stream);
    const worklet = new AudioWorkletNode(ctx.audio, "pcm-worklet");
    source.connect(worklet);
    let stopped = false;
    let ws: WebSocket | undefined;
    let failures = 0;
    // The last error ElevenLabs sent, for the app when it gives up.
    let lastError: string | undefined;
    /** Set while stopping: words came, `commit` where they are the last ones of a phrase. */
    let answered: ((commit: boolean) => void) | undefined;
    /** What waited went out at once as the socket opened: until about now ElevenLabs may be at it, a phrase at a time. */
    let behindUntil = 0;
    // Between sockets up to 30 seconds of audio waits. `pendingSince` is when the oldest waiting chunk was heard.
    let pending: ArrayBuffer[] = [];
    let pendingSince: number | null = null;
    const sendChunk = (socket: WebSocket, data: ArrayBuffer) =>
      socket.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: toBase64(new Int16Array(data)), commit: false, sample_rate: SAMPLE_RATE }));
    worklet.port.addEventListener("message", (e: MessageEvent<ArrayBuffer>) => {
      if (stopped) return;
      if (ws?.readyState === WebSocket.OPEN && pending.length === 0) return sendChunk(ws, e.data);
      if (pending.length === 0) pendingSince = ctx.now();
      pending.push(e.data);
      if (pending.length > MAX_PENDING_CHUNKS) {
        pending.shift();
        pendingSince = (pendingSince ?? ctx.now()) + CHUNK_S;
      }
    });
    worklet.port.start();

    const trackEnded = () => ctx.track.readyState === "ended";
    let reconnecting: Promise<void> | undefined;
    let draining = false;
    const canConnect = () => !ctx.over() && (draining || (!stopped && !trackEnded()));
    const connect = async () => {
      if (!canConnect()) return;
      const { res, body } = await fetch(TOKEN_URL, { method: "POST", headers: { "xi-api-key": key } })
        .then(async (res) => ({ res, body: res.ok ? ((await res.json()) as { token: string }) : undefined }))
        .catch(() => {
          throw new CapabilityError("provider", UNREACHED);
        });
      if (res.status === 401 || res.status === 403)
        throw new CapabilityError("not-configured", `ElevenLabs refused the key in ${VOICE_SETTINGS} (it needs Speech to Text access).`);
      if (!body) throw new CapabilityError("provider", `ElevenLabs didn't give a transcription token (${res.status}).`);
      if (!canConnect()) return;
      const params = new URLSearchParams({
        model_id: "scribe_v2_realtime",
        audio_format: "pcm_16000",
        commit_strategy: "vad",
        include_timestamps: "true",
        language_code: language.split("-")[0]!,
        vad_silence_threshold_secs: "0.8",
        token: body.token,
      });
      for (const t of keyterms.slice(0, 50)) params.append("keyterms", t.slice(0, 20));
      // Scribe's timestamps restart on every socket, from its first audio: the oldest waiting chunk, else what comes next.
      let offset = ctx.now();
      let partialStart: number | null = null;
      const socket = new WebSocket(`${SCRIBE_URL}?${params}`);
      ws = socket;
      // A socket that carried a transcript, or stayed open a while, worked; one closed soon after it opened with none
      // (a quota, plan or parameter error) counts as a failure, as one that never opened does.
      let heard = false;
      let openedAt: number | undefined;
      socket.onopen = () => {
        if (ctx.over()) return socket.close();
        openedAt = Date.now();
        offset = pendingSince ?? ctx.now();
        for (const data of pending) sendChunk(socket, data);
        behindUntil = Date.now() + pending.length * CHUNK_S * 1000;
        pending = [];
        pendingSince = null;
      };
      socket.onmessage = (e) => {
        const m = JSON.parse(e.data as string) as { message_type: string; text?: string; words?: ScribeWord[]; error?: string };
        if (m.message_type === "partial_transcript" || m.message_type === "committed_transcript_with_timestamps") heard = true;
        if (m.message_type === "partial_transcript") {
          const text = (m.text ?? "").trim();
          if (text) partialStart ??= ctx.now();
          else partialStart = null;
          ctx.emit({ event: "partial", text, start: partialStart ?? ctx.now() });
          answered?.(false);
        } else if (m.message_type === "committed_transcript_with_timestamps") {
          const words = (m.words ?? []).filter((w) => w.type === "word");
          let cur: { text: string; start: number; end: number; speaker?: number } | null = null;
          const flush = () => cur && ctx.emit({ event: "final", ...cur });
          for (const w of words) {
            const n = w.speaker_id ? Number.parseInt(w.speaker_id.replace(/\D+/g, ""), 10) : Number.NaN;
            const speaker = Number.isNaN(n) ? undefined : n;
            const start = (w.start ?? 0) + offset;
            const end = (w.end ?? w.start ?? 0) + offset;
            if (cur && cur.speaker === speaker) {
              cur.text += ` ${w.text}`;
              cur.end = end;
            } else {
              flush();
              cur = { text: w.text, start, end, ...(speaker === undefined ? {} : { speaker }) };
            }
          }
          if (cur) flush();
          else if (m.text?.trim()) ctx.emit({ event: "final", text: m.text.trim(), start: partialStart ?? ctx.now(), end: ctx.now() });
          partialStart = null;
          ctx.emit({ event: "partial", text: "", start: ctx.now() });
          answered?.(true);
        } else if (m.error) {
          console.warn("[voice] ElevenLabs:", m.message_type);
          lastError = m.error;
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        failures = heard || (openedAt !== undefined && Date.now() - openedAt > 30_000) ? 1 : failures + 1;
        if (failures > 3) {
          return ctx.fail("provider", lastError ? `ElevenLabs refused: ${lastError.slice(0, 300)}` : UNREACHED);
        }
        setTimeout(() => {
          if (!stopped) void reconnect();
        }, 500 * failures);
      };
    };
    const reconnect = () =>
      (reconnecting ??= connect()
        .catch((e: Error) => ctx.fail("provider", e.message))
        .finally(() => {
          reconnecting = undefined;
        }));
    try {
      await connect();
    } catch (err) {
      stopped = true;
      source.disconnect();
      throw err;
    }
    ctx.emit({ event: "listening", provider: elevenlabs.id, onDevice: false });
    let stopping: Promise<void> | undefined;
    // Commit what was said since the last pause and wait (up to STOP_WAIT_MS) for its transcript before closing.
    return () =>
      (stopping ??= (async () => {
        stopped = true;
        source.disconnect();
        ctx.track.stop();
        // Stop during backoff or a token request: finish one connection for the queued audio.
        if (pending.length && ws && ws.readyState >= WebSocket.CLOSING && !ctx.over()) {
          draining = true;
          await within(reconnect(), STOP_WAIT_MS, undefined);
          draining = false;
        }
        const s = ws;
        // A socket still opening gets the audio waiting for it when it opens (onopen), then the commit.
        if (s?.readyState === WebSocket.CONNECTING) {
          await within(
            new Promise<void>((resolve) => {
              s.addEventListener("open", () => resolve());
              s.addEventListener("close", () => resolve());
            }),
            STOP_WAIT_MS,
            undefined,
          );
        }
        if (s?.readyState === WebSocket.OPEN) {
          s.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: "", commit: true, sample_rate: SAMPLE_RATE }));
          // One transcript, or after what waited one for each phrase in it: until none came for a while.
          const behind = behindUntil > Date.now();
          const limit = behindUntil + STOP_WAIT_MS;
          const more = () => within(new Promise<boolean>((resolve) => (answered = (commit) => (behind || commit) && resolve(true))), STOP_WAIT_MS, false);
          while ((await more()) && behind && Date.now() < limit);
        }
        s?.close();
      })());
  },
};

export const VOICE_PROVIDERS: VoiceProvider[] = [device, elevenlabs];

function readOptions(o: unknown): VoiceOptions {
  const v = (o ?? {}) as { language?: unknown; keyterms?: unknown };
  const language = typeof v.language === "string" && /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$/.test(v.language) ? v.language : navigator.language || "en-US";
  const keyterms = Array.isArray(v.keyterms) ? v.keyterms.filter((t): t is string => typeof t === "string" && t.trim() !== "").map((t) => t.trim()) : [];
  return { language, keyterms };
}

/** Sessions listening or about to, per app DID, so revoking the mic stops them. */
const live = new Map<string, Set<() => void>>();

export function stopVoice(did: string) {
  for (const stop of live.get(did) ?? []) stop();
}

// --- The shell's notice: "ElevenLabs refused the key … Dictating with this browser for now." with Open Settings.
// One at a time; the newest replaces it. One the user dismissed stays away until the page reloads.

let notice: string | undefined;
const closed = new Set<string>();
const noticeListeners = new Set<() => void>();

export function currentVoiceNotice(): string | undefined {
  return notice;
}

function showVoiceNotice(message: string) {
  if (closed.has(message)) return;
  notice = message;
  if (typeof window !== "undefined") window.dispatchEvent(new Event("alto:voice-notice"));
  noticeListeners.forEach((fn) => fn());
}

/** Closes the notice; with `remember`, the same one doesn't come back this page load. */
export function closeVoiceNotice(remember: boolean) {
  if (notice && remember) closed.add(notice);
  notice = undefined;
  noticeListeners.forEach((fn) => fn());
}

export function onVoiceNotice(fn: () => void): () => void {
  noticeListeners.add(fn);
  return () => noticeListeners.delete(fn);
}

/** The shell's mic, opened for one session. */
interface Mic {
  stream: MediaStream;
  audio: AudioContext;
  /** The input level now, 0 to 1. */
  level(): number;
  close(): void;
}

async function openMic(): Promise<Mic> {
  // Made before the first await that can outlast the click, for Safari.
  const audio = new AudioContext();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    void audio.close().catch(() => {});
    const name = (err as Error)?.name;
    throw new CapabilityError(
      name === "NotAllowedError" ? "denied" : "unavailable",
      name === "NotAllowedError"
        ? "The browser blocked the microphone for Alto. Allow it in the site settings, or in your system's privacy settings."
        : name === "NotFoundError"
          ? "No microphone found."
          : `The microphone couldn't start (${name}).`,
    );
  }
  await audio.resume().catch(() => {});
  const analyser = audio.createAnalyser();
  analyser.fftSize = 512;
  audio.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);
  return {
    stream,
    audio,
    level() {
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (const s of samples) peak = Math.max(peak, Math.abs(s - 128));
      return peak / 128;
    },
    close() {
      stream.getTracks().forEach((t) => t.stop());
      void audio.close().catch(() => {});
    },
  };
}

const FALLBACK = "Dictating with this browser for now.";

/**
 * The provider the user picked, or on this device when the pick can't run (no ElevenLabs key): dictation keeps
 * working, and the shell's notice says why and where to fix it.
 */
async function pickProvider(): Promise<{ provider: VoiceProvider; fallback?: VoiceProvider }> {
  const byId = (id: VoiceChoice) => VOICE_PROVIDERS.find((v) => v.id === id);
  const choice = (await loadAiSettings()).voice ?? "device";
  const p = byId(choice) ?? byId("device")!;
  const d = p.id === "device" ? undefined : byId("device");
  const fallback = d && !(await d.unavailable()) ? d : undefined;
  const why = await p.unavailable();
  if (!why) return { provider: p, fallback };
  if (fallback) {
    showVoiceNotice(`${why} ${FALLBACK}`);
    return { provider: fallback };
  }
  throw new CapabilityError(p.id === "device" ? "unavailable" : "not-configured", why);
}

/** Serves one transcription session on `port`. `allowed` runs the mic permission check (and prompt). */
export function serveVoice(port: MessagePort, did: string, allowed: () => Promise<boolean>, hold?: () => () => void, ended?: () => void): () => void {
  let cleanup: (() => void) | undefined;
  /** The running provider's stop, once it listens: the app's stop waits on it for the last words. */
  let finish: (() => Promise<void>) | undefined;
  let over = false;
  const send = (e: VoiceEvent) => {
    if (!over) port.postMessage(e);
  };
  const end = (error?: { code: string; message: string }) => {
    if (over) return;
    if (error) send({ event: "error", ...error });
    send({ event: "end" });
    over = true;
    cleanup?.();
    cleanup = undefined;
    port.close();
    live.get(did)?.delete(stop);
    ended?.();
  };
  const stop = () => end();
  port.onmessage = async (e: MessageEvent) => {
    const msg = e.data as { op?: string; options?: unknown };
    if (msg?.op === "stop") {
      // A second stop (the button pressed again) waits with the first: ending at once would lose the last words.
      const f = finish;
      if (f && !over) await f().catch(() => {});
      return end();
    }
    if (msg?.op !== "start" || cleanup) return;
    const disposers: (() => void)[] = hold ? [hold()] : [];
    cleanup = () => disposers.splice(0).reverse().forEach((d) => d());
    try {
      if (!(await allowed())) throw new CapabilityError("denied", "The microphone is turned off for this app. Turn it on in Alto Settings.");
      // Stopped (or the frame closed) while the prompt was up: the mic never opens.
      if (over) return;
      if (!live.has(did)) live.set(did, new Set());
      live.get(did)!.add(stop);
      const { provider, fallback } = await pickProvider();
      if (over) return;
      const mic = await openMic();
      if (over) return mic.close();
      disposers.push(() => mic.close());
      const track = mic.stream.getAudioTracks()[0];
      if (!track) throw new CapabilityError("unavailable", "No microphone found.");
      track.addEventListener("ended", () => end({ code: "unavailable", message: "The microphone stopped." }), { once: true });
      const meter = setInterval(() => send({ event: "level", level: mic.level() }), 100);
      disposers.push(() => clearInterval(meter));
      const t0 = performance.now();
      const ctx: VoiceContext = {
        stream: mic.stream,
        track,
        audio: mic.audio,
        now: () => (performance.now() - t0) / 1000,
        over: () => over,
        emit: send,
        fail: (code, message) => end({ code, message }),
      };
      const options = readOptions(msg.options);
      let stopProvider: () => Promise<void>;
      try {
        stopProvider = await provider.start(ctx, options);
      } catch (err) {
        // The key the user set was refused: dictate on this device, and say where to fix the key.
        if (!(fallback && err instanceof CapabilityError && err.code === "not-configured") || over) throw err;
        showVoiceNotice(`${err.message} ${FALLBACK}`);
        stopProvider = await fallback.start(ctx, options);
      }
      if (over) return void stopProvider();
      disposers.push(() => void stopProvider());
      finish = stopProvider;
    } catch (err) {
      end(
        err instanceof CapabilityError
          ? { code: err.code, message: err.message }
          : { code: "provider", message: err instanceof Error ? err.message : String(err) },
      );
    }
  };
  port.start();
  return stop;
}
