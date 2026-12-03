let mySound

function preload(){
  mySound = loadSound('Clear_ShawnRemix.mp3')
}

async function setup() {
 createCanvas(windowWidth, windowHeight);
}

function draw() {
  background(220);
  text("click to play the sound, demonstrating the start() method", 0, 20, width);
}

// function mousePressed() {
//   sample.start();
// }

function mousePressed() {
  let playbackSpeed1 = map(mouseX, 0, windowWidth, 0.5, 2.0);
  let playbackSpeed2 = map(mouseY, 0, windowHeight, 0.5, 2.0);

  if (mySound.isPlaying()) {
    mySound.rate(playbackSpeed1);
  } 
  
  else {
    mySound.loop();
    mySound.rate(playbackSpeed2);
  }

}