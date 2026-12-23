// Mic capture: downsample the context rate to 16 kHz mono PCM16, post 40 ms chunks.
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.chunkSize = 640; // 40 ms at 16 kHz
    this.buf = new Int16Array(this.chunkSize);
    this.idx = 0;
    this.pos = 0;
    this.acc = 0;
    this.accN = 0;
    this.peak = 0;
    this.muted = false;
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'mute') this.muted = !!e.data.value;
    };
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      const s = ch[i];
      const a = s < 0 ? -s : s;
      if (a > this.peak) this.peak = a;
      this.acc += s;
      this.accN++;
      this.pos += 1;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        let v = this.accN ? this.acc / this.accN : 0;
        this.acc = 0;
        this.accN = 0;
        if (this.muted) v = 0;
        if (v > 1) v = 1;
        else if (v < -1) v = -1;
        this.buf[this.idx++] = v < 0 ? v * 0x8000 : v * 0x7fff;
        if (this.idx >= this.chunkSize) {
          this.port.postMessage(
            { type: 'chunk', pcm: this.buf.buffer, level: this.muted ? 0 : this.peak },
            [this.buf.buffer],
          );
          this.buf = new Int16Array(this.chunkSize);
          this.idx = 0;
          this.peak = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('capture-processor', CaptureProcessor);
