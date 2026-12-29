// Music with no file: a word is made into a short piece, here in the browser, and the same word is always the same piece.
import { useEffect, useRef, useState } from "react";

const RATE = 24000;
const BARS = 12;
const TAIL = 3;
/** How many parts a song's shape has, and how many looks a second there are at how loud it is. */
const PARTS = 48;
const LOOKS = 20;
/** Half tones over a low C: I, vi, IV, V, ii, iii. */
const CHORDS = { I: [0, 7, 11, 16], vi: [-3, 4, 7, 12], IV: [-7, 5, 9, 16], V: [-5, 2, 11, 14], ii: [-10, 0, 5, 9], iii: [-8, 2, 7, 11] };
const WAYS: (keyof typeof CHORDS)[][] = [["I", "vi", "IV", "V"], ["IV", "I", "ii", "vi"], ["I", "iii", "IV", "IV"], ["vi", "IV", "I", "V"], ["ii", "V", "I", "vi"]];
const SCALE = [12, 14, 16, 19, 21, 24, 26, 28];

export function numberOf(word: string): number {
  let hash = 0x811c9dc5;
  for (const letter of word.trim().toLowerCase()) hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193);
  return hash >>> 0;
}
function chances(seed: number) {
  let state = seed || 1;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
/** Its beat and its length, in seconds, before it is made. */
export function plan(word: string) {
  const chance = chances(numberOf(word));
  const beat = 60 / (72 + Math.floor(chance() * 26));
  return { beat, length: BARS * 4 * beat + TAIL, key: 131 * 2 ** ((Math.floor(chance() * 8) - 4) / 12), way: WAYS[Math.floor(chance() * WAYS.length)]!, drums: chance() > 0.3, chance };
}

export async function tune(word: string): Promise<AudioBuffer> {
  const { beat, length, key, way, drums, chance } = plan(word);
  const room = new OfflineAudioContext(2, Math.ceil(length * RATE), RATE);
  const out = room.createGain();
  out.gain.value = 0.8;
  out.connect(room.destination);
  // The room it is played in.
  const echo = room.createConvolver();
  const walls = room.createBuffer(2, RATE * 2, RATE);
  for (const side of [0, 1]) walls.getChannelData(side).forEach((_, i, data) => (data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3));
  echo.buffer = walls;
  const wet = room.createGain();
  wet.gain.value = 0.22;
  echo.connect(wet).connect(out);
  const noise = room.createBuffer(1, RATE / 4, RATE);
  noise.getChannelData(0).forEach((_, i, data) => (data[i] = Math.random() * 2 - 1));

  const play = (tones: number, from: number, long: number, loud: number, { slow = 0.012, type = "triangle" as OscillatorType, side = 0, soft = 2400 } = {}) => {
    const [tone, gain, dull, pan] = [room.createOscillator(), room.createGain(), room.createBiquadFilter(), room.createStereoPanner()];
    tone.type = type;
    tone.frequency.value = key * 2 ** (tones / 12);
    tone.detune.value = (chance() - 0.5) * 9;
    dull.frequency.value = soft;
    pan.pan.value = side;
    gain.gain.setValueAtTime(0, from);
    gain.gain.linearRampToValueAtTime(loud, from + slow);
    gain.gain.exponentialRampToValueAtTime(0.0001, from + long);
    tone.connect(dull).connect(gain).connect(pan);
    pan.connect(out);
    pan.connect(echo);
    tone.start(from);
    tone.stop(from + long);
  };
  const tap = (from: number, loud: number) => {
    const [hit, high, gain] = [room.createBufferSource(), room.createBiquadFilter(), room.createGain()];
    hit.buffer = noise;
    high.type = "highpass";
    high.frequency.value = 7000;
    gain.gain.setValueAtTime(loud, from);
    gain.gain.exponentialRampToValueAtTime(0.0001, from + 0.07);
    hit.connect(high).connect(gain).connect(out);
    hit.start(from);
  };
  const kick = (from: number) => {
    const [tone, gain] = [room.createOscillator(), room.createGain()];
    tone.frequency.setValueAtTime(120, from);
    tone.frequency.exponentialRampToValueAtTime(42, from + 0.12);
    gain.gain.setValueAtTime(0.42, from);
    gain.gain.exponentialRampToValueAtTime(0.0001, from + 0.3);
    tone.connect(gain).connect(out);
    tone.start(from);
    tone.stop(from + 0.3);
  };

  let step = 3;
  for (let bar = 0; bar < BARS; bar++) {
    const start = bar * 4 * beat;
    const chord = CHORDS[way[bar % 4]!];
    const last = bar === BARS - 1;
    chord.forEach((tones, i) => play(tones, start + i * 0.03, 4 * beat + 1.4, 0.075, { slow: 0.5, soft: 1100, side: (i - 1.5) * 0.35 }));
    play(chord[0]! - 12 < -14 ? chord[0]! : chord[0]! - 12, start, 3 * beat, 0.17, { type: "sine", slow: 0.03 });
    for (let half = 0; half < 8; half++) {
      const from = start + half * (beat / 2) + (half % 2 ? beat * 0.06 : 0);
      if (!last || half < 3) play(chord[[0, 2, 1, 3, 2, 1, 3, 2][half]!]! + 12, from, 0.9, 0.05, { side: half % 2 ? 0.4 : -0.4, soft: 1900 });
      if (bar >= 2 && !last) {
        if (chance() < 0.55) {
          step = Math.min(SCALE.length - 1, Math.max(0, step + [-2, -1, -1, 1, 1, 2][Math.floor(chance() * 6)]!));
          play(SCALE[step]!, from, 1.5, half % 4 ? 0.1 : 0.14, { soft: 3000, side: 0.1 });
        }
        if (drums && bar >= 4) tap(from, half % 2 ? 0.05 : 0.025);
      }
      if (drums && bar >= 4 && !last && (half === 0 || half === 5)) kick(from);
    }
  }
  return room.startRendering();
}

function wav(sound: AudioBuffer): Blob {
  const sides = [sound.getChannelData(0), sound.getChannelData(1)];
  const size = sound.length * 4;
  const view = new DataView(new ArrayBuffer(44 + size));
  const say = (at: number, word: string) => [...word].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
  say(0, "RIFF");
  view.setUint32(4, 36 + size, true);
  say(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  say(36, "data");
  view.setUint32(40, size, true);
  for (let i = 0; i < sound.length; i++) for (const side of [0, 1]) view.setInt16(44 + (i * 2 + side) * 2, Math.max(-1, Math.min(1, sides[side]![i]!)) * 32767, true);
  return new Blob([view], { type: "audio/wav" });
}

/** How loud each of `parts` of it is, the loudest 1. */
function loudness(sound: AudioBuffer, parts: number): number[] {
  const data = sound.getChannelData(0);
  const step = data.length / parts;
  const loud = Array.from({ length: parts }, (_, part) => {
    let [sum, many] = [0, 0];
    for (let i = Math.floor(part * step); i < (part + 1) * step; i += 8, many++) sum += (data[i] ?? 0) ** 2;
    return Math.sqrt(sum / (many || 1));
  });
  const most = Math.max(...loud) || 1;
  return loud.map((one) => one / most);
}

const FLAT = Array<number>(PARTS).fill(0);
/** Plays `src`, or without one the piece `word` makes. A new song goes on playing if the one before it did. */
export function usePlayer({ word, src }: { word: string; src?: string }, onEnd?: () => void) {
  const audio = useRef<HTMLAudioElement>(null);
  const wanted = useRef(false);
  const ended = useRef(onEnd);
  ended.current = onEnd;
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const made = plan(word);
  const [length, setLength] = useState(made.length);
  const [heard, setHeard] = useState<{ shape: number[]; levels: number[] }>();

  const start = () => {
    wanted.current = true;
    setPlaying(true);
    if (audio.current?.src)
      audio.current.play().catch((e: Error) => {
        // A song that was changed under it is not one that was refused.
        if (e.name !== "AbortError") stop();
      });
  };
  const stop = () => {
    wanted.current = false;
    setPlaying(false);
    audio.current?.pause();
  };
  useEffect(() => {
    const own = new Audio();
    audio.current = own;
    let gone = false;
    let url: string | undefined;
    own.onloadedmetadata = () => Number.isFinite(own.duration) && setLength(own.duration);
    own.onended = () => {
      own.currentTime = 0;
      setAt(0);
      if (ended.current) ended.current();
      else stop();
    };
    setAt(0);
    setLength(plan(word).length);
    setHeard(undefined);
    const hear = (sound: AudioBuffer) => !gone && setHeard({ shape: loudness(sound, PARTS), levels: loudness(sound, Math.ceil(sound.duration * LOOKS)) });
    void (async () => {
      if (!src) {
        const sound = await tune(word);
        hear(sound);
        url = URL.createObjectURL(wav(sound));
      } else {
        // Only a sound this page may read has a shape. Any other still plays.
        void fetch(src)
          .then(async (answer) => hear(await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await answer.arrayBuffer())))
          .catch(() => {});
      }
      if (gone) return url && URL.revokeObjectURL(url);
      own.src = src ?? url!;
      if (wanted.current) start();
    })().catch(() => !gone && stop());
    return () => {
      gone = true;
      own.pause();
      own.onended = null;
      if (url) URL.revokeObjectURL(url);
    };
  }, [word, src]);
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      setAt(audio.current?.currentTime ?? 0);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  const seek = (to: number) => {
    setAt(to);
    if (audio.current) audio.current.currentTime = to;
  };
  return { playing, at, length, beat: made.beat, shape: heard?.shape ?? FLAT, level: playing ? (heard?.levels[Math.floor(at * LOOKS)] ?? 0) : 0, toggle: () => (playing ? stop() : start()), seek };
}
