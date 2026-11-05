# Octave check: comparison with the parallel "?" fix branches (2026-11-05)

Several Claude sessions fixed the Song Catcher "?" issue in parallel on November 5, 2026. This branch (`claude/octave-detection-0.6.6`) fixes a cause the other branches leave in place: **loud-harmonic misreads**. When a vowel makes the 2nd or 3rd harmonic louder than the fundamental, YIN's first dip is a harmonic's period, and the note reads an octave (+12) or an octave and a fifth (+19) too high.

`claude/vg-song-catcher-octave` (0.6.7) fixes the opposite case, **breathy or noisy singing read too low**, plus mains hum. The two fixes are complementary.

All results come from seeded synthetic recordings only. No real voices, phones or rooms were used.

## Results

Octave or harmonic errors on this branch's voice set: 8 voice types (bass to whistle), Happy Birthday in many keys, about 700 notes per condition.

| Detector | plain | wide vibrato | bright voice (tilt 0.6) | breath noise 0.05 |
|---|---|---|---|---|
| main (0.6.5) | 89 | 49 | 83 | 53 |
| claude/vg-song-catcher-octave (hum + breathy fix) | 92 | 49 | 81 | 52 |
| this branch (octave check) | 1 | 6 | 8 | 20 |
| both fixes combined | 2 | 6 | 8 | 18 |

On `claude/vg-song-catcher-octave`'s own comparison set (`verification/compare-branches.js` on that branch), the combination matches that branch on the breathy (13/15), 48 kHz breathy (2/2) and hum (3/3) recordings. It has one difference in the clean group: a whistled C7 is read as C6.

## Known limitation

A whistled C7 can be read an octave low. At that pitch the period is about 10.5 samples. A whistled C6 misread at its 2nd harmonic produces the same dips as a genuine C7, frame by frame. Two attempts to separate them during testing (a stricter depth bar for short periods; interpolated dip depth) each fixed the C7 but brought back more misreads in bright soprano, child and whistled-C6 notes (26 against 8). Both were reverted. Telling them apart needs melodic context, not a single-frame rule.

## Recommendation

Choose one lead branch for Song Catcher and combine there:

- the hum and breathy fixes from `claude/vg-song-catcher-octave`;
- `SC.octaveCheck` from this branch, called after that branch's earlier-dip step in `yinFrame`;
- this branch's guidance sentence and its browser test (`tests/test-browser.js`: import, recording through a fake microphone, octave edit, playback, MIDI and text-tab export, backup, restore into a fresh browser).

Then check a few of Jason's own recordings on a real phone.
