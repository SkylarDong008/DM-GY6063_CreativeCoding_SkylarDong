// LAUNCH / 64 — V2: the launchpad drives a simulated throat.
// Mouth mode: the 8×8 grid is a map of the mouth (left = tongue forward, right = back,
// top = closed, bottom = open); the note keys pick the pitch.
// Beatbox mode: the BEAT track — every row is a mouth drum (B, PSH, TS, …).
// Ad-lib mode: the VOCAL track — every row is a word, layered on the beat.
// Both tracks are 16 sixteenth-note steps, shown 8 at a time (two pages).
// The sound is made in throat-worklet.js; this file is the controller and the drawing.

const $ = (id) => document.getElementById(id);

const N = 44;                       // must match throat-worklet.js
const LIVE = 0;                     // worklet voice reserved for held notes
const VOCAL_TRACK = 1;              // the vocal track's words (never shared with the beat)
const VOCAL_LIVE = 2;               // words shouted live or previewed
const STEPS = 16;                   // sixteenth notes in one loop (one bar)

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11, 12],
  minor: [0, 2, 3, 5, 7, 8, 10, 12],
  pentatonic: [0, 3, 5, 7, 10, 12, 15, 17],
};
const PITCH_KEYS = 'asdfghjk';

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
const midiToName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);

// ---------- The mouth map ----------

// Four corners of the vowel space; everything in between is blended.
// pos = where the tongue is highest (section index), dia = gap under it, lip = lip opening (cm).
const CORNERS = {
  frontClose: { pos: 31, dia: 0.42, lip: 1.3 },  // i
  backClose: { pos: 22.5, dia: 0.5, lip: 0.45 }, // u
  frontOpen: { pos: 17, dia: 1.05, lip: 1.7 },   // æ
  backOpen: { pos: 12, dia: 0.3, lip: 1.6 },     // ɑ
};
// Tuned offline against the tube's resonances: i ≈ 370/2410 Hz, u ≈ 360/920, æ ≈ 710/1620, ɑ ≈ 770/1120 (F1/F2).

// IPA vowels at their place on the chart (x: 0 front → 1 back, y: 0 close → 1 open).
const IPA = [
  ['i', 0, 0], ['ɪ', 0.2, 0.2], ['e', 0.05, 0.38], ['ɛ', 0.1, 0.66], ['æ', 0.1, 0.88],
  ['a', 0.45, 1], ['ɑ', 1, 1], ['ɔ', 1, 0.66], ['o', 1, 0.38], ['ʊ', 0.8, 0.2],
  ['u', 1, 0], ['ə', 0.5, 0.5], ['ʌ', 0.75, 0.75],
];
const VOWEL_KEYS = { 1: 'a', 2: 'e', 3: 'i', 4: 'o', 5: 'u' };

const lerp = (a, b, t) => a + (b - a) * t;

function mouthAt(x, y) {
  const top = (k) => lerp(CORNERS.frontClose[k], CORNERS.backClose[k], x);
  const bottom = (k) => lerp(CORNERS.frontOpen[k], CORNERS.backOpen[k], x);
  const v = {};
  for (const k of ['pos', 'dia', 'lip']) v[k] = lerp(top(k), bottom(k), y);
  let best = IPA[0], bestD = Infinity;
  for (const p of IPA) {
    const d = (p[1] - x) ** 2 + (p[2] - y) ** 2;
    if (d < bestD) { bestD = d; best = p; }
  }
  v.name = best[0];
  return v;
}

const padXY = (index) => [(index % 8) / 7, Math.floor(index / 8) / 7];
const mouthOfPad = (index) => mouthAt(...padXY(index));
const mouthOfVowel = (name) => { const p = IPA.find((v) => v[0] === name); return mouthAt(p[1], p[2]); };

// Each IPA vowel labels the pad closest to it.
const PAD_VOWEL = new Map();
for (const [name, x, y] of IPA) PAD_VOWEL.set(Math.round(y * 7) * 8 + Math.round(x * 7), name);

// ---------- Beat sounds ----------

const TRACKS = ['B', 'PSH', 'TS', 'TSS', 'K', 'DUM', 'OO', 'PF'];
const TRACK_NAMES = ['Kick', 'Snare', 'Hat', 'Open hat', 'Click', 'Tom', 'Bass', 'Rim'];
const SOFT = 0.45; // loudness of a soft (ghost) hit

// A cell is 0 (off), 1 (on) or 2 (soft on the beat track, stutter on the vocal track).
// Patterns are written as strings: x = on, o = soft, . = off.
const row16 = (s) => [...s].map((ch) => (ch === 'x' ? 1 : ch === 'o' ? 2 : 0));

// Four grooves. Beats only — the vocal track is always yours to write on top.
// bass: the 808/"OO" note on each step · drive: bass distortion · slide: semitones the bass falls
// fill: what steps 13–16 become on every 4th bar (rows in TRACKS order)
const DEMOS = [
  {
    name: 'Boots & Cats', bpm: 100, swing: 12, drive: 1, slide: 0,
    // the first beat every beatboxer learns: "boots and cats and boots and cats"
    beat: [
      'x.......x.......', // B    on 1 and 3
      '....x.......x...', // PSH  on 2 and 4
      '..x...x...x...x.', // TS   on every "and"
      '................', // TSS
      '................', // K
      '................', // DUM
      'x.........x.....', // OO   a light bass
      '.......o........', // PF   one ghost rim
    ],
    bass: [36, 36, 36, 36, 36, 36, 36, 36, 36, 36, 39, 39, 36, 36, 34, 34],
    fill: ['....', 'x.ox', '..x.', '....', '....', '.x.x', '....', '....'],
  },
  {
    name: 'Boom Bap', bpm: 90, swing: 55, drive: 1.3, slide: 0,
    // 90s New York hip-hop: lazy swing, ghost snares, the bass walks with the kick
    beat: [
      'x......x..x.....', // B    1, the "a" of 2, the "and" of 3
      '....x....o..x..o', // PSH  2 and 4, with ghosts
      'x.o.x.o.x.o.x...', // TS   eighths, loud on the beat
      '..............x.', // TSS  opens into the next bar
      '................', // K
      '................', // DUM
      'x......x..x.....', // OO   under the kick
      '................', // PF
    ],
    bass: [36, 36, 36, 36, 36, 36, 36, 39, 39, 39, 41, 41, 41, 41, 43, 43],
    fill: ['x..x', '.xox', '....', '..x.', '....', '....', 'x...', '....'],
  },
  {
    name: 'Trap', bpm: 140, swing: 0, drive: 2.5, slide: -5,
    // half-time: one clap on beat 3, rolling hats, a sliding 808 under the kick
    beat: [
      'x......x..x.....', // B
      '................', // PSH
      'x.x.x.x.x.x.xxxx', // TS   with a roll into the next bar
      '................', // TSS
      '........x.......', // K    the clap on 3
      '................', // DUM
      'x......x..x.....', // OO   808
      '...o.........o..', // PF
    ],
    bass: [36, 36, 36, 36, 36, 36, 36, 39, 39, 39, 34, 34, 34, 34, 34, 34],
    fill: ['..x.', '....', 'xxxx', '....', 'x.x.', '...x', '..x.', '....'],
  },
  {
    name: 'Hyperpop', bpm: 160, swing: 0, drive: 6, slide: -7,
    // fast, maximal, a blown-out 808 that dives, plastic clicks — and every 4th bar drops out
    beat: [
      'x..x..x...x..x..', // B
      '....x.......x...', // PSH
      'xoxoxoxoxoxoxxxx', // TS
      '................', // TSS
      '..x.......x....x', // K    plastic clicks
      '......o.......o.', // DUM
      'x..x..x...x..x..', // OO   distorted 808 melody
      '.x...x...x...x..', // PF
    ],
    bass: [36, 36, 36, 39, 39, 39, 43, 43, 43, 43, 41, 41, 41, 46, 46, 46],
    fill: ['....', '....', '....', '....', '....', '....', '....', '....'], // the drop: silence
  },
].map((d) => ({ ...d, beat: d.beat.map(row16), fill: d.fill.map((s) => [...s].map((ch) => (ch === 'x' ? 1 : ch === 'o' ? 2 : 0))) }));

const RANDOM_DENSITY = [0.25, 0.15, 0.5, 0.06, 0.08, 0.06, 0.2, 0.1];

// Scale the loudness of a gesture (soft / ghost hits).
function scaleFrames(frames, vel) {
  if (vel === 1) return frames;
  return frames.map((f) => {
    const set = { ...f.set };
    if ('voice' in set) set.voice *= vel;
    if ('noise' in set) set.noise *= vel;
    return { ...f, set };
  });
}

// A gesture is a list of keyframes for one worklet voice: { t: seconds after start, set: {...}, snap }.
function gesture(row, step, stepSec) {
  const reset = { cDia: 3, lip: 1.2, pos: 24, dia: 1.0, voice: 0, noise: 0, breath: 0.02, tube: 2, drive: 1 };
  switch (row) {
    case 0: // B — lips closed, voicing builds, lips burst open
      return [
        { t: 0, snap: true, set: { ...reset, lip: 0, pos: 21, dia: 0.9, f0: 64, noisePos: 42 } },
        { t: 0.001, set: { voice: 1 } },
        { t: 0.018, set: { lip: 0.9, noise: 0.5, f0: 44 } },
        { t: 0.035, set: { noise: 0 } },
        { t: 0.11, set: { voice: 0 } },
      ];
    case 1: // PSH — lip burst into a "sh" behind the teeth
      return [
        { t: 0, snap: true, set: { ...reset, lip: 0, noisePos: 42 } },
        { t: 0.006, set: { lip: 0.7, noise: 0.6 } },
        { t: 0.02, snap: true, set: { noisePos: 33, cPos: 33, cDia: 0.22 } },
        { t: 0.021, set: { noise: 0.5, lip: 0.8 } },
        { t: 0.16, set: { noise: 0 } },
        { t: 0.2, set: { cDia: 3 } },
      ];
    case 2: // TS
    case 3: { // TSS (open hat)
      const len = row === 2 ? 0.04 : 0.24;
      return [
        { t: 0, snap: true, set: { ...reset, pos: 30, dia: 0.8, cPos: 38.5, cDia: 0, noisePos: 39 } },
        { t: 0.005, set: { cDia: 0.12, noise: 0.35 } },
        { t: len, set: { noise: 0 } },
        { t: len + 0.02, set: { cDia: 3 } },
      ];
    }
    case 4: // K — back of the tongue releases
      return [
        { t: 0, snap: true, set: { ...reset, cPos: 21, cDia: 0, noisePos: 22 } },
        { t: 0.01, set: { cDia: 0.35, noise: 0.6 } },
        { t: 0.06, set: { noise: 0, cDia: 3 } },
      ];
    case 5: // DUM — tongue tip release, voiced vowel, closes on "m"
      return [
        { t: 0, snap: true, set: { ...reset, pos: 17, cPos: 37, cDia: 0, f0: 150, breath: 0.02 } },
        { t: 0.001, set: { voice: 0.9 } },
        { t: 0.015, set: { cDia: 3, f0: 95 } },
        { t: 0.12, set: { lip: 0.15 } },
        { t: 0.16, set: { voice: 0 } },
      ];
    case 6: { // OO — sung bass; with drive and slide it becomes a distorted, diving 808
      const m = mouthOfVowel('u');
      const f0 = midiToFreq(groove.bass[step]);
      const len = stepSec * 2.2;
      const frames = [
        { t: 0, snap: true, set: { ...reset, pos: m.pos, dia: m.dia, lip: m.lip, f0, drive: groove.drive } },
        { t: 0.001, set: { voice: 1 } },
      ];
      if (groove.slide) frames.push({ t: len * 0.45, set: { f0: f0 * Math.pow(2, groove.slide / 12) } });
      frames.push({ t: len, set: { voice: 0 } });
      return frames;
    }
    case 7: // PF — air hisses through nearly closed lips, a dry rim shot
      return [
        { t: 0, snap: true, set: { ...reset, lip: 0, noisePos: 42.5 } },
        { t: 0.004, set: { lip: 0.12, noise: 0.6 } },
        { t: 0.07, set: { noise: 0, lip: 1.2 } },
      ];
  }
  return [];
}

// ---------- Words ----------

// Sounds the tube can make. Vowels come from the mouth map; consonants are closures and hisses.
const PHONES = {
  j: { glide: { pos: 31, dia: 0.28, lip: 1.3 } },    // the "y" in yeah
  w: { glide: { pos: 22.5, dia: 0.4, lip: 0.22 } },  // the "w" in woo
  h: { breathy: true },                              // air through an open vowel shape
  k: { stop: 21 }, g: { stop: 21, voiced: true },    // back of the tongue
  t: { stop: 37.5 }, d: { stop: 37.5, voiced: true },// tongue tip
  p: { lips: true }, b: { lips: true, voiced: true },
  s: { fric: 38.5, gap: 0.12, gain: 0.35, lip: 1.2 },
  sh: { fric: 33, gap: 0.22, gain: 0.45, lip: 0.8 },
};
const isVowel = (name) => IPA.some((v) => v[0] === name);

// Each word: [sound, milliseconds, pitch in semitones from the note]. The pitch line is what makes
// it sound said rather than sung: "yeah" falls, "ayy" rises, "okay" lifts on the second syllable.
const WORDS = {
  yeah: [['j', 60, 1], ['ɛ', 90, 1], ['æ', 110, 0], ['ə', 160, -4]],
  uh: [['ʌ', 170, 0], ['ə', 110, -3]],
  ayy: [['ɛ', 110, 0], ['e', 100, 2], ['i', 170, 4]],
  okay: [['o', 110, 0], ['ʊ', 40, 0], ['k', 55], ['ɛ', 90, 3], ['e', 80, 3], ['i', 120, 1]],
  yo: [['j', 55, 0], ['o', 150, 0], ['ʊ', 110, -2], ['u', 50, -3]],
  hey: [['h', 70, 0], ['ɛ', 110, 0], ['e', 80, 0], ['i', 140, -1]],
  woo: [['w', 90, -3], ['u', 120, 0], ['u', 200, 3]],
  sheesh: [['sh', 130], ['i', 220, 0], ['sh', 170]],
  what: [['w', 70, 0], ['ʌ', 150, 0], ['t', 50], ['s', 15]],
  pow: [['p', 40], ['a', 120, 0], ['ʊ', 140, -2]],
  bow: [['b', 40, 0], ['a', 120, 0], ['ʊ', 140, -3]],
  go: [['g', 45, 0], ['o', 140, 0], ['ʊ', 160, 1]],
};
const AD_LIBS = ['yeah', 'uh', 'ayy', 'okay', 'yo', 'hey', 'woo', 'sheesh'];

// Hard auto-tune: round a pitch to the nearest note of the chosen scale (root C).
function snapToScale(midi) {
  const pcs = new Set(SCALES[$('scale').value].map((s) => s % 12));
  const m = Math.round(midi);
  for (let d = 0; d < 7; d++) {
    if (pcs.has((((m + d) % 12) + 12) % 12)) return m + d;
    if (pcs.has((((m - d) % 12) + 12) % 12)) return m - d;
  }
  return m;
}

// Turn a word into keyframes for one worklet voice.
// opts.hyper: an octave up, through a smaller mouth (tube 3), pitch snapped hard to the scale.
// opts.cut: stop after this many seconds (used for stutters).
function wordGesture(word, midi, opts = {}) {
  const segs = WORDS[word];
  const hyper = Boolean(opts.hyper);
  const base = midi + (hyper ? 12 : 0);
  const pitchOf = (semis) => midiToFreq(hyper ? snapToScale(base + semis) : base + semis);
  const shapeAfter = (i) => {
    for (let j = i; j < segs.length; j++) {
      if (isVowel(segs[j][0])) return mouthOfVowel(segs[j][0]);
      if (PHONES[segs[j][0]].glide) return PHONES[segs[j][0]].glide;
    }
    return mouthOfVowel('ə');
  };

  const first = shapeAfter(0);
  let frames = [{ t: 0, snap: true, set: { pos: first.pos, dia: first.dia, lip: first.lip, cDia: 3, voice: 0, noise: 0, breath: hyper ? 0.02 : 0.04, f0: pitchOf(segs[0][2] || 0), tube: hyper ? 3 : 2, drive: 1 } }];
  let t = 0.001;
  let semis = segs[0][2] || 0;

  // Normal words glide between pitches; hyper words jump (snap) like hard auto-tune.
  const push = (time, set, f0) => {
    if (hyper) {
      frames.push({ t: time, set });
      frames.push({ t: time, snap: true, set: { f0 } });
    } else {
      frames.push({ t: time, set: { ...set, f0 } });
    }
  };

  segs.forEach(([name, ms, st], i) => {
    if (st !== undefined) semis = st;
    const f0 = pitchOf(semis);
    const len = ms / 1000;
    const ph = PHONES[name];

    if (isVowel(name) || ph.glide) {
      const m = isVowel(name) ? mouthOfVowel(name) : ph.glide;
      push(t, { pos: m.pos, dia: m.dia, lip: m.lip, cDia: 3, voice: ph ? 0.75 : 0.9 }, f0);
      if (i > 0 && !segs[i - 1][0].match(/^[ptkbdg]$/)) frames.push({ t, set: { noise: 0 } });
    } else if (ph.breathy) {
      const m = shapeAfter(i + 1);
      push(t, { pos: m.pos, dia: m.dia, lip: m.lip, cDia: 3, voice: 0, noise: 0.5, noisePos: 3 }, f0);
    } else if (ph.stop || ph.lips) {
      const next = shapeAfter(i + 1);
      const close = ph.lips ? { lip: 0, cDia: 3 } : { cPos: ph.stop, cDia: 0 };
      push(t, { ...close, pos: next.pos, dia: next.dia, voice: ph.voiced ? 0.45 : 0, noise: 0 }, f0);
      // the release: a short burst of air where the closure was
      const where = ph.lips ? 42 : ph.stop + 1;
      frames.push({ t: t + len, snap: true, set: { noisePos: where } });
      frames.push({ t: t + len, set: { noise: 0.55, ...(ph.lips ? { lip: next.lip } : { cDia: 3 }) } });
      frames.push({ t: t + len + 0.018, set: { noise: 0 } });
    } else if (ph.fric) {
      frames.push({ t, snap: true, set: { cPos: ph.fric, noisePos: ph.fric + 0.5 } });
      frames.push({ t, set: { cDia: ph.gap, lip: ph.lip, voice: 0, noise: ph.gain } });
    }
    t += len;
  });

  if (opts.cut) {
    frames = frames.filter((f) => f.t < opts.cut);
    t = opts.cut;
  }
  frames.push({ t, set: { voice: 0, noise: 0 } });
  frames.push({ t: t + 0.03, set: { cDia: 3 } });
  return frames;
}

// "y-y-y-yeah": three clipped starts a 32nd note apart, then the whole word.
function stutterGesture(word, midi, opts, stepSec) {
  const rep = stepSec / 2;
  const piece = wordGesture(word, midi, { ...opts, cut: rep * 0.7 });
  const frames = [];
  for (let i = 0; i < 3; i++) frames.push(...piece.map((f) => ({ ...f, t: f.t + i * rep })));
  frames.push(...wordGesture(word, midi, opts).map((f) => ({ ...f, t: f.t + 3 * rep })));
  return frames;
}

// ---------- State ----------

const BEAT_KEY = 'launch64-v2-beat16';
const VOCAL_KEY = 'launch64-v2-vocal16';
const GROOVE_KEY = 'launch64-v2-groove';

let mode = 'mouth';
let audioReady = false;
let audioStarting = null;
let isPlaying = false;
let currentStep = -1;
let bar = -1;                    // bars played since Start (fills land on every 4th)
let page = 0;                    // which 8 steps the grid shows: 0 = 1–8, 1 = 9–16
let follow = true;               // page follows the playhead
let throatNode = null;
let master = null;

let beatOn = true;
let vocalOn = true;
let hyperOn = false;
let glitchOn = false;

let noteIndex = 0;               // which pitch key is selected
let mouth = mouthOfVowel('a');   // current live mouth shape
const holds = new Set();         // live inputs holding the voice on
const pointers = new Map();      // pointerId -> pad index
let paintValue = 1;

const saved = loadGroove();
let groove = DEMOS[saved.demo] || DEMOS[0];
let fillOn = saved.fill;

const beat = loadPattern(BEAT_KEY, groove.beat);
const vocal = loadPattern(VOCAL_KEY, null); // starts empty: words go on after the beat
const padButtons = [];
const keyButtons = [];
// The grid edits the beat in Beatbox mode and the vocal in Ad-lib mode.
const editing = () => (mode === 'adlib' ? vocal : beat);
const stepOf = (col) => page * 8 + col;

let tele = null; // latest telemetry from the worklet

// ---------- Audio ----------

function initAudio() {
  if (audioReady) return Promise.resolve();
  if (audioStarting) return audioStarting;
  if (!window.Tone) {
    setStatus('Tone.js failed to load — check your connection');
    return Promise.reject(new Error('Tone.js unavailable'));
  }

  audioStarting = (async () => {
    await Tone.start();
    const ctx = Tone.getContext();
    await ctx.addAudioWorkletModule('throat-worklet.js?v=5', 'throat');
    throatNode = ctx.createAudioWorkletNode('throat', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
    throatNode.port.onmessage = (e) => { tele = e.data; };

    master = new Tone.Volume(Number($('vol').value));
    const verb = new Tone.Reverb({ decay: 1.6, wet: 0.14 });
    Tone.connect(throatNode, master);
    master.chain(verb, Tone.Destination);
    throatNode.port.postMessage({ type: 'glitch', bits: glitchOn ? 4 : 0 });

    Tone.Transport.bpm.value = Number($('bpm').value);
    Tone.Transport.swingSubdivision = '16n';
    Tone.Transport.swing = Number($('swing').value) / 100;

    new Tone.Loop((time) => {
      const step = (currentStep + 1) % STEPS;
      if (step === 0) bar++;
      currentStep = step;
      const stepSec = Tone.Time('16n').toSeconds();
      const inFill = fillOn && groove.fill && bar % 4 === 3 && step >= 12;
      const beatHits = [], vocalHits = [];

      for (let row = 0; row < 8; row++) {
        const v = inFill ? groove.fill[row][step - 12] : beat[row][step];
        if (beatOn && v) {
          send('auto', scaleFrames(gesture(row, step, stepSec), v === 2 ? SOFT : 1), time, TRACKS[row]);
          beatHits.push([row, step]);
        }
        const w = vocal[row][step];
        if (vocalOn && w) {
          const word = AD_LIBS[row];
          const opts = { hyper: hyperOn };
          const frames = w === 2 ? stutterGesture(word, vocalMidi(), opts, stepSec) : wordGesture(word, vocalMidi(), opts);
          send(VOCAL_TRACK, frames, time, word.toUpperCase());
          vocalHits.push([row, step]);
        }
      }

      Tone.Draw.schedule(() => {
        if (!isPlaying) return;
        if (follow && mode !== 'mouth') page = Math.floor(step / 8);
        drawPads();
        drawPager();
        if (mode === 'mouth') return;
        for (const [row, s] of mode === 'adlib' ? vocalHits : beatHits) {
          if (Math.floor(s / 8) === page) flashPad(row * 8 + (s % 8), 'hit', 120);
        }
      }, time);
    }, '16n').start(0);

    audioReady = true;
    setStatus('Audio ready', 'live');
  })().catch((err) => {
    audioStarting = null;
    setStatus(location.protocol === 'file:' ? 'Open this page from a local server' : 'Audio failed to start');
    throw err;
  });

  return audioStarting;
}

function send(voice, frames, when, label) {
  if (!throatNode) return;
  throatNode.port.postMessage({ type: 'events', voice, frames, when: when || 0, label });
}

// ---------- Live voice (Mouth mode) ----------

const scaleNotes = () => {
  const root = Number($('octave').value);
  return SCALES[$('scale').value].map((s) => root + s);
};
const currentMidi = () => scaleNotes()[noteIndex];
const vocalMidi = () => scaleNotes()[0];

async function holdOn(id) {
  const starting = holds.size === 0;
  holds.add(id);
  updateReadout();
  try { await initAudio(); } catch { return; }
  if (!holds.has(id)) return;
  const set = { pos: mouth.pos, dia: mouth.dia, lip: mouth.lip, f0: midiToFreq(currentMidi()), cDia: 3, noise: 0, breath: 0.04 };
  if (starting) {
    send(LIVE, [{ t: 0, snap: true, set }, { t: 0.001, set: { voice: 0.9 } }], 0, mouth.name);
  } else {
    send(LIVE, [{ t: 0, set }], 0, mouth.name);
  }
}

function holdOff(id) {
  if (!holds.delete(id)) return;
  if (holds.size === 0) send(LIVE, [{ t: 0, set: { voice: 0 } }], 0, mouth.name);
}

function setMouth(next) {
  mouth = next;
  updateReadout();
  if (holds.size) send(LIVE, [{ t: 0, set: { pos: mouth.pos, dia: mouth.dia, lip: mouth.lip } }], 0, mouth.name);
}

function setNote(i) {
  noteIndex = i;
  keyButtons.forEach((k, j) => k.classList.toggle('current', j === i));
  updateReadout();
  if (holds.size) send(LIVE, [{ t: 0, set: { f0: midiToFreq(currentMidi()) } }], 0, mouth.name);
}

function releaseAll() {
  [...holds].forEach(holdOff);
  pointers.clear();
  padButtons.forEach((b) => b.classList.remove('pressed'));
  keyButtons.forEach((b) => b.classList.remove('pressed'));
}

// Say one ad-lib word now. While the loop runs it waits for the next 16th so it sits in the groove.
async function sayWord(row, stutter = false) {
  try { await initAudio(); } catch { return; }
  const word = AD_LIBS[row];
  const when = isPlaying ? Tone.Transport.nextSubdivision('16n') : 0;
  const opts = { hyper: hyperOn };
  const frames = stutter ? stutterGesture(word, vocalMidi(), opts, Tone.Time('16n').toSeconds()) : wordGesture(word, vocalMidi(), opts);
  send(VOCAL_LIVE, frames, when, word.toUpperCase());
  $('sound').textContent = word;
  $('noteName').textContent = midiToName(vocalMidi() + (hyperOn ? 12 : 0));
}

async function playTrack(row, step = 0, vel = 1) {
  try { await initAudio(); } catch { return; }
  send('auto', scaleFrames(gesture(row, step, Tone.Time('16n').toSeconds()), vel), 0, TRACKS[row]);
}

// ---------- Sequencer (both tracks) ----------

async function setCell(index, value, preview) {
  const row = Math.floor(index / 8);
  const step = stepOf(index % 8);
  const grid = editing();
  if (grid[row][step] === value) return;
  // The vocal is one voice: a word on a step replaces any other word on that step.
  if (grid === vocal && value) for (let r = 0; r < 8; r++) vocal[r][step] = 0;
  grid[row][step] = value;
  saveAll();
  drawPads();
  if (value && preview) {
    if (grid === vocal) sayWord(row, value === 2); else playTrack(row, step, value === 2 ? SOFT : 1);
    flashPad(index, 'hit', 120);
  }
}

function fillPattern(grid, source) {
  for (let r = 0; r < 8; r++) for (let s = 0; s < STEPS; s++) grid[r][s] = source(r, s) || 0;
  saveAll();
  drawPads();
}

function loadPattern(key, fallback) {
  try {
    const got = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(got) && got.length === 8 && got.every((r) => Array.isArray(r) && r.length === STEPS)) {
      return got.map((r) => r.map((v) => (v === 1 || v === 2 ? v : 0)));
    }
  } catch { /* storage unavailable */ }
  return Array.from({ length: 8 }, (_, r) => Array.from({ length: STEPS }, (_, s) => (fallback ? fallback[r][s] : 0)));
}

function loadGroove() {
  try {
    const got = JSON.parse(localStorage.getItem(GROOVE_KEY));
    if (got && Number.isInteger(got.demo)) return { demo: got.demo, fill: got.fill !== false };
  } catch { /* storage unavailable */ }
  return { demo: 0, fill: true };
}

function saveAll() {
  try {
    localStorage.setItem(BEAT_KEY, JSON.stringify(beat));
    localStorage.setItem(VOCAL_KEY, JSON.stringify(vocal));
    localStorage.setItem(GROOVE_KEY, JSON.stringify({ demo: DEMOS.indexOf(groove), fill: fillOn }));
  } catch { /* ignore */ }
}

function loadDemo(i) {
  groove = DEMOS[i];
  fillOn = true;
  fillPattern(beat, (r, s) => groove.beat[r][s]);
  setBpm(groove.bpm);
  setSwing(groove.swing);
  $('sound').textContent = groove.name;
  drawPager();
}

// ---------- Launchpad drawing ----------

function setStatus(text, state = '') {
  $('statusText').textContent = text;
  $('status').className = 'status ' + state;
}

function flashPad(index, cls = 'pressed', ms = 160) {
  const el = padButtons[index];
  el.classList.add(cls);
  clearTimeout(el.flashTimer);
  el.flashTimer = setTimeout(() => el.classList.remove(cls), ms);
}

function buildBoard() {
  for (let index = 0; index < 64; index++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pad';
    b.dataset.index = index;
    $('padGrid').appendChild(b);
    padButtons.push(b);
  }
  for (let i = 0; i < 8; i++) {
    $('steps').appendChild(document.createElement('span'));
    $('labels').appendChild(document.createElement('span'));
    const k = document.createElement('button');
    k.type = 'button';
    k.className = 'key';
    k.dataset.key = i;
    $('keys').appendChild(k);
    keyButtons.push(k);
  }
}

function drawKeys() {
  scaleNotes().forEach((m, i) => {
    keyButtons[i].innerHTML = `${midiToName(m)}<small>${PITCH_KEYS[i].toUpperCase()}</small>`;
    keyButtons[i].setAttribute('aria-label', `Pitch ${midiToName(m)}`);
    keyButtons[i].classList.toggle('current', i === noteIndex);
  });
}

function drawPads() {
  padButtons.forEach((b, index) => {
    const row = Math.floor(index / 8), col = index % 8;
    if (mode === 'mouth') {
      const v = PAD_VOWEL.get(index);
      b.textContent = v || '';
      b.classList.toggle('root', Boolean(v));
      b.classList.remove('active', 'soft', 'stutter', 'col');
      b.setAttribute('aria-label', `Vowel ${mouthOfPad(index).name}`);
      b.removeAttribute('aria-pressed');
      return;
    }
    const step = stepOf(col);
    const v = editing()[row][step];
    const isVocal = mode === 'adlib';
    b.classList.remove('root');
    b.classList.toggle('active', v === 1 || (isVocal && v === 2));
    b.classList.toggle('soft', !isVocal && v === 2);
    b.classList.toggle('stutter', isVocal && v === 2);
    b.classList.toggle('col', isPlaying && step === currentStep);
    b.textContent = isVocal && v === 2 ? '×3' : '';
    const state = v === 0 ? 'off' : isVocal ? (v === 2 ? 'stutter' : 'on') : (v === 2 ? 'soft' : 'on');
    b.setAttribute('aria-label', `${isVocal ? AD_LIBS[row] : TRACK_NAMES[row]}, step ${step + 1}, ${state}`);
    b.setAttribute('aria-pressed', String(v > 0));
  });

  [...$('labels').children].forEach((l, row) => {
    l.textContent = mode === 'mouth' ? ({ 0: 'CLOSED', 7: 'OPEN' }[row] || '')
      : mode === 'adlib' ? AD_LIBS[row].toUpperCase()
      : TRACKS[row];
  });
  drawSteps();
}

function drawSteps() {
  [...$('steps').children].forEach((s, i) => {
    if (mode === 'mouth') {
      s.textContent = i === 0 ? 'FRONT' : i === 7 ? 'BACK' : '';
      s.classList.remove('on', 'beat');
    } else {
      const step = stepOf(i);
      s.textContent = step + 1;
      s.classList.toggle('beat', step % 4 === 0);
      s.classList.toggle('on', isPlaying && step === currentStep);
    }
  });
}

function drawPager() {
  $('pager').hidden = mode === 'mouth';
  $('page0').setAttribute('aria-pressed', String(page === 0));
  $('page1').setAttribute('aria-pressed', String(page === 1));
  $('follow').setAttribute('aria-pressed', String(follow));
  $('fillOn').setAttribute('aria-pressed', String(fillOn));
  const inFillBar = isPlaying && fillOn && bar % 4 === 3;
  $('barReadout').textContent = isPlaying ? `BAR ${(bar % 4) + 1} / 4${inFillBar ? ' · FILL' : ''}` : groove.name.toUpperCase();
}

function updateReadout() {
  if (mode !== 'mouth') return;
  $('sound').textContent = '/' + mouth.name + '/';
  $('noteName').textContent = midiToName(currentMidi());
}

function setMode(next) {
  releaseAll();
  mode = next;
  $('playMode').setAttribute('aria-pressed', String(mode === 'mouth'));
  $('adlibMode').setAttribute('aria-pressed', String(mode === 'adlib'));
  $('seqMode').setAttribute('aria-pressed', String(mode === 'beatbox'));
  $('keysRow').hidden = mode !== 'mouth';
  $('legend').innerHTML = {
    mouth: 'Mouth — the grid is the inside of the mouth: left is the tongue forward, right is back, top is closed, bottom is open. Hold a pad to sing, drag to glide between vowels. Pick the pitch with the keys below or <kbd>A</kbd>–<kbd>K</kbd>; <kbd>1</kbd>–<kbd>5</kbd> jump to a e i o u.',
    adlib: 'Ad-lib — the vocal track, layered on the beat. Rows are words, columns are 16th-note steps (two pages). Click once: the word. Twice: a stutter (×3, "y-y-y-yeah"). Three times: off. One word per step. <b>Hyper</b> pitches the voice up through a smaller mouth with hard auto-tune. Keys <kbd>1</kbd>–<kbd>8</kbd> shout a word live.',
    beatbox: 'Beatbox — the beat track: B (lips), PSH, TS, TSS, K (back of the tongue), DUM, a bass and PF (a lip rim shot). Click once: a hit. Twice: a soft ghost hit (grey). Three times: off. 16 steps on two pages; <kbd>[</kbd> <kbd>]</kbd> switch pages. Keys <kbd>1</kbd>–<kbd>8</kbd> play the rows live.',
  }[mode];
  updateReadout();
  drawPads();
  drawPager();
}

// ---------- Transport ----------

async function toggleLoop() {
  try { await initAudio(); } catch { return; }
  if (isPlaying) {
    Tone.Transport.stop();
    Tone.Transport.position = 0;
    Tone.Draw.cancel(0);
    padButtons.forEach((b) => b.classList.remove('hit'));
    isPlaying = false;
    currentStep = -1;
    bar = -1;
    $('startStop').textContent = '▶ Start';
    setStatus('Audio ready', 'live');
  } else {
    currentStep = -1;
    bar = -1;
    Tone.Transport.start('+0.05');
    isPlaying = true;
    $('startStop').textContent = '■ Stop';
    setStatus('Loop playing', 'live playing');
  }
  drawPads();
  drawPager();
}

function setBpm(value) {
  const bpm = Math.min(180, Math.max(60, value));
  $('bpm').value = bpm;
  $('bpmValue').textContent = bpm;
  if (audioReady) Tone.Transport.bpm.rampTo(bpm, 0.05);
}

function setSwing(value) {
  $('swing').value = value;
  $('swingValue').textContent = value;
  if (audioReady) Tone.Transport.swing = value / 100;
}

function setPage(p) {
  page = p;
  follow = false;
  drawPads();
  drawPager();
}

// ---------- Pointer input ----------

function padAt(x, y) {
  const el = document.elementFromPoint(x, y);
  const pad = el && el.closest('.pad');
  return pad ? Number(pad.dataset.index) : null;
}

$('padGrid').addEventListener('pointerdown', (e) => {
  const index = padAt(e.clientX, e.clientY);
  if (index === null) return;
  e.preventDefault();
  pointers.set(e.pointerId, index);
  if (mode === 'mouth') {
    padButtons[index].classList.add('pressed');
    setMouth(mouthOfPad(index));
    holdOn('p' + e.pointerId);
  } else {
    // each click cycles: off → on → soft/stutter → off; dragging paints that same state
    paintValue = (editing()[Math.floor(index / 8)][stepOf(index % 8)] + 1) % 3;
    setCell(index, paintValue, true);
  }
});

window.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  const index = padAt(e.clientX, e.clientY);
  const prev = pointers.get(e.pointerId);
  if (index === null || index === prev) return;
  pointers.set(e.pointerId, index);
  if (mode === 'mouth') {
    padButtons[prev].classList.remove('pressed');
    padButtons[index].classList.add('pressed');
    setMouth(mouthOfPad(index));
  } else {
    setCell(index, paintValue, paintValue > 0);
  }
});

function endPointer(e) {
  if (!pointers.has(e.pointerId)) return;
  if (mode === 'mouth') padButtons[pointers.get(e.pointerId)].classList.remove('pressed');
  pointers.delete(e.pointerId);
  holdOff('p' + e.pointerId);
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);

$('keys').addEventListener('pointerdown', (e) => {
  const key = e.target.closest('.key');
  if (!key) return;
  e.preventDefault();
  const i = Number(key.dataset.key);
  key.classList.add('pressed');
  setNote(i);
  holdOn('k' + e.pointerId);
  const up = () => {
    key.classList.remove('pressed');
    holdOff('k' + e.pointerId);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
  };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
});

// ---------- UI events ----------

$('playMode').addEventListener('click', () => setMode('mouth'));
$('adlibMode').addEventListener('click', () => setMode('adlib'));
$('seqMode').addEventListener('click', () => setMode('beatbox'));
$('startStop').addEventListener('click', toggleLoop);

// Random / Clear act on the track being edited (the beat, unless you are in Ad-lib).
const ensureTrackMode = () => { if (mode === 'mouth') setMode('beatbox'); };

// Demos only ever load a beat, its tempo, swing, bass line and fill; the vocal track is left as it is.
document.querySelectorAll('[data-demo]').forEach((btn) => {
  btn.addEventListener('click', () => { ensureTrackMode(); loadDemo(Number(btn.dataset.demo)); });
});
$('random').addEventListener('click', () => {
  ensureTrackMode();
  if (mode === 'adlib') {
    const words = Array.from({ length: STEPS }, () => (Math.random() < 0.18 ? Math.floor(Math.random() * 8) : -1));
    fillPattern(vocal, (r, s) => (words[s] === r ? (Math.random() < 0.2 ? 2 : 1) : 0));
  } else {
    fillPattern(beat, (r, s) => {
      if (r === 0 && s === 0) return 1;
      if (Math.random() >= RANDOM_DENSITY[r]) return 0;
      return Math.random() < 0.3 ? 2 : 1;
    });
  }
});
$('clear').addEventListener('click', () => { ensureTrackMode(); fillPattern(editing(), () => 0); });

function setToggle(id, on) {
  $(id).setAttribute('aria-pressed', String(on));
}
$('beatOn').addEventListener('click', () => { beatOn = !beatOn; setToggle('beatOn', beatOn); });
$('vocalOn').addEventListener('click', () => { vocalOn = !vocalOn; setToggle('vocalOn', vocalOn); });
$('hyperOn').addEventListener('click', () => { hyperOn = !hyperOn; setToggle('hyperOn', hyperOn); });
$('glitchOn').addEventListener('click', () => {
  glitchOn = !glitchOn;
  setToggle('glitchOn', glitchOn);
  if (throatNode) throatNode.port.postMessage({ type: 'glitch', bits: glitchOn ? 4 : 0 });
});

$('page0').addEventListener('click', () => setPage(0));
$('page1').addEventListener('click', () => setPage(1));
$('follow').addEventListener('click', () => { follow = !follow; drawPager(); });
$('fillOn').addEventListener('click', () => { fillOn = !fillOn; saveAll(); drawPager(); });

$('bpm').addEventListener('input', () => setBpm(Number($('bpm').value)));
$('swing').addEventListener('input', () => setSwing(Number($('swing').value)));
$('vol').addEventListener('input', () => { if (audioReady) master.volume.rampTo(Number($('vol').value), 0.05); });
$('scale').addEventListener('change', () => { drawKeys(); setNote(noteIndex); drawPads(); });
$('octave').addEventListener('change', () => { drawKeys(); setNote(noteIndex); drawPads(); });

// ---------- Computer keyboard ----------

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) toggleLoop();
    return;
  }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    setBpm(Number($('bpm').value) + (e.key === 'ArrowUp' ? 5 : -5));
    return;
  }
  if (e.repeat) return;
  const key = e.key.toLowerCase();

  if (mode !== 'mouth' && (key === '[' || key === ']')) {
    e.preventDefault();
    setPage(key === '[' ? 0 : 1);
    return;
  }

  if (mode === 'mouth') {
    const i = PITCH_KEYS.indexOf(key);
    if (i !== -1) {
      e.preventDefault();
      keyButtons[i].classList.add('pressed');
      setNote(i);
      holdOn('key' + key);
      return;
    }
    if (VOWEL_KEYS[key]) {
      e.preventDefault();
      setMouth(mouthOfVowel(VOWEL_KEYS[key]));
    }
  } else if (key >= '1' && key <= '8') {
    e.preventDefault();
    const row = Number(key) - 1;
    if (mode === 'adlib') sayWord(row); else playTrack(row, Math.max(0, currentStep));
    const s = Math.max(0, currentStep);
    if (Math.floor(s / 8) === page) flashPad(row * 8 + (s % 8), 'hit', 120);
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') e.preventDefault();
  const key = e.key.toLowerCase();
  const i = PITCH_KEYS.indexOf(key);
  if (i !== -1) keyButtons[i].classList.remove('pressed');
  holdOff('key' + key);
});

window.addEventListener('blur', releaseAll);

// ---------- The head ----------

// Same tube shape as the worklet, so the drawing is right before audio starts.
function restDiameter(i) {
  if (i < 4) return 0.6;
  if (i < 11) return 0.6 + (i - 4) / 7;
  return 1.6;
}
function localShape(p) {
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const rest = restDiameter(i);
    let d = rest;
    if (i >= 8) d = rest - (rest - Math.min(rest, p.dia)) * Math.exp(-(((i - p.pos) / 5.5) ** 2));
    if (i >= N - 4) d = Math.min(d, p.lip);
    out[i] = d;
  }
  return out;
}

const canvas = $('head');
const g = canvas.getContext('2d');
const VIEW = { w: 400, h: 480 };
let dpr = 1;
let ampMax = 0.05;
const particles = Array.from({ length: 26 }, (_, i) => ({ s: (i / 26) * N }));

function fitCanvas() {
  const r = canvas.getBoundingClientRect();
  dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
}
new ResizeObserver(fitCanvas).observe(canvas);

// Tube centreline: up the pharynx, a quarter turn, forward along the mouth to the lips.
const S = 7.2, GX = 150, GY = 420, K = 13;
const ARC0 = 17, ARC1 = 24, RAD = ((ARC1 - ARC0) * S) / (Math.PI / 2);
const centre = [];
for (let j = 0; j <= N; j++) {
  let x, y, dx, dy;
  if (j <= ARC0) { x = GX; y = GY - j * S; dx = 0; dy = -1; }
  else if (j <= ARC1) {
    const th = ((j - ARC0) / (ARC1 - ARC0)) * (Math.PI / 2);
    x = GX + RAD - RAD * Math.cos(th); y = GY - ARC0 * S - RAD * Math.sin(th);
    dx = Math.sin(th); dy = -Math.cos(th);
  } else { x = GX + RAD + (j - ARC1) * S; y = GY - ARC0 * S - RAD; dx = 1; dy = 0; }
  centre.push({ x, y, nx: dy, ny: -dx });
}

function walls(d) {
  const roof = [], tongue = [];
  for (let i = 0; i < N; i++) {
    const a = centre[i], b = centre[i + 1];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, nx = (a.nx + b.nx) / 2, ny = (a.ny + b.ny) / 2;
    const r = (restDiameter(i) / 2) * K;
    const rx = mx + nx * r, ry = my + ny * r;
    roof.push([rx, ry]);
    tongue.push([rx - nx * d[i] * K, ry - ny * d[i] * K]);
  }
  return { roof, tongue };
}

function smoothPath(pts) {
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    g.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const last = pts[pts.length - 1];
  g.lineTo(last[0], last[1]);
  g.stroke();
}

function line(pts, color, width, blur = 6) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.shadowColor = color;
  g.shadowBlur = blur;
  smoothPath(pts);
}

let lastTime = performance.now();
function drawHead(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  // Phosphor afterglow: fade the last frame instead of clearing it.
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(0,0,0,0.32)';
  g.fillRect(0, 0, canvas.width, canvas.height);

  const scale = Math.min(canvas.width / VIEW.w, canvas.height / VIEW.h);
  g.setTransform(scale, 0, 0, scale, (canvas.width - VIEW.w * scale) / 2, (canvas.height - VIEW.h * scale) / 2);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  const d = tele ? tele.d : localShape(mouth);
  const amp = tele ? tele.amp : null;
  const voice = tele ? tele.voice : 0;
  const noise = tele ? tele.noise : 0;
  const { roof, tongue } = walls(d);

  // Skull, spine, ear, eye — fixed, dim.
  const ul = [roof[N - 1][0] + 10, roof[N - 1][1]];
  const ll = [tongue[N - 1][0] + 10, tongue[N - 1][1]];
  const jaw = Math.max(0, ll[1] - ul[1] - 14);
  line([[92, 478], [90, 400], [72, 330], [50, 250], [47, 170], [70, 100], [120, 58], [190, 42], [262, 52], [318, 92], [340, 140], [343, 176], [336, 194], [362, 228], [352, 240], [338, 244], [ul[0] + 4, ul[1] - 4], ul], '#9a9a9a', 1.3, 4);
  line([ll, [ll[0] + 4, ll[1] + 5], [ll[0] - 2, ll[1] + 16], [ll[0] + 2, ll[1] + 30], [ll[0] - 14, ll[1] + 44], [ll[0] - 60, ll[1] + 52], [222, 350 + jaw * 0.4], [205, 385], [200, 478]], '#9a9a9a', 1.3, 4);
  g.strokeStyle = '#3a3a3a'; g.lineWidth = 1; g.shadowBlur = 0;
  for (let y = 300; y < 470; y += 22) g.strokeRect(100, y, 18, 15);
  g.beginPath(); g.ellipse(142, 205, 11, 21, 0, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.moveTo(302, 172); g.lineTo(318, 170); g.stroke();

  // Airway cross-sections lit by the sound pressure in each section.
  if (amp) {
    let m = 0;
    for (let i = 0; i < N; i++) m = Math.max(m, amp[i]);
    ampMax = Math.max(m, ampMax * 0.995, 0.02);
  }
  for (let i = 0; i < N; i += 1) {
    const level = amp ? Math.min(1, amp[i] / ampMax) : 0;
    const a = 0.08 + level * 0.8;
    g.strokeStyle = `rgba(255,255,255,${a})`;
    g.shadowColor = '#fff';
    g.shadowBlur = level * 8;
    g.lineWidth = 0.8;
    g.beginPath();
    g.moveTo(roof[i][0], roof[i][1]);
    g.lineTo(tongue[i][0], tongue[i][1]);
    g.stroke();
  }

  // Palate / back of the throat, and the tongue.
  line(roof, '#cfcfcf', 1.4, 5);
  line(tongue, '#ffffff', 2.2, 10);

  // Vocal folds: two short lines that shiver while voicing.
  const shake = voice * 2.5 * Math.sin(now / 9);
  const c0 = centre[0];
  g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.shadowBlur = 8; g.shadowColor = '#fff';
  g.beginPath();
  g.moveTo(c0.x - 9, c0.y + 6); g.lineTo(c0.x - 2 - shake, c0.y);
  g.moveTo(c0.x + 9, c0.y + 6); g.lineTo(c0.x + 2 + shake, c0.y);
  g.stroke();

  // Airflow: dots drifting from the folds to the lips.
  const flow = voice + noise;
  for (const p of particles) {
    p.s += dt * (8 + 60 * flow);
    if (p.s >= N) p.s -= N;
    if (flow < 0.03) continue;
    const i = Math.floor(p.s), f = p.s - i;
    const a = centre[i], b = centre[Math.min(N, i + 1)];
    g.fillStyle = `rgba(255,255,255,${Math.min(0.8, flow)})`;
    g.shadowBlur = 4;
    g.fillRect(a.x + (b.x - a.x) * f - 1, a.y + (b.y - a.y) * f - 1, 2, 2);
  }

  // Turbulence: sparks where a consonant hisses.
  if (tele && noise > 0.03) {
    const i = Math.max(0, Math.min(N - 1, Math.round(tele.noisePos)));
    const c = centre[i];
    g.fillStyle = '#fff';
    g.shadowBlur = 6;
    for (let k = 0; k < 18 * noise; k++) {
      g.fillRect(c.x + (Math.random() - 0.2) * 22, c.y + (Math.random() - 0.5) * 16, 1.6, 1.6);
    }
  }

  // Readouts from the voice that is sounding.
  if (tele) {
    if (tele.voice > 0.05 || tele.noise > 0.05) {
      $('bigLabel').textContent = tele.label || '';
      $('f0').textContent = tele.voice > 0.05 ? Math.round(tele.f0) + ' Hz' : '—';
      if (mode !== 'mouth') $('sound').textContent = tele.label || '—';
    } else if (mode !== 'mouth' || holds.size === 0) {
      $('bigLabel').textContent = '';
    }
  }

  requestAnimationFrame(drawHead);
}

// ---------- Init ----------

buildBoard();
drawKeys();
setBpm(groove.bpm);
setSwing(groove.swing);
setMode('mouth');
fitCanvas();
requestAnimationFrame(drawHead);
