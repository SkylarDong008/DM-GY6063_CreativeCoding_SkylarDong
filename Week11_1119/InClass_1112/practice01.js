// LAUNCH / 64 — 8×8 launchpad built with Tone.js 14.8.49.
// Open week11_Inclass.html in a browser (internet needed for the Tone.js CDN).

const $ = (id) => document.getElementById(id);

const TRACKS = ['Kick', 'Snare', 'C. Hat', 'O. Hat', 'Clap', 'Tom', 'Bass', 'Lead'];

// Physical keyboard rows. In Play mode they map to the 4 lowest pad rows,
// in Sequencer mode to the 4 drum rows at the top.
const KEY_ROWS = ['12345678', 'qwertyui', 'asdfghjk', 'zxcvbnm,'];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  pentatonic: [0, 3, 5, 7, 10],
};

const BASE_MIDI = 36; // C2 — bottom-left pad

// Sequencer melodic rows change pitch per step so loops sound musical.
const BASS_LINE = ['C2', 'C2', 'D#2', 'C2', 'F2', 'C2', 'G2', 'A#1'];
const LEAD_LINE = ['G4', 'C5', 'D#5', 'G4', 'F4', 'D#5', 'C5', 'A#4'];

const DEMO = [
  [1, 0, 0, 1, 1, 0, 0, 0], // kick
  [0, 0, 1, 0, 0, 0, 1, 0], // snare
  [1, 1, 1, 1, 1, 1, 1, 0], // closed hat
  [0, 0, 0, 0, 0, 0, 0, 1], // open hat
  [0, 0, 0, 0, 0, 0, 1, 0], // clap
  [0, 0, 0, 0, 0, 1, 0, 0], // tom
  [1, 0, 0, 1, 0, 0, 1, 0], // bass
  [0, 0, 1, 0, 0, 1, 0, 1], // lead
];
const RANDOM_DENSITY = [0.35, 0.22, 0.6, 0.12, 0.15, 0.15, 0.35, 0.3];

const STORE_KEY = 'launch64-pattern';

let mode = 'play';
let scale = $('scale').value;
let audioReady = false;
let audioStarting = null;
let isPlaying = false;
let currentStep = -1;

const pattern = loadPattern();
const padButtons = [];
const held = new Map();      // input id -> pad index (visual + logical hold)
const sounding = new Map();  // input id -> frequency currently sustaining
const pointers = new Map();  // pointerId -> last pad index under the pointer
let paintValue = true;

let master, synth, bass, kick, snare, closedHat, openHat, clap, tom;

// ---------- Music theory ----------

// One octave = 2× frequency, split into 12 equal semitones.
function midiToFrequency(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function midiToName(midi) {
  return NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
}

// Low notes at the bottom, like a hardware grid controller.
// Each row goes up roughly a 4th so neighbouring rows overlap and chords are easy.
function noteInfo(index) {
  const row = 7 - Math.floor(index / 8);
  const col = index % 8;
  let midi, root;

  if (scale === 'chromatic') {
    midi = BASE_MIDI + row * 5 + col;
    root = midi % 12 === 0;
  } else {
    const steps = SCALES[scale];
    const degree = row * (steps.length === 5 ? 2 : 3) + col;
    midi = BASE_MIDI + Math.floor(degree / steps.length) * 12 + steps[degree % steps.length];
    root = degree % steps.length === 0;
  }

  return { midi, root, name: midiToName(midi), freq: midiToFrequency(midi) };
}

// ---------- Audio ----------

function initAudio() {
  if (audioReady) return Promise.resolve();
  if (audioStarting) return audioStarting;

  if (!window.Tone) {
    setStatus('Tone.js failed to load — check your connection');
    return Promise.reject(new Error('Tone.js unavailable'));
  }

  audioStarting = (async () => {
    await Tone.start(); // a user gesture unlocks Web Audio

    master = new Tone.Volume(Number($('vol').value));
    const verb = new Tone.Reverb({ decay: 1.8, wet: 0.16 });
    master.chain(verb, Tone.Destination);

    synth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: $('wave').value },
      envelope: { attack: 0.006, decay: 0.2, sustain: 0.45, release: 0.7 },
    }).connect(master);
    synth.volume.value = -12;

    bass = new Tone.MonoSynth({
      oscillator: { type: 'sawtooth' },
      envelope: { attack: 0.008, decay: 0.23, sustain: 0.15, release: 0.2 },
      filterEnvelope: { attack: 0.004, decay: 0.2, sustain: 0.1, baseFrequency: 130, octaves: 3 },
    }).connect(master);
    bass.volume.value = -10;

    kick = new Tone.MembraneSynth({
      pitchDecay: 0.06, octaves: 7,
      envelope: { attack: 0.001, decay: 0.38, sustain: 0 },
    }).connect(master);

    snare = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.001, decay: 0.13, sustain: 0 },
    }).connect(master);

    closedHat = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.001, decay: 0.05, sustain: 0 },
    }).connect(new Tone.Filter(6500, 'highpass').connect(master));

    openHat = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.001, decay: 0.32, sustain: 0 },
    }).connect(new Tone.Filter(4500, 'highpass').connect(master));

    clap = new Tone.NoiseSynth({
      noise: { type: 'pink' },
      envelope: { attack: 0.002, decay: 0.17, sustain: 0 },
    }).connect(master);

    tom = new Tone.MembraneSynth({
      pitchDecay: 0.11, octaves: 3,
      envelope: { attack: 0.001, decay: 0.24, sustain: 0 },
    }).connect(master);

    kick.volume.value = -4;
    snare.volume.value = -16;
    closedHat.volume.value = -24;
    openHat.volume.value = -25;
    clap.volume.value = -17;
    tom.volume.value = -12;

    Tone.Transport.bpm.value = Number($('bpm').value);

    new Tone.Loop((time) => {
      const step = (currentStep + 1) % 8;
      currentStep = step;

      const hits = [];
      for (let row = 0; row < 8; row++) {
        if (pattern[row][step]) {
          triggerTrack(row, time, step);
          hits.push(row * 8 + step);
        }
      }

      // The transport runs ahead of the audio clock; draw exactly on the beat.
      Tone.Draw.schedule(() => {
        if (!isPlaying) return; // a draw queued just before Stop
        drawSteps();
        $('stepReadout').textContent = `${step + 1} / 8`;
        if (mode === 'sequence') {
          drawPads();
          hits.forEach((i) => flashPad(i, 'hit', 140));
        }
      }, time);
    }, '8n').start(0);

    audioReady = true;
    setStatus('Audio ready', 'live');
  })();

  return audioStarting;
}

function triggerTrack(row, time = Tone.now(), col = 0) {
  switch (row) {
    case 0: kick.triggerAttackRelease('C1', '8n', time); break;
    case 1: snare.triggerAttackRelease('16n', time); break;
    case 2: closedHat.triggerAttackRelease('32n', time); break;
    case 3: openHat.triggerAttackRelease('8n', time); break;
    case 4: clap.triggerAttackRelease('16n', time); break;
    case 5: tom.triggerAttackRelease(col % 2 ? 'D2' : 'G2', '8n', time); break;
    case 6: bass.triggerAttackRelease(BASS_LINE[col], '8n', time); break;
    case 7: synth.triggerAttackRelease(LEAD_LINE[col], '16n', time); break;
  }
}

// ---------- Play mode: hold-to-sustain notes ----------

async function noteOn(id, index) {
  held.set(id, index);
  padPress(index);

  const { name, freq, midi } = noteInfo(index);
  $('lastPad').textContent = name;
  $('frequency').textContent = freq.toFixed(2) + ' Hz';
  $('stepReadout').textContent = `${midi - BASE_MIDI} st above C2`;

  try { await initAudio(); } catch { return; }
  if (held.get(id) !== index) return; // released before audio was ready

  synth.triggerAttack(freq);
  sounding.set(id, freq);
}

function noteOff(id) {
  const index = held.get(id);
  held.delete(id);
  if (index !== undefined) padRelease(index);

  const freq = sounding.get(id);
  if (freq !== undefined) {
    synth.triggerRelease(freq);
    sounding.delete(id);
  }
}

function releaseAll() {
  [...held.keys()].forEach(noteOff);
  pointers.clear();
}

// ---------- Sequencer mode ----------

async function setCell(index, value, preview) {
  const row = Math.floor(index / 8);
  const col = index % 8;
  if (pattern[row][col] === value) return;

  pattern[row][col] = value;
  savePattern();
  drawPads();
  $('lastPad').textContent = `${TRACKS[row]} · ${col + 1}`;
  $('frequency').textContent = '—';

  if (value && preview) {
    try { await initAudio(); } catch { return; }
    triggerTrack(row, Tone.now(), col);
    flashPad(index, 'hit', 140);
  }
}

function fillPattern(source) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) pattern[r][c] = Boolean(source(r, c));
  }
  savePattern();
  drawPads();
}

function loadPattern() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    if (Array.isArray(saved) && saved.length === 8) {
      return saved.map((row) => Array.from({ length: 8 }, (_, c) => Boolean(row[c])));
    }
  } catch { /* storage unavailable */ }
  return DEMO.map((row) => row.map(Boolean));
}

function savePattern() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(pattern)); } catch { /* ignore */ }
}

// ---------- Drawing ----------

function setStatus(text, state = '') {
  $('statusText').textContent = text;
  $('status').className = 'status ' + state;
}

function padPress(index) {
  padButtons[index].classList.add('pressed');
}

function padRelease(index) {
  if (![...held.values()].includes(index)) padButtons[index].classList.remove('pressed');
}

function flashPad(index, cls = 'pressed', ms = 160) {
  const el = padButtons[index];
  el.classList.add(cls);
  clearTimeout(el.flashTimer);
  el.flashTimer = setTimeout(() => el.classList.remove(cls), ms);
}

function buildBoard() {
  const grid = $('padGrid');
  for (let index = 0; index < 64; index++) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pad';
    button.dataset.index = index;
    grid.appendChild(button);
    padButtons.push(button);
  }

  for (let i = 0; i < 8; i++) {
    $('steps').appendChild(document.createElement('span')).textContent = i + 1;
    $('labels').appendChild(document.createElement('span'));
  }
}

function drawPads() {
  const showSteps = mode === 'sequence' && isPlaying;

  padButtons.forEach((button, index) => {
    const row = Math.floor(index / 8);
    const col = index % 8;

    if (mode === 'play') {
      const info = noteInfo(index);
      button.textContent = info.name;
      button.classList.toggle('root', info.root);
      button.classList.remove('active', 'col');
      button.setAttribute('aria-label', `Play ${info.name}`);
      button.removeAttribute('aria-pressed');
    } else {
      const on = pattern[row][col];
      button.textContent = '';
      button.classList.remove('root');
      button.classList.toggle('active', on);
      button.classList.toggle('col', showSteps && col === currentStep);
      button.setAttribute('aria-label', `${TRACKS[row]}, step ${col + 1}`);
      button.setAttribute('aria-pressed', String(on));
    }
  });

  [...$('labels').children].forEach((label, row) => {
    label.textContent = mode === 'play' ? noteInfo(row * 8).name : TRACKS[row];
  });
}

function drawSteps() {
  [...$('steps').children].forEach((span, i) => {
    span.classList.toggle('on', isPlaying && i === currentStep);
  });
}

function setMode(next) {
  releaseAll();
  mode = next;
  $('playMode').setAttribute('aria-pressed', String(mode === 'play'));
  $('seqMode').setAttribute('aria-pressed', String(mode === 'sequence'));

  $('legend').innerHTML = mode === 'play'
    ? 'Play — hold a pad to sustain, drag across pads to glide. Low notes at the bottom, outlined pads are the root. Keys <kbd>1–8</kbd> <kbd>Q–I</kbd> <kbd>A–K</kbd> <kbd>Z–,</kbd> play the bottom four rows.'
    : 'Sequencer — rows are sounds, columns are eighth-note steps. Click or drag to paint steps. Keys <kbd>1–8</kbd> <kbd>Q–I</kbd> <kbd>A–K</kbd> <kbd>Z–,</kbd> toggle the Kick / Snare / Hat rows.';

  drawPads();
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
    $('startStop').textContent = '▶ Start';
    setStatus('Audio ready', 'live');
    $('stepReadout').textContent = '—';
  } else {
    currentStep = -1;
    Tone.Transport.start('+0.05');
    isPlaying = true;
    $('startStop').textContent = '■ Stop';
    setStatus('Loop playing', 'live playing');
  }

  drawSteps();
  drawPads();
}

function setBpm(value) {
  const bpm = Math.min(180, Math.max(60, value));
  $('bpm').value = bpm;
  $('bpmValue').textContent = bpm;
  if (audioReady) Tone.Transport.bpm.rampTo(bpm, 0.05);
}

// ---------- Pointer input (supports drag) ----------

function padAt(x, y) {
  const el = document.elementFromPoint(x, y);
  const pad = el && el.closest('.pad');
  return pad ? Number(pad.dataset.index) : null;
}

const grid = $('padGrid');

grid.addEventListener('pointerdown', (event) => {
  const index = padAt(event.clientX, event.clientY);
  if (index === null) return;
  event.preventDefault();
  pointers.set(event.pointerId, index);

  if (mode === 'play') {
    noteOn('p' + event.pointerId, index);
  } else {
    const row = Math.floor(index / 8);
    paintValue = !pattern[row][index % 8];
    setCell(index, paintValue, true);
  }
});

window.addEventListener('pointermove', (event) => {
  if (!pointers.has(event.pointerId)) return;
  const index = padAt(event.clientX, event.clientY);
  if (index === null || index === pointers.get(event.pointerId)) return;
  pointers.set(event.pointerId, index);

  if (mode === 'play') {
    noteOff('p' + event.pointerId);
    noteOn('p' + event.pointerId, index);
  } else {
    setCell(index, paintValue, paintValue);
  }
});

function endPointer(event) {
  if (!pointers.has(event.pointerId)) return;
  pointers.delete(event.pointerId);
  noteOff('p' + event.pointerId);
}
window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);

// ---------- UI events ----------

$('playMode').addEventListener('click', () => setMode('play'));
$('seqMode').addEventListener('click', () => setMode('sequence'));
$('startStop').addEventListener('click', toggleLoop);
$('clear').addEventListener('click', () => fillPattern(() => false));
$('demo').addEventListener('click', () => { fillPattern((r, c) => DEMO[r][c]); setMode('sequence'); });
$('random').addEventListener('click', () => {
  fillPattern((r, c) => (r === 0 && c === 0) || Math.random() < RANDOM_DENSITY[r]);
  setMode('sequence');
});

$('bpm').addEventListener('input', () => setBpm(Number($('bpm').value)));

$('vol').addEventListener('input', () => {
  if (audioReady) master.volume.rampTo(Number($('vol').value), 0.05);
});

$('wave').addEventListener('change', () => {
  if (audioReady) synth.set({ oscillator: { type: $('wave').value } });
});

$('scale').addEventListener('change', () => {
  releaseAll();
  scale = $('scale').value;
  drawPads();
});

// ---------- Computer keyboard ----------

window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;

  if (event.code === 'Space') {
    event.preventDefault();
    if (!event.repeat) toggleLoop();
    return;
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault();
    setBpm(Number($('bpm').value) + (event.key === 'ArrowUp' ? 5 : -5));
    return;
  }
  if (event.repeat) return;

  const key = event.key.toLowerCase();
  for (let r = 0; r < KEY_ROWS.length; r++) {
    const col = KEY_ROWS[r].indexOf(key);
    if (col === -1) continue;
    event.preventDefault();

    if (mode === 'play') {
      noteOn('k' + key, (r + 4) * 8 + col);
    } else {
      const index = r * 8 + col;
      setCell(index, !pattern[r][col], true);
    }
    return;
  }
});

window.addEventListener('keyup', (event) => {
  if (event.code === 'Space') event.preventDefault();
  noteOff('k' + event.key.toLowerCase());
});

window.addEventListener('blur', releaseAll);

// ---------- Init ----------

buildBoard();
setMode('play');
