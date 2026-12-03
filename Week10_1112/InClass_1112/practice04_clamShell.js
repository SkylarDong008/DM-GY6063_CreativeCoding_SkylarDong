
const LISTEN_MS = 5000;          // how long the shell listens
const PLAY_MS   = 5000;          // how long it answers
const STEP_MS   = 50;            // loudness sampling interval
let writer = null, runId = 0, ready = false, timers = [];
const statusEl = document.getElementById("status");
const say = t => statusEl.textContent = t;
const meterEl = document.getElementById("meter");
const fmt = db => (isFinite(db) ? db.toFixed(0) : "-inf") + " dB";
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------- audio chain: the shell never plays back a voice ----------
// It only translates the room into sea wash and stone knocks.
const mic     = new Tone.UserMedia();
const micMeter = new Tone.Meter({ smoothing: 0.8 });
const verb    = new Tone.Reverb({ decay: 4.5, wet: 0.55 });
const meter   = new Tone.Meter({ smoothing: 0.85 });
verb.chain(Tone.Destination);
verb.connect(meter);
mic.connect(micMeter);

// sea wash: brown noise through a moving low-pass
const washFilter = new Tone.Filter(400, "lowpass");
const washGain   = new Tone.Gain(0);
const wash       = new Tone.Noise("brown");
wash.chain(washFilter, washGain, verb);
wash.volume.value = -6;

// stone knock: a short pitched tone plus a tiny noise click
const stone = new Tone.PolySynth(Tone.Synth, {
  oscillator: { type: "triangle" },
  envelope: { attack: 0.002, decay: 0.5, sustain: 0, release: 0.4 }
});
stone.volume.value = -14;
stone.connect(verb);
const clickFilter = new Tone.Filter(1800, "bandpass");
const click = new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.001, decay: 0.04, sustain: 0 } });
click.volume.value = -24;
click.chain(clickFilter, verb);

// pearl drop: two soft glassy notes, like a droplet
const drop = new Tone.PolySynth(Tone.Synth, {
  oscillator: { type: "sine" },
  envelope: { attack: 0.003, decay: 1.2, sustain: 0, release: 0.8 }
});
drop.volume.value = -16;
drop.connect(verb);

const SCALE = ["D3","E3","F#3","A3","B3","D4","E4","F#4","A4","B4"];   // pentatonic: nothing sounds wrong

async function init() {
  if (ready) return;
  await Tone.start();
  await verb.generate();
  await mic.open();              // asks for microphone permission once
  ready = true;
}

// ---------- helpers ----------
const send = c => writer && writer.write(new TextEncoder().encode(c));
let lightOn = false;                                   // brightness letters are only sent while the pearl is in
const sendLevel = c => { if (lightOn) send(c); };
async function sleep(ms, id) {
  const end = performance.now() + ms;
  while (performance.now() < end && id === runId) await new Promise(r => setTimeout(r, 40));
}
const later = (ms, fn) => { timers.push(setTimeout(fn, ms)); };
const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };

// ---------- intro: one soft droplet, not a coin ----------
async function playIntro(id) {
  drop.triggerAttackRelease("E6", "8n", Tone.now(), 0.7);
  drop.triggerAttackRelease("B5", "8n", Tone.now() + 0.14, 0.45);
  washGain.gain.rampTo(0.25, 0.6);
  await sleep(1600, id);
  washGain.gain.rampTo(0, 0.8);
  await sleep(800, id);
}

// ---------- listen: store the loudness curve, nothing else ----------
async function listen(ms, id) {
  const env = [];
  const iv = setInterval(() => {
    const db = micMeter.getValue();
    env.push(isFinite(db) ? db : -100);
    const x = clamp((db + 65) / 35, 0.1, 1);               // 0.1 = faint glow in silence
    sendLevel(String.fromCharCode(97 + Math.round(x * 25)));
    meterEl.textContent = "Room " + fmt(db) + "  ->  light " + Math.round(x * 100) + "%";
  }, STEP_MS);
  try { await sleep(ms, id); } finally { clearInterval(iv); }
  return env;
}

// ---------- translate: loudness curve -> knocks + wash ----------
function findPeaks(env) {
  const x = env.map(db => clamp((db + 65) / 35, 0, 1));
  const mean = x.reduce((a, b) => a + b, 0) / Math.max(1, x.length);
  const peaks = [];
  for (let i = 3; i < x.length - 3; i++) {
    let isMax = true;
    for (let k = -3; k <= 3; k++) if (x[i + k] > x[i]) isMax = false;
    if (isMax && x[i] > mean + 0.08 && x[i] > 0.15) {
      if (!peaks.length || (i - peaks[peaks.length - 1].i) * STEP_MS > 260) peaks.push({ i, v: x[i] });
    }
  }
  peaks.sort((a, b) => b.v - a.v);
  const top = peaks.slice(0, 9).sort((a, b) => a.i - b.i);
  // a quiet room still gets a few gentle knocks
  if (top.length < 3) {
    for (let t = 600; t < PLAY_MS - 500; t += 900 + Math.random() * 500)
      top.push({ i: Math.round(t / STEP_MS), v: 0.25 + Math.random() * 0.15 });
    top.sort((a, b) => a.i - b.i);
  }
  return { x, peaks: top };
}

function knock(v) {
  const base = clamp(Math.round((1 - v) * 6), 0, 6);        // louder -> lower
  const notes = [SCALE[base], SCALE[base + 2]];             // a small two-note chord
  stone.triggerAttackRelease(notes, "16n", Tone.now(), 0.4 + 0.5 * v);
  click.triggerAttackRelease("32n", Tone.now(), 0.4 + 0.5 * v);
}

async function respond(env, id) {
  const { x, peaks } = findPeaks(env);
  meterEl.textContent = "Knocks: " + peaks.length;
  clearTimers();
  peaks.forEach(p => later(p.i * STEP_MS, () => { if (id === runId) knock(p.v); }));
  // sea wash follows the room's loudness, swelling like waves
  const t0 = performance.now();
  const iv = setInterval(() => {
    const t = performance.now() - t0;
    const k = clamp(Math.floor(t / STEP_MS), 0, Math.max(0, x.length - 1));
    const level = x.length ? x[k] : 0.2;
    const swell = 0.6 + 0.4 * Math.sin(2 * Math.PI * t / 3500);
    const edge = Math.min(1, t / 800, (PLAY_MS - t) / 800);  // fade in and out
    washGain.gain.rampTo(clamp((0.06 + 0.4 * level) * swell * Math.max(0, edge), 0, 0.6), 0.1);
    washFilter.frequency.rampTo(300 + level * 1400, 0.1);
    const db = meter.getValue();                              // the light follows the answer
    const lx = clamp((db + 55) / 40, 0, 1);
    sendLevel(String.fromCharCode(97 + Math.round(lx * 25)));
  }, 100);
  try { await sleep(PLAY_MS, id); }
  finally { clearInterval(iv); washGain.gain.rampTo(0, 0.5); }
  await sleep(1200, id);                                      // let the reverb tail finish
}

// ---------- the two events ----------
async function onIn() {
  await init();
  const id = ++runId;
  wash.start();
  lightOn = true;
  send("3"); say("Pearl in.");
  await playIntro(id);
  while (id === runId) {
    say("Listening for 5 seconds.");
    const env = await listen(LISTEN_MS, id);
    if (id !== runId) break;
    say("Answering with sea and stone.");
    await respond(env, id);
  }
}
function onOut() {
  lightOn = false;
  runId++;
  clearTimers();
  try { washGain.gain.rampTo(0, 0.3); } catch (e) {}
  setTimeout(() => { try { wash.stop(); } catch (e) {} }, 500);
  send("0"); setTimeout(() => send("0"), 300); say("Pearl out: silent.");
}

// ---------- serial ----------
async function readLoop(port) {
  const reader = port.readable.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const msg = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (msg.startsWith("raw")) document.getElementById("hall").textContent = msg;
      else if (msg === "IN") onIn();
      else if (msg === "OUT") onOut();
    }
  }
}

async function openPort(port) {
  await port.open({ baudRate: 9600 });
  writer = port.writable.getWriter();
  say("Arduino connected. Waiting for the pearl.");
  readLoop(port);
}

// Start: audio + microphone, then reuse the Arduino port you chose before.
// The very first time the browser still asks you to pick the port.
async function start() {
  await init();
  const ports = await navigator.serial.getPorts();
  const known = ports.find(p => [0x2341, 0x1a86, 0x0403].includes(p.getInfo().usbVendorId)) || ports[0];
  if (known) {
    try { await openPort(known); return; }
    catch (e) { say("Could not open the saved port (" + e.message + "). Pick it manually."); return; }
  }
  await openPort(await navigator.serial.requestPort());
}

async function pick() {
  await init();
  await openPort(await navigator.serial.requestPort());
}

document.getElementById("start").onclick   = () => start().catch(e => say("Error: " + e.message));
document.getElementById("pick").onclick    = () => pick().catch(e => say("Error: " + e.message));
document.getElementById("rezero").onclick = () => { send("R"); say("Re-zeroed the Hall baseline."); };
document.getElementById("simIn").onclick   = () => onIn();
document.getElementById("simOut").onclick  = () => onOut();
