# Song Catcher

Hum it. See it. Play it. Keep it.

Sing, hum or whistle a melody into your phone or computer, or import a voice memo. Song Catcher finds the notes, lets you fix them, and shows where to play them on guitar. It also keeps your songs together: lyrics and chords, versions, arrangements (key, capo, tuning, harmonica), recordings, attachments and history; setlists frozen for a show; a full-screen performance mode; and a guitar tuner. Everything runs in your browser, and your recordings and lyrics stay on your device.

**Version:** 0.10.1-draft (local Suite lanes 1–2 draft; not deployed, not a release candidate, and not human-reviewed for notation accuracy)

## Put it online (Netlify)

1. Sign in at app.netlify.com.
2. Open your existing Song Catcher site's Deploys tab and drag the folder onto its deploy drop area. Upload it the same way every time, so the app keeps its address: Jason's site is published as `https://songcather.netlify.app/song-catcher/index.html`, so the uploaded folder must contain the `song-catcher` folder (the unzipped complete-app ZIP does). Keep the existing site address so this browser's stored library remains available; do not deploy the full project or any personal files.
3. On iPhone, open the address in Safari, tap Share, then Add to Home Screen, and record from the Home Screen icon (the Home Screen app has a separate library; move existing material with backup and restore, and keep a checked copy outside the browser).

To try it on a PC without Netlify, open `song-catcher/index.html` in Chrome or Edge (offline use and the "Prepare for the show" offline check need the web address, not a file).

## For Claude Code

Read `CLAUDE.md` first. It has the current status, the rules the code must keep, how to run the tests, and how to deliver a new version.

## Suite lanes 1–2 draft — Vibe Computer Code, 2026-12-18

The idea editor now has one **Song Catcher Suite** card; this is not a separate app and nothing is sent to a server or paid API.

- **Lane 1 — capture package.** Downloads a ZIP with the original recording byte for byte, `capture.json`, underlying `analysis/notes-and-chords.json`, file hashes, and an honesty README. Tempo, key, chords and structure remain `PENDING_ANALYSIS` unless explicitly supplied. A user-selected recording beat travels as `RECORDED_BEAT_USER_SELECTED`, not as an estimate.
- **Explicit musical facts.** The Suite tempo/key controls start blank. The ±5 BPM buttons work only after a tempo is entered; they never alter the recording. Automatic chord-card guesses are not read by the Suite. Explicit facts are saved with the idea and included in its copy fingerprint; the recorded-beat fallback is fingerprinted even before an `idea.suite` object exists. The full-song chord track is copied only when Jason taps **Use full-song chord track as draft**.
- **Provenance stays honest.** Missing provenance is `DO_NOT_KNOW`, never fabricated as `USER_ENTERED`. It may travel in a Lane 1 capture, but it cannot unlock Lane 2. Editing a documented fact records `USER_EDITED` and retains the prior source in `sourceDetail`. Invalid or theoretical key signatures that notation cannot render are refused rather than silently replaced.
- **Lane 2 — notation draft.** Explicit tempo and key with usable provenance are required; pending facts refuse the download. Outputs are a plain chord sheet for Jason, lead MusicXML, full **single-line** MusicXML with optional draft chords, melody-only MIDI with explicit tempo/key metadata, and the underlying notes-and-chords JSON. This is not a multipart or note-perfect transcription of a dense mix. MusicXML rhythm is rounded to sixteenth notes.
- **Review state.** Every package says accuracy is **DO NOT KNOW** until listening and Penny’s or another human notation reader’s review. Download requested is not represented as saved or verified.
- **Review hardening.** Enharmonic key spelling, custom-key restore/edit behavior, render-failure refusal, three-byte MIDI tempo, same-pitch overlap chains, exact-duplicate note-on collapse, distinct sub-tick coverage chains, ZIP traversal/reserved-name refusal, dropdown-option accumulation, beats-per-bar provenance, and Suite export error handling were reviewed and regression-tested. Exact duplicates within one coverage chain collapse to one MIDI note-on; distinct chains keep their own note-ons. The full-song chord-copy button and its Lane 2 output have real browser coverage.
- **Integration boundary.** Automatic Dropbox, Google Drive, Suno, RCC, lyric-timer and video-pipeline writes are **not built**. Packages contain local handoff data and `NOT_RUN_BY_SUITE` related-tool metadata only; Jason chooses any later handoff separately.
- **0.10.1 local hardening.** Suite copy fingerprints now compare meaningful tempo/key/chord/provenance fields independent of object property order, derived status and unknown extra fields; recorded-beat fallback and real edits remain fingerprinted, and matching legacy checked-copy marks remain accepted. Package filenames also strip trailing dots/spaces after truncation. These changes do not alter notation, analysis, recordings or musical-accuracy claims.

Verification on 0.10.1-draft: **412 unit checks and 781 browser/local-file checks passed (1,193 total; zero failures)** with `node tests/run-all.js` on desktop Google Chrome 159.0.8154.112. The Suite browser workflow passed 33 checks and the Suite unit file passed 69. Independent read-only review found no blocking findings and reproduced another **58 synthetic fingerprint/damaged-data edge checks**. Legacy marks were verified synthetically, not with a genuine old backup file. This is not Safari, a real-iPhone test, listening, Penny/human notation review, or musical-accuracy verification; those remain **DO NOT KNOW**.

Verification on the previous 0.10.0-draft: **411 unit checks and 780 browser/local-file checks passed (1,191 total)** in four fresh browser batches (277 + 148 + 204 + 151) plus the unit run. Browser testing used installed **Google Chrome 159.0.8154.112** through Playwright 1.56.1 and `SC_BROWSER_EXECUTABLE`; the pinned Chromium shell installation was incomplete. This is not Safari or a real-iPhone test. The Suite browser workflow passed 32 checks. The final independent read-only review found no blocking findings; its provenance, export-error, MIDI-chain and chord-copy coverage points were fixed and retested. Two legacy harnesses were stabilized without changing production behavior: the stage PDF test explicitly lets scroll layout settle before a real pointer click, and the large-WAV join test stores its fixture in test-only chunks because Chrome 159’s IndexedDB value limit is slightly below the app’s 128 MiB safety limit.

Final local real-material evidence is in scratch folder `song-suite-real-gZGrPq`, not in this repository. A 2.958 s vocal slice produced five draft notes, retained pending tempo/key, and correctly refused notation. The full 272.953 s “Where Is Your Heart” mix produced 298 draft notes and 156 chord rows using documented about-127-BPM/G-major provenance. Independent Python read-back passed **13 file-integrity checks**: ZIP CRCs, manifest SHA-256 rows, byte-identical Lane 1 audio, source hashes, XML parsing, 141 measures in each MusicXML output, 156 full-score harmony elements, and 298 MIDI note-ons/offs at 127 BPM in G major. The full-mix result is visibly rough and **not player-ready**. File integrity is not musical accuracy: no listening or Penny/human notation review occurred, so accuracy remains **DO NOT KNOW**. Real audio and real-mix outputs remain in local scratch and must not be committed or filed publicly.

## Changes in v0.9.5

- **Pinch to zoom the note grid** on a phone or tablet: two fingers zoom in and out around the spot between them (the zoom slider follows, and the idea remembers it). A second finger during a one-finger drag still puts the note back.
- **Fixes from an independent review of 0.9.3–0.9.4:**
  - A recording over 128 MB (possible before 0.9.3) no longer stops every backup: it is left out and named, and Keep part can split it into shorter ideas.
  - Keep part refuses a part bigger than a backup can hold; works on an imported recording too long to analyse; and the part is analysed when it opens.
  - Restoring repairs a recording damaged on the device before 0.9.3, instead of adding it again as a copy.
  - After updating to 0.9.3 or later, ideas and songs whose copies were checked or downloaded say "Check your copy again" (the check became stronger), not "Changed since your copy" (nothing changed).
  - A song's lyrics draft holds at most 250,000 characters, the most a backup can carry; a backup that cannot carry something names it.
  - A rescued recording keeps its beat inside a backup; a song-list import stops before the library would be too big to back up.

## Changes in v0.9.4

- **Keep part works on any recording made in Song Catcher, however long.** The part is cut straight from the recording's own bytes, sample for sample, instead of being decoded and rebuilt; so a take too long to analyse on a phone can now be split into shorter ideas. (Imported voice memos are still decoded, as before.)
- **Clearer limits.** The message for a recording too long to analyse now gives the real limit (about 20 minutes mono, 10 stereo) and points to Keep part; adding an attachment names the real 128 MB limit (it said 64 MB).
- **Phones:** "Guitar plays" gets the full width on the guitar card, so "Automatic (as sung)" is no longer cut off.
- **Tests:** the memory test for large backups now measures memory still in use. Measured that way, backing up, checking and restoring a 59 MB library never holds more than about 2 MB at once; the earlier failure measured memory the browser had not yet tidied up.

## Changes in v0.9.3

One source again. The GitHub repository (`moonj74-glitch/song-catcher`) held the deployed 0.6.3 app plus a security review by Codex (labelled 0.6.5 there, a different 0.6.5 from the guitar-tab release). This version joins that work with 0.9.2, so nothing from either line is lost.

- **From the security review:** recordings are fingerprinted with SHA-256; backups, song copies, song lists and attachments are size-checked before they are read; restoring refuses unsafe or duplicated fields and damaged show copies; a backup can never replace an existing attachment that merely has the same identity; attachment previews are sandboxed and a file is only shown as a picture or a PDF when its own bytes say it is one; a take stops at 128 MB so its backup stays restorable, and a recording too long for a backup offers its audio and notes as separate downloads.
- **What you will notice:** an old "Copy checked" mark is cleared once after updating (it used a weaker fingerprint); run "Check a saved file" on your latest backup to mark it checked again.
- **Kept from the guitar-tab and later releases:** the 24-fret tab and fingering, "Fit melody to guitar", fingering choices, and everything since. The full-screen button for a PDF chart on stage is kept, now only for files that really are PDFs.
- **The question marks on the guitar tab** seen in the GitHub version come from its 15-fret limit (0.6.3): a wide melody, or a whistle in a sung tune, had notes no single octave setting could reach within 15 frets. 0.6.4 and later reach 24 frets and always place as many notes as possible.

## Changes in v0.9.2

- **Choose how the tab is fingered.** "Fingering" on the guitar tab card: Easiest (as before: low on the neck, open strings welcome, the hand moving as little as possible), One position (the four-fret stretch of the neck that holds the most of the melody, as a guitarist playing "in position" would), or No open strings (an open string only for a note that has nowhere else). The notes themselves never change; the choice is kept with the idea.
- **Every place a note can be played.** When you choose a note, the fretboard shows the other places the same pitch can be played as dashed rings, and names them, nearest first.
- **Count syllables.** In Write, "Count syllables in the preview" shows about how many syllables each lyric line has, at the end of the line, to compare verses. It is an estimate from English spelling (a singer may stretch or squeeze words), and it never shows on stage or in print.
- **Fixes from an independent review of 0.9.0–0.9.2.**
  - After a brief interruption while recording, the beat lights now move back with the recording, so the bars still match what was sung.
  - A recording saved from the red rescue panel keeps its beat.
  - Keeping part of an idea keeps a corrected note's protected time inside the part (Detect again cannot refill it), stops where the sound actually ends, and keeps the fingering choice.
  - Joining, or keeping part of, a recording that has been damaged on this device is refused with an explanation, instead of making a new recording that looks checked.
  - Sheet music of a short melody sung to a beat uses that beat's tempo.
  - Return on a checkbox in a dialog no longer saves it.
  - "Every chord in the key" in minor keys suggests the same chords as 0.8.2 (a Folk-only rule had leaked into it).
  - Times such as 9.96 seconds now show as 0:10.0 (they showed as 0:010.0).

## Changes in v0.9.1

- **Keep part as a new idea.** In a captured idea, choose a stretch (drag along the time strip, or type the times as minutes:seconds) and keep it as a new idea: just that part of the recording, with the notes in it and your corrections. The good take in a long voice memo becomes its own idea; the original stays exactly as it is.
- **Return in dialogs with two boxes.** Pressing Return (Enter) in a dialog that has more than one text box now does what its main button does, as it already did in dialogs with one box.

## Changes in v0.9.0

- **Folk and blues chord styles.** Under "Chords that could go with it", Folk adds the flat-seven chord (G C D F in G, the Mixolydian sound of much Americana) and Blues uses seventh chords, with blue notes counted as fitting.
- **A beat to sing to while recording.** Choose a tempo and bar length under the Record button: the recording screen shows lights keeping the beat (never a sound, so nothing leaks into the microphone). The recording keeps that beat, and the suggested chords, the bars on the note grid and the sheet music count bars from it, so a pickup note stays a pickup.

## Changes in v0.8.2

- **Join two ideas.** "Join with another idea…" makes a new idea from the one you are in and another one after it (a verse hum and a chorus hum, say): both recordings with half a second between, and all the notes with your corrections. Both originals stay exactly as they are.

## Changes in v0.8.1

- **Bars and chords on the note grid.** The grid shows a line for each beat and each bar (from the tempo and bar length under "Chords that could go with it"), the bar numbers, and each bar's chord in a small tag, so the rhythm and the harmony can be read while correcting notes. "Show bars and chords" turns them off.

## Changes in v0.8.0

Graphics and guidance.

- **Live pitch while recording.** The recording screen names the note you are singing and draws its line over the last few seconds, as a guide while you sing. (The notes are still found carefully after you stop; the line never touches what is saved.)
- **A real-looking fretboard.** A rosewood neck with a bone nut, metal frets, pearl dots (two at the 12th and 24th), strings that get thicker toward the low E, a rubber capo, and clear dots for where each note is played.
- **A smoother note grid.** Notes have a soft highlight; the playing note glows; the playhead has a marker.
- **A welcome guide** on a first visit: catch a melody, make it a song, take it on stage, keep it safe. "Got it" puts it away; Tips can bring it back.
- **Pictures for empty screens**, and **a progress bar on stage** showing how far through the set you are.

## Changes in v0.7.0

New tools for writing and playing, and a fresher look.

- **Your tuning and capo on the Capture tab.** Choose DADGAD, Open G, Open D, Drop D or half step down, and a capo, for each idea. The tab, the fretboard (with the capo drawn) and the text tab follow it, counting frets from the capo.
- **Chords that could go with it.** For a captured melody the app guesses the key and tempo (and says when it is a guess), suggests a chord for each bar from the chords of the key, and shows them over the tab. Tap a chord to try the next suggestion; play the notes or your own recording with soft strummed chords; copy the chords, or add them to the song's spare lines (never its lyrics). Nothing about the recording changes.
- **Sheet music.** Export a captured melody as MusicXML for MuseScore, Finale, Sibelius or Dorico, with the key, tempo, bars and chords; the rhythm is rounded to sixteenth notes, and the app says so.
- **Chord shapes.** Write shows a diagram for every chord in the chart: the usual open and barre shapes in standard tuning, worked-out shapes for other tunings, and with a capo what each shape sounds like. The stage has a Shapes button, and Chart layout can print shapes under the title.
- **Practice player.** A song's recordings play with a position bar, 5-second steps, slower or faster speeds that keep the pitch, an A–B loop, and "Log this practice".
- **Tuner and metronome.** An arc gauge for the tuner; beat lights, eighths and triplets for the metronome.
- **Look and feel.** Pictures in the menu, a picture of each idea's melody, a search box for a long list of ideas, song tiles coloured by readiness, tidier controls on phones, light and dark.

## Changes in v0.6.5

Guitar tab fix, second part. Automatic now always places as many notes as any setting can: a melody that fits as sung is never shifted into question marks to reach easier frets (v0.6.4 could do that, for example E2 G#5 A5 A#5 B5 C6). Each "Guitar plays" choice is checked against the whole melody: a choice that would leave notes without a position is greyed out, says how many notes would not fit, and the line beside the control says which notes and why. A setting saved earlier that leaves notes as ? shows "Fit melody to guitar", which applies the nearest setting that places every note and updates the dropdown, tab and fretboard together. When no single setting can place every note, the app says which notes conflict and why, keeps every note, and never claims a complete fit. Guitar plays never changes the recording, the corrected notes or their timing; a note's own Octave buttons still correct the note, with Undo and Redo as before.

## Changes in v0.6.4

Guitar tab fix. Choosing a higher octave under "Guitar plays", or moving a note up or down an octave, no longer makes fingerings disappear: the tab and fretboard now reach the 24th fret (a full 24-fret neck, clearly labelled; most acoustic guitars have about 20 frets). Melodies that already fit within 15 frets are fingered exactly as before. A note the guitar still cannot reach (below the open low E string, or above the 24th fret) keeps its place on the tab as ?, with the pitch it would need underneath; when it is the chosen note, the fretboard shows it beside the board with the reason and the nearest "Guitar plays" setting that would place it. The note itself, the recording and its timing never change. After Undo or Redo the chosen note stays chosen.

## Changes in v0.6.3

v0.6.2 and the final review's fixes in one version. Songs open in Write no longer overwrite a recording added from Capture, a logged show or a "Copy checked" mark. Restoring the same backup twice adds nothing new, and deleting a restored copy or a song keeps pictures and charts that another song or a prepared show still uses. While a recording is being saved, other actions wait. A setlist song without a performance version shows its writing draft, frozen when the show is prepared. Fast page turns, the lock screen and reopening keep the right song. Dialogs save with the Return key and have a fallback for Safari before 15.4 (tested in Chromium with dialogs switched off, not on an old iPhone). Song lists saved by Excel in other encodings, tab-separated lists and Excel lengths are read correctly. When a whistled note is too high for the guitar tab, the tab says which note, why, and which octave setting would place it; the note itself is never changed.

Not yet done: a real iPhone, voice and guitar test, Jason's own song lists, approval of the chart layout on a real chart, and publishing to the Netlify site.

## Changes in v0.6.2

Catalog imports now show every row in pages, keep different writers' same-title songs separate, and stop before adding songs if the original list cannot be saved. A checked song copy must contain its linked recordings and attachments. Damaged bytes keep their original check values, partial recoveries are labelled incomplete, and failed restore writes are undone. Leaving the editor during detection no longer lets unfinished work update a closed editor.

The project guide includes the continuation notes and remaining roadmap. Real iPhone/Safari, voice, guitar, and Jason's preferred chart layout still need acceptance testing. This package has not been published.

## Tests on Windows, macOS or Linux

With Node.js and npm installed, run `npm ci`, then `npx playwright install chromium --only-shell`, then `npm test`. If the pinned shell is unavailable, `SC_BROWSER_EXECUTABLE` may point to an installed Chrome/Chromium binary; the final Windows run used that override with Chrome 159.0.8154.112 (Vibe Computer Code, 2026-12-18). The app itself needs none of these tools or dependencies. Tests use fictional songs and synthetic audio. `npm run test:unit` runs without a browser.
