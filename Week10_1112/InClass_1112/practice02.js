let mySound;
let isDragging = false;
let rectSize = 30;
let x = 0;

function preload() {
  mySound = loadSound('Clear_ShawnRemix.mp3');
}

function setup() {
  createCanvas(windowWidth, windowHeight);
}

function draw() {
  background(220);
  let time = mySound.currentTime();
  let duration = mySound.duration();
  
  if (!isDragging) {
    x = map(time, 0, duration, 0, width - rectSize);
  }

  rect(x, height / 2, rectSize, rectSize);
  textSize(20);
  text(round(time) + "s", 10, 30);
}

function mousePressed() {

  // Check if mouse is inside the rect
  if (
    mouseX >= x &&
    mouseX <= x + rectSize &&
    mouseY >= height / 2 &&
    mouseY <= height / 2 + rectSize
  ) {
    isDragging = true;
  } else {
    // Click elsewhere to play / pause
    if (mySound.isPlaying()) {
      mySound.pause();
    } else {
      mySound.play();
    }
  }
}

function mouseDragged() {
  if (isDragging) {
    // Move rect with mouse
    x = constrain(mouseX - rectSize / 2, 0, width - rectSize);
  }
}

function mouseReleased() {
  if (isDragging) {

    let duration = mySound.duration();

    // Convert rect position to audio time
    let newTime = map(x, 0, width - rectSize, 0, duration);

    // Jump to selected time
    let wasPlaying = mySound.isPlaying();
    mySound.jump(constrain(newTime, 0, max(0, duration - 0.001)));

    if (!wasPlaying) {
      mySound.pause();
    }

    isDragging = false;
  }
}


// let mySound;

// function preload() {
//   mySound = loadSound('Clear_ShawnRemix.mp3');
// }

// function setup() {
//   createCanvas(windowWidth, windowHeight);
// }

// function draw() {
//   background(220);

//   let time = mySound.currentTime();
//   let duration = mySound.duration();

//   let x = map(time, 0, duration, 0, width - 30);

//   rect(x, height / 2, 30, 30);

//   textSize(20);
//   text(round(time), 10, 30);
  
// }

// function mousePressed() {
//   if (mySound.isPlaying()) {
//     mySound.pause();
//   } else {
//     mySound.play();
//   }
// }


// function mouseDragged() {
//   if (isDragging) {
//     x = constrain(mouseX-rectSize / 2, 0, width-rectSize);
//   }
// }


// function mouseReleased() {
//   if (isDragging) {

//     let duration = mySound.duration();
//     let newTime = map(x, 0, width-rectSize, 0, duration);

//     // Jump to selected time
//     let wasPlaying = mySound.isPlaying();
//     mySound.jump(constrain(newTime, 0, max(0, duration - 0.001)));

//     if (!wasPlaying) {
//       mySound.pause();
//     }

//     isDragging = false;
//   }
// }
