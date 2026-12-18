#!/bin/bash
# Double-click (macOS) or run: bash start.command
cd "$(dirname "$0")"
PORT=8123
echo "Particle Tree → http://localhost:$PORT   (Ctrl+C to stop)"
( sleep 1; open "http://localhost:$PORT" ) &
python3 -m http.server $PORT
