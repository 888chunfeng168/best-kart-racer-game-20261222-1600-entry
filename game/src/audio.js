// All sound is synthesised with WebAudio: engine, drift, pickups, the
// countdown, a little marimba-and-bass loop for the race. No audio files,
// no network. Everything is created lazily on the first user gesture so
// the browser autoplay policy is never tripped.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
    this.driftGain = null;
    this.musicTimer = 0;
    this.musicStep = 0;
    this.musicOn = false;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);
    this.startEngine();
    return true;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.9;
    return this.muted;
  }

  // A puttering two-stroke: sawtooth through a lowpass, pitch follows speed.
  startEngine() {
    const c = this.ctx;
    this.engineOsc = c.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;
    const sub = c.createOscillator();
    sub.type = 'square';
    sub.frequency.value = 28;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 700;
    filter.Q.value = 2;
    this.engineGain = c.createGain();
    this.engineGain.gain.value = 0.0;
    const subGain = c.createGain();
    subGain.gain.value = 0.5;
    this.engineOsc.connect(filter);
    sub.connect(subGain).connect(filter);
    filter.connect(this.engineGain).connect(this.master);
    this.engineOsc.start();
    sub.start();
    this.engineSub = sub;
    this.engineFilter = filter;

    // Drift screech: filtered noise, gain driven by the simulation.
    const len = c.sampleRate;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = c.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400;
    bp.Q.value = 6;
    this.driftGain = c.createGain();
    this.driftGain.gain.value = 0;
    noise.connect(bp).connect(this.driftGain).connect(this.master);
    noise.start();
  }

  // Called every frame with 0..1.3 speed fraction and drift intensity.
  engine(speedFrac, drifting, racing) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = 50 + speedFrac * 165;
    this.engineOsc.frequency.setTargetAtTime(rpm, t, 0.05);
    this.engineSub.frequency.setTargetAtTime(rpm / 2, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(500 + speedFrac * 1600, t, 0.08);
    this.engineGain.gain.setTargetAtTime(racing ? 0.055 : 0.0, t, 0.1);
    this.driftGain.gain.setTargetAtTime(drifting ? 0.05 : 0, t, 0.06);
  }

  tone(freq, dur, { type = 'sine', vol = 0.18, slide = 0, delay = 0 } = {}) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t0 = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  noiseBurst(dur, vol, freq) {
    if (!this.ctx) return;
    const c = this.ctx;
    const len = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = c.createBufferSource();
    src.buffer = buf;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = freq;
    const gain = c.createGain();
    gain.gain.value = vol;
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
  }

  countBeep(final) {
    this.tone(final ? 880 : 440, final ? 0.5 : 0.22, { type: 'square', vol: 0.14 });
    if (final) this.tone(1320, 0.5, { type: 'sine', vol: 0.12, delay: 0.02 });
  }

  pickup() {
    this.tone(660, 0.12, { type: 'triangle', vol: 0.2 });
    this.tone(990, 0.16, { type: 'triangle', vol: 0.2, delay: 0.07 });
    this.tone(1320, 0.22, { type: 'triangle', vol: 0.16, delay: 0.14 });
  }

  itemReady() {
    this.tone(523, 0.1, { type: 'square', vol: 0.08 });
    this.tone(784, 0.14, { type: 'square', vol: 0.08, delay: 0.08 });
  }

  boost() {
    this.noiseBurst(0.55, 0.22, 2400);
    this.tone(220, 0.5, { type: 'sawtooth', vol: 0.1, slide: 660 });
  }

  pad() {
    this.tone(440, 0.3, { type: 'sine', vol: 0.16, slide: 880 });
    this.noiseBurst(0.3, 0.12, 3000);
  }

  bump() {
    this.noiseBurst(0.16, 0.3, 500);
    this.tone(90, 0.2, { type: 'sine', vol: 0.3, slide: -40 });
  }

  spinOut() {
    this.tone(700, 0.7, { type: 'triangle', vol: 0.2, slide: -560 });
    this.noiseBurst(0.5, 0.16, 900);
  }

  shieldUp() {
    this.tone(392, 0.35, { type: 'sine', vol: 0.16, slide: 392 });
  }

  slickDrop() {
    this.tone(300, 0.25, { type: 'sine', vol: 0.14, slide: -180 });
  }

  lapJingle(finalLap) {
    const notes = finalLap ? [523, 659, 784, 1046] : [523, 659, 784];
    notes.forEach((f, i) => this.tone(f, 0.22, { type: 'triangle', vol: 0.18, delay: i * 0.11 }));
  }

  fanfare(place) {
    const base = place === 1 ? [523, 659, 784, 1046, 784, 1046]
      : place <= 3 ? [440, 554, 659, 880]
        : [392, 440, 494, 587];
    base.forEach((f, i) => {
      this.tone(f, 0.34, { type: 'triangle', vol: 0.2, delay: i * 0.16 });
      this.tone(f / 2, 0.34, { type: 'sine', vol: 0.12, delay: i * 0.16 });
    });
  }

  click() {
    this.tone(740, 0.07, { type: 'triangle', vol: 0.12 });
  }

  // Grandstand cheer: layered noise swells with a few whistles on top.
  cheer(big) {
    if (!this.ctx) return;
    this.noiseBurst(big ? 2.2 : 1.1, big ? 0.20 : 0.11, 1800);
    for (let i = 0; i < (big ? 7 : 3); i++) {
      this.tone(1500 + Math.random() * 900, 0.35,
        { type: 'sine', vol: 0.035, slide: 500, delay: Math.random() * 0.9 });
    }
  }

  // A breezy 8-bar loop: marimba-ish plucks over a walking bass.
  // Scheduled a step at a time from update() so pause stops it cleanly.
  startMusic() { this.musicOn = true; this.musicStep = 0; this.musicTimer = 0; }
  stopMusic() { this.musicOn = false; }

  updateMusic(dt) {
    if (!this.ctx || !this.musicOn || this.muted) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = 0.21;                    // ~143bpm eighth notes
    const step = this.musicStep++;
    const bassLine = [131, 0, 196, 0, 147, 0, 196, 0, 110, 0, 165, 0, 131, 0, 196, 0];
    const melody = [523, 0, 659, 784, 0, 659, 0, 587, 523, 0, 587, 659, 0, 0, 494, 0,
      440, 0, 523, 659, 0, 587, 0, 523, 587, 0, 659, 784, 880, 0, 784, 0];
    const b = bassLine[step % bassLine.length];
    if (b) this.tone(b, 0.19, { type: 'triangle', vol: 0.14 });
    const m = melody[step % melody.length];
    if (m) this.tone(m, 0.17, { type: 'sine', vol: 0.07 });
    // Every other pass through the loop, sparkle an octave up.
    if (m && Math.floor(step / melody.length) % 2 === 1 && step % 2 === 0) {
      this.tone(m * 2, 0.12, { type: 'sine', vol: 0.028 });
    }
    if (step % 4 === 2) this.noiseBurst(0.04, 0.025, 6000);   // shaker tick
  }
}
