#!/bin/zsh
set -e
cd "${0:A:h}/plotter"
if [[ ! -x .sonic-audio || RekordAudio.swift -nt .sonic-audio ]]; then
 swiftc -parse-as-library RekordAudio.swift -o .sonic-audio
fi
open -a 'Google Chrome' http://127.0.0.1:18745/
exec /usr/bin/python3 SonicAudio.py
