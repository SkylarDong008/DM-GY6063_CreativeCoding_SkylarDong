// ─────────────────────────────────────────────────────────────
// GESTURE DJ  ·  p5.js 1.x + ml5.js 1.x (handPose) + Web Audio
//
//  ml5 handPose  → controls the sketch (pinch = touch a platter / grab a slider)
//  Web Audio     → two decks, scrubbable (can play backwards = scratching)
//  Visualisation → the waveform is wrapped into rings, like grooves:
//                  forward = rings are drawn, backward = rings are erased,
//                  hold    = rings freeze + a bright "scar" line stays
// ─────────────────────────────────────────────────────────────

const PINK = [255, 45, 149];
const INK = [250, 250, 247];        // paper white, as on skylardong.is
const HAIR = [255, 255, 255, 46];   // hairline
const TAU = Math.PI * 2;
const OMEGA_NOM = (33.33 / 60) * TAU;   // 33⅓ rpm, in rad/s
const RING_N = 180;                     // vertices per ring
const WAVE_N = 96;                      // samples kept per ring

let actx = null, master = null, audioReady = false;
let decks = [], A, B;
let xfade = 0.5;                        // 0 = only A, 1 = only B
let xfGrab = null;                      // pointer id holding the crossfader

let handMode = false, handPose = null, video = null, handsRaw = [];
let handPtrs = [];                      // pointers made from hands
const pinchState = [false, false];      // hysteresis per hand slot
const domPtrs = new Map();              // pointers from mouse / touch
const pillHeld = new Set();             // pointers currently pressing a SYNC pill

let layoutCache = {};

// ───────── deck audio worklet (inline, so the project stays 3 files) ─────────
const WORKLET_SRC = `
class DeckProc extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ch = null; this.len = 0; this.pos = 0;
    this.rate = 1; this.target = 1; this.k = 0.0006; this.n = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'buf') { this.ch = m.ch; this.len = m.ch[0].length; this.pos = 0; }
      else if (m.type === 'rate') { this.target = m.rate; this.k = m.k; }
    };
  }
  process(inputs, outputs) {
    const out = outputs[0];
    const L = out[0], R = out[1] || out[0];
    if (!this.ch) return true;
    const a = this.ch[0], b = this.ch[1] || this.ch[0], len = this.len;
    for (let i = 0; i < L.length; i++) {
      this.rate += (this.target - this.rate) * this.k;
      let p = this.pos;
      const i0 = Math.floor(p), f = p - i0;
      const i1 = (i0 + 1) % len;
      const gain = Math.min(1, Math.abs(this.rate) * 3);   // silence when the platter stops
      L[i] = (a[i0] * (1 - f) + a[i1] * f) * gain;
      R[i] = (b[i0] * (1 - f) + b[i1] * f) * gain;
      p += this.rate;
      if (p >= len) p -= len; else if (p < 0) p += len;
      this.pos = p;
    }
    if ((this.n++ & 3) === 0) this.port.postMessage({ type: 'pos', pos: this.pos, rate: this.rate });
    return true;
  }
}
registerProcessor('deck-proc', DeckProc);
`;

// ───────── Deck ─────────
class Deck {
  constructor(id, label) {
    this.id = id; this.label = label;
    this.cx = 0; this.cy = 0; this.R = 100;
    this.fx = 0; this.fy = 0; this.fh = 100;      // pitch fader geometry
    this.node = null; this.analyser = null; this.gain = null;
    this.pos = 0; this.rate = 1; this.sr = 44100; this.len = 1;
    this.tempo = 1; this.bpm = 120; this.title = '';
    this.touch = null; this.fGrab = null;         // pointer ids
    this.lastTheta = null; this.lastT = 0; this.omega = 0;
    this.rings = []; this.spawnAcc = 0;
    this.scarWave = new Float32Array(WAVE_N);
    this.td = new Float32Array(2048);
    this.fd = new Uint8Array(1024);
    this.bass = 0; this.level = 0;
    this.offset = 0;            // seconds from file start to the first beat
    this.est = false;           // BPM is an estimate (loaded file)
    this.nudge = 0;             // track-seconds still to be shifted by a SYNC
    this.flash = 0;
    this.sx = 0; this.sy = 0; this.sw = 132; this.sh = 28;   // SYNC pill
  }
  get angle() { return (this.pos / this.sr) * OMEGA_NOM; }
  get phase() { const x = ((this.pos / this.sr) - this.offset) / (60 / this.bpm); return ((x % 1) + 1) % 1; }
  get held() { return this.touch !== null && Math.abs(this.rate) < 0.25; }
}

// ───────── audio setup ─────────
async function initAudio() {
  actx = new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === 'suspended') await actx.resume();
  // blob: URLs are refused when the page is opened by double-click (file://), so fall back to a data: URL
  try {
    await actx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' })));
  } catch (err) {
    await actx.audioWorklet.addModule('data:application/javascript;base64,' + btoa(WORKLET_SRC));
  }
  master = actx.createGain(); master.gain.value = 0.9; master.connect(actx.destination);
  for (const d of decks) {
    d.node = new AudioWorkletNode(actx, 'deck-proc', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    d.analyser = actx.createAnalyser(); d.analyser.fftSize = 2048; d.analyser.smoothingTimeConstant = 0.5;
    d.gain = actx.createGain();
    d.node.connect(d.analyser); d.analyser.connect(d.gain); d.gain.connect(master);
    d.node.port.onmessage = (e) => { if (e.data.type === 'pos') { d.pos = e.data.pos; d.rate = e.data.rate; } };
  }
  setBuffer(A, makeTrack('A'), 120, 'placeholder loop · 120 BPM', 0, false);
  setBuffer(B, makeTrack('B'), 126, 'placeholder loop · 126 BPM', 0, false);
  audioReady = true;
}

function setBuffer(d, buf, bpm, title, offset = 0, est = false) {
  const ch = [];
  for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) ch.push(buf.getChannelData(c).slice());
  d.node.port.postMessage({ type: 'buf', ch }, ch.map((a) => a.buffer));
  d.sr = buf.sampleRate; d.len = buf.length; d.bpm = bpm; d.title = title; d.pos = 0;
  d.offset = offset; d.est = est; d.nudge = 0; d.rings = [];
  const box = document.getElementById('bpm' + d.label); if (box) box.value = bpm;
}

async function loadFile(d, file) {
  if (!audioReady || !file) return;
  try {
    const buf = await actx.decodeAudioData(await file.arrayBuffer());
    const g = detectBPM(buf, file.name);
    setBuffer(d, buf, g.bpm, file.name.replace(/\.[^.]+$/, ''), g.offset, !g.fromName);
  } catch (err) { console.warn('could not decode', err); }
}

// ── tempo + first-beat guess ──────────────────────────────
// 1) a BPM written in the file name ("house_124bpm.wav") wins — loops usually say so
// 2) otherwise: onset curve of the bass band → autocorrelation (with bar-level support) → BPM
// 3) the first beat = where the bass-band onsets pile up inside one beat period
function onsetCurve(d, sr, hop, lowHz, useLog) {
  const n = Math.min(Math.floor(d.length / hop), Math.floor(40 * sr / hop));
  const a = Math.exp(-2 * Math.PI * lowHz / sr);
  let y1 = 0, y2 = 0;
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < hop; j++) {
      y1 = (1 - a) * d[i * hop + j] + a * y1; y2 = (1 - a) * y1 + a * y2;    // two one-pole low-passes
      s += y2 * y2;
    }
    const e = Math.sqrt(s / hop);
    env[i] = useLog ? Math.log(e + 1e-4) : e;
  }
  const f = new Float32Array(n); let mean = 0;
  for (let i = 1; i < n; i++) { f[i] = Math.max(0, env[i] - env[i - 1]); mean += f[i]; }
  mean /= n;
  const centred = new Float32Array(n);
  for (let i = 0; i < n; i++) centred[i] = f[i] - mean;
  return { f, centred, n };
}

function detectBPM(buf, fileName = '') {
  const d = buf.getChannelData(0), sr = buf.sampleRate, hop = 256;
  let bpm = 0, fromName = false;
  const m = /(\d{2,3}(?:\.\d+)?)\s*-?\s*bpm/i.exec(fileName) || /bpm\s*-?\s*(\d{2,3})/i.exec(fileName);
  if (m && +m[1] >= 60 && +m[1] <= 200) { bpm = +m[1]; fromName = true; }
  if (!bpm) {
    const { centred, n } = onsetCurve(d, sr, hop, 120, true);
    const lMin = Math.floor(60 * sr / (180 * hop)), lMax = Math.ceil(60 * sr / (70 * hop)), top = lMax * 4 + 2;
    const ac = new Float32Array(top + 2);
    for (let L = lMin - 1; L <= top; L++) { let s = 0; for (let i = 0; i + L < n; i++) s += centred[i] * centred[i + L]; ac[L] = s / (n - L); }
    let best = -Infinity, bL = lMin;
    for (let L = lMin; L <= lMax; L++) { const sc = ac[L] + 0.5 * ac[2 * L] + 0.25 * ac[4 * L]; if (sc > best) { best = sc; bL = L; } }
    const y0 = ac[bL - 1], y1 = ac[bL], y2 = ac[bL + 1], den = y0 - 2 * y1 + y2;
    bpm = 60 * sr / (hop * (bL + (den ? 0.5 * (y0 - y2) / den : 0)));
    while (bpm < 80) bpm *= 2; while (bpm > 160) bpm /= 2;
    bpm = Math.round(bpm * 10) / 10;
  }
  // first beat: fold several bass-band onset curves over one beat period and add them up
  const per = 60 * sr / (hop * bpm), B = 64, acc = new Float32Array(B);
  for (const [hz, lg] of [[80, true], [120, true]]) {
    const { f, n } = onsetCurve(d, sr, hop, hz, lg);
    const tmp = new Float32Array(B); let tot = 0;
    for (let i = 1; i < n; i++) { tmp[Math.floor(((i % per) / per) * B) % B] += f[i]; tot += f[i]; }
    for (let b = 0; b < B; b++) acc[b] += tmp[b] / (tot || 1);
  }
  let bi = 0; for (let b = 1; b < B; b++) if (acc[b] > acc[bi]) bi = b;
  const offset = ((bi + 0.5) / B) * per * hop / sr;
  return { bpm, offset, fromName };
}

// placeholder music so the instrument works before you bring your own audio
function makeTrack(kind) {
  const sr = actx.sampleRate;
  const bpm = kind === 'A' ? 120 : 126, beat = 60 / bpm, bars = 4;
  const len = Math.round(beat * 4 * bars * sr);
  const buf = actx.createBuffer(2, len, sr);
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  let seed = kind === 'A' ? 7 : 13;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 * 2 - 1;
  const add = (t0, dur, fn, pan = 0.5) => {
    const i0 = Math.floor(t0 * sr), n = Math.floor(dur * sr);
    for (let i = 0; i < n; i++) {
      const j = (i0 + i) % len, v = fn(i / sr, i / n);
      L[j] += v * (1 - pan); R[j] += v * pan;
    }
  };
  const kick = (t0, g) => add(t0, 0.35, (t) =>
    Math.sin(TAU * (45 * t + 90 * (1 - Math.exp(-28 * t)) / 28)) * Math.exp(-7 * t) * g);
  const hat = (t0, g) => { let prev = 0; add(t0, 0.07, (t) => { const n = rnd(), v = n - prev; prev = n; return v * Math.exp(-70 * t) * g; }, 0.62); };
  const clap = (t0, g) => add(t0, 0.25, (t) => {
    const e = Math.exp(-16 * t) + 0.7 * Math.exp(-16 * Math.max(0, t - 0.012)) * (t > 0.012 ? 1 : 0);
    return rnd() * e * g;
  }, 0.4);
  const bass = (t0, f, g) => add(t0, 0.45, (t) => Math.tanh((Math.sin(TAU * f * t) + 0.4 * Math.sin(TAU * 2 * f * t)) * 1.6) * Math.exp(-5 * t) * g);
  const pluck = (t0, f, g, pan) => add(t0, 0.3, (t) => (Math.sin(TAU * f * t) + 0.3 * Math.sin(TAU * 2 * f * t)) * Math.exp(-14 * t) * g, pan);

  const totalBeats = 4 * bars;
  if (kind === 'A') {
    const line = [55, 55, 65.4, 49];
    for (let b = 0; b < totalBeats; b++) {
      kick(b * beat, 0.9);
      hat((b + 0.5) * beat, 0.22);
      bass((b + 0.5) * beat, line[(b >> 2) % 4], 0.38);
      if (b % 4 === 3) hat((b + 0.75) * beat, 0.14);
    }
  } else {
    const scale = [261.6, 311.1, 392.0, 466.2, 523.3, 622.3];
    for (let s = 0; s < totalBeats * 4; s++) {
      const t = s * beat / 4;
      if (s % 4 === 0) kick(t, 0.7);
      if (s % 8 === 4) clap(t, 0.4);
      if (s % 2 === 1) hat(t, 0.16);
      if (rnd() > -0.15) pluck(t, scale[Math.floor((rnd() * 0.5 + 0.5) * scale.length) % scale.length], 0.2, (s % 3) / 2);
    }
  }
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const k = 0.8 / (peak || 1);
  for (let i = 0; i < len; i++) { L[i] *= k; R[i] *= k; }
  return buf;
}

// ───────── p5 ─────────
function setup() {
  createCanvas(windowWidth, windowHeight);
  textFont('Tahoma');
  A = new Deck(0, 'A'); B = new Deck(1, 'B'); decks = [A, B];
  doLayout();

  const cv = drawingContext.canvas;
  const rel = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    domPtrs.set(e.pointerId, { id: 'p' + e.pointerId, ...rel(e), down: true, t: performance.now(), touch: e.pointerType === 'touch' });
  });
  cv.addEventListener('pointermove', (e) => {
    const p = domPtrs.get(e.pointerId), q = rel(e);
    if (p) { p.x = q.x; p.y = q.y; p.t = performance.now(); }
    else domPtrs.set(e.pointerId, { id: 'p' + e.pointerId, ...q, down: false, t: performance.now(), touch: e.pointerType === 'touch' });
  });
  const up = (e) => { const p = domPtrs.get(e.pointerId); if (!p) return; p.down = false; if (p.touch) domPtrs.delete(e.pointerId); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', (e) => { const p = domPtrs.get(e.pointerId); if (p && !p.down) domPtrs.delete(e.pointerId); });

  // drag & drop your own audio onto a platter
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0]; if (f) loadFile(e.clientX < width / 2 ? A : B, f);
  });
  for (const d of decks) {                           // type a BPM by hand if the guess is off
    document.getElementById('bpm' + d.label).addEventListener('change', (e) => {
      const v = parseFloat(e.target.value);
      if (v >= 60 && v <= 200) { d.bpm = v; d.est = false; d.nudge = 0; } else e.target.value = d.bpm;
    });
  }
  document.getElementById('fileA').addEventListener('change', (e) => loadFile(A, e.target.files[0]));
  document.getElementById('fileB').addEventListener('change', (e) => loadFile(B, e.target.files[0]));

  document.getElementById('btnCam').onclick = () => begin(true);
  document.getElementById('btnMouse').onclick = () => begin(false);
}

async function begin(withCamera) {
  const msg = document.getElementById('msg');
  try {
    await initAudio();
  } catch (err) { msg.textContent = 'Audio could not start: ' + err.message; return; }
  if (withCamera) startHands(msg);
  document.getElementById('start').style.display = 'none';
  document.getElementById('bar').hidden = false;
}

function startHands(msg) {
  if (typeof ml5 === 'undefined') { console.warn('ml5 not loaded: mouse/touch only'); return; }
  video = createCapture(VIDEO, () => { });
  video.size(640, 480); video.hide();
  handPose = ml5.handPose({ maxHands: 2 }, () => { handMode = true; handPose.detectStart(video, gotHands); });
}

// press A or B exactly when you hear a kick on that deck → that moment becomes beat 1
function keyPressed() {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  const k = (key || '').toLowerCase();
  const d = k === 'a' ? A : k === 'b' ? B : null;
  if (!d || !audioReady) return;
  const bl = 60 / d.bpm, x = (d.pos / d.sr) - 0.06;           // ~60 ms for your reaction time
  d.offset = ((x % bl) + bl) % bl; d.est = false; d.flash = 1;
}

function windowResized() { resizeCanvas(windowWidth, windowHeight); doLayout(); }

function doLayout() {
  const W = width, H = height;
  const R = Math.min(W * 0.17, H * 0.34);
  const cy = H * 0.47;
  A.cx = W * 0.27; B.cx = W * 0.73;
  const off = R + Math.min(56, W * 0.04);
  A.fx = A.cx - off; B.fx = B.cx + off;
  for (const d of decks) { d.cy = cy; d.R = R; d.fy = cy - R * 0.9; d.fh = R * 1.8; d.sx = d.cx; d.sy = cy + R + 92; }
  layoutCache = {
    mx: W * 0.5, my: cy, mr: Math.min(W * 0.058, H * 0.16),
    xfx: W * 0.5, xfw: Math.min(W * 0.11, 170),
    cw: Math.min(300, W * 0.24),
  };
  layoutCache.xfy = cy + layoutCache.mr + 58;
}

// ───────── hands → pointers ─────────
function gotHands(results) { handsRaw = results || []; updateHandPtrs(); }

function updateHandPtrs() {
  const vw = video.width || 640, vh = video.height || 480;
  const list = handsRaw.map((h) => {
    const k = h.keypoints; if (!k || k.length < 21) return null;
    const t = k[4], i = k[8], w = k[0], m = k[9];
    const size = Math.hypot(w.x - m.x, w.y - m.y) || 1;
    return {
      ratio: Math.hypot(t.x - i.x, t.y - i.y) / size,
      x: (1 - (t.x + i.x) / 2 / vw) * width,      // mirrored, like a mirror
      y: ((t.y + i.y) / 2 / vh) * height,
      hx: (w.x + m.x) / 2,
    };
  }).filter(Boolean).sort((a, b) => b.hx - a.hx);   // sort in mirrored order (left → right)
  const now = performance.now();
  const out = [];
  list.forEach((h, n) => {
    if (n > 1) return;
    const prev = handPtrs.find((p) => p.id === 'h' + n);
    const s = prev ? 0.55 : 1;
    let down = pinchState[n];
    if (!down && h.ratio < 0.38) down = true; else if (down && h.ratio > 0.6) down = false;
    pinchState[n] = down;
    out.push({ id: 'h' + n, x: prev ? prev.x + (h.x - prev.x) * s : h.x, y: prev ? prev.y + (h.y - prev.y) * s : h.y, down, t: now, hand: true });
  });
  for (let n = list.length; n < 2; n++) pinchState[n] = false;
  handPtrs = out;
}

function allPointers() { return [...domPtrs.values(), ...handPtrs]; }

// ───────── interaction ─────────
function interact() {
  const P = allPointers();
  const byId = new Map(P.map((p) => [p.id, p]));
  const L = layoutCache;
  const owned = (id) => decks.some((d) => d.touch === id || d.fGrab === id) || xfGrab === id || pillHeld.has(id);

  // release what is no longer held
  for (const d of decks) {
    if (d.touch && !(byId.get(d.touch) || {}).down) { d.touch = null; d.lastTheta = null; }
    if (d.fGrab && !(byId.get(d.fGrab) || {}).down) d.fGrab = null;
  }
  if (xfGrab && !(byId.get(xfGrab) || {}).down) xfGrab = null;

  for (const id of [...pillHeld]) if (!(byId.get(id) || {}).down) pillHeld.delete(id);

  // new grabs
  for (const p of P) {
    if (!p.down || owned(p.id)) continue;
    let taken = false;
    for (const d of decks) {                         // SYNC pill: one press = one alignment
      if (Math.abs(p.x - d.sx) < d.sw / 2 && Math.abs(p.y - d.sy) < d.sh / 2 + 8) { pillHeld.add(p.id); syncDeck(d, decks[1 - d.id]); taken = true; break; }
    }
    if (taken) continue;
    for (const d of decks) {
      if (Math.abs(p.x - d.fx) < 34 && p.y > d.fy - 30 && p.y < d.fy + d.fh + 30 && d.fGrab === null) { d.fGrab = p.id; taken = true; break; }
    }
    if (taken) continue;
    if (Math.abs(p.x - L.xfx) < L.xfw / 2 + 30 && Math.abs(p.y - L.xfy) < 34 && xfGrab === null) { xfGrab = p.id; continue; }
    for (const d of decks) {
      if (Math.hypot(p.x - d.cx, p.y - d.cy) < d.R * 1.15 && d.touch === null) { d.touch = p.id; d.lastTheta = null; d.omega = 0; break; }
    }
  }

  const now = performance.now();
  for (const d of decks) {
    // platter: angular velocity of the pinch point around the centre = scratch speed
    if (d.touch) {
      const p = byId.get(d.touch);
      const r = Math.hypot(p.x - d.cx, p.y - d.cy);
      if (p.t !== d.lastT) {
        const th = Math.atan2(p.y - d.cy, p.x - d.cx);
        if (d.lastTheta !== null && r > d.R * 0.18) {
          let dth = th - d.lastTheta; while (dth > Math.PI) dth -= TAU; while (dth < -Math.PI) dth += TAU;
          const dt = Math.max(0.008, (p.t - d.lastT) / 1000);
          d.omega += (dth / dt - d.omega) * 0.5;
        } else d.omega *= 0.6;
        d.lastTheta = th; d.lastT = p.t;
      } else if (now - p.t > 80) d.omega *= 0.85;
    }
    // pitch fader: up = faster, ±12 %
    if (d.fGrab) {
      const p = byId.get(d.fGrab);
      const u = constrain((p.y - d.fy) / d.fh, 0, 1);
      d.tempo = 1 + (0.5 - u) * 0.24;
    }
  }
  if (xfGrab) { const p = byId.get(xfGrab); xfade = constrain((p.x - (L.xfx - L.xfw / 2)) / L.xfw, 0, 1); }
}

// SYNC: make deck f follow deck l — same BPM (pitch fader), then slide f so the beats land together
function syncDeck(f, l) {
  if (!audioReady) return;
  const target = l.bpm * l.tempo;
  let tempo = 1, bestGap = Infinity;
  for (const m of [1, 0.5, 2]) {                  // also accept half / double time
    const t = (target * m) / f.bpm;
    if (Math.abs(t - 1) < bestGap) { bestGap = Math.abs(t - 1); tempo = t; }
  }
  f.tempo = constrain(tempo, 0.8, 1.2);
  const dp = ((l.phase - f.phase + 1.5) % 1) - 0.5;   // beat gap, −0.5 … +0.5
  f.nudge = dp * (60 / f.bpm);                        // in seconds of the follower's own track
  f.flash = 1;
}

function pushAudioParams(dt) {
  if (!audioReady) return;
  const t = actx.currentTime;
  decks[0].gain.gain.setTargetAtTime(Math.min(1, 2 * (1 - xfade)), t, 0.02);
  decks[1].gain.gain.setTargetAtTime(Math.min(1, 2 * xfade), t, 0.02);
  for (const d of decks) {
    const touching = d.touch !== null;
    let extra = 0;                                   // gentle speed-up / slow-down while a SYNC slides the beat into place
    if (!touching && d.nudge !== 0 && dt > 0) {
      const step = constrain(d.nudge, -0.18 * dt, 0.18 * dt);
      d.nudge -= step; extra = step / dt;
      if (Math.abs(d.nudge) < 1e-4) d.nudge = 0;
    }
    const target = touching ? constrain(d.omega / OMEGA_NOM, -6, 6) : d.tempo + extra;
    d.node.port.postMessage({ type: 'rate', rate: target, k: touching ? 0.004 : 0.0006 });
  }
}

// ───────── visuals ─────────
function analyse(d, dt) {
  d.analyser.getFloatTimeDomainData(d.td);
  d.analyser.getByteFrequencyData(d.fd);
  let s = 0; for (let i = 0; i < 2048; i += 4) s += d.td[i] * d.td[i];
  d.level = Math.sqrt(s / 512);
  let b = 0; for (let i = 1; i < 9; i++) b += d.fd[i];
  d.bass = constrain(b / 8 / 255, 0, 1);
}

function snapshotWave(d) {
  const w = new Float32Array(WAVE_N), bin = 2048 / WAVE_N;
  for (let j = 0; j < WAVE_N; j++) {
    let best = 0;
    for (let k = 0; k < bin; k++) { const v = d.td[Math.floor(j * bin + k)]; if (Math.abs(v) > Math.abs(best)) best = v; }
    w[j] = best;
  }
  return w;
}

function updateRings(d, dt) {
  const rate = d.rate;
  // forward: new rings are born at the centre and drift outward; backward: they are pulled back in and erased
  for (const r of d.rings) r.p += rate * dt * 0.35;
  d.rings = d.rings.filter((r) => r.p >= 0 && r.p <= 1);
  if (rate > 0.05 && d.level > 0.01) {
    d.spawnAcc += rate * dt * 6;
    while (d.spawnAcc >= 1) {
      d.spawnAcc -= 1;
      d.rings.push({ p: 0, w: snapshotWave(d), e: d.bass });
    }
  }
  if (Math.abs(rate) > 0.25 && d.level > 0.03) d.scarWave = snapshotWave(d);   // remember the last live shape
}

function ringPath(d, wave, rad, amp, ang) {
  beginShape();
  for (let i = 0; i <= RING_N; i++) {
    const k = i < RING_N / 2 ? i : RING_N - i;                 // mirror → no seam
    const w = wave[Math.min(WAVE_N - 1, Math.floor(k / (RING_N / 2) * (WAVE_N - 1)))];
    const a = (i / RING_N) * TAU + ang, r = rad + w * amp;
    vertex(d.cx + Math.cos(a) * r, d.cy + Math.sin(a) * r);
  }
  endShape(CLOSE);
}

function drawDeck(d) {
  const { cx, cy, R } = d, ang = d.angle;
  noStroke(); fill(10, 10, 14); circle(cx, cy, R * 2.04);
  noFill(); stroke(255, 255, 255, 14); strokeWeight(1);
  for (let k = 0.3; k < 1; k += 0.05) circle(cx, cy, R * 2 * k);

  // rings (the groove drawing)
  const scratch = Math.abs(d.rate) > 1.6;
  for (const r of d.rings) {
    const rad = R * (0.22 + 0.74 * r.p);
    const a = 255 * Math.pow(1 - r.p, 1.1) * 0.9;
    const c = lerpColor(color(255), color(...PINK), constrain(r.e * 1.6, 0, 1));
    c.setAlpha(a); stroke(c); strokeWeight(0.8 + r.e * 1.8);
    const jitter = scratch ? random(-1, 1) * R * 0.012 * Math.abs(d.rate) : 0;
    ringPath(d, r.w, rad + jitter, R * 0.2 * (1 - r.p * 0.4), ang);
  }

  // the "scar": while the platter is held, the last live waveform stays on the surface
  if (d.held) {
    noFill();
    stroke(...PINK, 70); strokeWeight(7); ringPath(d, d.scarWave, R * 0.58, R * 0.22, ang);
    stroke(255); strokeWeight(2); ringPath(d, d.scarWave, R * 0.58, R * 0.22, ang);
    stroke(255, 255, 255, 90); strokeWeight(1); ringPath(d, d.scarWave, R * 0.62, R * 0.22, ang);
  }

  // marker + label
  stroke(...PINK); strokeWeight(2);
  line(cx + Math.cos(ang) * R * 0.2, cy + Math.sin(ang) * R * 0.2, cx + Math.cos(ang) * R * 0.98, cy + Math.sin(ang) * R * 0.98);
  noStroke(); fill(...PINK); circle(cx, cy, R * 0.3);
  fill(0); textAlign(CENTER, CENTER); textStyle(NORMAL); textSize(R * 0.15); text(d.label, cx, cy + 1);
  noFill(); stroke(d.touch ? color(...PINK) : color(255, 255, 255, 60)); strokeWeight(d.touch ? 3 : 1);
  circle(cx, cy, R * 2.04);

  // pitch fader: hairline, three ticks, one flat marker
  const pitch = (d.tempo - 1) * 100;
  stroke(...HAIR); strokeWeight(1); line(d.fx, d.fy, d.fx, d.fy + d.fh);
  for (const u of [0, 0.5, 1]) line(d.fx - 5, d.fy + d.fh * u, d.fx + 5, d.fy + d.fh * u);
  const ky = d.fy + d.fh * (0.5 - constrain(d.tempo - 1, -0.12, 0.12) / 0.24);
  stroke(d.fGrab ? color(...INK) : color(...PINK)); strokeWeight(3); line(d.fx - 10, ky, d.fx + 10, ky);
  noStroke(); fill(138); textSize(10); textStyle(NORMAL); textAlign(CENTER, TOP);
  text((pitch >= 0 ? '+' : '') + pitch.toFixed(1) + '%', d.fx, d.fy + d.fh + 12);

  // readout
  const eff = d.bpm * d.rate;
  textAlign(CENTER, TOP); textSize(12); fill(...INK);
  text(`${d.label}   ${d.est ? '~' : ''}${eff.toFixed(1)} BPM`, cx, cy + R + 20);
  fill(138); textSize(10);
  text(d.title, cx, cy + R + 38);
  if (d.touch) { fill(...PINK); textSize(10); text(d.held ? 'hold' : 'scratch ' + d.rate.toFixed(2) + '×', cx, cy + R + 56); }

  // sync: a plain rectangular text button (inverts when pressed)
  d.flash = Math.max(0, d.flash - deltaTime / 600);
  const aligning = d.nudge !== 0, on = d.flash > 0.3;
  rectMode(CENTER);
  noFill(); stroke(...HAIR); strokeWeight(1);
  if (on) { fill(...INK); noStroke(); }
  rect(d.sx, d.sy, d.sw, d.sh);
  noStroke(); fill(on ? 0 : (aligning ? color(...PINK) : color(...INK)));
  textAlign(CENTER, CENTER); textStyle(NORMAL); textSize(11);
  text(aligning ? 'Aligning…' : 'Sync to ' + decks[1 - d.id].label, d.sx, d.sy + 1);
  rectMode(CORNER);
}

// two fans of spokes, one per deck. When the beats line up they fuse into one clean pattern.
function drawMoire() {
  const { mx, my, mr } = layoutCache;
  const N = 24, step = TAU / N;
  const pa = A.phase, pb = B.phase;
  const live = A.rate > 0.5 && B.rate > 0.5;
  let dp = ((pa - pb + 1.5) % 1) - 0.5;
  const effA = A.bpm * A.rate, effB = B.bpm * B.rate;
  const locked = live && Math.abs(effA - effB) < 0.6 && Math.abs(dp) < 0.05;
  noFill(); strokeWeight(1.6);
  for (const [d, col, ph] of [[A, color(...PINK, 200), pa], [B, color(255, 255, 255, 200), pb]]) {
    stroke(col);
    // B's fan is drawn at A's angle minus the (exaggerated) phase gap: gap 0 = the spokes fuse
    const base = d === A ? pa * step : (pa - 1.5 * dp) * step;
    for (let i = 0; i < N; i++) {
      const a = base + i * step;
      line(mx + Math.cos(a) * mr * 0.12, my + Math.sin(a) * mr * 0.12, mx + Math.cos(a) * mr, my + Math.sin(a) * mr);
    }
  }
  noFill(); stroke(locked ? color(...PINK) : color(255, 255, 255, 40)); strokeWeight(locked ? 3 : 1);
  circle(mx, my, mr * 2.1);
  noStroke(); textAlign(CENTER, TOP); textSize(10); textStyle(NORMAL);
  fill(locked ? color(...PINK) : color(138));
  text(locked ? 'locked' : 'Δ ' + (effA - effB).toFixed(1) + ' BPM', mx, my + mr + 12);
}

function drawCrossfader() {
  const { xfx, xfy, xfw } = layoutCache;
  stroke(...HAIR); strokeWeight(1); line(xfx - xfw / 2, xfy, xfx + xfw / 2, xfy);
  for (const u of [0, 0.5, 1]) line(xfx - xfw / 2 + xfw * u, xfy - 5, xfx - xfw / 2 + xfw * u, xfy + 5);
  stroke(xfGrab ? color(...INK) : color(...PINK)); strokeWeight(3);
  const kx = xfx - xfw / 2 + xfw * xfade; line(kx, xfy - 10, kx, xfy + 10);
  noStroke(); fill(138); textSize(10); textAlign(CENTER, CENTER); textStyle(NORMAL);
  text('A', xfx - xfw / 2 - 12, xfy); text('B', xfx + xfw / 2 + 12, xfy);
}

function drawCamera() {
  if (!(handMode && video)) return;
  const cw = layoutCache.cw, ch = cw * 0.75, x0 = width / 2 - cw / 2, y0 = height - ch - 16;
  const vw = video.width || 640, vh = video.height || 480;
  push();
  translate(x0 + cw, y0); scale(-1, 1);                          // mirrored, like a mirror
  drawingContext.filter = 'brightness(1.5) contrast(1.05)';
  image(video, 0, 0, cw, ch);
  drawingContext.filter = 'none';
  pop();
  noFill(); stroke(...HAIR); strokeWeight(1); rect(x0, y0, cw, ch);
  noStroke();
  for (const h of handsRaw) {                                    // the 21 hand points, so you can see what the camera sees
    if (!h.keypoints) continue;
    for (let i = 0; i < h.keypoints.length; i++) {
      const k = h.keypoints[i], pinchTip = i === 4 || i === 8;
      fill(pinchTip ? color(...INK) : color(...PINK)); circle(x0 + (1 - k.x / vw) * cw, y0 + (k.y / vh) * ch, pinchTip ? 7 : 4);
    }
  }
}

function drawPointers() {
  for (const p of allPointers()) {
    noFill(); stroke(...PINK, p.down ? 255 : 110); strokeWeight(1.5); circle(p.x, p.y, p.down ? 20 : 28);
    if (p.down) { noStroke(); fill(...PINK); circle(p.x, p.y, 10); }
  }
}

function draw() {
  background(0);
  const dt = Math.min(0.05, deltaTime / 1000);
  if (!audioReady) return;
  interact();
  pushAudioParams(dt);
  for (const d of decks) { analyse(d, dt); updateRings(d, dt); }

  drawCamera();
  drawDeck(A); drawDeck(B); drawMoire(); drawCrossfader(); drawPointers();

  noStroke(); fill(110); textSize(10); textAlign(LEFT, BOTTOM); textStyle(NORMAL);
  text(handMode ? 'pinch to touch · circle to scratch · A / B on a kick marks the beat'
    : 'press to touch · circle to scratch · A / B on a kick marks the beat', 20, height - 18);
}
