// Microphone capture (16 kHz PCM16 out) and speaker playback (24 kHz PCM16 in).

export function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class Microphone {
  constructor({ onChunk, onLevel }) {
    this.onChunk = onChunk;
    this.onLevel = onLevel;
    this.ctx = null;
    this.stream = null;
    this.node = null;
    this.muted = false;
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.ctx = new AudioContext();
    await this.ctx.audioWorklet.addModule(new URL('./worklets/capture-processor.js', import.meta.url));
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'capture-processor');
    this.node.port.onmessage = (e) => {
      if (e.data.type === 'chunk') {
        this.onChunk?.(bytesToBase64(e.data.pcm));
        this.onLevel?.(e.data.level);
      }
    };
    const sink = this.ctx.createGain();
    sink.gain.value = 0;
    src.connect(this.node).connect(sink).connect(this.ctx.destination);
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.setMuted(this.muted);
  }

  setMuted(m) {
    this.muted = m;
    this.node?.port.postMessage({ type: 'mute', value: m });
  }

  async stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.ctx) await this.ctx.close().catch(() => {});
    this.ctx = null;
    this.node = null;
  }
}

export class Speaker {
  constructor({ onLevel, onActive } = {}) {
    this.onLevel = onLevel;
    this.onActive = onActive;
    this.ctx = null;
    this.node = null;
    this.pushed = 0; // samples sent to the worklet
    this.played = 0; // samples the worklet has played
    this.active = false;
    this.volume = 1;
  }

  async start() {
    if (this.ctx) return;
    this.ctx = new AudioContext({ sampleRate: 24000 });
    await this.ctx.audioWorklet.addModule(new URL('./worklets/playback-processor.js', import.meta.url));
    this.node = new AudioWorkletNode(this.ctx, 'playback-processor', { outputChannelCount: [1] });
    this.gain = this.ctx.createGain();
    this.gain.gain.value = this.volume;
    this.node.connect(this.gain).connect(this.ctx.destination);
    this.node.port.onmessage = (e) => {
      const d = e.data;
      if (d.type !== 'status') return;
      this.played = d.played;
      this.onLevel?.(d.level);
      if (d.active !== this.active) {
        this.active = d.active;
        this.onActive?.(d.active);
      }
    };
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }

  /** Queues a chunk and returns its length in seconds. */
  play(b64) {
    if (!this.node) return 0;
    const bytes = base64ToBytes(b64);
    const n = bytes.byteLength >> 1;
    const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) f[i] = view.getInt16(i * 2, true) / 32768;
    this.pushed += n;
    this.node.port.postMessage({ type: 'push', samples: f }, [f.buffer]);
    return n / 24000;
  }

  /** Seconds of audio queued but not yet heard. */
  backlogSeconds() {
    return Math.max(0, (this.pushed - this.played) / 24000);
  }

  clear() {
    this.node?.port.postMessage({ type: 'clear' });
    this.pushed = this.played;
  }

  setVolume(v) {
    this.volume = v;
    if (this.gain) this.gain.gain.value = v;
  }

  async stop() {
    if (this.ctx) await this.ctx.close().catch(() => {});
    this.ctx = null;
    this.node = null;
    this.pushed = this.played = 0;
  }
}
