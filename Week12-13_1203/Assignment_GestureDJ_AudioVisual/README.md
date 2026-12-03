# Gesture DJ

Creative Coding (DM-GY6063), Weeks 12-13 · Skylar Dong

Two virtual DJ platters controlled by hand gestures. p5.js + ml5.js handPose + Web Audio (AudioWorklet).
Pinch a platter to hold it, circle to scratch it. The sound is drawn as rings; two decks can be auto-synced.

## Run
Camera access needs a secure origin, so do not open `index.html` by double-click for the camera path
(mouse/touch mode works either way). Serve the folder:

    python3 -m http.server 8000      # then open http://localhost:8000

Or enable GitHub Pages (Settings, Pages, deploy from `main`) and open the Pages URL.

## Files
- `index.html`, `sketch.js`, `style.css` : the sketch
- `documentation.html` : write-up page (embeds the sketch), styled after the personal site
- `audio/` : four synthesized test loops (house 124, techno 130, hyperpop 150, acoustic-electronic 100 BPM)

## Audio
Load your own files with Load A / Load B. Put the BPM in the file name (e.g. `_130bpm`) or type it in the BPM box.
Third-party tracks in the project root are git-ignored.
