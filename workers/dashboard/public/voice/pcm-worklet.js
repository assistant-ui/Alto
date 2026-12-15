// Downsamples mic audio to 16 kHz mono PCM16 and posts ~100 ms chunks.
class PcmWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.buffer = new Int16Array(1600);
    this.length = 0;
    this.carry = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    let pos = this.carry;
    for (; pos < channel.length; pos += this.ratio) {
      const s = Math.max(-1, Math.min(1, channel[Math.floor(pos)]));
      this.buffer[this.length++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.length === this.buffer.length) {
        this.port.postMessage(this.buffer.buffer.slice(0));
        this.length = 0;
      }
    }
    this.carry = pos - channel.length;
    return true;
  }
}
registerProcessor("pcm-worklet", PcmWorklet);
