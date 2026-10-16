# Song Catcher — project guide for Claude Code

Song Catcher is Jason Moon's melody-capture app. Hum, sing or whistle a melody, or import a recording; the app finds the notes, lets you correct them, and shows where to play them on guitar (standard tuning). Jason is a folk/Americana singer-songwriter; the long-term goal is a tool that catches song ideas and keeps a song's whole life together (writing, arrangement, recording, performance, history).

Tagline: "Hum it. See it. Play it. Keep it."  ("Song Catcher" is a working name.)

## Where things are

| Path | What it is |
|---|---|
| `song-catcher/` | The app. Plain HTML/CSS/JS, no dependencies, no build step. This folder is what gets deployed. |
| `song-catcher/detect.js` | Music engine, testable in Node: YIN pitch tracking, note segmentation, fingering, octave choice, Detect-again merge (`protectedSpan`, `validSpan`, `ensureSpans`, `mergeKeepingEdits`), CRC-32, MIDI / WAV / text-tab writers. |
| `song-catcher/app.js` | The app: IndexedDB storage, recorder, editor, playback, export / check / restore, rescue panel, data migration. |
| `song-catcher/index.html`, `style.css` | Page and styling (light and dark). |
| `song-catcher/sw.js`, `manifest.webmanifest`, icons | Offline support and iPhone home-screen install. Bump the cache name in `sw.js` with every version. |
| `tests/` | Unit tests (Node) and browser tests (Playwright + Chromium, fake microphone playing `tests/mary.wav`, simulated storage failures). `tests/bench-singing.js` is a detection benchmark, not part of `npm test`. |
| `docs/Song Catcher - Pitch and Outline v3.docx` | The approved plan: 18 sections, five build stages. v1 and v2 exist only in Jason's chat history; v3 supersedes them. |

## Current status (v0.5.0, Oct 2026)

- Stage 1 of 5. GPT reviewed the plan and approved Stage 1 for prototype development (not certification of the finished app).
- GPT has done two code reviews. All seven issues found are fixed and covered by tests (see "Review history").
- v0.4.0 and v0.5.0 were hardening passes before the iPhone test (see "Review history"). v0.5.0: detection that copes with how people really sing (wide vibrato, scoops, slides, fall-offs, high whistles), a note grid that works for long recordings on iPhone, opening instantly with a weak signal, and honest exports when a stored recording is damaged.
- **Next step is Jason's real-device testing**, not new features: Netlify deploy, iPhone (Safari, Add to Home Screen) and PC, with his own recordings: a quiet hum, a low phrase, a whistle, repeated notes, a blues slide, free timing, background noise, and an old voice memo. For each: could he recover and play the melody, how much correction did it take, did the recording survive closing and reopening.
- Fix what that testing finds before starting Stage 2.

## Stage 1 scope (deliberately narrow — do not widen without Jason's say-so)

Record or import → detect notes → correct notes (move, resize, split, merge, add, delete, undo/redo) → standard-tuning tab and fretboard → compare playback (recording / notes / both, 50–100 % speed, loop a selection) → autosave and reopen → export (Song Catcher copy .json with audio + notes, original audio, MIDI, text tab, full backup) → "Check a saved file" → restore.

## Rules the code must keep (from the reviews)

1. **Recordings come first.** Capturing the sound must succeed even when detection fails. Audio is saved every half second and also held in memory; if storage fails, recording stops, the microphone is released, and messages state only what was actually stored. If nothing can be stored, the full recording goes to the red rescue panel (download / check the downloaded file / save into Song Catcher / discard), which stays until resolved, and the browser warns before leaving the page.
2. **Corrections are never lost.** Every note has a protected span (where it was first detected, plus where the user put it). "Detect again" keeps checked notes exactly, never refills trimmed parts, never brings back deleted notes (`cleared` spans), and never overlaps a correction. Only "Start over" (with confirmation, undoable) discards corrections. Notes saved by v0.1.0 get spans via `SC.ensureSpans` during migration, on opening an idea, and when reading older files, always before editing.
3. **Restore checks before it counts.** Files are fully validated first (format, version 1 only, notes, spans, octave setting, audio present, size, CRC-32). Success is counted only after the write is read back and the audio matches byte for byte. A failed write is rolled back and reported only as a failure. Restore and "Check a saved file" always inspect the recording actually stored on the device; a missing or damaged recording is put back from the file and reported as a repair. Exports never replace a recording's check value: if the stored recording no longer matches it, the copy or backup is still made but says the recording may be damaged, and it does not count as a copy of the idea.
4. **Status words stay honest.** "Saved on this device" ≠ backed up. After a download: "Download requested". "Copy checked" only after "Check a saved file" reads the file back and its fingerprint matches. The fingerprint (`contentKey`, key schema 3) covers the recording's CRC, title, guitar octave setting, notes with their spans, and deletions; tab spacing is excluded as a display preference.
5. **Honest about accuracy.** Detection is a first draft. Key, tempo and meter are not in Stage 1; when they come, "uncertain", "no fixed tempo" and "leave unassigned" are valid answers.
6. **Phones are first-class.** The Record and Play taps start audio immediately (iPhone Safari refuses audio started later); the audio session is set to play-and-record while recording and playback afterwards (`navigator.audioSession`, where supported). A brief audio interruption is ridden out (stop only if audio does not return within 1.5 s, and say a moment may be missing). Phones get "Share or Save to Files" next to every download, because downloads from iPhone Home Screen apps are unreliable. On iPhone outside the Home Screen app, the home screen explains that Safari can erase a site's saved data after 7 days without a visit, and that the Home Screen app has its own separate library. Note rows are taller (22 px) on touch screens, with a wider touch zone; the nearest note wins. The note grid and time strip only ever draw the visible window (a full-length spacer gives the scroll range): Safari on iPhone refuses canvases over about 16.7 million pixels, so never size a canvas to the whole recording. Recording audio held in memory is stored at once when the page is hidden (a phone may close a background page without warning). The app opens from its saved copy (cache-first service worker, whole version at a time, never caching error responses), so it starts at once with no signal or a weak one; a newer version fetched in the background is announced in its own bar (`#update`), never in the notice area.
7. **Detection follows the singer.** Tuning is judged per note against the singer's tuning over the surrounding seconds (followed note by note, so drift past 50 cents is tracked, then smoothed; anchored to the first two seconds). Short pieces exactly an octave off inside or at the edge of one continuous sound are folded back; pieces never join across a loudness dip (a re-attack), so repeated notes stay separate. Drift of 25 cents or more is explained in the editor. A new note needs the pitch to leave the current note *and settle* on a level at least 3/4 of a semitone away, judged over about one vibrato cycle (170 ms), so vibrato (even a semitone each way), scoops into a note, slides between notes and fall-offs belong to the note they decorate; the cut goes at a re-attack inside the move, or where the fewest readings fall on the wrong side. Short pieces that only glide (never hold a pitch for 70 ms) join the note they glide into or away from. Quick notes from about 120 ms are kept. Whistles are read up to G#7 (3400 Hz). When changing detection, run `tests/test-singing.js` and compare `tests/bench-singing.js` against the previous version (pass the older project folder as an argument).
8. **Simplest and freest.** Runs entirely in the browser, audio stays on the device, free static hosting (Netlify). No accounts, no servers, no paid services unless Jason asks.

## Running the tests

```bash
npm install                      # Playwright, for the browser tests only
npx playwright install chromium  # skip if a Chromium is already set up
npm test                         # everything: unit + browser tests (serves song-catcher/ on port 8765)
npm run test:unit                # unit tests only, no browser needed
```

`npm test` ends with "EVERYTHING PASSED" or "SOME TESTS FAILED" and exits non-zero on any failure or crash. Playwright is pinned to 1.56.1 because Claude Code cloud containers ship the matching Chromium in `/opt/pw-browsers`; a newer Playwright would look for a browser that isn't there.

Current results (v0.5.0), all passing, 234 checks: unit tests `test-detect` 11, `test-merge` 10, `test-legacy` 12, `test-voice` 13 (drift, octave misreads, repeated notes; v0.3.0 fails six of these), `test-singing` 21 (wide vibrato, scoops, slides, fall-offs, quick notes, high whistles, and fixed sets of random melodies; v0.4.0 fails 13 of these); browser tests `e2e.js` 26 (original flow), `e2e-v2.js` 48 (review-1 fixes and the full record → correct → reopen → export → check → restore-into-an-empty-library round trip, audio byte-identical), `e2e-v3.js` 48 (review-2 fixes), `e2e-v4.js` 19 (interruptions, drift in the app, iPhone emulation: Home Screen advice, touch rows, share sheet), `e2e-v5.js` 26 (100-second recording on a 3x iPhone screen and at highest zoom, singing detection in the app, opening with a signal that never answers via its own test server on port 8767, damaged-recording exports, storing on page hide); the app also opens from a local file. None of this replaces testing on a real iPhone with a real voice.

Detection benchmark (random melodies, same ones for each version; seed 777, 120 per style), percent exactly right, v0.4.0 → v0.5.0: plain with rests 100 → 100, plain re-attacked 100 → 100, legato with glides 92 → 92, mild vibrato 98 → 99, wide vibrato (50–90 cents) 20 → 81, scoops 53 → 98, quick notes (120–200 ms) 95 → 94, noise and drift 100 → 100.

When you change behaviour, add or update a test, and run the whole suite before delivering.

## Delivering a new version

1. Bump `VERSION` in `app.js` and the cache name in `sw.js`.
2. Run all tests.
3. Zip **only** the `song-catcher/` folder as `Song Catcher Stage 1 vX.Y.Z.zip` (Jason's rule: deliverable zips contain only what is needed to deploy). Never rename or overwrite older versions.
4. Tell Jason in plain language what changed, what was tested, and what still needs a real device. To update the live site, he drags the unzipped `song-catcher` folder onto the Deploys tab of his Netlify site. From v0.5.0 on, the app opens from its saved copy: the first time it is opened after a deploy, it shows the previous version with a bar saying a new version is ready ("Use it now"), and the next opening uses the new one.

## Working with Jason

- He is not a programmer. Explain in plain words; skip jargon and long step recaps.
- He often brings GPT's review of the code. Check each point against the code, fix what is real (say so if a point is wrong), add tests, deliver one corrected version.
- Make small, obvious fixes yourself instead of flagging them for him.
- If he asks *why* something was done, answer the question; don't start changing things he didn't ask for.
- Don't spend effort on unrequested features or extra steps.
- Don't publish to hosted pages or links unless he asks; deliver files.

## Review history

- **Plan reviews (GPT, Oct 8):** v1 → v2 (one permanent song record, capture screen, chart formatting, song-list fields, trustworthy storage, history tools) → v3 (honest accuracy claims, three layers: original / detected / editable, "just show me the notes" mode, split/merge, fingering preferences, simple accompaniment moved earlier, interruption-safe recording, small first proof). GPT: "ready for prototype development."
- **Code review 1 (Oct 11) → v0.2.0:** recording failures left the mic on and over-reported what was saved; "Detect again" brought back deleted notes and overlapped trimmed notes; restore accepted files missing audio or with unsupported versions and miscounted failures; export status claimed "downloaded" without proof.
- **Code review 2 (Oct 11) → v0.3.0:** restore said "identical" without checking that the stored recording existed (and ignored octave setting and spans); v0.1.0 notes lacked spans, so trims could be refilled; the emergency download button could vanish when another message replaced it. While testing, a migration bug was also found and fixed (new records default to the current key schema, so migration must read the stored record's `keySchema`).

- **Hardening pass (Oct 16) → v0.4.0:** done before Jason's first iPhone test, no new features. iPhone: audio started inside the tap, audio session types, interruption tolerance with an honest note, "Share or Save to Files" on phones, Home Screen advice about Safari's 7-day storage erasure, count of ideas without a checked copy. Editing: finger-sized rows and touch zones, nearest note wins. Detection: per-note drift-following tuning (circular statistics, unwrapped, anchored to the start), octave-misread folding, re-attack check before joining pieces; drift shown in the editor.

- **Second hardening pass (Oct 16) → v0.5.0:** done at Jason's request ("think long and hard"), no new features. Detection: probing with realistic singing showed vibrato of 70 cents or more shattered each held note into alternating half steps (and skewed the tuning by 50 cents), scoops added a false note below almost every note, slides added passing notes, and whistles above E7 were read an octave low; the note-splitting step was rebuilt (see rule 7) and checked against a random-melody benchmark so nothing else got worse. Note grid: the canvas was sized to the whole recording (about 50 million pixels for 100 seconds on an iPhone, three times Safari's limit, so long recordings would not draw), and anything past 30,000 points (about 3.5 minutes, or 75 seconds at highest zoom) was unreachable; now only the visible window is drawn. Also: the offline copy is used first (v0.4.0 waited on the network, so a weak signal could stop the app opening), error pages are never cached, exports no longer replace a damaged recording's check value, recording audio is stored at once when the page is hidden, tapping the time strip just past the end no longer throws an error, and a very long pitch line no longer overflows `Math.min(...)`. The test runner now exits non-zero on any failure (it used to report success even when every browser test crashed), and Playwright is pinned to 1.56.1.

## Later stages (from the plan — not yet)

Stage 2 musical refinement: key candidates (incl. modal/blues, with confidence), optional rhythm grid and meter, capo modes, alternate tunings, fingering preferences and alternatives, harmonica key + position, MusicXML and PDF export.
Stage 3 song development: permanent song identity, fragments, chosen versions, lyrics and revisions, simple accompaniment, phone-to-PC transfer.
Stage 4 performance library: Master Song List import, working-question search, chart templates, setlists with snapshots, offline stage mode, full backup and verified restore.
Stage 5 career and advanced: credits, permissions, secure private material, releases, collaboration, experimental full-recording analysis, optional AI helpers.
