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
| `tests/` | Unit tests (Node) and browser tests (Playwright + Chromium, fake microphone playing `tests/mary.wav`, simulated storage failures). |
| `docs/Song Catcher - Pitch and Outline v3.docx` | The approved plan: 18 sections, five build stages. v1 and v2 exist only in Jason's chat history; v3 supersedes them. |

## Current status (v0.4.0, Oct 2026)

- Stage 1 of 5. GPT reviewed the plan and approved Stage 1 for prototype development (not certification of the finished app).
- GPT has done two code reviews. All seven issues found are fixed and covered by tests (see "Review history").
- v0.4.0 was a hardening pass before the iPhone test (see "Review history"): iPhone audio, saving and storage, finger-sized editing, and detection that copes with real singing (slow pitch drift, brief octave misreads).
- **Next step is Jason's real-device testing**, not new features: Netlify deploy, iPhone (Safari, Add to Home Screen) and PC, with his own recordings: a quiet hum, a low phrase, a whistle, repeated notes, a blues slide, free timing, background noise, and an old voice memo. For each: could he recover and play the melody, how much correction did it take, did the recording survive closing and reopening.
- Fix what that testing finds before starting Stage 2.

## Stage 1 scope (deliberately narrow — do not widen without Jason's say-so)

Record or import → detect notes → correct notes (move, resize, split, merge, add, delete, undo/redo) → standard-tuning tab and fretboard → compare playback (recording / notes / both, 50–100 % speed, loop a selection) → autosave and reopen → export (Song Catcher copy .json with audio + notes, original audio, MIDI, text tab, full backup) → "Check a saved file" → restore.

## Rules the code must keep (from the reviews)

1. **Recordings come first.** Capturing the sound must succeed even when detection fails. Audio is saved every half second and also held in memory; if storage fails, recording stops, the microphone is released, and messages state only what was actually stored. If nothing can be stored, the full recording goes to the red rescue panel (download / check the downloaded file / save into Song Catcher / discard), which stays until resolved, and the browser warns before leaving the page.
2. **Corrections are never lost.** Every note has a protected span (where it was first detected, plus where the user put it). "Detect again" keeps checked notes exactly, never refills trimmed parts, never brings back deleted notes (`cleared` spans), and never overlaps a correction. Only "Start over" (with confirmation, undoable) discards corrections. Notes saved by v0.1.0 get spans via `SC.ensureSpans` during migration, on opening an idea, and when reading older files, always before editing.
3. **Restore checks before it counts.** Files are fully validated first (format, version 1 only, notes, spans, octave setting, audio present, size, CRC-32). Success is counted only after the write is read back and the audio matches byte for byte. A failed write is rolled back and reported only as a failure. Restore and "Check a saved file" always inspect the recording actually stored on the device; a missing or damaged recording is put back from the file and reported as a repair.
4. **Status words stay honest.** "Saved on this device" ≠ backed up. After a download: "Download requested". "Copy checked" only after "Check a saved file" reads the file back and its fingerprint matches. The fingerprint (`contentKey`, key schema 3) covers the recording's CRC, title, guitar octave setting, notes with their spans, and deletions; tab spacing is excluded as a display preference.
5. **Honest about accuracy.** Detection is a first draft. Key, tempo and meter are not in Stage 1; when they come, "uncertain", "no fixed tempo" and "leave unassigned" are valid answers.
6. **Phones are first-class.** The Record and Play taps start audio immediately (iPhone Safari refuses audio started later); the audio session is set to play-and-record while recording and playback afterwards (`navigator.audioSession`, where supported). A brief audio interruption is ridden out (stop only if audio does not return within 1.5 s, and say a moment may be missing). Phones get "Share or Save to Files" next to every download, because downloads from iPhone Home Screen apps are unreliable. On iPhone outside the Home Screen app, the home screen explains that Safari can erase a site's saved data after 7 days without a visit, and that the Home Screen app has its own separate library. Note rows are taller (22 px) on touch screens, with a wider touch zone; the nearest note wins.
7. **Detection follows the singer.** Tuning is judged per note against the singer's tuning over the surrounding seconds (followed note by note, so drift past 50 cents is tracked, then smoothed; anchored to the first two seconds). Short pieces exactly an octave off inside or at the edge of one continuous sound are folded back; pieces never join across a loudness dip (a re-attack), so repeated notes stay separate. Drift of 25 cents or more is explained in the editor.
8. **Simplest and freest.** Runs entirely in the browser, audio stays on the device, free static hosting (Netlify). No accounts, no servers, no paid services unless Jason asks.

## Running the tests

```bash
npm install                      # Playwright, for the browser tests only
npx playwright install chromium  # skip if a Chromium is already set up
npm test                         # everything: unit + browser tests (serves song-catcher/ on port 8765)
npm run test:unit                # unit tests only, no browser needed
```

`npm test` ends with "EVERYTHING PASSED" or "SOME TESTS FAILED" and exits non-zero on any failure or crash. Playwright is pinned to 1.56.1 because Claude Code cloud containers ship the matching Chromium in `/opt/pw-browsers`; a newer Playwright would look for a browser that isn't there.

Current results (v0.4.0), all passing, 187 checks: unit tests `test-detect` 11, `test-merge` 10, `test-legacy` 12, `test-voice` 13 (drift, octave misreads, repeated notes; v0.3.0 fails six of these); browser tests `e2e.js` 26 (original flow), `e2e-v2.js` 48 (review-1 fixes and the full record → correct → reopen → export → check → restore-into-an-empty-library round trip, audio byte-identical), `e2e-v3.js` 48 (review-2 fixes), `e2e-v4.js` 19 (interruptions, drift in the app, iPhone emulation: Home Screen advice, touch rows, share sheet); the app also opens from a local file. None of this replaces testing on a real iPhone with a real voice.

When you change behaviour, add or update a test, and run the whole suite before delivering.

## Delivering a new version

1. Bump `VERSION` in `app.js` and the cache name in `sw.js`.
2. Run all tests.
3. Zip **only** the `song-catcher/` folder as `Song Catcher Stage 1 vX.Y.Z.zip` (Jason's rule: deliverable zips contain only what is needed to deploy). Never rename or overwrite older versions.
4. Tell Jason in plain language what changed, what was tested, and what still needs a real device. To update the live site, he drags the unzipped `song-catcher` folder onto the Deploys tab of his Netlify site.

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

## Later stages (from the plan — not yet)

Stage 2 musical refinement: key candidates (incl. modal/blues, with confidence), optional rhythm grid and meter, capo modes, alternate tunings, fingering preferences and alternatives, harmonica key + position, MusicXML and PDF export.
Stage 3 song development: permanent song identity, fragments, chosen versions, lyrics and revisions, simple accompaniment, phone-to-PC transfer.
Stage 4 performance library: Master Song List import, working-question search, chart templates, setlists with snapshots, offline stage mode, full backup and verified restore.
Stage 5 career and advanced: credits, permissions, secure private material, releases, collaboration, experimental full-recording analysis, optional AI helpers.
