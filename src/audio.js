// Footsteps on a wooden floor, cut from a recording (public/sound/footsteps-wood.mp3: seven steps,
// one every STEP_SLOT seconds), and a faint synthesised room tone. Until the recording has loaded,
// a synthesised step stands in. Off by default; browsers only allow audio after a user gesture anyway.
const STEP_URL = `${import.meta.env.BASE_URL}sound/footsteps-wood.mp3`;
const STEP_SLOT = 0.5; // seconds between steps in the file
const STEP_LEN = 0.44; // seconds to play of each (the step plus its fade)

export class GallerySound {
  constructor() {
    this.enabled = false;
    this.ctx = null;
    this.steps = null; // decoded recording
    this.lastStep = -1;
  }

  loadSteps() {
    fetch(STEP_URL)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
      .then((buf) => new Promise((res, rej) => this.ctx.decodeAudioData(buf, res, rej)))
      .then((audio) => {
        this.steps = audio;
        this.stepCount = Math.max(1, Math.round(audio.duration / STEP_SLOT));
      })
      .catch(() => {}); // keep the synthesised step
  }

  init() {
    if (this.ctx) return;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);
    this.loadSteps();

    // short noise burst reused for every step
    const len = Math.floor(ctx.sampleRate * 0.25);
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);

    // room tone: brown noise, heavily low-passed
    const toneLen = ctx.sampleRate * 4;
    const tone = ctx.createBuffer(1, toneLen, ctx.sampleRate);
    const td = tone.getChannelData(0);
    let last = 0;
    for (let i = 0; i < toneLen; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      td[i] = last * 3.5;
    }
    const src = ctx.createBufferSource();
    src.buffer = tone;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;
    const g = ctx.createGain();
    g.gain.value = 0.05;
    src.connect(lp).connect(g).connect(this.master);
    src.start();
  }

  setEnabled(on) {
    this.enabled = on;
    if (on) this.init();
    if (!this.ctx) return;
    if (on && this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.15);
  }

  footstep(strength = 1) {
    if (!this.enabled || !this.ctx) return;
    if (this.steps) return this.recordedStep(strength);
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.75 + Math.random() * 0.25;
    const body = ctx.createBiquadFilter();
    body.type = 'bandpass';
    body.frequency.value = 180 + Math.random() * 90;
    body.Q.value = 1.4;
    const click = ctx.createBiquadFilter();
    click.type = 'highpass';
    click.frequency.value = 1800;
    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    const level = 0.5 + 0.5 * strength;
    g1.gain.setValueAtTime(0.0001, t);
    g1.gain.exponentialRampToValueAtTime(0.9 * level, t + 0.008);
    g1.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    g2.gain.setValueAtTime(0.12 * level, t);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    src.connect(body).connect(g1).connect(this.master);
    src.connect(click).connect(g2).connect(this.master);
    src.start(t);
    src.stop(t + 0.25);
  }

  // one of the recorded steps, never the same one twice running, a touch varied in pitch and level
  recordedStep(strength) {
    const ctx = this.ctx;
    let i = Math.floor(Math.random() * this.stepCount);
    if (this.stepCount > 1 && i === this.lastStep) i = (i + 1) % this.stepCount;
    this.lastStep = i;
    const src = ctx.createBufferSource();
    src.buffer = this.steps;
    src.playbackRate.value = 0.94 + Math.random() * 0.12;
    const g = ctx.createGain();
    g.gain.value = (0.45 + 0.4 * strength) * (0.85 + Math.random() * 0.15);
    src.connect(g).connect(this.master);
    src.start(ctx.currentTime, i * STEP_SLOT, STEP_LEN);
  }
}
