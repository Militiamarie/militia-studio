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

> Phase 4: **real accounts, feed, stories, follows, DMs and cloud projects** (needs the Netlify backend).
> - **Backend:** one Netlify Function (`netlify/functions/api.mjs`, routes under `/api/*`) with **Netlify Blobs** for storage. Free tier, no outside database.
> - **Accounts:** sign up with a username (email optional) and password. Passwords are hashed with scrypt (N=2^15). The session is an httpOnly, SameSite=Lax HMAC cookie that lasts 30 days. Profiles have a display name, a bio and an avatar (compressed to a 320 px JPEG on the device). You can delete your account, which removes everything you own.
> - **Feed:** post a track or beat (MP3/M4A/WAV up to 30 MB) with a cover and caption, or tap **Post** in the Studio to render your mix. Newest first, with For You and Following tabs, likes, comments, delete-own and share links. Each profile has a post grid. If the feed is empty you see a labelled intro card; there are no fake posts.
> - **Stories:** a photo or an audio clip up to 3 MB. They expire after 24 h. Gold rings go dim once you've seen them, and you can see view counts on your own stories.
> - **Follows and DMs:** follow or unfollow, artist search, DM threads with unread counts. Chats poll every 4 s and the unread dot every 30 s.
> - **Studio:** save, open and delete projects in your account (tracks, offsets, trims, mixer and FX; audio stored as WAV that only you can read). You can drag clips (snaps to 1/16, hold Shift for free movement) and trim either edge.
> - **Safety:** size limits, rate limits (signup 5/h/IP, login 10/15 min, posts 20/h, comments 60/h, DMs 120/h), text sanitizing, image magic-byte checks, a CSRF header (`x-militia: 1`) on writes and no secrets in client code. Media goes up in 4 MB chunks to stay under the Functions payload limit. The service worker never caches `/api`.
> - **Hosting:** Netlify runs build `npm run build` and publishes `dist/` with functions from `netlify/functions`. GitHub Pages still serves the static copy, where the social tabs show an "offline copy" notice. When the Netlify site exists, set `window.MS_LIVE_URL` in `index.html` and GitHub Pages will forward visitors there.
> - **Local dev:** `npm install && node scripts/dev.mjs 8888` starts the static site, the API and a local Blobs emulator.

> **Hosting options (Phase 4b):** the API is host-agnostic (`server/core.mjs`) with two thin entries.
> - **Netlify:** `netlify/functions/api.mjs` + Netlify Blobs (`server/netlify-store.mjs`), config in `netlify.toml`.
> - **Vercel:** `api/[...path].mjs` + a *private* Vercel Blob store (`server/vercel-store.mjs`), config in `vercel.json` (build `npm run build`, output `dist`). Needs the env var `SESSION_SECRET` and a Blob store connected to the project (`BLOB_STORE_ID`/OIDC or `BLOB_READ_WRITE_TOKEN`).
> - **Vercel Hobby limits matter:** Blob allows 2,000 writes/lists and 10,000 uncached reads a month and then blocks the store for 30 days, so the Vercel adapter keeps rate-limit counters in memory, caches GET reads for a few seconds, and the client polls slowly (chat backs off 4→20 s, unread dot every 90 s). A full two-account end-to-end run costs about 80 writes + 230 reads. For real traffic move metadata to a Redis/Postgres marketplace store.
> - **Local:** `node scripts/dev.mjs 8888` (Netlify path) or `node scripts/dev-vercel.mjs 8890` (Vercel path with an op-counting fake Blob, `GET /__ops`). Tests: `/workspace/militia-studio-test/test4.js` (`BASE=… node test4.js`).
