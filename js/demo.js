// Replays a recorded lesson through the real board, so anyone can watch without a key.
import { runTool } from './tools.js';

export class DemoLesson {
  constructor({ board, onEvent, onTick, onEnd }) {
    Object.assign(this, { board, onEvent, onTick, onEnd });
    this.audio = new Audio();
    this.level = 0;
    this.next = 0;
    this.busy = Promise.resolve();
  }

  async load() {
    const [lesson, mp3] = await Promise.all([
      fetch(new URL('../demo/lesson.json', import.meta.url)).then((r) => r.json()),
      fetch(new URL('../demo/lesson.mp3', import.meta.url)).then((r) => r.blob()),
    ]);
    this.lesson = lesson;
    this.url = URL.createObjectURL(mp3);
    this.audio.src = this.url;
  }

  async start() {
    this.ctx = new AudioContext();
    this.meter = this.ctx.createAnalyser();
    this.meter.fftSize = 512;
    this.bins = new Float32Array(this.meter.fftSize);
    this.ctx.createMediaElementSource(this.audio).connect(this.meter).connect(this.ctx.destination);
    this.audio.onended = () => {
      this.run(Infinity);
      this.onEnd?.();
    };
    await this.ctx.resume();
    await this.audio.play();
    const loop = () => {
      this.frame = requestAnimationFrame(loop);
      this.meter.getFloatTimeDomainData(this.bins);
      let peak = 0;
      for (const v of this.bins) peak = Math.max(peak, Math.abs(v));
      this.level = this.audio.paused ? 0 : peak;
      this.run(this.audio.currentTime);
      this.onTick?.(this.audio.currentTime, this.lesson.duration);
    };
    loop();
    // Animation frames stop in a background tab, but the voice does not.
    this.timer = setInterval(() => this.run(this.audio.currentTime), 500);
  }

  run(now) {
    const { events } = this.lesson;
    while (this.next < events.length && events[this.next].t <= now) {
      const e = events[this.next++];
      this.onEvent?.(e);
      if (e.type === 'board') {
        this.busy = this.busy.then(() => runTool({ name: e.name, args: structuredClone(e.args) }, { board: this.board, search: () => [] }));
      } else if (e.type === 'answer') {
        this.busy = this.busy.then(() => this.board.answerLastQuiz());
      }
    }
  }

  get paused() {
    return this.audio.paused;
  }

  toggle() {
    if (this.audio.paused) this.audio.play();
    else this.audio.pause();
  }

  stop() {
    cancelAnimationFrame(this.frame);
    clearInterval(this.timer);
    this.audio.onended = null;
    this.audio.pause();
    this.ctx?.close().catch(() => {});
    URL.revokeObjectURL(this.url);
    this.level = 0;
  }
}
