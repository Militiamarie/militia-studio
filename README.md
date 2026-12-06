# MILITIA STUDIO · I AM

Phase 1 **visual prototype** of the Militia Studio music app shell by **Melitia Marie Productions / I AM** — gold-on-black, mobile/iPad-first.

Live: https://militiamarie.github.io/militia-studio/

Screens: Home feed + Stories · Discover · Create tool grid · Studio (real Web Audio DAW) with Melitia Master · AI Generate · IM messages · Profile.

> Phase 2: the **Studio is real** — Web Audio transport (play/pause/stop, loop, metronome, BPM), mic recording and audio import with gold waveforms, a working mixer (fader, pan, mute, solo, master, meters), per-track VoxBox inserts and the Smart Master chain reused from the melitia-master DSP (`mm-engine.js`), A/B, and offline WAV export. Home/Discover/AI Generate/IM/Profile are still Phase 1 mockups (AI generation is simulated).

Plain HTML/CSS/JS, no build step. Installable PWA (manifest + service worker).

> Phase 3a: **My Sounds + From-My-Sounds AI (free, on-device).**
> - **My Sounds** (`#sounds`, also on Create): drag-drop or pick WAV/MP3/M4A; audio + metadata live in IndexedDB (`militia-studio` DB) and survive reloads. Gold cards show the waveform, BPM, key/note, duration, loudness, percussive/tonal and a type (drum loop / melody / one-shot · kick/snare/hat/808… / vocal / fx). Preview, rename, delete, retag, and correct BPM (incl. ½ / ×2) and key.
> - **Analysis** (`vault-dsp.js`) is an *estimate*: spectral-flux onsets + autocorrelation tempo (snapped to whole bars for loops), chroma + Krumhansl key profiles (hip-hop minor bias), spectral/ZCR features for type, YIN f0 for 808/note one-shots. User corrections always win.
> - **Your Style** profile (localStorage `militia-style-v1`): tempo range, top keys, sample mix, genre guess — sets the builder defaults.
> - **AI Generate → From My Sounds** (`#ai/mine`): builds a multitrack beat **only from your vault** — beat-sliced drum loops, WSOLA time-stretch + pitch-shift of melodic loops into the target key, programmed one-shot drums per vibe (Trap/Boom Bap/West Coast/Drill/Lo-Fi), an 808 retuned from its detected pitch, vocal chops, FX on section changes, and an intro/main/break arrangement. Regenerate / Surprise me; Preview; **Open in Studio** loads real tracks into the Phase 2 engine.
> - **Describe a Song** (`#ai/song`) stays a labelled concept — "Coming soon — connect a music AI". Phase 3b hook: `window.MilitiaAI.textToMusic` (paid text-to-music API behind a serverless proxy; not wired).
