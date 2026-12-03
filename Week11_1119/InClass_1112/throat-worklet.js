// THROAT — a small physical-model voice for LAUNCH / 64 V2.
// Runs on the audio thread (AudioWorklet). Inspired by CHIMERA (jamesondh/chimera-vocal-synth),
// but much simpler: one straight tube of 44 sections (Kelly–Lochbaum scattering),
// a glottal pulse at the bottom, the lips at the top, and turbulence noise injected
// wherever a gesture asks for it. Written from scratch for this class project.

const N = 44;               // tube sections, glottis (0) → lips (N-1)
// Voice 0: the live (held) voice in Mouth mode. Voice 1: the vocal track's words. Voice 2: words
// shouted live from the keyboard. Voices 3..7 take the beat's hits in turn ("auto"), so a drum
// can never cut off a word that is still being said.
const VOICES = 8;
const FIRST_AUTO = 3;
const MIN_AREA = 1e-4;

// One-pole smoothing time constants (seconds) per parameter.
const TAU = {
  f0: 0.03, voice: 0.012, breath: 0.03,
  pos: 0.05, dia: 0.04, lip: 0.015,
  cPos: 0.001, cDia: 0.006,
  noise: 0.004, noisePos: 0.001,
};

const DEFAULTS = {
  f0: 130, voice: 0, breath: 0.03,
  pos: 20, dia: 1.2, lip: 1.4,   // tongue position along the tube, gap under it, lip opening (cm)
  cPos: 38, cDia: 3,              // a narrow extra constriction (tongue tip / back) for consonants
  noise: 0, noisePos: 38,         // turbulence gain and where it is injected
  // Not smoothed — they switch at once:
  tube: 2,                        // scattering steps per sample: 2 ≈ 16 cm adult tract, 3 ≈ 11 cm "hyper" mini mouth
  drive: 1,                       // >1 saturates this voice on its own (the distorted 808)
};

// The resting tube: narrow larynx widening into the pharynx and mouth.
function restDiameter(i) {
  if (i < 4) return 0.6;
  if (i < 11) return 0.6 + (i - 4) / 7;
  return 1.6;
}

// Tract shape from articulator parameters. Exported to the page as well (copied there).
function shape(p, out) {
  for (let i = 0; i < N; i++) {
    const rest = restDiameter(i);
    let d = rest;
    if (i >= 8) {
      const g = Math.exp(-Math.pow((i - p.pos) / 5.5, 2));
      d = rest - (rest - Math.min(rest, p.dia)) * g;
    }
    if (p.cDia < rest) {
      const g = Math.exp(-Math.pow((i - p.cPos) / 1.3, 2));
      d = Math.min(d, rest - (rest - p.cDia) * g);
    }
    if (i >= N - 4) d = Math.min(d, p.lip);
    out[i] = Math.max(0, d);
  }
  return out;
}

class Voice {
  constructor() {
    this.R = new Float64Array(N);
    this.L = new Float64Array(N);
    this.jR = new Float64Array(N + 1);
    this.jL = new Float64Array(N + 1);
    this.d = new Float64Array(N);
    this.k = new Float64Array(N);
    this.amp = new Float32Array(N);
    this.p = { ...DEFAULTS };
    this.t = { ...DEFAULTS };
    this.phase = 0;
    this.vibPhase = 0;
    this.voicedFor = 0;
    this.noisePrev = 0;
    this.idle = 0;
    this.lastStart = 0;
    this.updateShape();
  }

  set(values, snap) {
    for (const key in values) {
      if (!(key in this.t)) continue;
      this.t[key] = values[key];
      if (snap || !(key in TAU)) this.p[key] = values[key];
    }
    if (values.voice > 0 && this.p.voice < 0.05) this.voicedFor = 0;
    this.idle = 0;
  }

  updateShape() {
    shape(this.p, this.d);
    let prevA = Math.max(MIN_AREA, this.d[0] * this.d[0]);
    this.k[0] = 0;
    for (let i = 1; i < N; i++) {
      const A = Math.max(MIN_AREA, this.d[i] * this.d[i]);
      this.k[i] = (prevA - A) / (prevA + A);
      prevA = A;
    }
  }

  // One scattering step of the tube; returns the wave leaving the lips.
  step(glottal, turb, ni) {
    const { R, L, jR, jL, k } = this;
    jR[0] = L[0] * 0.75 + glottal;
    jL[N] = R[N - 1] * -0.85;
    for (let i = 1; i < N; i++) {
      const w = k[i] * (R[i - 1] + L[i]);
      jR[i] = R[i - 1] - w;
      jL[i] = L[i] + w;
    }
    if (turb !== 0) {
      jR[ni] += turb * 0.5;
      jL[ni] += turb * 0.5;
    }
    for (let i = 0; i < N; i++) {
      R[i] = jR[i] * 0.999;
      L[i] = jL[i + 1] * 0.999;
    }
    return R[N - 1];
  }

  render(out, frames) {
    const p = this.p, t = this.t;
    const silent = t.voice === 0 && t.noise === 0 && p.voice < 1e-4 && p.noise < 1e-4;
    if (silent) {
      this.idle += frames;
      if (this.idle > sampleRate * 0.4) return false; // fully decayed: skip work
    }

    // Smooth parameters once per block; interpolate the audible gains inside it.
    const start = { f0: p.f0, voice: p.voice, noise: p.noise, breath: p.breath };
    const blockT = frames / sampleRate;
    for (const key in TAU) p[key] += (t[key] - p[key]) * (1 - Math.exp(-blockT / TAU[key]));
    this.updateShape();

    const ni = Math.max(1, Math.min(N - 1, Math.round(p.noisePos)));
    const tp = 0.4, tn = 0.16; // Rosenberg pulse: opening and closing fractions
    const tubeSteps = Math.max(1, Math.min(4, Math.round(p.tube)));
    const drive = p.drive;

    for (let s = 0; s < frames; s++) {
      const u = (s + 1) / frames;
      const voice = start.voice + (p.voice - start.voice) * u;
      const noise = start.noise + (p.noise - start.noise) * u;
      const breath = start.breath + (p.breath - start.breath) * u;
      let f0 = start.f0 + (p.f0 - start.f0) * u;

      // Vibrato fades in on held notes.
      this.voicedFor += 1 / sampleRate;
      const vibDepth = Math.min(1, Math.max(0, (this.voicedFor - 0.35) / 0.6)) * 0.012;
      this.vibPhase += (5.6 / sampleRate) * Math.PI * 2;
      f0 *= 1 + vibDepth * Math.sin(this.vibPhase);

      this.phase += f0 / sampleRate;
      if (this.phase >= 1) this.phase -= 1;
      const ph = this.phase;

      // Derivative of the glottal flow pulse (normalised), like the push of air at each opening.
      let g = 0, flow = 0;
      if (ph < tp) {
        flow = 0.5 * (1 - Math.cos((Math.PI * ph) / tp));
        g = (tn / tp) * Math.sin((Math.PI * ph) / tp);
      } else if (ph < tp + tn) {
        flow = Math.cos((Math.PI / 2) * (ph - tp) / tn);
        g = -Math.sin((Math.PI / 2) * (ph - tp) / tn);
      }

      const white = Math.random() * 2 - 1;
      const aspiration = white * breath * (0.25 + flow) * Math.max(voice, 0.3);
      const glottal = (g * voice * 0.55) + aspiration * 0.4;

      const hp = white - this.noisePrev; // brighter noise for fricatives
      this.noisePrev = white;
      const turb = hp * noise * 0.35;

      // The tube runs at `tube`× the sample rate: 2 → ≈16 cm long at 48 kHz, 3 → ≈11 cm,
      // which lifts every formant by half again (a smaller, cartoon mouth — not just a higher pitch).
      let sum = 0;
      for (let k = 0; k < tubeSteps; k++) sum += this.step(glottal, turb, ni);
      let y = sum / tubeSteps;
      if (drive > 1) y = Math.tanh(y * drive) / Math.sqrt(drive);
      out[s] += y;
    }

    for (let i = 0; i < N; i++) {
      const v = Math.abs(this.R[i] + this.L[i]);
      this.amp[i] = Math.max(this.amp[i] * 0.86, v);
    }
    return true;
  }
}

class ThroatProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voices = Array.from({ length: VOICES }, () => new Voice());
    this.queue = [];
    this.focus = 0;
    this.nextVoice = FIRST_AUTO;
    this.tick = 0;
    this.dc = 0;
    this.prevIn = 0;
    this.crush = 0;       // Glitch: 0 = off, else the bit depth
    this.held = 0;        // sample-and-hold value for the crusher's rate reduction
    this.holdCount = 0;
    this.port.onmessage = (e) => this.receive(e.data);
  }

  receive(msg) {
    if (msg.type === 'glitch') { this.crush = msg.bits || 0; return; }
    if (msg.type !== 'events') return;
    let v = msg.voice;
    if (v === 'auto') {
      v = this.nextVoice;
      this.nextVoice = this.nextVoice >= VOICES - 1 ? FIRST_AUTO : this.nextVoice + 1;
    }
    const when = Math.max(msg.when || 0, currentTime); // 0 or a past time means "now"
    for (const f of msg.frames) {
      this.queue.push({ time: when + (f.t || 0), voice: v, set: f.set, snap: !!f.snap, focus: f.t === 0 || f.focus, label: msg.label });
    }
    this.queue.sort((a, b) => a.time - b.time);
  }

  process(_inputs, outputs) {
    const out = outputs[0][0];
    const frames = out.length;
    const blockEnd = currentTime + frames / sampleRate;

    while (this.queue.length && this.queue[0].time <= blockEnd) {
      const ev = this.queue.shift();
      this.voices[ev.voice].set(ev.set, ev.snap);
      if (ev.focus) {
        this.focus = ev.voice;
        this.label = ev.label;
      }
    }

    out.fill(0);
    for (const v of this.voices) v.render(out, frames);

    // DC blocker + soft clip.
    for (let s = 0; s < frames; s++) {
      const x = out[s];
      this.dc = x - this.prevIn + 0.995 * this.dc;
      this.prevIn = x;
      out[s] = Math.tanh(this.dc * 1.6);
    }

    // Glitch: fewer bits and a quarter of the sample rate — the crunchy, broken-digital hyperpop sound.
    if (this.crush) {
      const levels = Math.pow(2, this.crush - 1);
      for (let s = 0; s < frames; s++) {
        if (this.holdCount++ % 4 === 0) this.held = Math.round(out[s] * levels) / levels;
        out[s] = this.held * 0.8;
      }
    }

    if (++this.tick % 4 === 0) {
      const v = this.voices[this.focus];
      this.port.postMessage({
        d: Float32Array.from(v.d),
        amp: Float32Array.from(v.amp),
        f0: v.p.f0, voice: v.p.voice, noise: v.p.noise, noisePos: v.p.noisePos,
        lip: v.p.lip, label: this.label,
      });
    }
    return true;
  }
}

registerProcessor('throat', ThroatProcessor);
