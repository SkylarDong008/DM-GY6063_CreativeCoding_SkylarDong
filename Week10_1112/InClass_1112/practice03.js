let osc1;
let freq = 440;
let playing = false;
let amp = 0;

function setup() {
  let cnv = createCanvas(400, 400);
  cnv.mousePressed(playOscillator);

  osc1 = new p5.Oscillator('sine');
  osc1.amp(0);
}

function draw() {
  background(220);

  freq = constrain(map(mouseX, 0, width, 100, 500), 100, 500);
  amp = constrain(map(mouseY, height, 0, 0, 1), 0, 1);

  text('Tap to play', 20, 20);
  text('freq: ' + round(freq) + ' Hz', 20, 40);
  text('amp: ' + amp.toFixed(2), 20, 60);

  if (playing) {
    osc1.freq(freq, 0.1);
    osc1.amp(amp, 0.1);
  }
}

function playOscillator() {
  userStartAudio();

  if (!playing) {
    osc1.start();
    playing = true;
  }
}

function mouseReleased() {
  if (playing) {
    osc1.amp(0, 0.1);
    playing = false;
    osc1.stop(0.11);
  }
}




// function preload(){
//   osc1 = loadSound('Clear_ShawnRemix.mp3')
//   osc2 = loadSound('NextLevelCharli.mp3')
// }

// function mousePressed(){

// }

