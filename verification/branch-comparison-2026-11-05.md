# Song Catcher: the ten "?" fix branches compared (2026-11-05)

On November 5, 2026, about ten Claude sessions were each given the same queue, so the Song Catcher "?" fingering issue was fixed separately on ten branches. This compares their note detection on the same seeded synthetic recordings. Each branch's `song-catcher/detect.js` was run through `SC.analyze` at sensitivity 0.5. The script is `verification/compare-branches.js`; the recordings come from `tests/synth.js`.

Groups:

- **clean:** four melodies (A2–A3, C4–C5, C5–C6, C6–C7) with no noise.
- **breathy:** fifteen recordings with breath and room noise:
  - the low, middle and high melodies at noise 0.08 and 0.1, two seeds each;
  - C6–C7 at noise 0.06, three seeds.
- **breathy48k:** the C5–C6 melody at 48 kHz with noise 0.14, two seeds.
- **hum:** C5–A5 over 2% and 4% 60 Hz mains hum, and A2–A3 over 2% hum.

"Wrong notes" counts detected notes that were never sung. "?" counts notes the automatic guitar octave cannot place.

| Branch (session) | clean | breathy | breathy48k | hum |
|---|---|---|---|---|
| main (0.6.5) | 4/4 | 0/15 exact, 100 wrong notes | 0/2, 18 wrong | 0/3, 23 wrong, 12 ? |
| claude/fingering-question-marks-0.6.6 | 4/4 | 0/15, 100 wrong | 0/2, 18 wrong | 3/3 |
| claude/song-catcher-0.6.6-octave-and-tests | 4/4 | 0/15, 100 wrong | 0/2, 18 wrong | 0/3, 23 wrong, 12 ? |
| claude/song-catcher-hum-and-tab-0.6.6 | 4/4 | 0/15, 96 wrong | 0/2, 19 wrong, 1 ? | 3/3 |
| claude/tab-octave-guidance-and-tests | 4/4 | 0/15, 100 wrong | 0/2, 18 wrong | 0/3, 23 wrong, 12 ? |
| claude/tab-stray-notes-0.6.6 | 4/4 | 0/15, 100 wrong | 0/2, 18 wrong | 0/3, 23 wrong |
| claude/vg-portfolio-song-catcher (0.6.6, hum fix) | 4/4 | 0/15, 100 wrong | 0/2, 18 wrong | 3/3 |
| **claude/vg-song-catcher-octave (0.6.7, builds on the row above)** | **4/4** | **13/15 exact, 0 wrong** | **2/2** | **3/3** |
| fix/background-hum-tab-0.6.6 | 4/4 | 0/15, 100 wrong | 0/2, 18 wrong | 3/3 |
| fix/tab-out-of-range-0.6.6 | 4/4 | 0/15, 100 wrong | 0/2, 18 wrong | 0/3, 23 wrong, 12 ? |

The two breathy recordings that are not exact on `claude/vg-song-catcher-octave` contain no wrong notes. One sung note was split in two or missed.

## Findings

- There are two separate causes of "?" in real recordings, and both must be fixed:
  - **Mains hum** read as notes (B1 at 60 Hz). Several branches fix this.
  - **Breathy or noisy singing read one or more octaves too low.** The YIN detector took whichever multiple of the true period happened to be deepest. Only `claude/vg-song-catcher-octave` fixes this; every other branch still produces about 100 wrong notes in the breathy group.
- A low "?" count alone is not evidence of a fix. Breathy recordings show few "?" on every branch because the wrong notes often still fit one octave setting. They are still wrong notes, so they play wrong and the tab is wrong.
- Some branches change how out-of-range notes are drawn in the tab. This comparison measures detection only. Display changes on other branches can be reviewed on their own merits and combined later.

Only seeded synthetic recordings were used: no real voices, phones or rooms. A real-device check with a few of Jason's own recordings is still needed.
