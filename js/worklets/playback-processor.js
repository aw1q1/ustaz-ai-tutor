// Gapless playback queue for 24 kHz Float32 chunks. 'clear' drops everything at once (barge-in).
class PlaybackProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.cur = null;
    this.off = 0;
    this.played = 0;
    this.frames = 0;
    this.wasActive = false;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'push') this.queue.push(d.samples);
      else if (d.type === 'clear') {
        this.queue = [];
        this.cur = null;
        this.off = 0;
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const ch0 = out[0];
    let i = 0;
    let peak = 0;
    while (i < ch0.length) {
      if (!this.cur) {
        this.cur = this.queue.shift() || null;
        this.off = 0;
        if (!this.cur) break;
      }
      const n = Math.min(ch0.length - i, this.cur.length - this.off);
      for (let k = 0; k < n; k++) {
        const s = this.cur[this.off + k];
        ch0[i + k] = s;
        const a = s < 0 ? -s : s;
        if (a > peak) peak = a;
      }
      i += n;
      this.off += n;
      this.played += n;
      if (this.off >= this.cur.length) this.cur = null;
    }
    for (; i < ch0.length; i++) ch0[i] = 0;
    for (let c = 1; c < out.length; c++) out[c].set(ch0);

    const active = !!(this.cur || this.queue.length);
    if (++this.frames % 4 === 0 || active !== this.wasActive) {
      this.port.postMessage({ type: 'status', level: peak, active, played: this.played });
    }
    this.wasActive = active;
    return true;
  }
}

registerProcessor('playback-processor', PlaybackProcessor);
