# Hand over Hand

**DM-GY 6063 Creative Coding · Final Project · Skylar Dong · Fall 2026**

*Who made this, me or the machine?*

Project page: https://skylardong.is/making/creative-coding/sonic-record

Hand over Hand is a drawing made by a person and a machine together. Paper spins on a motorized turntable while a pen plotter moves a pen toward and away from its center. The music sets the wave, and I bend it live at a DJ controller, so both the machine's marks and mine stay on the paper.

---

## 1. How it works

The circular motion comes from the paper, not from the plotter. The plotter moves along only one axis, which changes the pen's distance from the center (the radius). Spinning paper plus an in-and-out pen gives a flower-like curve.

```
petals per revolution  =  seconds per paper revolution  ×  pen round trips per second
```

When this number is a whole number (for example 6.00), every revolution retraces the same petals. When it is slightly off (for example 6.04), each new line lands just beside the previous one, and moiré patterns build up over many revolutions.

### System architecture

```
                         ┌──────────────── Mac ────────────────────────────────────┐
  Rekordbox 7 (music) ──▶│ RekordAudio.swift  captures Rekordbox's audio          │
                         │        │ raw samples                                    │
                         │        ▼                                                │
                         │ SonicAudio.py      FFT → low / mid / high levels        │
                         │        │ Server-Sent Events, http://127.0.0.1:18745     │
                         │        ▼                                                │
  DDJ-FLX4  ──USB MIDI──▶│ Chrome: Plotter_V05_7b.html                             │
                         │   · blends wave shapes from the music                   │
                         │   · applies knobs and jog wheel                         │
                         │   · checks travel limits                                │
                         └────────┬────────────────────────────────────────────────┘
                                  │ USB serial (Web Serial), G-code
                                  ▼
                         Pen plotter  ── moves the pen along the radius
                                  ▲
                         Turntable    ── spins the paper (independent, set by hand)
```

The turntable is not connected to the computer. Its speed is set by hand with a PWM motor controller, and you enter that speed (RPM) on the page so it can calculate the petal count.

---

## 2. Prerequisites

### Hardware

| Part | What I used | Required? |
|---|---|---|
| Pen plotter | Desktop XY plotter running DrawCore firmware (GRBL-compatible), USB serial at 115200 baud | Required for drawing |
| Turntable | DIY: 12 V DC gearmotor → GT2 belt (3D-printed in TPU) → printed wheel on a Lazy Susan bearing, speed set with a PWM controller | Required for drawing |
| DJ controller | Pioneer DDJ-FLX4 | Optional: needed for knob and jog wheel control |
| Pen and paper | A fine-tip pen gives clearer moiré than a broad marker | Required |

Any GRBL-style plotter that accepts relative `G91 G1` moves and answers `?` with a `<Idle|MPos:…>` status line should work. The page has only been tested with the setup above.

### Software

| Requirement | Why |
|---|---|
| macOS 13 or later | The audio helper uses Apple's ScreenCaptureKit to capture Rekordbox's audio |
| Google Chrome (desktop) | Web Serial (plotter) and Web MIDI (controller) are not available in Safari or Firefox |
| Python 3 with `numpy` | Runs the local server and the frequency analysis |
| Xcode Command Line Tools | Compiles `RekordAudio.swift` the first time you launch |
| Rekordbox 7 | Optional: the page can also listen to a microphone or a shared Chrome tab |

Install the tools once:

```bash
xcode-select --install
/usr/bin/python3 -m pip install --user numpy
```

---

## 3. About `127.0.0.1:18745`

- **`127.0.0.1`** is the standard address every computer uses to talk to itself ("localhost"). It is not my IP address and it does not reveal anything about my machine.
- **`18745`** is a port number I picked for this project. It has no special meaning; I chose a number that other apps are unlikely to use. It is set in `plotter/SonicAudio.py`, in two places (the address the server listens on and the `Host` check). If another program already uses that port, change both.
- **Can someone else open it?** Not from my computer. The server only listens on `127.0.0.1`, so other devices on the network cannot reach it. Anyone who downloads the project runs their own copy, and the same address then works on their Mac.
- **Why a local server at all?** Chrome cannot record another app's audio by itself. The small Swift helper captures Rekordbox's sound, Python turns it into three frequency levels, and the page reads them from `/levels`. The server also gives the page a `localhost` origin, which Chrome requires before it allows Web Serial.

---

## 4. Running it

### Full setup (plotter + turntable + DDJ-FLX4 + Rekordbox)

1. Open Rekordbox 7, then plug in the DDJ-FLX4 and the plotter.
2. Double-click `Start_Sonic.command`. It compiles the audio helper if needed, starts the local server and opens `http://127.0.0.1:18745/` in Chrome.
   The first time, macOS asks for **Screen & System Audio Recording** permission for Terminal. This is used only to capture Rekordbox's audio.
3. On the page, click **Connect Plotter** (choose the plotter's serial port), **Connect Audio** and **Connect MIDI**.
4. Start the turntable and enter its speed in **Paper RPM**.
5. Choose the deck (CH 1 or CH 2), tick the safety confirmation, and press **Start Auto**.

On the first run, remove the pen and watch one full cycle. The page refuses to start unless there is enough room on both sides of the current position, and it stops the plotter if a move would leave the test range.

### Without a DJ controller or Rekordbox

In the audio source menu next to **Connect Audio**, choose *Microphone / audio input* or *Shared tab or screen audio*, then play music from any source. The DDJ-FLX4 is only needed for knob and jog wheel control.

### Without any hardware

Open the page and leave the plotter disconnected. The path preview and the record preview still respond to the audio, so you can see what would be drawn.

### Opening the milestone versions

`Start_Sonic.command` only serves files in `plotter/`. To open the earlier versions, start a plain local server from the project folder:

```bash
python3 -m http.server 8000
```

Then open, for example, `http://localhost:8000/plotter/versions/Plotter_V03.html` in Chrome.

---

## 5. Controls (V05.7b)

| Input | Effect on the line |
|---|---|
| Music: low / mid / high | Blends three wave shapes: smooth sine (bass), rounded triangle (mids), sharper corners and ripples (highs). Silence pauses the motion. |
| **CFX** knob | Turn left for pointed petals, right for rounder, fuller petals |
| **LOW** knob | How far the petals reach (15–100 % of the travel) |
| **MID** knob | Shifts the whole pattern toward the center or the rim |
| **HI** knob | Adds fine ripples along each petal |
| **Jog wheel, top (touch and hold)** | Pauses the pen; turning while holding pushes the drawing forward or pulls it back |
| **Jog wheel, outer edge** | Small phase nudges while drawing continues |

The page also shows the **planned** and **measured** petals per revolution, so you can tune the paper speed, pen travel and speed limit toward a value just off a whole number.

Default settings: Y axis · 40 mm total travel · 20 mm/s speed limit · 1.6 RPM paper speed.

---

## 6. Files

Files marked `*` are also in the Brightspace submission; the rest are in the GitHub repository only.

```
README.md *
Start_Sonic.command *             Launcher (macOS)
plotter/
  Plotter_V05_7b.html *           Final version: music + DJ controller → plotter
  SonicAudio.py *                 Local server and frequency analysis
  RekordAudio.swift *             Rekordbox audio capture (ScreenCaptureKit)
  versions/                       Development milestones
    Plotter_V01.html *            Manual control over Web Serial
    Plotter_V02.html              Keyboard and mouse control with live position
    Plotter_V02_5.html            Continuous motion lab: sine, triangle and rounded waves
    Plotter_V03.html *            The DDJ-FLX4 jog wheel moves the pen carriage
    Plotter_V04.html              Music → plotter: audio level starts and stops the motion
website/
  web-preview/                    Project website (index.html) and its images
  Sonic_Simulator.html            Speed-matching simulator: predicts the drawing before using paper
  gesture_dj_layered_box_3d_dimensions.html   Early concept: 3D model of the transparent plotter box, with dimensions
  source-images/                  Source files for the diagrams
build/
  belt/                           3D-printed TPU GT2 belt (STL, 3MF, G-code)
  turntable/                      Lazy Susan bearing reference model and a printed PLA alternative (STEP / STL, Python generators)
  parts-refs/                     Parts reference pages
```

### Development milestones

1. **V01 · Manual control.** Connect to the plotter from the browser and move it step by step with buttons, and raise or lower the pen. This established the serial connection and showed that flipping the XY assembly upside down did not reverse the controls.
2. **V02 – V02.5 · From steps to continuous motion.** Drive the plotter with the keyboard and mouse, then replace single steps with a repeating wave and compare wave shapes on the real machine.
3. **V03 · Jog wheel → plotter.** Turning the DJ controller's jog wheel moves the pen; turning it back reverses it. This was the first part of the drawing I could "play".
4. **V04 · Music → plotter.** The audio level decides when the pen moves and when it pauses.
5. **V05.7b · Music + DJ → drawing.** Continuous drawing driven by the music's frequency bands, shaped live with the knobs and jog wheel, with petal-count feedback and travel safety checks.

The Simulator has no hardware requirements: open `website/Sonic_Simulator.html` in Chrome to explore how paper speed, pen travel and speed limits change the pattern.

---

## 7. Known limitations

- macOS only (the audio helper depends on ScreenCaptureKit).
- The turntable speed is not measured by the computer; the RPM value must be entered by hand.
- The jog wheel touch mapping assumes the DDJ-FLX4's default MIDI messages.
- Long sessions occasionally lost the plotter's USB connection during testing.
