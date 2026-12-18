let lines = [];
let currentLine = [];

function setup() {
  createCanvas(windowWidth, windowHeight);

  let savedLines = localStorage.getItem("myLines");

  if (savedLines) {
    lines = JSON.parse(savedLines);
  }
}

function draw() {
  background(255);

  stroke(0);
  strokeWeight(2);
  noFill();

  for (let i = 0; i < lines.length; i++) {
    drawLine(lines[i]);
  }

  drawLine(currentLine);
}

function drawLine(points) {
  beginShape();

  for (let i = 0; i < points.length; i++) {
    vertex(points[i].x, points[i].y);
  }

  endShape();
}

function mousePressed() {
  currentLine = [{ x: mouseX, y: mouseY }];
}

function mouseDragged() {
  currentLine.push({ x: mouseX, y: mouseY });
}

function mouseReleased() {
  if (currentLine.length > 1) {
    lines.push(currentLine);
    localStorage.setItem("myLines", JSON.stringify(lines));
  }

  currentLine = [];
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}


function keyPressed() {
  if (key === "c" || key === "C") {
    lines = [];
    currentLine = [];
    localStorage.removeItem("myLines");
  }
}