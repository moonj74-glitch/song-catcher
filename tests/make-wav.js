const SC = require('../song-catcher/detect.js');
const { voice, SR } = require('./synth.js');
const fs = require('fs');
const s = (midi, dur, o = {}) => Object.assign({ midi, dur, gap: 0.12 }, o);
// "Mary had a little lamb" opening: E D C D E E E, sung slightly flat with vibrato, plus room noise
const mel = [64, 62, 60, 62, 64, 64, 64].map((m, i) => s(m, i >= 4 ? 0.42 : 0.38, { cents: -18, vib: 0.2, gap: i >= 4 && i < 6 ? 0.05 : 0.12 }));
const x = voice(mel.concat([s(60, 0.01, { gap: 0.8 })]), { noise: 0.004 });
fs.writeFileSync(__dirname + '/mary.wav', Buffer.from(SC.encodeWav(SC.floatToInt16(x), SR)));
console.log('wrote mary.wav', (x.length / SR).toFixed(2), 's');
