# Keystone – VR piano coach (Meta Quest 3)

Open `index.html` over HTTPS in the Quest browser and press **Enter VR** or **Mixed reality**.
Play the piano with hand tracking; lessons and songs live in `lessons/` and `songs/`.

## Song format (`songs/*.json`)

```json
{
  "title": "Ode to Joy", "composer": "Beethoven", "bpm": 104, "time": "4/4", "pickup": 0,
  "parts": { "R": "E4:q@3 E4 F4@4 G4@5 | ...", "L": "C3:w@5 | ..." },
  "sections": [ { "title": "Theme", "bars": "1-4", "text": "What to watch for…", "steps": ["listen", "R", "L", "both", "play@0.75", "play@1"] } ]
}
```

Tokens: `NOTE[+NOTE…][:DURATION][@FINGER[+FINGER…]]`, `r:DURATION` for rests, `|` bar lines (checked).
Durations: `w h q e s` (+ `.` for dotted) or a number of beats. Durations carry over to the next notes.
Add the file name (without `.json`) to `songs/library.json` to list it.

The app also imports MIDI (`.mid`), MusicXML (`.musicxml`, `.mxl`) and these JSON files from the "Add a song" button.

Credits: Salamander Grand Piano samples by Alexander Holm (CC BY 3.0); hand models from WebXR Input Profiles (MIT); three.js (MIT).
