// Synthesised sound, so there are no audio files to load: soft footsteps on a wooden floor
// and a faint room tone. Off by default; browsers only allow audio after a user gesture anyway.
export class GallerySound {
  constructor() {
    this.enabled = false;
    this.ctx = null;
  }

  init() {
    if (this.ctx) return;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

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
}
