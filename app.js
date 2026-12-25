/* Song Catcher — Stage 1 prototype app. No build step, no dependencies. */
(() => {
  'use strict';
  const VERSION = '0.10.3-draft';
  const $ = (s) => document.querySelector(s);
  /* What the other parts of the app (library.js, perform.js) can use and hook into. */
  const core = {
    VERSION, performing: false, view: '', tabs: {},
    onWire: [], onReady: [], onShow: [], onRecordStart: [], onRecorded: [], onOpenIdea: [], onIdeaDeleted: [],
  };
  window.SCCore = core;
  const fmtTime = (s) => { s = Math.max(0, s || 0); const d = s < 600 ? 1 : 0; const t = +s.toFixed(d), m = Math.floor(t / 60), r = +(t - m * 60).toFixed(d); return m + ':' + (r < 10 ? '0' : '') + r.toFixed(d); };
  const fmtClock = (s) => { s = Math.floor(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const fmtDate = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const uid = (p) => p + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const safeName = (s) => (s || 'Song idea').normalize('NFKC').replace(/[\u2013\u2014]/g, '-').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 70) || 'Song idea';

  /* ================= storage (IndexedDB) ================= */
  let db;
  const DB_VERSION = 2; // 1: ideas and recordings; 2: adds songs, setlists, attachments and settings
  let closeWhenFree = false;
  function openDB() {
    return new Promise((res, rej) => {
      const rq = indexedDB.open('song-catcher', DB_VERSION);
      rq.onupgradeneeded = () => {
        // Adds the stores this version needs. Stores that already exist, and everything in them, are left alone.
        const d = rq.result;
        const stores = { ideas: { keyPath: 'id' }, audio: null, chunks: null, sessions: { keyPath: 'id' }, songs: { keyPath: 'id' }, setlists: { keyPath: 'id' }, files: { keyPath: 'id' }, settings: { keyPath: 'key' } };
        for (const [name, o] of Object.entries(stores)) if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, o || undefined);
      };
      let blocked = false;
      rq.onblocked = () => { blocked = true; notice('Song Catcher is being updated, but an older version is still open in another tab or window. Close that one (nothing in it is lost) and this one will carry on by itself.', true); };
      rq.onsuccess = () => {
        db = rq.result;
        if (blocked) notice('The update finished: the other tab let go, and nothing was lost.');
        // A newer version opened elsewhere needs this connection closed. Never in the middle of a
        // recording or a performance: then it waits until they end.
        db.onversionchange = () => { if (busy()) closeWhenFree = true; else closeForUpdate(); };
        res();
      };
      rq.onerror = () => rej(rq.error);
    });
  }
  // A recording counts from the tap on Record until it is completely saved after Stop.
  const recBusy = () => Rec.active || Rec.starting || Rec.stopping;
  const busy = () => recBusy() || core.performing;
  function closeForUpdate() {
    closeWhenFree = false;
    try { saveNow(); } catch (e) {}
    try { db.close(); } catch (e) {}
    notice('A newer version of Song Catcher has been opened in another tab or window. Your work here is saved. Close this tab, or reload it to use the new version.', true);
  }
  function whenFree() {
    if (closeWhenFree && !busy()) closeForUpdate();
    if (updateReady && !busy()) showUpdate();
  }
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  function txn(stores, fn) {
    return new Promise((res, rej) => {
      const t = db.transaction(stores, 'readwrite');
      t.oncomplete = () => res(); t.onerror = (ev) => rej(t.error || (ev && ev.target && ev.target.error)); t.onabort = () => rej(t.error || new Error('Save was interrupted'));
      fn(t);
    });
  }
  const store = {
    get: (s, k) => req(db.transaction(s).objectStore(s).get(k)),
    all: (s) => req(db.transaction(s).objectStore(s).getAll()),
    put: (s, v, k) => txn([s], (t) => (k === undefined ? t.objectStore(s).put(v) : t.objectStore(s).put(v, k))),
    del: (s, k) => txn([s], (t) => t.objectStore(s).delete(k)),
    range: (s, lo, hi) => req(db.transaction(s).objectStore(s).getAll(IDBKeyRange.bound(lo, hi))),
    rangeKeys: (s, lo, hi) => req(db.transaction(s).objectStore(s).getAllKeys(IDBKeyRange.bound(lo, hi))),
    keys: (s) => req(db.transaction(s).objectStore(s).getAllKeys()),
  };

  async function askPersistence() {
    try { if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch (e) { /* not supported */ }
  }
  async function storageText() {
    let persisted = false, free = null;
    try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch (e) {}
    try { if (navigator.storage && navigator.storage.estimate) { const e = await navigator.storage.estimate(); free = e.quota - e.usage; } } catch (e) {}
    let t = persisted
      ? 'This browser has agreed to keep Song Catcher’s recordings rather than clearing them when space runs low. '
      : 'This browser may clear stored recordings if the device runs low on space or if site data is cleared. ';
    t += 'Saved here means saved on this device only. For anything you care about, download a Song Catcher copy or a full backup and keep it somewhere else.';
    if (free != null && free < 200e6) t += ` Space available to Song Catcher is getting low (about ${Math.round(free / 1e6)} MB).`;
    return t;
  }

  function newIdea(o) {
    const now = Date.now();
    return Object.assign({
      id: uid('idea'), title: 'Song idea', createdAt: now, updatedAt: now, lastOpenedAt: now,
      source: 'recording', audioName: '', audioMime: '', audioSize: 0, duration: 0,
      notes: [], line: null, tuningCents: 0, sensitivity: 0.5, analyzedAt: 0, analysisError: '',
      octaveMode: 'auto', spacing: 'even', view: { zoom: 140, scroll: 0, cursor: 0 },
      cleared: [], audioCrc: null, keySchema: KEY_SCHEMA,
      exportRequestedAt: 0, exportRequestedKey: '', verifiedAt: 0, verifiedKey: '',
    }, o);
  }
  const errName = (e) => (e && e.name && e.name !== 'Error' ? e.name : e && e.message) || 'unknown error';
  const defaultTitle = (ms) => 'Idea – ' + new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  /* ================= notices ================= */
  function notice(text, keep, actions) {
    const n = $('#notice');
    n.innerHTML = '';
    const s = document.createElement('span'); s.textContent = text; s.style.flex = '1'; n.appendChild(s);
    for (const a of actions || []) { const ab = document.createElement('button'); ab.className = 'primary'; ab.textContent = a.label; ab.onclick = a.fn; n.appendChild(ab); }
    const b = document.createElement('button'); b.textContent = 'OK'; b.onclick = () => (n.hidden = true); n.appendChild(b);
    n.hidden = false;
    clearTimeout(notice._t);
    if (!keep) notice._t = setTimeout(() => (n.hidden = true), 9000);
  }

  /* ================= audio context ================= */
  let actx = null;
  let workletReady = null; // the recorder's AudioWorklet module, loaded once per audio engine
  function makeCtx() {
    const AC = window.AudioContext || window.webkitAudioContext;
    const c = new AC();
    // Phones can pause audio for a moment (for example when the microphone switches on).
    // Try to carry on; stop only if audio does not come back within 1.5 seconds.
    c.onstatechange = () => {
      if (!Rec.active) return;
      if (c.state === 'running') {
        if (Rec.interruptTimer) { clearTimeout(Rec.interruptTimer); Rec.interruptTimer = null; Rec.gaps = (Rec.gaps || 0) + 1; }
        return;
      }
      c.resume().catch(() => {});
      if (!Rec.interruptTimer) {
        Rec.interruptTimer = setTimeout(() => {
          Rec.interruptTimer = null;
          if (Rec.active && c.state !== 'running') stopRecording('interrupted');
        }, 1500);
      }
    };
    return c;
  }
  function ctx() {
    if (!actx) actx = makeCtx();
    if (actx.state === 'suspended' && !Rec.active) actx.resume().catch(() => {});
    return actx;
  }
  /* A suspended engine that will not wake up again is a silent-microphone trap (seen on iPhone
     after the first take): rebuild the engine, closing the old one first so the device's audio
     hardware is really let go. The recorder's worklet module is registered again on the new engine. */
  async function freshRunningCtx() {
    let c = ctx();
    try { await c.resume(); } catch (e) {}
    if (c.state !== 'running') {
      try { await c.close(); } catch (e) {}
      actx = makeCtx();
      workletReady = null;
      c = actx;
      try { await c.resume(); } catch (e) {}
    }
    return c;
  }
  /* The recorder's worklet module is registered ONCE per audio engine. Registering the same
     processor name again throws on Safari (and would silently fall back to the unreliable
     ScriptProcessor there), so the load is cached and every take only creates a fresh node. */
  function ensureWorklet(c) {
    if (!workletReady || workletReady.ctx !== c) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      workletReady = { ctx: c, p: c.audioWorklet.addModule(url).then(() => URL.revokeObjectURL(url), (e) => { URL.revokeObjectURL(url); throw e; }) };
    }
    return workletReady.p;
  }
  /* Tells iPhone Safari what the audio is for (where supported): 'play-and-record' while
     recording, 'playback' for listening, so playback uses the speaker, not the earpiece. */
  function audioSession(type) { try { if (navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type; } catch (e) {} }

  /* ================= recording ================= */
  const Rec = { active: false };
  const WORKLET = `class ScRec extends AudioWorkletProcessor{process(i){const c=i[0];if(c&&c[0])this.port.postMessage(c[0].slice(0));return true;}}registerProcessor('sc-rec',ScRec);`;

  async function startRecording() {
    if (recBusy()) return;
    Rec.starting = true;
    // While the tap still counts as a tap: claim the audio for recording and wake the audio
    // engine. iPhone Safari may refuse to start audio after the microphone prompt otherwise.
    audioSession('play-and-record');
    try { ctx().resume().catch(() => {}); } catch (e) {}
    try { await startRecordingInner(); } finally { Rec.starting = false; }
  }
  async function startRecordingInner() {
    stopPlayback();
    for (const f of core.onRecordStart) f(); // the tuner and metronome give up the audio first
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const e = await navigator.storage.estimate();
        if (e.quota - e.usage < 30e6 && !confirm('This device is low on storage space for Song Catcher. A long recording might not fit. Record anyway?')) return;
      }
    } catch (e) {}
    askPersistence();
    // iPhone Safari sometimes needs a moment (or a second try) after the previous take released the
    // microphone; a permission refusal is not retried, because asking again cannot help.
    let stream = null, gumErr = null;
    for (let attempt = 0; attempt < 3 && !stream; attempt++) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      } catch (e) {
        gumErr = e;
        if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) break;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 400));
      }
    }
    if (!stream) {
      audioSession('playback');
      notice('Song Catcher could not use the microphone (' + (gumErr && gumErr.name ? gumErr.name : 'permission was not given') + '). Check the microphone permission for this site, or record in your phone’s voice memo app and use “Import a recording.”', true);
      return;
    }
    const c = await freshRunningCtx();
    const startedAt = Date.now();
    const session = uid('rec');
    // Prove this device can save before recording anything. If it cannot, release the microphone at once.
    try {
      await store.put('sessions', Object.assign({ id: session, startedAt, sampleRate: c.sampleRate, title: defaultTitle(startedAt) }, recBeat() ? { beat: recBeat() } : {}));
    } catch (e) {
      try { stream.getTracks().forEach((t) => t.stop()); } catch (x) {}
      notice('Song Catcher could not start recording because it cannot save to this device right now (' + errName(e) + '). The microphone was turned off and nothing was recorded. Free up space, or record in your phone’s voice memo app and import the file.', true);
      return;
    }
    Object.assign(Rec, {
      active: true, stream, startedAt, sr: c.sampleRate, session, parts: [], partLen: 0, idx: 0,
      captured: 0, saved: 0, held: [], memory: [], failed: false, failError: '', peak: 0, workletFailed: '',
      zeroRun: 0, lastData: performance.now(), writing: Promise.resolve(), level: 0, src: null, node: null, sink: null, wake: null,
      gaps: 0, interruptTimer: null, tail: new Float32Array(8192), trace: [], levels: [], live: 0, beat: recBeat(), firstAt: null, beatRaf: 0, samplesIn: 0,
    });
    try {
      const src = c.createMediaStreamSource(stream);
      const sink = c.createGain(); sink.gain.value = 0; sink.connect(c.destination);
      let node;
      try {
        if (!c.audioWorklet) throw new Error('no worklet');
        await ensureWorklet(c); // loaded once per audio engine; re-registering the name throws on Safari
        node = new AudioWorkletNode(c, 'sc-rec');
        node.port.onmessage = (e) => onRecData(e.data);
      } catch (e) {
        Rec.workletFailed = errName(e); // only when the worklet is genuinely unavailable: ScriptProcessor is unreliable on iPhone
        node = c.createScriptProcessor(4096, 1, 1);
        node.onaudioprocess = (e) => onRecData(new Float32Array(e.inputBuffer.getChannelData(0)));
      }
      if (!Rec.active) return; // stopped while the audio was being set up (the stop has released everything)
      src.connect(node); node.connect(sink);
      Object.assign(Rec, { src, node, sink });
      stream.getAudioTracks().forEach((t) => { t.onended = () => stopRecording('mic'); });
    } catch (e) {
      await stopRecording('setup');
      return;
    }
    try { if (navigator.wakeLock) Rec.wake = await navigator.wakeLock.request('screen'); } catch (e) {}
    if (!Rec.active) { try { if (Rec.wake) Rec.wake.release(); } catch (e) {} Rec.wake = null; return; } // stopped meanwhile
    const stopBtn = $('#btnStop'); stopBtn.disabled = false; stopBtn.textContent = 'Stop and save';
    Rec.timer = setInterval(() => {
      if (!Rec.active) return;
      const now = performance.now();
      $('#recTime').textContent = fmtClock((Date.now() - startedAt) / 1000);
      $('#recCaptured').textContent = fmtClock(Rec.samplesIn / Rec.sr) + ' of sound captured · ' + fmtClock(Rec.saved / Rec.sr) + ' saved on this device';
      $('#recLevel').style.width = Math.min(100, Rec.level * 400) + '%';
      // A genuine capture failure (no audio callbacks at all, or the microphone track ended) stops the
      // take with a message. Mere silence — callbacks flow but every sample is zero — is only warned
      // about: a rest, quiet singing or a musical pause is not a microphone failure and must not end
      // the take; the finished take is checked for real sound when it is saved.
      const noDataFor = now - Rec.lastData;
      showRecWarn(noDataFor > 1200
        ? 'No sound is arriving from the microphone. Check the microphone permission for this site — if you keep singing, this take may come out empty.'
        : Rec.zeroRun > Rec.sr
          ? 'Only silence is arriving so far. If you are singing, check the microphone; a rest is fine and the take continues.'
          : '');
      if (noDataFor > 2500) stopRecording('nodata');
      else if (Rec.stream.getAudioTracks().some((t) => t.readyState === 'ended')) stopRecording('mic');
    }, 200);
    Rec.live = setInterval(livePitch, 100);
    window.addEventListener('beforeunload', warnUnload);
    show('rec');
    showRecWarn('');
    $('#recCaptured').textContent = '0:00 of sound captured · 0:00 saved on this device';
    showRecBeat();
  }
  /* A beat to sing to: lights only, never a sound, so nothing of it reaches the microphone. Beat 1 is
     the recording's first moment; the beat is kept with the recording, and the chords, bars and sheet
     music then count bars from it. */
  function recBeat() { const bpm = +$('#recBeat').value || 0; return bpm ? { bpm, beats: +$('#recBeats').value || 4 } : null; }
  function showRecBeat() {
    const b = Rec.beat, box = $('#recBeatBox');
    box.hidden = !b;
    if (!b) return;
    const lights = $('#recBeatLights'); lights.innerHTML = '';
    for (let i = 0; i < b.beats; i++) { const d = document.createElement('span'); d.className = 'met-light' + (i === 0 ? ' accent' : ''); lights.appendChild(d); }
    $('#recBeatInfo').textContent = `${b.bpm} beats per minute, ${b.beats} a bar: sing along to the lights (nothing is heard or recorded from them).`;
    const P = 60000 / b.bpm;
    const tick = () => {
      if (!Rec.active) return;
      if (Rec.firstAt != null) { const n = Math.floor((performance.now() - Rec.firstAt) / P) % b.beats; lights.querySelectorAll('.met-light').forEach((x, k) => x.classList.toggle('lit', k === n)); }
      Rec.beatRaf = requestAnimationFrame(tick);
    };
    Rec.beatRaf = requestAnimationFrame(tick);
  }
  /* The live pitch line on the recording screen: about ten readings a second of the last moment of
     sound (at half the sample rate, light enough for a phone), drawn as a line over the last six
     seconds with the nearest note named. Only a guide for the singer: it never touches what is
     saved, and anything going wrong here is ignored. */
  function livePitch() {
    if (!Rec.active) return;
    try {
      // the same three readings as the analysis of the saved recording (SC.livePitch), so the live line and the notes
      // found afterwards agree from the lowest to the highest notes (it used to stop at 70 and 1500 Hz)
      // the recording's quiet and loud levels over the last ten seconds, so that steady background noise is not named
      // as a low note (the same rule as the analysis of the saved recording)
      const lv = Rec.levels || (Rec.levels = []);
      lv.push(SC.tailLevel(Rec.tail, Rec.sr)); if (lv.length > 100) lv.shift();
      const sorted = lv.slice().sort((a, b) => a - b);
      const p = SC.livePitch(Rec.tail, Rec.sr, lv.length >= 20 ? { background: sorted[Math.floor(sorted.length * 0.05)], loud: sorted[Math.floor(sorted.length * 0.95)] } : {});
      const now = (Date.now() - Rec.startedAt) / 1000;
      const midi = p ? p.midi : null;
      Rec.trace.push({ t: now, midi });
      while (Rec.trace.length && Rec.trace[0].t < now - 6) Rec.trace.shift();
      // the last note stays named through the short gaps between notes, then fades to a dash
      const recent = [...Rec.trace].reverse().find((x) => x.midi != null);
      const label = midi != null ? SC.midiName(Math.round(midi)) : recent && now - recent.t < 0.5 ? SC.midiName(Math.round(recent.midi)) : '–';
      $('#recNote').textContent = label; $('#recNote').classList.toggle('held', midi == null && label !== '–');
      drawTrace(now);
    } catch (e) {}
  }
  function drawTrace(now) {
    const cv = $('#recTrace'), dpr = window.devicePixelRatio || 1, w = cv.clientWidth || 300, h = cv.clientHeight || 120;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const sung = Rec.trace.filter((x) => x.midi != null).map((x) => x.midi);
    // nine semitones each side of the middle, widened to show the lowest and highest notes sung (with only C rows
    // labelled when the span is wide)
    const mid = sung.length ? sung.slice().sort((a, b) => a - b)[sung.length >> 1] : 60;
    const lo = Math.min(Math.round(mid) - 9, Math.floor(Math.min(...sung, mid)) - 1), hi = Math.max(Math.round(mid) + 9, Math.ceil(Math.max(...sung, mid)) + 1);
    const y = (m) => h - 6 - ((m - lo) / (hi - lo)) * (h - 12), x = (t) => w - ((now - t) / 6) * w;
    g.font = '10px system-ui, sans-serif'; g.fillStyle = css('--muted'); g.strokeStyle = css('--roll-grid'); g.lineWidth = 1;
    for (let m = lo; m <= hi; m++) {
      if (![0, 4, 7].includes(((m % 12) + 12) % 12) || (hi - lo > 30 && ((m % 12) + 12) % 12 !== 0)) continue; // C, E and G rows (only C when wide)
      g.beginPath(); g.moveTo(0, y(m)); g.lineTo(w, y(m)); g.stroke(); g.fillText(SC.midiName(m), 3, y(m) - 2);
    }
    g.strokeStyle = css('--rec'); g.lineWidth = 3; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); let open = false, prev = null;
    for (const p of Rec.trace) {
      if (p.midi == null || p.midi < lo - 3 || p.midi > hi + 3) { open = false; prev = null; continue; }
      const px = x(p.t), py = y(p.midi);
      if (!open || (prev && Math.abs(p.midi - prev) > 4)) g.moveTo(px, py); else g.lineTo(px, py);
      open = true; prev = p.midi;
    }
    g.stroke();
    const last = Rec.trace[Rec.trace.length - 1];
    if (last && last.midi != null) { g.fillStyle = css('--rec'); g.beginPath(); g.arc(x(last.t), y(last.midi), 5, 0, Math.PI * 2); g.fill(); }
  }
  /* The warning line on the recording screen: up the moment capture looks dead, cleared again when
     sound arrives; the big light turns from red to the warning colour while it is up. */
  function showRecWarn(msg) {
    const w = $('#recWarn');
    if (w.textContent !== msg) w.textContent = msg;
    w.hidden = !msg;
    const box = $('.rec-box');
    if (box) box.classList.toggle('warn', !!msg);
  }
  function warnUnload(e) { if (Rec.active) { e.preventDefault(); e.returnValue = ''; } }

  function onRecData(f) {
    if (!Rec.active) return;
    const remaining = Math.max(0, Math.floor((window.SongLib.LIMITS.binaryBytes - 44) / 2) - Rec.captured - Rec.partLen);
    const atLimit = f.length >= remaining;
    if (f.length > remaining) f = f.subarray(0, remaining);
    if (!f.length) { stopRecording('limit'); return; }
    Rec.lastData = performance.now();
    // When the recording's first sound came in (beat 1), counted from the sound received: after a brief
    // interruption (no sound for a moment, none recorded) the beat lights move back with the recording,
    // so they keep the beat the recording and its bars will have.
    Rec.samplesIn += f.length;
    const fa = Rec.lastData - (Rec.samplesIn / Rec.sr) * 1000;
    if (Rec.firstAt == null || fa - Rec.firstAt > 120) Rec.firstAt = fa;
    Rec.parts.push(f); Rec.partLen += f.length;
    let s = 0, z = true, pk = 0;
    for (let i = 0; i < f.length; i++) { const a = f[i]; s += a * a; if (a !== 0) { z = false; const aa = a < 0 ? -a : a; if (aa > pk) pk = aa; } }
    Rec.zeroRun = z ? (Rec.zeroRun || 0) + f.length : 0;
    if (pk > Rec.peak) Rec.peak = pk; // loudest sample so far, to tell a real take from pure digital silence at the end
    Rec.level = Rec.level * 0.7 + Math.sqrt(s / f.length) * 0.3;
    try { // the last moment of sound, for the live pitch line (only a picture; nothing is saved from it)
      const t = Rec.tail, n = t.length;
      if (f.length >= n) t.set(f.subarray(f.length - n)); else { t.copyWithin(0, f.length); t.set(f, n - f.length); }
    } catch (e) {}
    if (Rec.partLen >= Rec.sr / 2) flushRec(); // saved every half second
    if (atLimit) stopRecording('limit');
  }
  /* Every half second of audio is kept in memory AND written to the device.
     Rec.saved counts only pieces the device confirmed it stored. */
  function flushRec() {
    if (!Rec.partLen) return Rec.writing;
    const all = new Float32Array(Rec.partLen);
    let o = 0; for (const p of Rec.parts) { all.set(p, o); o += p.length; }
    Rec.parts = []; Rec.partLen = 0;
    const pcm = SC.floatToInt16(all);
    Rec.memory.push(pcm);
    Rec.captured += pcm.length;
    const piece = { key: Rec.session + '|' + String(Rec.idx++).padStart(6, '0'), pcm };
    Rec.writing = Rec.writing.then(() => writePiece(piece));
    return Rec.writing;
  }
  async function writePiece(piece) {
    if (Rec.failed) { Rec.held.push(piece); return; }
    try {
      await store.put('chunks', piece.pcm.buffer, piece.key);
      Rec.saved += piece.pcm.length;
    } catch (e) {
      Rec.held.push(piece);
      if (!Rec.failed) {
        Rec.failed = true; Rec.failError = errName(e);
        if (Rec.active) stopRecording('storage'); // not awaited: this runs inside the save queue
      }
    }
  }
  function memoryWav() {
    let n = 0; for (const p of Rec.memory) n += p.length;
    const all = new Int16Array(n);
    let o = 0; for (const p of Rec.memory) { all.set(p, o); o += p.length; }
    return SC.encodeWav(all, Rec.sr);
  }

  async function stopRecording(reason) {
    if (!Rec.active) return; // already stopped, or being saved by an earlier tap
    Rec.stopping = true;
    try { await stopRecordingInner(reason); } finally { Rec.stopping = false; whenFree(); }
  }
  async function stopRecordingInner(reason) {
    Rec.active = false;
    const session = Rec.session, startedAt = Rec.startedAt;
    const stopBtn = $('#btnStop'); stopBtn.disabled = true; stopBtn.textContent = 'Saving…';
    clearInterval(Rec.timer); clearInterval(Rec.live); cancelAnimationFrame(Rec.beatRaf);
    window.removeEventListener('beforeunload', warnUnload);
    // Release the microphone first, whatever else happens. The old capture node's handlers are
    // cleared too, so a stale node can never feed samples into a later take.
    try { if (Rec.node && Rec.node.port) Rec.node.port.onmessage = null; } catch (e) {}
    try { if (Rec.node) Rec.node.onaudioprocess = null; } catch (e) {}
    try { if (Rec.src) Rec.src.disconnect(); } catch (e) {}
    try { if (Rec.node) Rec.node.disconnect(); } catch (e) {}
    try { if (Rec.sink) Rec.sink.disconnect(); } catch (e) {}
    try { Rec.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); }); } catch (e) {}
    try { if (Rec.wake) Rec.wake.release(); } catch (e) {}
    if (Rec.interruptTimer) { clearTimeout(Rec.interruptTimer); Rec.interruptTimer = null; }
    audioSession('playback');
    showRecWarn('');
    try { flushRec(); await Rec.writing; } catch (e) {}
    // One more try for pieces the device refused during recording.
    if (Rec.held.length) {
      const still = [];
      for (const p of Rec.held) {
        try { await store.put('chunks', p.pcm.buffer, p.key); Rec.saved += p.pcm.length; } catch (e) { still.push(p); }
      }
      Rec.held = still;
    }
    const sr = Rec.sr, capturedSecs = Rec.captured / sr, savedSecs = Rec.saved / sr;
    // Pure digital silence only: quiet singing and rests still leave a noise floor, so a non-zero
    // peak is what tells a real take apart from a microphone that sent nothing.
    const silentTake = Rec.captured > 0 && Rec.peak === 0;
    let idea = null, finalErr = null;
    try {
      // finalizeSession reads the saved file back and checks it before it removes the stored pieces; if the check
      // fails it throws and the pieces stay, so the take is still recoverable on this device after a reload.
      idea = await finalizeSession(session, Rec.held);
    } catch (e) { finalErr = e; }
    const why = {
      interrupted: 'The recording stopped because the device paused audio (a call, the screen locking, or another app using the microphone).',
      mic: 'The recording stopped because the microphone was disconnected or turned off.',
      nodata: 'The recording stopped because the microphone stopped sending sound.',
      storage: 'The recording stopped because Song Catcher could not save audio to this device (' + Rec.failError + ').',
      setup: 'The recording could not start in this browser.',
      limit: 'This take reached the 128 MB recording limit and was stopped so its backup stays restorable. Start another take to keep recording.',
    }[reason];
    if (idea) {
      Rec.memory = []; Rec.held = [];
      const gapNote = Rec.gaps ? ` The recording was briefly interrupted ${Rec.gaps === 1 ? 'once' : Rec.gaps + ' times'} and carried on, so a moment of sound may be missing there.` : '';
      if (silentTake) notice(`${why ? why + ' ' : ''}All ${fmtClock(idea.duration)} that was captured is saved on this device and verified after saving — but it is only silence: no sound reached the microphone. If you were singing, check the microphone permission for this site, or record in the voice memo app and import it.${gapNote}`, true);
      else if (why) notice(`${why} All ${fmtClock(idea.duration)} that was captured is saved on this device.${gapNote}`, true);
      else if (gapNote) notice(gapNote.trim(), true);
      for (const f of core.onRecorded) { try { await f(idea); } catch (e) { console.error(e); } } // e.g. a scratch take for a song
      await openIdea(idea.id, true);
      return;
    }
    if (!finalErr) {
      Rec.memory = []; Rec.held = [];
      show('home'); await renderHome();
      notice((why ? why + ' ' : '') + 'Nothing was captured.', true);
      return;
    }
    // The device could not store the finished recording. Report only what was really kept,
    // and keep the complete recording, still held in this page, in the rescue panel.
    addRescue(memoryWav(), startedAt, capturedSecs, session, Rec.beat);
    Rec.memory = [];
    show('home');
    try { await renderHome(); } catch (e) {}
    let msg = (why ? why + ' ' : '') + `Song Catcher could not save the finished recording on this device (${errName(finalErr)}). `;
    msg += savedSecs > 0.05
      ? `Only ${fmtClock(savedSecs)} of the ${fmtClock(capturedSecs)} captured is stored here, and it is kept as an unfinished recording you can recover from this screen later. `
      : `None of the ${fmtClock(capturedSecs)} captured could be stored here. `;
    msg += 'The complete recording is held in this page only. Use the red “Rescued recording” panel to download it now; it stays there until you download or discard it, but it will be lost if you close or reload this page.';
    notice(msg, true);
  }

  /* ================= rescued recordings ================= */
  /* A rescued recording exists only in this page's memory. It stays listed in its own panel,
     whatever else happens on screen, until the person downloads it and removes it, saves it
     into Song Catcher, or deliberately discards it. */
  const rescues = [];
  function addRescue(wav, startedAt, secs, session, beat) {
    const crc = SC.crc32(new Uint8Array(wav));
    rescues.push({ id: uid('rescue'), wav, crc, startedAt, secs, session, beat: validBeat(beat) ? { bpm: beat.bpm, beats: beat.beats } : null, name: safeName(defaultTitle(startedAt)) + ' - rescued.wav', requestedAt: 0, confirmedAt: 0 });
    renderRescues();
  }
  function removeRescue(r) { const i = rescues.indexOf(r); if (i >= 0) rescues.splice(i, 1); renderRescues(); }
  function warnRescue(e) { if (rescues.length) { e.preventDefault(); e.returnValue = ''; } }
  function renderRescues() {
    const box = $('#rescue');
    box.innerHTML = '';
    box.hidden = !rescues.length;
    if (rescues.length) window.addEventListener('beforeunload', warnRescue);
    else window.removeEventListener('beforeunload', warnRescue);
    for (const r of rescues) {
      const item = document.createElement('div'); item.className = 'item'; item.dataset.id = r.id;
      const h = document.createElement('h3'); h.textContent = `Rescued recording: ${fmtClock(r.secs)} from ${fmtDate(r.startedAt)}`;
      const p = document.createElement('p');
      if (r.confirmedAt) p.textContent = `Confirmed: the file you chose holds this exact recording. You can remove it from this page now, or add it to Song Catcher.`;
      else if (r.requestedAt) p.textContent = `Download requested at ${new Date(r.requestedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}, but Song Catcher cannot see whether the file was saved. Keep this panel until you know you have the file. To confirm it, choose “Check the downloaded file” and pick it.`;
      else p.textContent = 'This recording is held only in this page. It has NOT been saved on this device. Download it now: it will be lost if you close or reload this page.';
      const bs = document.createElement('div'); bs.className = 'buttons';
      const btn = (label, cls, fn, act) => { const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.dataset.act = act; b.onclick = fn; bs.appendChild(b); return b; };
      btn(r.requestedAt ? 'Download again' : 'Download it now', r.requestedAt ? '' : 'primary', () => {
        download(new Blob([r.wav], { type: 'audio/wav' }), r.name);
        r.requestedAt = Date.now(); renderRescues();
      }, 'download');
      const sh = shareAction(new Blob([r.wav], { type: 'audio/wav' }), r.name);
      if (sh) btn(sh.label, '', async () => { await sh.fn(); r.requestedAt = r.requestedAt || Date.now(); renderRescues(); }, 'share');
      const chk = document.createElement('label'); chk.className = 'button'; chk.textContent = 'Check the downloaded file'; chk.dataset.act = 'check';
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'audio/wav,.wav'; inp.hidden = true;
      inp.onchange = async (e) => {
        const f = e.target.files[0]; e.target.value = '';
        if (!f) return;
        let buf; try { buf = await f.arrayBuffer(); } catch (x) { notice('That file could not be read.', true); return; }
        if (buf.byteLength === r.wav.byteLength && SC.crc32(new Uint8Array(buf)) === r.crc) { r.confirmedAt = Date.now(); renderRescues(); notice(`Confirmed: “${f.name}” holds this exact rescued recording.`); }
        else notice(`“${f.name}” is not the same as this rescued recording (it may be incomplete or a different file). Keep the panel and download it again.`, true);
      };
      chk.appendChild(inp); bs.appendChild(chk);
      btn('Save it into Song Catcher', '', () => saveRescue(r), 'save');
      btn(r.confirmedAt ? 'Remove from this page' : 'Discard', r.confirmedAt ? '' : 'danger', () => {
        const q = r.confirmedAt
          ? 'Remove this rescued recording from the page? You confirmed the downloaded file holds it.'
          : r.requestedAt
            ? 'Remove this rescued recording from the page? Only do this if you are sure the downloaded file is safely on your device. It cannot be brought back here.'
            : 'Discard this rescued recording? It has not been downloaded or saved anywhere, and it cannot be brought back.';
        if (confirm(q)) { removeRescue(r); checkRecovery(); } // any partly stored copy is offered for recovery again
      }, 'discard');
      item.append(h, p, bs);
      box.appendChild(item);
    }
  }
  async function saveRescue(r) {
    const title = defaultTitle(r.startedAt);
    const idea = newIdea(Object.assign({ title, createdAt: r.startedAt, source: 'recording', audioName: r.name, audioMime: 'audio/wav', audioSize: r.wav.byteLength, audioCrc: r.crc, duration: r.secs }, r.beat ? { beat: r.beat } : {}));
    try {
      await txn(['ideas', 'audio'], (t) => {
        t.objectStore('audio').put({ buf: r.wav, mime: 'audio/wav', name: r.name }, idea.id);
        t.objectStore('ideas').put(idea);
      });
      const back = await storedAudio(idea.id, r.crc, r.wav.byteLength);
      if (back.state !== 'ok') throw new Error('the saved recording did not match when read back');
    } catch (e) {
      try { await txn(['ideas', 'audio'], (t) => { t.objectStore('ideas').delete(idea.id); t.objectStore('audio').delete(idea.id); }); } catch (x) {}
      notice(`Song Catcher still cannot save on this device (${errName(e)}). The rescued recording is still held in the panel; download it instead.`, true);
      return;
    }
    removeRescue(r);
    // The partly stored copy of this same recording is no longer needed: the full one is saved.
    if (r.session) {
      try {
        const keys = await store.rangeKeys('chunks', r.session + '|', r.session + '|~');
        await txn(['sessions', 'chunks'], (t) => { t.objectStore('sessions').delete(r.session); keys.forEach((k) => t.objectStore('chunks').delete(k)); });
      } catch (e) {}
      checkRecovery();
    }
    notice('The rescued recording is now saved on this device as a new idea, checked after saving.');
    await openIdea(idea.id, true);
  }

  /* Turns saved half-second pieces (plus any still in memory) into one WAV file and a new idea.
     Safe to run after a crash. Throws if the device cannot store the result; nothing is lost then.
     With keepPieces, the half-second pieces and the session stay stored: the caller removes them
     only after the saved recording has been read back and verified, so a failed verification still
     leaves the recoverable audio on the device (across a reload, even). */
  /* Turns a session's stored pieces into a finished recording. Every caller (Stop, "Recover it", the backup's
     offer to recover) goes through here, so the order is always: write the finished recording, read it back and
     check it (size, CRC-32, SHA-256), and only then remove the pieces. If the check fails, the bad copy is removed,
     the pieces and session stay (so "Recover it" still works after a reload) and an error is thrown. The idea's
     identity comes from the session, so finishing the same session again (say after the pieces could not be
     removed) finds the recording already made instead of adding a second one. */
  async function finalizeSession(sessionId, extra) {
    const sess = await store.get('sessions', sessionId);
    const lo = sessionId + '|', hi = sessionId + '|~';
    const keys = await store.rangeKeys('chunks', lo, hi);
    const vals = await store.range('chunks', lo, hi);
    if (!sess) return null;
    const pieces = keys.map((k, i) => ({ key: k, pcm: new Int16Array(vals[i]) }));
    for (const p of extra || []) if (!keys.includes(p.key)) pieces.push(p);
    pieces.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    let n = 0; for (const p of pieces) n += p.pcm.length;
    if (n === 0) { await dropPieces(sessionId); return null; }
    const pcm = new Int16Array(n);
    let o = 0; for (const p of pieces) { pcm.set(p.pcm, o); o += p.pcm.length; }
    const wav = SC.encodeWav(pcm, sess.sampleRate);
    const title = sess.title || defaultTitle(sess.startedAt);
    const ideaId = 'idea_' + sessionId, crc = SC.crc32(new Uint8Array(wav)), sha = SC.sha256(new Uint8Array(wav));
    const already = await store.get('ideas', ideaId);
    if (already && (await storedAudio(ideaId, crc, wav.byteLength, sha)).state === 'ok') { await dropPieces(sessionId, keys); return already; }
    const idea = newIdea({ id: ideaId, audioSha256: sha, title, createdAt: sess.startedAt, source: 'recording', audioName: safeName(title) + '.wav', audioMime: 'audio/wav', audioSize: wav.byteLength, audioCrc: crc, duration: n / sess.sampleRate });
    if (validBeat(sess.beat)) idea.beat = { bpm: sess.beat.bpm, beats: sess.beat.beats };
    await txn(['ideas', 'audio'], (t) => {
      t.objectStore('audio').put({ buf: wav, mime: 'audio/wav', name: idea.audioName }, idea.id);
      t.objectStore('ideas').put(idea);
    });
    const back = await storedAudio(idea.id, idea.audioCrc, idea.audioSize, sha);
    if (back.state !== 'ok') {
      try { await txn(['ideas', 'audio'], (t) => { t.objectStore('ideas').delete(idea.id); t.objectStore('audio').delete(idea.id); }); } catch (x) {}
      throw new Error('the saved recording did not match when read back');
    }
    await dropPieces(sessionId, keys);
    return idea;
  }
  /* Removes a session and its stored half-second pieces. */
  async function dropPieces(sessionId, keys) {
    try {
      const ks = keys || await store.rangeKeys('chunks', sessionId + '|', sessionId + '|~');
      await txn(['sessions', 'chunks'], (t) => { t.objectStore('sessions').delete(sessionId); ks.forEach((k) => t.objectStore('chunks').delete(k)); });
    } catch (e) {}
  }

  async function checkRecovery() {
    const box = $('#recovery');
    // Not the recording being made now, nor one whose full copy the red rescue panel holds.
    const sessions = (await store.all('sessions')).filter((s) => !(recBusy() && s.id === Rec.session) && !rescues.some((r) => r.session === s.id));
    box.hidden = !sessions.length;
    box.innerHTML = '';
    for (const s of sessions) {
      const keys = await store.rangeKeys('chunks', s.id + '|', s.id + '|~');
      const vals = await store.range('chunks', s.id + '|', s.id + '|~');
      const secs = vals.reduce((a, v) => a + v.byteLength / 2, 0) / (s.sampleRate || 48000);
      const div = document.createElement('div');
      div.style.flex = '1 1 300px';
      div.textContent = `An unfinished recording from ${fmtDate(s.startedAt)} was found (${fmtClock(secs)} stored on this device).`;
      const rb = document.createElement('button'); rb.className = 'primary'; rb.textContent = 'Recover it';
      rb.onclick = async () => {
        let idea = null;
        try { idea = await finalizeSession(s.id); } catch (e) {
          notice('Song Catcher could not finish recovering this recording yet (' + errName(e) + '). Its pieces are still kept on this device; nothing was lost. Free up some space and try again.', true);
          return;
        }
        if (idea) openIdea(idea.id, true); else checkRecovery();
      };
      const db2 = document.createElement('button'); db2.textContent = 'Discard';
      db2.onclick = async () => {
        if (!confirm('Discard this unfinished recording? It cannot be brought back.')) return;
        await txn(['sessions', 'chunks'], (t) => { t.objectStore('sessions').delete(s.id); keys.forEach((k) => t.objectStore('chunks').delete(k)); });
        checkRecovery();
      };
      box.append(div, rb, db2);
    }
  }

  /* ================= import ================= */
  async function importAudio(file, opts) {
    if (!file) return null;
    if (file.size > window.SongLib.LIMITS.binaryBytes) { notice('This recording is over 128 MB. Import a shorter recording; the original file is unchanged.', true); return null; }
    opts = opts || {};
    let buf;
    try { buf = await file.arrayBuffer(); } catch (e) { notice('That file could not be read (' + errName(e) + '). Nothing was imported.', true); return; }
    const title = file.name.replace(/\.[^.]+$/, '') || defaultTitle(Date.now());
    const idea = newIdea({ title, source: 'import', audioName: file.name, audioMime: file.type || '', audioSize: buf.byteLength, audioCrc: SC.crc32(new Uint8Array(buf)), audioSha256: SC.sha256(new Uint8Array(buf)), createdAt: file.lastModified || Date.now() });
    try {
      await txn(['ideas', 'audio'], (t) => {
        t.objectStore('audio').put({ buf, mime: file.type || '', name: file.name }, idea.id);
        t.objectStore('ideas').put(idea);
      });
    } catch (e) {
      notice('Song Catcher could not save that file on this device (' + errName(e) + '). Nothing was imported; your original file is untouched.', true);
      return null;
    }
    askPersistence();
    if (!opts.stay) await openIdea(idea.id, true); // staying: the notes are found when it is first opened
    return idea.id;
  }

  /* ================= copies, backups, checking and restoring ================= */
  const FILE_VERSION = 1;
  function b64(buf) {
    const u = new Uint8Array(buf); let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(s) { if (typeof s!=='string' || s.length>Math.ceil(window.SongLib.LIMITS.binaryBytes/3)*4) throw new Error('Recording or attachment exceeds the 128 MB safety limit'); const b = atob(s); if(b.length>window.SongLib.LIMITS.binaryBytes) throw new Error('Attachment too large'); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; }
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  /* Phones: downloads from a home-screen app are unreliable on iPhone, so wherever a file is
     offered, phones also get the system share sheet ("Save to Files", Mail, AirDrop...).
     The button must be tapped by the person, because sharing only works from a tap. */
  const touchDevice = (() => { try { return matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } })();
  function shareAction(blob, name) {
    if (!touchDevice || !navigator.share || !navigator.canShare) return null;
    let file;
    try { file = new File([blob], name, { type: blob.type || 'application/octet-stream' }); if (!navigator.canShare({ files: [file] })) return null; } catch (e) { return null; }
    const action = {
      label: 'Share or Save to Files',
      fn: async () => {
        // Whatever happens, nothing here claims the file was saved: only "Check a saved file" can.
        try {
          await navigator.share({ files: [file], title: name });
          notice(`Shared \u201c${name}\u201d. Song Catcher cannot see where it went; to confirm a saved copy, use \u201cCheck a saved file\u201d with it.`, true);
        } catch (e) {
          if (e && e.name === 'AbortError') notice(`Sharing was cancelled, so nothing was saved through the share sheet. You can try again.`, true, [action]);
          else notice('Sharing did not work here (' + errName(e) + '). Nothing was saved through the share sheet; use the download instead.', true);
        }
      },
    };
    return action;
  }
  /* Downloads a file and, on phones, offers the share sheet as well. */
  function deliver(blob, name, msg, keep) {
    download(blob, name);
    const a = shareAction(blob, name);
    if (a) notice((msg ? msg + ' ' : `Download of \u201c${name}\u201d started. `) + 'On iPhone, if no download appears, tap \u201cShare or Save to Files\u201d and choose Save to Files.', true, [a]);
    else if (msg) notice(msg, keep);
  }
  /* A fingerprint of everything that matters in an idea: the exact recording bytes, the title,
     the guitar octave setting, the notes with their protected spans, the record of deleted
     notes, and any explicit Suite tempo/key/chord facts. Two ideas with the same fingerprint are
     the same. (Only display preferences are left out.) The fingerprint describes the idea; whether
     the recording itself is really stored is always checked separately against the stored bytes. */
  const KEY_SCHEMA = 4;
  // Schema 4 covers the meaningful fields, not their JSON property order. Suite
  // fingerprints ignore derived status and unknown fields; legacy raw keys remain
  // accepted for marks written before this canonicalization fix. Vibe Computer Code.
  function suiteFields(value, fields) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    const out = {};
    for (const field of fields) out[field] = value[field];
    return out;
  }
  function canonicalSuiteFingerprint(idea) {
    if (!idea.suite && !idea.beat) return null;
    const hasSuiteTempo = idea.suite && Object.prototype.hasOwnProperty.call(idea.suite, 'tempo');
    const tempo = hasSuiteTempo ? suiteFields(idea.suite.tempo,
      ['bpm', 'beatsPerBar', 'origin', 'source', 'sourceDetail']) :
      (idea.beat ? { recordedBeat: suiteFields(idea.beat, ['bpm', 'beats']) } : null);
    const key = idea.suite ? suiteFields(idea.suite.key || null, ['name', 'source', 'sourceDetail']) : null;
    const rawChords = idea.suite ? idea.suite.chords || [] : [];
    const chords = Array.isArray(rawChords) ? rawChords.map((row) =>
      suiteFields(row, ['start', 'end', 'chord', 'source', 'sourceDetail'])) : rawChords;
    return [{ tempo, key, chords }];
  }
  function rawSuiteFingerprint(idea) {
    const hasSuiteTempo = idea.suite && Object.prototype.hasOwnProperty.call(idea.suite, 'tempo');
    const effectiveSuiteTempo = hasSuiteTempo ? idea.suite.tempo : (idea.beat ? { recordedBeat: idea.beat } : null);
    return idea.suite || idea.beat ? [{ tempo: effectiveSuiteTempo,
      key: idea.suite ? idea.suite.key || null : null, chords: idea.suite ? idea.suite.chords || [] : [] }] : null;
  }
  function contentKeyFromSuite(idea, audioSha256, suite) {
    const a = audioSha256 || idea.audioSha256 || 'unchecked';
    const gt = guitarKey(idea);
    const body = JSON.stringify([idea.title, String(idea.octaveMode == null ? 'auto' : idea.octaveMode),
      (idea.notes || []).map((n) => [n.start, n.end, n.midi, !!n.edited, SC.protectedSpan(n)]), idea.cleared || []]
      .concat(gt ? [gt] : [], suite || []));
    return 'k4-' + a + '-' + SC.sha256(new TextEncoder().encode(body));
  }
  function contentKey(idea, audioCrc, audioSha256) {
    return contentKeyFromSuite(idea, audioSha256, canonicalSuiteFingerprint(idea));
  }
  function legacyContentKey(idea, audioCrc, audioSha256) {
    return contentKeyFromSuite(idea, audioSha256, rawSuiteFingerprint(idea));
  }
  function contentKeyMatches(idea, expected, audioCrc, audioSha256) {
    if (!expected) return false;
    return contentKey(idea, audioCrc, audioSha256) === expected ||
      legacyContentKey(idea, audioCrc, audioSha256) === expected;
  }
  // The guitar the tab is for (since v0.7.0): absent, or standard tuning with no capo, leaves the
  // fingerprint exactly as before, so existing checked copies stay checked.
  function guitarKey(idea) {
    const g = idea.guitar;
    return g && ((g.tuning && g.tuning !== 'standard') || +g.capo) ? [g.tuning || 'standard', +g.capo || 0] : null;
  }
  // The version 0.2.0 fingerprint, used only to carry existing "checked" marks across the upgrade.
  function contentKeyV2(idea) {
    const body = JSON.stringify([idea.title, (idea.notes || []).map((n) => [n.start, n.end, n.midi, !!n.edited]), idea.cleared || []]);
    return (((idea.audioCrc) >>> 0) || 0).toString(16) + '-' + SC.crc32(new TextEncoder().encode(body)).toString(16);
  }
  const OCTAVE_MODES = ['auto', '0', '1', '-1', '2', '-2'];

  /* Reads the recording actually stored for an idea and reports whether it is there and intact. */
  async function storedAudio(id, expectCrc, expectSize, expectSha) {
    let au = null;
    try { au = await store.get('audio', id); } catch (e) { return { state: 'unreadable' }; }
    if (!au || !au.buf || !au.buf.byteLength) return { state: 'missing' };
    const crc = SC.crc32(new Uint8Array(au.buf));
    const sha = SC.sha256(new Uint8Array(au.buf));
    if(expectSha && sha!==expectSha) return {state:'different',crc,size:au.buf.byteLength,sha};
    if (expectCrc != null && (crc !== (expectCrc >>> 0) || (expectSize != null && au.buf.byteLength !== expectSize))) return { state: 'different', crc, size: au.buf.byteLength };
    return { state: 'ok', crc, size: au.buf.byteLength, sha };
  }
  /* Writes a recording for an existing idea and confirms it by reading it back. Throws on failure. */
  async function writeAudioChecked(id, audio, crc) {
    await store.put('audio', { buf: audio.buf, mime: audio.mime, name: audio.name }, id);
    const back = await storedAudio(id, crc, audio.buf.byteLength, SC.sha256(new Uint8Array(audio.buf)));
    if (back.state !== 'ok') throw new Error('the saved recording did not match when read back');
  }
  /* Packs an idea and its stored recording for a copy or backup. A check value is only filled in
     where an older version never recorded one. A stored recording that no longer matches its
     check value has been damaged on this device: it is still packed (it is all there is), but
     reported, and its check value is never quietly replaced, so the damage stays visible. */
  async function packIdea(idea) {
    const au = await store.get('audio', idea.id);
    if (!au) return { idea, audio: null };
    const crc = SC.crc32(new Uint8Array(au.buf));
    const sha = SC.sha256(new Uint8Array(au.buf));
    if (idea.audioCrc == null) { idea.audioCrc = crc; idea.audioSize = au.buf.byteLength; await store.put('ideas', idea); }
    const damaged = (idea.audioCrc >>> 0) !== crc || (!!idea.audioSha256 && idea.audioSha256!==sha);
    if (!idea.audioSha256 && !damaged) { idea.audioSha256=sha; await store.put('ideas',idea); }
    const audio = { name: au.name, mime: au.mime, size: au.buf.byteLength, crc };
    return { idea, key: contentKey(idea), damaged, audio, part: itemPart(idea, audio, au.buf) };
  }
  /* Files are built in pieces (Blobs), never as one long string: a backup of a large library
     would otherwise need several times its own size in memory, and a phone can close a page that
     grows too big. A recording is turned into text a little at a time. The file is the same JSON
     as before; only the way it is put together changed. */
  function b64Blob(buf) {
    const u = new Uint8Array(buf), out = [];
    for (let i = 0; i < u.length; i += 0xC000) out.push(btoa(String.fromCharCode.apply(null, u.subarray(i, i + 0xC000)))); // 0xC000 is a multiple of 3, so the pieces join up exactly
    return new Blob(out);
  }
  // One idea with its recording: {"idea":…,"audio":{"name":…,…,"data":"…"}}
  function itemPart(idea, audio, buf, rescued) {
    if (buf.byteLength > window.SongLib.LIMITS.binaryBytes) {
      const error = new Error('“' + idea.title + '” is over the 128 MB backup limit. No backup was downloaded. Keep this browser data. Download the original audio and notes below, then split the recording into shorter takes before importing it again.');
      error.recovery = {idea, audio, buf}; throw error;
    }
    window.SongLib.boundedIdea(idea);
    const part = new Blob([(rescued ? '{"rescued":true,' : '{') + '"idea":' + JSON.stringify(idea) + ',"audio":' + JSON.stringify(audio).slice(0, -1) + ',"data":"', b64Blob(buf), '"}}']);
    if (part.size > window.SongLib.LIMITS.recordBytes) throw new Error('This recording copy is too large to restore. No backup was downloaded; the recording remains on this device.');
    return part;
  }
  function filePart(meta, crc, buf) {
    window.SongLib.boundedRecord(meta);
    if (buf.byteLength > window.SongLib.LIMITS.binaryBytes) throw new Error('Attachment “' + meta.name + '” exceeds the 128 MB backup limit. No backup was downloaded. Keep the original attachment and this browser data.');
    return new Blob(['{"meta":' + JSON.stringify(meta) + ',"crc":' + crc + ',"data":"', b64Blob(buf), '"}']);
  }
  async function protectedExport(operation) {
    try { return await operation(); }
    catch (error) {
      const r = error.recovery;
      notice(error.message || 'The backup could not be prepared. Nothing was removed from this device.', true, r ? [
        {label:'Download original audio', fn:()=>download(new Blob([r.buf], {type:r.audio.mime || 'application/octet-stream'}), r.audio.name || 'recording.wav')},
        {label:'Download notes for recovery', fn:()=>download(new Blob([JSON.stringify({format:'song-catcher-recovery-notes',idea:r.idea},null,2)],{type:'application/json'}), safeName(r.idea.title) + ' - recovery notes.json')}
      ] : undefined);
      return null;
    }
  }
  const listOf = (parts) => parts.flatMap((x, i) => (i ? [',', x] : [x]));
  // A whole Song Catcher file from its parts: head fields, then the lists, then tail fields.
  function catcherFile(head, lib, tail) {
    for (const list of [lib.songs, lib.setlists, lib.settings]) for (const record of list || []) {
      try { window.SongLib.boundedRecord(record); } catch (e) { throw new Error(`“${record.title || record.name || record.key || 'A record'}” cannot go into a backup: ${e.message}. Nothing was downloaded. Shorten it (for example its lyrics draft) and try again.`); }
    }
    if ([lib.items,lib.songs,lib.setlists,lib.files,lib.settings].reduce((n,list)=>n+(list || []).length,0)>window.SongLib.LIMITS.elements) throw new Error('This library has too many records for one backup. Export smaller song copies. Nothing was downloaded.');
    const fields = (o) => Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => ',' + JSON.stringify(k) + ':' + JSON.stringify(v)).join('');
    const out = ['{"format":"song-catcher"' + fields(head) + ',"items":[', ...listOf(lib.items), ']'];
    if (lib.songs) out.push(',"songs":' + JSON.stringify(lib.songs) + ',"setlists":' + JSON.stringify(lib.setlists) + ',"files":[', ...listOf(lib.files), '],"settings":' + JSON.stringify(lib.settings));
    out.push(fields(tail || {}) + '}');
    const blob = new Blob(out, { type: 'application/json' });
    if (blob.size > window.SongLib.LIMITS.fileBytes) throw new Error('This library exceeds the 1 GB backup limit. Export smaller song copies. Nothing was downloaded.');
    return blob;
  }
  const damagedText = 'The recording stored on this device no longer matches the check value it was saved with, so it may be damaged. The copy holds the recording exactly as it is stored now. If you have an earlier Song Catcher copy or backup of this idea, keep it: “Restore a backup or copy” can put the original recording back.';
  async function updateIdeaFields(id, fields) {
    const target = (cur && cur.idea.id === id) ? cur.idea : await store.get('ideas', id);
    if (!target) return;
    Object.assign(target, fields);
    await store.put('ideas', target);
  }
  async function exportCopy() { return protectedExport(exportCopyInner); }
  async function exportCopyInner() {
    await saveNow();
    const p = await packIdea(cur.idea);
    if (!p.audio) { notice('The original recording for this idea is missing from this device, so a complete copy cannot be made.', true); return; }
    const blob = catcherFile({ kind: 'idea', version: FILE_VERSION, app: VERSION, exportedAt: Date.now() }, { items: [p.part] });
    const name = safeName(cur.idea.title) + ' - Song Catcher copy.json';
    if (p.damaged) { deliver(blob, name, 'Download requested. ' + damagedText, true); return; }
    await updateIdeaFields(cur.idea.id, { exportRequestedAt: Date.now(), exportRequestedKey: p.key });
    renderSaveState();
    deliver(blob, name, 'Download requested. Song Catcher cannot see whether the file finished saving. To confirm it, go to the home screen, choose \u201cCheck a saved file,\u201d and pick the downloaded copy.');
  }
  /* Collects ideas (with recordings), songs, attachments, setlists and settings for a file. With
     songIds, only those songs with their own recordings and attachments (a song copy). */
  const LIB_FILE_VERSION = 2; // 1: ideas only; 2: adds songs, setlists, attachments and settings
  async function packLibrary(songIds) {
    const all = !songIds;
    const songs = (await store.all('songs')).filter((s) => all || songIds.includes(s.id));
    const linked = new Set(songs.flatMap((s) => s.recordingIds || []));
    const ideas = (await store.all('ideas')).filter((i) => all || linked.has(i.id));
    const items = [], keys = [], missing = [], damaged = [], tooLarge = [];
    for (const i of ideas) {
      let p;
      // A recording over the 128 MB a backup can hold (made before the limit existed) is left out and named,
      // never allowed to stop the rest of the library from being backed up.
      try { p = await packIdea(i); } catch (e) { if (e && e.recovery) { tooLarge.push(i.title); continue; } throw e; }
      if (!p.audio) { missing.push(i.title); continue; }
      items.push(p.part);
      if (p.damaged) damaged.push(i.title); else keys.push([i.id, p.key]);
    }
    const fileIds = all ? await store.keys('files') : [...new Set(songs.flatMap((s) => (s.attachmentIds || []).concat(s.performAttachmentIds || [])))];
    const files = [], badFiles = [], lostFiles = [];
    for (const id of fileIds) {
      const f = await store.get('files', id);
      if (!f || !f.buf) { lostFiles.push(id); continue; }
      const crc = SC.crc32(new Uint8Array(f.buf));
      if (f.crc != null && (f.crc >>> 0) !== crc) badFiles.push(f.name);
      const meta = Object.assign({}, f); delete meta.buf;
      files.push(filePart(meta, crc, f.buf));
    }
    const setlists = all ? await store.all('setlists') : [];
    const settings = all ? await store.all('settings') : [];
    return { ideas, items, keys, missing, damaged, tooLarge, songs, files, badFiles, lostFiles, setlists, settings };
  }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  function packNotes(lib) {
    let msg = '';
    if (lib.missing.length) msg += ` Left out because their recordings are missing from this device: ${lib.missing.map((t) => '“' + t + '”').join(', ')}.`;
    if (lib.tooLarge && lib.tooLarge.length) msg += ` Left out because their recordings are over the 128 MB a backup can hold: ${quoteList(lib.tooLarge)}. They stay on this device; open each one and use “Keep part as a new idea” to make shorter ideas that can be backed up, or use “Song Catcher copy” there to download its audio and notes separately.`;
    if (lib.damaged.length) msg += ` Included, but their stored recordings no longer match the check values they were saved with and may be damaged: ${quoteList(lib.damaged)}. Keep any earlier copy or backup of ${lib.damaged.length > 1 ? 'them' : 'it'}.`;
    if (lib.badFiles.length) msg += ` Attachments that no longer match their check values and may be damaged (included as they are): ${quoteList(lib.badFiles)}.`;
    if (lib.lostFiles.length) msg += ` ${plural(lib.lostFiles.length, 'attachment')} linked to a song ${lib.lostFiles.length === 1 ? 'is' : 'are'} missing from this device and could not be included.`;
    return msg;
  }
  const dateStamp = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  async function markSongsRequested(songs) {
    const now = Date.now();
    for (const s of songs) { s.exportRequestedAt = now; s.exportRequestedKey = window.SongLib.songKey(s); await store.put('songs', s); }
  }
  /* A full backup: every idea with its recording, every song (lyrics, versions, arrangements,
     history, links to its recordings and attachments), every setlist with its show snapshot, every
     attachment exactly as it was added, the settings, and any rescued recording held in this page.
     Unfinished recordings (stopped by a crash) are not ideas yet: Song Catcher offers to recover
     them first, and any still left are named in the file and in the message as not included. */
  async function exportBackup() { return protectedExport(exportBackupInner); }
  async function exportBackupInner() {
    // A recording that is being made, or whose full copy is held in the red rescue panel (and goes
    // into this backup from there), is not an unfinished recording waiting to be recovered.
    const pending = async () => (await store.all('sessions')).filter((s) => !(recBusy() && s.id === Rec.session) && !rescues.some((r) => r.session === s.id));
    let unfinished = await pending();
    if (unfinished.length && confirm(`${unfinished.length === 1 ? 'An unfinished recording is' : unfinished.length + ' unfinished recordings are'} waiting to be recovered. Recover ${unfinished.length === 1 ? 'it' : 'them'} now, so the backup includes ${unfinished.length === 1 ? 'it' : 'them'}?`)) {
      for (const s of unfinished) { try { await finalizeSession(s.id); } catch (e) { /* stays unfinished, and is named below */ } }
      unfinished = await pending();
    }
    const lib = await packLibrary(null);
    if (!lib.ideas.length && !lib.songs.length && !lib.setlists.length && !rescues.length) { notice('There is nothing to back up yet.' + (unfinished.length ? ' (An unfinished recording is waiting to be recovered on the Capture screen.)' : '')); return; }
    if (!lib.items.length && !lib.songs.length && !lib.setlists.length && !rescues.length) { notice('None of the ideas here has its recording stored, so there is nothing complete to back up.', true); return; }
    // Rescued recordings exist only in this page: include each as an idea (the same identity every time).
    const rescued = rescues.map((r) => itemPart(
      newIdea(Object.assign({ id: 'idea_' + r.id, title: defaultTitle(r.startedAt) + ' (rescued)', createdAt: r.startedAt, source: 'recording', audioName: r.name, audioMime: 'audio/wav', audioSize: r.wav.byteLength, audioCrc: r.crc, duration: r.secs }, r.beat ? { beat: r.beat } : {})),
      { name: r.name, mime: 'audio/wav', size: r.wav.byteLength, crc: r.crc }, r.wav, true));
    const backupBlob = catcherFile({ kind: 'backup', version: LIB_FILE_VERSION, app: VERSION, exportedAt: Date.now() }, Object.assign({}, lib, { items: lib.items.concat(rescued) }),
      { excluded: { unfinished: unfinished.map((s) => ({ startedAt: s.startedAt, title: s.title || '' })) } });
    const now = Date.now();
    for (const [id, key] of lib.keys) await updateIdeaFields(id, { exportRequestedAt: now, exportRequestedKey: key });
    await markSongsRequested(lib.songs);
    await renderHome();
    const what = [plural(lib.items.length, 'idea'), lib.songs.length ? plural(lib.songs.length, 'song') : '', lib.setlists.length ? plural(lib.setlists.length, 'setlist') : '', lib.files.length ? plural(lib.files.length, 'attachment') : ''].filter(Boolean);
    let msg = `Backup download requested with ${what.length > 1 ? what.slice(0, -1).join(', ') + ' and ' + what[what.length - 1] : what[0]}. Song Catcher cannot see whether the file finished saving. After it downloads, use “Check a saved file” to confirm it, then keep it somewhere outside this browser.`;
    msg += packNotes(lib);
    if (rescued.length) msg += ` It also includes ${plural(rescued.length, 'rescued recording')} held only in this page (restoring the backup adds ${rescued.length === 1 ? 'it' : 'them'} as ideas); the red panel stays until you deal with ${rescued.length === 1 ? 'it' : 'them'} there.`;
    if (unfinished.length) msg += ` Not included: ${plural(unfinished.length, 'unfinished recording')} (from ${unfinished.map((s) => fmtDate(s.startedAt)).join(', ')}) still waiting to be recovered on the Capture screen.`;
    deliver(backupBlob, `Song Catcher backup ${dateStamp()}.json`, msg, true);
  }
  /* One song with its own recordings and attachments, to keep or to move to another device, or
     (with omitPrivate) to give to someone else without the song's private notes. A copy without
     private notes is not a full copy, so it never counts as the song's safekeeping copy. */
  async function exportSongCopy(songId, opts) { return protectedExport(()=>exportSongCopyInner(songId,opts)); }
  async function exportSongCopyInner(songId, opts) {
    const omit = !!(opts && opts.omitPrivate);
    const lib = await packLibrary([songId]);
    const song = lib.songs[0];
    if (!song) { notice('That song could not be found.'); return; }
    const songs = omit ? lib.songs.map((s) => Object.assign({}, s, { privateNotes: '' })) : lib.songs;
    const blob = catcherFile({ kind: 'song', version: LIB_FILE_VERSION, app: VERSION, exportedAt: Date.now() }, { items: lib.items, songs, setlists: [], files: lib.files, settings: [] }, { privateOmitted: omit || undefined });
    const now = Date.now();
    for (const [id, key] of lib.keys) await updateIdeaFields(id, { exportRequestedAt: now, exportRequestedKey: key });
    if (!omit) await markSongsRequested(lib.songs);
    const what = `“${song.title}” with ${plural(lib.items.length, 'recording')} and ${plural(lib.files.length, 'attachment')}`;
    deliver(blob, safeName(song.title) + (omit ? ' - to share' : '') + ' - Song Catcher song.json', omit
      ? `Download requested: ${what}, without its private notes. Because the private notes are left out, this copy does not count as a copy of the song for safekeeping.` + packNotes(lib)
      : `Download requested: ${what}. To confirm the file, use “Check a saved file” on the Capture screen.` + packNotes(lib), true);
  }

  /* Reads and fully validates a Song Catcher file. Changes nothing. The file is read a few
     megabytes at a time and one recording at a time, never as one long string, so a backup of a
     large library does not need several times its size in memory. Recordings and attachments are
     checked here and read again from the file when they are written (and checked again then). */
  const sliceText = (file, a, b) => file.slice(a, b).text();
  async function readCatcherFile(file) {
    if(file.size>window.SongLib.LIMITS.fileBytes) return {error:'This backup is over the 1 GB safety limit. Use smaller song copies. Nothing was changed.'};
    let data;
    const lists = Object.create(null);
    try {
      const lay = new window.SongLib.JsonLayout(), step = 4 << 20;
      for (let a = 0; a < file.size; a += step) lay.feed(new Uint8Array(await file.slice(a, Math.min(file.size, a + step)).arrayBuffer()));
      const head = [];
      for (const m of lay.end()) {
        const key = JSON.parse(await sliceText(file, m.kStart, m.kEnd));
        if (['__proto__','constructor','prototype'].includes(key) || Object.hasOwn(lists,key) || head.some(h=>h.startsWith(JSON.stringify(key)+':'))) throw new Error('Duplicate or unsafe backup field');
        if (m.array) lists[key] = m.elements;
        head.push(JSON.stringify(key) + ':' + (m.array ? '[]' : await sliceText(file, m.start, m.end)));
      }
      data = JSON.parse('{' + head.join(',') + '}');
    } catch (e) { return { error: 'That file could not be read as a Song Catcher copy or backup. It may be damaged or incomplete. Nothing was changed.' }; }
    if (!data || data.format !== 'song-catcher' || !Array.isArray(data.items)) return { error: 'That file is not a Song Catcher copy or backup. Nothing was changed.' };
    if (data.version !== FILE_VERSION && data.version !== LIB_FILE_VERSION) {
      return { error: (typeof data.version === 'number' && data.version > LIB_FILE_VERSION)
        ? 'That file was made by a newer version of Song Catcher, and this version cannot safely read it. Nothing was changed.'
        : 'That file uses a Song Catcher format this version does not recognise. Nothing was changed.' };
    }
    const ranges = (k) => ((k === 'items' || data.version >= 2) && lists[k] ? lists[k] : []);
    if (!ranges('items').length && !ranges('songs').length && !ranges('setlists').length) return { error: data.version === 1 ? 'That file contains no ideas. Nothing was changed.' : 'That file contains nothing to restore. Nothing was changed.' };
    // Each piece is parsed on its own; one that cannot be parsed is reported as damaged.
    const each = async (k, check) => { const out = []; for (const [i, r] of ranges(k).entries()) { let x; try { x = JSON.parse(await sliceText(file, r[0], r[1])); } catch (e) { x = undefined; } out.push(check(x, i, file, r)); } return out; };
    return {
      kind: data.kind, version: data.version, items: await each('items', checkItem),
      songs: await each('songs', checkSongItem), setlists: await each('setlists', checkSetlistItem), files: await each('files', checkFileItem),
      settings: (await each('settings', (x) => x)).filter((x) => x && typeof x.key === 'string'), excluded: data.excluded || null, privateOmitted: !!data.privateOmitted,
    };
  }
  // Reads one recording or attachment again from the file when it is about to be written, and
  // checks it again (the file must not have changed in the meantime).
  function loader(file, r, crc, size, pick, sha) {
    return async () => {
      const buf = unb64(pick(JSON.parse(await sliceText(file, r[0], r[1]))));
      if (buf.byteLength !== size || SC.crc32(new Uint8Array(buf)) !== crc || (sha && SC.sha256(new Uint8Array(buf))!==sha)) throw new Error('the file read differently the second time; it may have been changed or moved');
      return buf;
    };
  }
  // A song, setlist or attachment from a file: checked completely before anything is written.
  function checkSongItem(s, i) {
    const label = (s && typeof s.title === 'string' && s.title) || `Song ${i + 1}`;
    const bad = (why) => ({ ok: false, title: label, why });
    try { window.SongLib.boundedRecord(s); } catch(e) { return bad(e.message); }
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id) return bad('its identity is missing');
    if (typeof s.title !== 'string') return bad('its title is missing');
    for (const k of ['altTitles', 'songwriters', 'tags', 'versions', 'arrangements', 'recordingIds', 'attachmentIds', 'performAttachmentIds', 'history']) if (s[k] != null && !Array.isArray(s[k])) return bad('its details are damaged');
    if (s.draft != null && typeof s.draft !== 'string') return bad('its lyrics are damaged');
    if ((s.versions || []).some((v) => !v || typeof v.id !== 'string' || typeof v.text !== 'string')) return bad('its saved versions are damaged');
    if ((s.arrangements || []).some((a) => !a || typeof a.id !== 'string')) return bad('its arrangements are damaged');
    const song = window.SongLib.normalizeSong(JSON.parse(JSON.stringify(s)));
    return { ok: true, title: label, song, key: window.SongLib.songKey(song) };
  }
  function checkSetlistItem(l, i) {
    const label = (l && typeof l.name === 'string' && l.name) || `Setlist ${i + 1}`;
    const bad = (why) => ({ ok: false, title: label, why });
    try { window.SongLib.boundedRecord(l); } catch(e) { return bad(e.message); }
    if (!l || typeof l !== 'object' || typeof l.id !== 'string' || !l.id) return bad('its identity is missing');
    if (!Array.isArray(l.items) || l.items.some((x) => !x || typeof x.id !== 'string' || typeof x.songId !== 'string')) return bad('its list of songs is damaged');
    if (!window.SongLib.validSnapshot(l.snapshot)) return bad('its prepared performance copy is damaged');
    const setlist = JSON.parse(JSON.stringify(l));
    return { ok: true, title: label, setlist, key: window.SongLib.setlistKey(setlist) };
  }
  function checkFileItem(f, i, file, r) {
    const label = (f && f.meta && typeof f.meta.name === 'string' && f.meta.name) || `Attachment ${i + 1}`;
    const bad = (why) => ({ ok: false, title: label, why });
    if (!f || !f.meta || typeof f.meta.id !== 'string' || typeof f.data !== 'string') return bad('it is incomplete in the file');
    try { window.SongLib.boundedRecord(f.meta); } catch(e) { return bad(e.message); }
    let buf; try { buf = unb64(f.data); } catch (e) { return bad('it is damaged in the file'); }
    const crc = SC.crc32(new Uint8Array(buf));
    if (f.crc != null && (f.crc >>> 0) !== crc) return bad('it is damaged in the file (its check value does not match)');
    if (f.meta.crc != null && (f.meta.crc >>> 0) !== crc) return bad('its bytes no longer match the original attachment check value');
    if (f.meta.size != null && f.meta.size !== buf.byteLength) return bad('it is incomplete in the file');
    return { ok: true, title: label, id: f.meta.id, meta: f.meta, crc, size: buf.byteLength, load: loader(file, r, crc, buf.byteLength, (x) => x.data, SC.sha256(new Uint8Array(buf))) };
  }
  function checkItem(it, i, file, r) {
    const label = (it && it.idea && typeof it.idea.title === 'string' && it.idea.title) || `Item ${i + 1}`;
    const bad = (why) => ({ ok: false, title: label, why });
    if (!it || typeof it !== 'object' || !it.idea || typeof it.idea !== 'object') return bad('its details are missing');
    const inc = it.idea;
    try { window.SongLib.boundedIdea(inc); } catch(e) { return bad(e.message); }
    if (typeof inc.id !== 'string' || !inc.id) return bad('its identity is missing');
    if (typeof inc.title !== 'string') return bad('its title is missing');
    if (!Array.isArray(inc.notes)) return bad('its notes are missing');
    for (const n of inc.notes) {
      if (!n || typeof n !== 'object' || !Number.isFinite(n.start) || !Number.isFinite(n.end) || n.start < 0 || n.end <= n.start ||
        !Number.isInteger(n.midi) || n.midi < 0 || n.midi > 127) return bad('its notes are damaged');
      if (n.span != null && !SC.validSpan(n.span)) return bad('its notes are damaged');
    }
    if (inc.octaveMode == null) inc.octaveMode = 'auto';
    if (!OCTAVE_MODES.includes(String(inc.octaveMode))) return bad('its guitar octave setting is damaged');
    inc.octaveMode = String(inc.octaveMode);
    if (inc.beat != null && !validBeat(inc.beat)) return bad('its recording beat is damaged');
    if (inc.fingering != null && !(typeof inc.fingering === 'string' && SC.FINGERINGS.includes(inc.fingering))) return bad('its fingering preference is damaged');
    if (inc.ornaments === false) delete inc.ornaments; // (off is stored as absent)
    if (inc.ornaments != null && inc.ornaments !== true) return bad('its detection option is damaged');
    if (inc.vocalFocus === false) delete inc.vocalFocus;
    if (inc.vocalFocus != null && inc.vocalFocus !== true) return bad('its detection option is damaged');
    if (inc.suite != null) {
      try { window.SongSuite.validateSuite(inc.suite, window.SongLib); }
      catch (e) { return bad('its Suite tempo, key or chord facts are damaged: ' + e.message); }
    }
    if (inc.guitar != null && (typeof inc.guitar !== 'object' || (inc.guitar.tuning != null && !isTuning(inc.guitar.tuning)) ||
      (inc.guitar.capo != null && !(Number.isInteger(inc.guitar.capo) && inc.guitar.capo >= 0 && inc.guitar.capo <= 11)))) return bad('its guitar tuning or capo setting is damaged');
    SC.ensureSpans(inc.notes); // copies made by version 0.1.0 have no spans; give them the same ones a migrated library gets
    if (inc.cleared != null && (!Array.isArray(inc.cleared) || inc.cleared.some((c) => !Array.isArray(c) || c.length !== 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])))) return bad('its record of deleted notes is damaged');
    if (!it.audio || typeof it.audio !== 'object' || typeof it.audio.data !== 'string' || !it.audio.data) return bad('its original recording is missing from the file');
    let buf;
    try { buf = unb64(it.audio.data); } catch (e) { return bad('its original recording is damaged'); }
    if (buf.byteLength < 16) return bad('its original recording is empty');
    if ((it.audio.size != null && it.audio.size !== buf.byteLength) || (inc.audioSize && inc.audioSize !== buf.byteLength)) return bad('its original recording is incomplete');
    const crc = SC.crc32(new Uint8Array(buf));
    const sha = SC.sha256(new Uint8Array(buf));
    if(inc.audioSha256 && inc.audioSha256!==sha) return bad('its recording no longer matches its saved fingerprint');
    inc.audioSha256=sha;
    if (it.audio.crc != null && (it.audio.crc >>> 0) !== crc) return bad('its original recording is damaged (its check value does not match)');
    if (inc.audioCrc != null && (inc.audioCrc >>> 0) !== crc) return bad('its bytes no longer match the original recording check value');
    return {
      ok: true, title: label, inc, crc, sha, key: contentKey(inc, crc, sha),
      audio: { size: buf.byteLength, load: loader(file, r, crc, buf.byteLength, (x) => x.audio.data, sha), mime: typeof it.audio.mime === 'string' ? it.audio.mime : '', name: typeof it.audio.name === 'string' && it.audio.name ? it.audio.name : safeName(label) + '.wav' },
    };
  }
  const quoteList = (arr) => arr.map((t) => '“' + t + '”').join(', ');

  /* "Check a saved file": proves a downloaded copy or backup is complete and matches what is here. */
  async function checkFile(file) {
    if (!file) return;
    const r = await readCatcherFile(file);
    if (r.error) { notice(r.error, true); return; }
    const match = [], differ = [], absent = [], damaged = [], localBad = [];
    for (const it of r.items) {
      if (!it.ok) { damaged.push(`“${it.title}” (${it.why})`); continue; }
      const lib = await store.get('ideas', it.inc.id);
      if (!lib) { absent.push(it.title); continue; }
      if(lib.audioSha256 && contentKey(lib)!==it.key) {differ.push(it.title);continue;}
      // Same idea on paper: now confirm the recording really stored here is the same one.
      const here = await storedAudio(lib.id, it.crc, it.audio.size, it.sha);
      if (here.state !== 'ok') { localBad.push(it.title); continue; }
      if (contentKey(lib, it.crc, here.sha) !== it.key) { differ.push(it.title); continue; }
      await updateIdeaFields(lib.id, { audioSha256:here.sha, verifiedAt: Date.now(), verifiedKey: it.key });
      match.push(it.title);
    }
    const parts = [`Checked “${file.name}”.`];
    if (match.length) parts.push(`${match.length} idea${match.length > 1 ? 's match' : ' matches'} exactly what is in Song Catcher now, original recording included, and ${match.length > 1 ? 'are' : 'is'} now marked as having a checked copy.`);
    if (localBad.length) parts.push(`The file is complete for ${quoteList(localBad)}, but the recording stored on this device is missing or damaged, so ${localBad.length > 1 ? 'they were' : 'it was'} not marked as checked. Use “Restore a backup or copy” with this file to put the recording back.`);
    if (differ.length) parts.push(`${differ.length} ${differ.length > 1 ? 'are different versions' : 'is a different version'} from what is here now: ${quoteList(differ)}.`);
    if (absent.length) parts.push(`${absent.length} ${absent.length > 1 ? 'are' : 'is'} not in Song Catcher on this device; use “Restore a backup or copy” to bring ${absent.length > 1 ? 'them' : 'it'} in: ${quoteList(absent)}.`);
    if (damaged.length) parts.push(`${damaged.length} could not be used: ${damaged.join('; ')}.`);
    if (r.version >= 2) parts.push(...(await checkLibraryParts(r)));
    notice(parts.join(' '), true);
    if (cur && !$('#edit').hidden) renderSaveState(); else if (core.view === 'home') await renderHome();
    for (const f of core.onShow) try { f(core.view, 'checked'); } catch (e) {}
  }
  const songKeyOf = (s) => window.SongLib.songKey(window.SongLib.normalizeSong(JSON.parse(JSON.stringify(s))));
  const sameBytes = (a, b) => {
    if (!a || !b || a.byteLength !== b.byteLength) return false;
    const x = new Uint8Array(a), y = new Uint8Array(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  };
  // A song record alone is not a complete copy. Check every linked recording and stage/chart
  // attachment in both the file and local storage, one at a time to bound memory use.
  async function linkedCopyProblems(song, r, ideaMap = Object.create(null), fileMap = Object.create(null), restoring = false) {
    const issues = [];
    const ideas = new Map(r.items.filter((x) => x.ok).map((x) => [x.inc.id, x]));
    const files = new Map(r.files.filter((x) => x.ok).map((x) => [x.id, x]));
    for (const id of new Set(song.recordingIds || [])) {
      const item = ideas.get(id);
      if (!item) { issues.push('a linked recording is missing or damaged in the file'); continue; }
      const localId = ideaMap[id] || id;
      const here = await store.get('ideas', localId), audio = await store.get('audio', localId);
      if (!here || !audio || !audio.buf || (!restoring && contentKey(here) !== item.key)) { issues.push('a linked recording is missing or different on this device'); continue; }
      try { if (!sameBytes(audio.buf, await item.audio.load())) issues.push('a linked recording is damaged or different on this device'); }
      catch (e) { issues.push('a linked recording could not be checked'); }
    }
    for (const id of new Set([...(song.attachmentIds || []), ...(song.performAttachmentIds || [])])) {
      const item = files.get(id);
      if (!item) { issues.push('a linked attachment is missing or damaged in the file'); continue; }
      const here = await store.get('files', fileMap[id] || id);
      try { if (!here || !sameBytes(here.buf, await item.load())) issues.push('a linked attachment is missing, damaged or different on this device'); }
      catch (e) { issues.push('a linked attachment could not be checked'); }
    }
    return [...new Set(issues)];
  }
  /* The songs, setlists and attachments in a file, compared with what is here. Songs that match
     exactly are marked as having a checked copy. */
  async function checkLibraryParts(r) {
    const out = [], sMatch = [], sDiffer = [], sAbsent = [], sBad = [], sIncomplete = [], fOk = [], fBad = [], lMatch = [], lOther = [];
    for (const s of r.songs) {
      if (!s.ok) { sBad.push(`“${s.title}” (${s.why})`); continue; }
      const lib = await store.get('songs', s.song.id);
      if (!lib) sAbsent.push(s.title);
      else if (songKeyOf(lib) !== s.key) sDiffer.push(s.title);
      else {
        const problems = await linkedCopyProblems(s.song, r);
        if (problems.length) {
          lib.verifiedAt = 0; lib.verifiedKey = ''; await store.put('songs', lib);
          sIncomplete.push(`“${s.title}” (${problems.join('; ')})`);
        } else if (!r.privateOmitted) {
          lib.verifiedAt = Date.now(); lib.verifiedKey = s.key; await store.put('songs', lib); sMatch.push(s.title);
        }
      }
    }
    for (const f of r.files) {
      if (!f.ok) { fBad.push(`“${f.title}” (${f.why})`); continue; }
      const here = await store.get('files', f.id);
      if (here && sameBytes(here.buf, await f.load())) fOk.push(f.title); else fBad.push(`“${f.title}” (${here ? 'the copy on this device is different or damaged' : 'not on this device'})`);
    }
    for (const l of r.setlists) {
      if (!l.ok) { lOther.push(`“${l.title}” (${l.why})`); continue; }
      const lib = await store.get('setlists', l.setlist.id);
      if (lib && window.SongLib.setlistKey(lib) === l.key) lMatch.push(l.title); else lOther.push(`“${l.title}” (${lib ? 'different from the one here' : 'not on this device'})`);
    }
    if (sMatch.length) out.push(`${plural(sMatch.length, 'song')} ${sMatch.length > 1 ? 'match' : 'matches'} exactly and ${sMatch.length > 1 ? 'are' : 'is'} now marked as having a checked copy.`);
    if (sDiffer.length) out.push(`${plural(sDiffer.length, 'song')} ${sDiffer.length > 1 ? 'are different versions' : 'is a different version'} from what is here now: ${quoteList(sDiffer)}.`);
    if (sAbsent.length) out.push(`${plural(sAbsent.length, 'song')} ${sAbsent.length > 1 ? 'are' : 'is'} not on this device: ${quoteList(sAbsent)}.`);
    if (sBad.length) out.push(`Songs that could not be used: ${sBad.join('; ')}.`);
    if (sIncomplete.length) out.push(`Song copies not marked as checked because linked material is incomplete: ${sIncomplete.join('; ')}.`);
    if (r.files.length) out.push(`${plural(fOk.length, 'attachment')} of ${r.files.length} ${fOk.length === 1 ? 'matches' : 'match'} the one stored here byte for byte.` + (fBad.length ? ` Not matching: ${fBad.join('; ')}.` : ''));
    if (r.setlists.length) out.push(`${plural(lMatch.length, 'setlist')} of ${r.setlists.length} ${lMatch.length === 1 ? 'matches' : 'match'} exactly.` + (lOther.length ? ` Others: ${lOther.join('; ')}.` : ''));
    if (r.privateOmitted) out.push('This copy was made for sharing, without private notes, so it is not counted as a full copy of the song.');
    if (r.excluded && r.excluded.unfinished && r.excluded.unfinished.length) out.push(`The file notes that ${plural(r.excluded.unfinished.length, 'unfinished recording')} ${r.excluded.unfinished.length === 1 ? 'was' : 'were'} not included when it was made.`);
    return out;
  }

  async function restoreFile(file) {
    if (!file) return;
    const r = await readCatcherFile(file);
    if (r.error) { notice(r.error, true); return; }
    const added = [], copies = [], same = [], repaired = [], failed = [];
    let lastId = null;
    const idMap = Object.create(null); // what each idea in the file became here, so songs keep their links
    for (const it of r.items) {
      if (!it.ok) { failed.push(`“${it.title}” (${it.why})`); continue; }
      let writtenId = null;
      try {
        const existing = await store.get('ideas', it.inc.id);
        if (existing) {
          // Never trust the idea's details alone: look at the recording actually stored here.
          const here = await storedAudio(existing.id, it.crc, it.audio.size, it.sha);
          // (An idea from before the SHA-256 fingerprint is the same recording when its own saved check value and size
          // match the file's: so a recording damaged here before the upgrade is still repaired, not copied.)
          const sameRecording = existing.audioSha256 ? existing.audioSha256===it.sha
            : here.state==='missing' || (existing.audioCrc != null && (existing.audioCrc >>> 0) === it.crc && (existing.audioSize == null || existing.audioSize === it.audio.size));
          if (here.state !== 'ok' && sameRecording) {
            // This idea's own recording is missing or damaged on this device: put it back from the file.
            try { await writeAudioChecked(existing.id, Object.assign({}, it.audio, { buf: await it.audio.load() }), it.crc); } catch (e) {
              failed.push(`“${it.title}” (its recording is ${here.state === 'missing' ? 'missing' : 'damaged'} on this device and could not be put back: ${errName(e)})`);
              continue;
            }
            // (Restore is only offered on the home screen, so no editor has this idea open.)
            const fields = { audioCrc: it.crc, audioSha256:it.sha, audioSize: it.audio.size, audioName: existing.audioName || it.audio.name, analysisError: '' };
            await updateIdeaFields(existing.id, fields); // notes and corrections are left exactly as they are
            repaired.push(it.title); lastId = existing.id;
            if (contentKey(Object.assign({}, existing, fields)) === it.key) {
              await updateIdeaFields(existing.id, { verifiedAt: Date.now(), verifiedKey: it.key });
              idMap[it.inc.id] = existing.id;
              continue; // details were already identical; only the recording needed repair
            }
            // details differ: fall through and also add the file's version as a separate copy
          } else if (here.state === 'ok' && contentKey(existing,it.crc,here.sha) === it.key) {
            await updateIdeaFields(existing.id, { audioSha256:here.sha, verifiedAt: Date.now(), verifiedKey: it.key });
            idMap[it.inc.id] = existing.id;
            same.push(it.title); lastId = existing.id; continue;
          }
        }
        if (existing) {
          // Restoring the same file again: a "restored copy" made from it last time is already here.
          let prior = null;
          for (const x of await store.all('ideas')) {
            if (x.title !== it.inc.title + ' (restored copy)' || contentKey(Object.assign({}, x, { title: it.inc.title })) !== it.key) continue;
            if ((await storedAudio(x.id, it.crc, it.audio.size,it.sha)).state === 'ok') { prior = x; break; }
          }
          if (prior) { idMap[it.inc.id] = prior.id; same.push(prior.title); lastId = prior.id; continue; }
        }
        const idea = Object.assign(newIdea({}), it.inc);
        idea.notes = it.inc.notes.map((n) => Object.assign({}, n, { id: typeof n.id === 'string' && n.id ? n.id : uid('n') }));
        idea.cleared = Array.isArray(it.inc.cleared) ? it.inc.cleared.map((c) => [c[0], c[1]]) : [];
        idea.audioCrc = it.crc; idea.audioSize = it.audio.size; // (a recording whose bytes differ from its original check value is refused when the file is read)
        idea.exportRequestedAt = 0; idea.exportRequestedKey = ''; idea.keySchema = KEY_SCHEMA;
        const isCopy = !!existing;
        if (isCopy) {
          idea.id = uid('idea'); idea.title = it.inc.title + ' (restored copy)';
          idea.verifiedAt = 0; idea.verifiedKey = '';
        } else { idea.verifiedAt = Date.now(); idea.verifiedKey = it.key; } // the file it came from was just read and checked
        idea.lastOpenedAt = Date.now();
        const buf = await it.audio.load();
        writtenId = idea.id;
        await txn(['ideas', 'audio'], (t) => {
          t.objectStore('audio').put({ buf, mime: it.audio.mime, name: it.audio.name }, idea.id);
          t.objectStore('ideas').put(idea);
        });
        // Count it only after reading it back and confirming the recording is intact.
        const back = await store.get('audio', idea.id), backIdea = await store.get('ideas', idea.id);
        if (!back || !backIdea || back.buf.byteLength !== it.audio.size || SC.sha256(new Uint8Array(back.buf)) !== it.sha) throw new Error('the saved recording did not match when read back');
        (isCopy ? copies : added).push(it.title); lastId = idea.id; idMap[it.inc.id] = idea.id;
      } catch (e) {
        if (writtenId) { try { await txn(['ideas', 'audio'], (t) => { t.objectStore('ideas').delete(writtenId); t.objectStore('audio').delete(writtenId); }); } catch (x) {} }
        failed.push(`“${it.title}” (it could not be saved on this device: ${errName(e)})`);
      }
    }
    const parts = [];
    if (added.length) parts.push(`${added.length} idea${added.length > 1 ? 's' : ''} restored with ${added.length > 1 ? 'their' : 'its'} original recording${added.length > 1 ? 's' : ''}, checked after saving`);
    if (repaired.length) parts.push(`${repaired.length} had ${repaired.length > 1 ? 'their' : 'its'} recording missing or damaged on this device, and it was put back from the file and checked after saving (notes and corrections untouched): ${quoteList(repaired)}`);
    if (copies.length) parts.push(`${copies.length} added as separate “restored copy” ideas because a different version was already here`);
    if (same.length) parts.push(`${same.length} already here and identical, recording included`);
    const lib = r.version >= 2 ? await restoreLibraryParts(r, idMap) : null;
    if (lib) {
      if (lib.sAdded.length) parts.push(`${plural(lib.sAdded.length, 'song')} restored as song records, checked after saving`);
      if (lib.sCopies.length) parts.push(`${plural(lib.sCopies.length, 'song')} added as separate “restored copy” songs because a different version was already here: ${quoteList(lib.sCopies)}`);
      if (lib.sSame.length) parts.push(`${plural(lib.sSame.length, 'song')} already here and identical`);
      if (lib.fAdded || lib.fRepaired) parts.push(`${plural(lib.fAdded + lib.fRepaired, 'attachment')} restored byte for byte${lib.fRepaired ? ` (${lib.fRepaired} replacing a damaged copy here)` : ''}`);
      if (lib.fSame) parts.push(`${plural(lib.fSame, 'attachment')} already here and identical`);
      if (lib.lAdded.length || lib.lCopies.length) parts.push(`${plural(lib.lAdded.length + lib.lCopies.length, 'setlist')} restored${lib.lCopies.length ? ` (${lib.lCopies.length} as a “restored copy” because a different version was here)` : ''}`);
      if (lib.lSame.length) parts.push(`${plural(lib.lSame.length, 'setlist')} already here and identical`);
      if (lib.incomplete.length) parts.push(`Incomplete song recovery: lyrics and details were kept for ${quoteList(lib.incomplete)}, but linked recordings or attachments are missing, damaged or could not be restored; these songs are not marked as having a complete checked copy`);
      failed.push(...lib.failed);
    }
    const anyNew = added.length || copies.length || repaired.length || (lib && (lib.sAdded.length || lib.sCopies.length || lib.fAdded || lib.fRepaired || lib.lAdded.length || lib.lCopies.length));
    const anySame = same.length || (lib && (lib.sSame.length || lib.fSame || lib.lSame.length));
    let msg = anyNew ? 'Restore finished: ' + parts.join('; ') + '.' : (anySame ? 'Nothing new to restore: ' + parts.join('; ') + '.' : 'Nothing was restored.');
    if (failed.length) msg += ` Not restored: ${failed.join('; ')}.`;
    if (r.excluded && r.excluded.unfinished && r.excluded.unfinished.length) msg += ` (When this backup was made, ${plural(r.excluded.unfinished.length, 'unfinished recording')} ${r.excluded.unfinished.length === 1 ? 'was' : 'were'} not included.)`;
    notice(msg, true);
    if (r.songs && r.songs.length && core.tabs.songs) { cur = null; await core.tabs.songs(); return; }
    if (r.items.length === 1 && lastId) await openIdea(lastId); else { show('home'); await renderHome(); }
  }
  /* Restores attachments, songs and setlists from a version 2 file, after its ideas. Links are
     kept: a song points to whatever its recordings and attachments became here. Nothing already
     here is overwritten: a different version is added as a separate "restored copy". Every write is
     read back before it counts. */
  // Read the committed value back. If it cannot be verified, undo only this write.
  async function putAndCheck(storeName, value, id, matches) {
    const previous = await store.get(storeName, id);
    await store.put(storeName, value);
    try {
      const back = await store.get(storeName, id);
      if (!matches(back, value)) throw new Error('the saved record did not match when read back');
      return back;
    } catch (error) {
      try {
        if (previous) await store.put(storeName, previous); else await store.del(storeName, id);
        const back = await store.get(storeName, id);
        if (previous ? !matches(back, previous) : !!back) throw new Error('rollback could not be verified');
      } catch (rollbackError) {
        throw new Error('the restore could not be verified and its rollback could not be confirmed; keep the backup and check this record before trying again');
      }
      throw new Error('the restore could not be verified; its write was undone');
    }
  }
  async function restoreLibraryParts(r, idMap) {
    const SL = window.SongLib;
    const res = { fAdded: 0, fSame: 0, fRepaired: 0, sAdded: [], sCopies: [], sSame: [], lAdded: [], lCopies: [], lSame: [], failed: [], incomplete: [] };
    const fileMap = Object.create(null), songMap = Object.create(null);
    for (const f of r.files) {
      if (!f.ok) { res.failed.push(`attachment “${f.title}” (${f.why})`); continue; }
      try {
        const here = await store.get('files', f.id), buf = await f.load();
        if (here && sameBytes(here.buf, buf)) { fileMap[f.id] = f.id; res.fSame++; continue; }
        // A conflicting identifier is not permission to replace an existing attachment.
        const prior=here && (await store.all('files')).find(x=>x.restoredFrom===f.id && sameBytes(x.buf,buf));
        if(prior){fileMap[f.id]=prior.id;res.fSame++;continue;}
        const id=here ? SL.newId('file') : f.id;
        const value = Object.assign({}, f.meta, { id, buf, crc: f.crc, size: buf.byteLength }, here ? {restoredFrom:f.id} : {});
        await putAndCheck('files', value, id, (a, b) => a && a.id === b.id && a.name === b.name && a.mime === b.mime && a.size === b.size && a.crc === b.crc && sameBytes(a.buf, b.buf));
        fileMap[f.id] = id; res.fAdded++;
      } catch (e) { res.failed.push(`attachment “${f.title}” (${e.message || errName(e)})`); }
    }
    const remap = (ids, m) => (ids || []).map((id) => m[id] || id);
    for (const s of r.songs) {
      if (!s.ok) { res.failed.push(`song “${s.title}” (${s.why})`); continue; }
      const song = JSON.parse(JSON.stringify(s.song)), orig = song.id;
      try {
        const problems = await linkedCopyProblems(s.song, r, idMap, fileMap, true);
        if (problems.length) res.incomplete.push(s.title);
        song.recordingIds = remap(song.recordingIds, idMap);
        song.attachmentIds = remap(song.attachmentIds, fileMap);
        song.performAttachmentIds = remap(song.performAttachmentIds, fileMap);
        const here = await store.get('songs', song.id);
        if (here && songKeyOf(here) === SL.songKey(song)) {
          if (problems.length) { here.verifiedAt = 0; here.verifiedKey = ''; }
          else if (!r.privateOmitted) { here.verifiedAt = Date.now(); here.verifiedKey = songKeyOf(here); }
          await putAndCheck('songs', here, here.id, (a, b) => a && SL.songKey(a) === SL.songKey(b) && a.verifiedKey === b.verifiedKey);
          songMap[orig] = here.id; res.sSame.push(s.title); continue;
        }
        const isCopy = !!here;
        if (isCopy) {
          // the same file restored again: its earlier "restored copy" is already here
          const prior = (await store.all('songs')).find((x) => x.title === song.title + ' (restored copy)' && songKeyOf(Object.assign({}, x, { id: song.id, title: song.title })) === SL.songKey(song));
          if (prior) { songMap[orig] = prior.id; res.sSame.push(prior.title); continue; }
          song.id = SL.newId('song'); song.title += ' (restored copy)';
        }
        song.exportRequestedAt = 0; song.exportRequestedKey = '';
        const k = SL.songKey(song);
        const complete = !isCopy && k === s.key && !problems.length && !r.privateOmitted;
        song.verifiedAt = complete ? Date.now() : 0; song.verifiedKey = complete ? k : '';
        await putAndCheck('songs', song, song.id, (a, b) => a && SL.songKey(a) === SL.songKey(b) && a.verifiedKey === b.verifiedKey);
        songMap[orig] = song.id; (isCopy ? res.sCopies : res.sAdded).push(s.title);
      } catch (e) { res.failed.push(`song “${s.title}” (${e.message || errName(e)})`); }
    }
    for (const l of r.setlists) {
      if (!l.ok) { res.failed.push(`setlist “${l.title}” (${l.why})`); continue; }
      const set = l.setlist;
      try {
        set.items.forEach((it) => { it.songId = songMap[it.songId] || it.songId; });
        if (set.snapshot && Array.isArray(set.snapshot.items)) set.snapshot.items.forEach((it) => { it.songId = songMap[it.songId] || it.songId; it.attachmentIds = remap(it.attachmentIds, fileMap); });
        const here = await store.get('setlists', set.id);
        if (here && SL.setlistKey(here) === SL.setlistKey(set)) { res.lSame.push(l.title); continue; }
        const isCopy = !!here;
        if (isCopy) {
          // the same file restored again: its earlier "restored copy" is already here
          const prior = (await store.all('setlists')).find((x) => x.name === set.name + ' (restored copy)' && SL.setlistKey(Object.assign({}, x, { id: set.id, name: set.name })) === SL.setlistKey(set));
          if (prior) { res.lSame.push(prior.name); continue; }
          set.id = SL.newId('set'); set.name += ' (restored copy)';
        }
        await putAndCheck('setlists', set, set.id, (a, b) => a && SL.setlistKey(a) === SL.setlistKey(b));
        (isCopy ? res.lCopies : res.lAdded).push(l.title);
      } catch (e) { res.failed.push(`setlist “${l.title}” (${e.message || errName(e)})`); }
    }
    // Settings (such as the chart layout) are only filled in where none is set here.
    for (const st of r.settings) { try { if (!(await store.get('settings', st.key))) await store.put('settings', st); } catch (e) {} }
    return res;
  }

  /* ================= views ================= */
  // Screens: home, rec, edit (Capture); songs; write; perform and stage (Perform); tuner.
  const TAB_OF = { home: 'capture', rec: 'capture', edit: 'capture', songs: 'songs', write: 'write', perform: 'perform', stage: 'perform', tuner: 'tuner' };
  function show(v) {
    for (const el of document.querySelectorAll('main.view')) el.hidden = el.id !== v;
    document.body.classList.toggle('on-stage', v === 'stage');
    for (const b of document.querySelectorAll('#nav [data-tab]')) b.setAttribute('aria-current', b.dataset.tab === TAB_OF[v] ? 'page' : 'false');
    core.view = v;
    window.scrollTo(0, 0);
    for (const f of core.onShow) { try { f(v); } catch (e) { console.error(e); } }
  }
  /* Moving between Capture, Songs, Write, Perform and the Tuner. Never during a recording; the
     note editor is saved first. */
  async function navigate(tab, arg) {
    if (recBusy()) { notice(Rec.stopping ? 'One moment: the recording is being saved.' : 'Stop the recording first (the Stop and save button).'); return false; }
    if (core.view === 'edit') { stopPlayback(); await saveNow(); cur = null; }
    if (core.beforeLeave) { const ok = await core.beforeLeave(tab); if (ok === false) return false; }
    if (tab === 'capture') { cur = null; await renderHome(); show('home'); return true; }
    if (core.tabs[tab]) { await core.tabs[tab](arg); return true; }
    return false;
  }
  // The shape of a melody, as a small picture: each note a bar at its time and pitch
  function melodySketch(notes, dur) {
    const w = 84, h = 30;
    if (!notes || !notes.length) return `<svg class="sketch empty" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><line x1="4" y1="${h / 2}" x2="${w - 4}" y2="${h / 2}"/></svg>`;
    const lo = Math.min.apply(null, notes.map((n) => n.midi)), hi = Math.max.apply(null, notes.map((n) => n.midi));
    const t0 = notes[0].start, span = Math.max(0.5, (dur || notes[notes.length - 1].end) - t0), n = notes.length > 400 ? notes.filter((_, k) => k % Math.ceil(notes.length / 400) === 0) : notes;
    let s = '';
    for (const x of n) s += `<rect x="${(2 + (x.start - t0) / span * (w - 4)).toFixed(1)}" y="${(h - 5 - (x.midi - lo) / Math.max(1, hi - lo) * (h - 10)).toFixed(1)}" width="${Math.max(1.5, (x.end - x.start) / span * (w - 4)).toFixed(1)}" height="3" rx="1.5"/>`;
    return `<svg class="sketch" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">${s}</svg>`;
  }
  function filterIdeas() {
    const q = $('#ideaSearch').value.trim().toLowerCase();
    let shown = 0;
    for (const li of document.querySelectorAll('#ideaList li')) { const hit = !q || li.textContent.toLowerCase().includes(q); li.hidden = !hit; if (hit) shown++; }
    $('#ideaNone').hidden = !q || shown > 0;
  }
  async function renderHome() {
    const ideas = (await store.all('ideas')).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
    let withAudio = null;
    try { withAudio = new Set(await req(db.transaction('audio').objectStore('audio').getAllKeys())); } catch (e) {}
    renderRescues();
    renderIosNote();
    const list = $('#ideaList'); list.innerHTML = '';
    let unchecked = 0;
    $('#emptyList').hidden = ideas.length > 0;
    $('#ideaCount').textContent = ideas.length ? ideas.length + (ideas.length > 1 ? ' ideas' : ' idea') : '';
    for (const i of ideas) {
      const li = document.createElement('li');
      const b = document.createElement('button'); b.className = 'open';
      b.insertAdjacentHTML('beforeend', melodySketch(i.notes, i.duration)); // a small picture of the melody's shape
      const t = document.createElement('span'); t.className = 't'; t.textContent = i.title;
      const m = document.createElement('span'); m.className = 'm';
      m.textContent = `${fmtDate(i.createdAt)} · ${fmtClock(i.duration)} · ${i.notes.length} note${i.notes.length === 1 ? '' : 's'}`;
      const bd = document.createElement('span');
      const st = exportStatus(i, withAudio ? withAudio.has(i.id) : undefined);
      if (!st.ok) unchecked++;
      bd.className = 'badge' + (st.ok ? ' ok' : ''); bd.textContent = st.short;
      m.appendChild(bd);
      b.append(t, m); b.onclick = () => openIdea(i.id);
      li.appendChild(b); list.appendChild(li);
    }
    // the welcome guide: on a first visit with nothing captured yet, until "Got it" (or when asked for again)
    let seen = null; try { seen = await store.get('settings', 'welcomeSeen'); } catch (e) {}
    $('#welcome').hidden = !(core.showWelcome || (!ideas.length && !seen));
    $('#ideasCard').hidden = !$('#welcome').hidden && !ideas.length; // the guide says it already
    $('#ideaSearch').hidden = ideas.length <= 6; // a search box once the list is long
    if ($('#ideaSearch').hidden) $('#ideaSearch').value = '';
    filterIdeas();
    const r = $('#resume');
    if (ideas.length) {
      r.hidden = false; r.innerHTML = '';
      const s = document.createElement('span'); s.textContent = 'Pick up where you left off: ' + ideas[0].title;
      const b = document.createElement('button'); b.className = 'primary'; b.textContent = 'Resume'; b.onclick = () => openIdea(ideas[0].id);
      r.append(s, b);
    } else r.hidden = true;
    $('#storageNote').textContent = await storageText();
    const ub = $('#unbacked');
    ub.hidden = !unchecked;
    ub.textContent = !unchecked ? '' : unchecked === ideas.length
      ? (ideas.length === 1 ? 'Your idea has no checked copy outside this browser yet.' : `None of your ${ideas.length} ideas has a checked copy outside this browser yet.`)
      : `${unchecked} of your ${ideas.length} ideas ${unchecked === 1 ? 'has' : 'have'} no checked copy outside this browser.`;
    await checkRecovery();
  }
  /* iPhone and iPad: Browser storage may be removed; keep checked backups,
     while a Home Screen app keeps its own data (and its own separate library). */
  const isIOS = (() => { try { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); } catch (e) { return false; } })();
  const standalone = (() => { try { return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; } catch (e) { return false; } })();
  function renderIosNote() {
    const box = $('#iosNote');
    box.hidden = !(isIOS && !standalone);
    if (box.hidden) return;
    box.innerHTML = '';
    const h = document.createElement('strong'); h.textContent = 'On iPhone, add Song Catcher to your Home Screen before you record.';
    const p = document.createElement('span');
    p.textContent = 'Tap the Share button, choose \u201cAdd to Home Screen,\u201d then open Song Catcher from the new icon. Browser storage may be removed, so keep a backup and use Check a saved file to verify it. The Home Screen app keeps its own, separate set of recordings: to move anything recorded here, download a backup here and restore it there.';
    box.append(h, p);
  }

  function exportStatus(i, hasAudio) {
    if (hasAudio === false) return { ok: false, short: 'Recording missing', long: 'The original recording for this idea is missing from this device, so no complete copy can be made from here. Restore it from a Song Catcher copy or backup.' };
    if (i.verifiedKey && contentKeyMatches(i, i.verifiedKey)) return { ok: true, short: 'Copy checked', long: `On ${fmtDate(i.verifiedAt)} Song Catcher read back a saved file and confirmed it holds this exact recording and these notes. Song Catcher cannot see where that file is kept now, so keep it somewhere safe.` };
    if (i.exportRequestedKey && contentKeyMatches(i, i.exportRequestedKey)) return { ok: false, short: 'Download requested', long: `A download of this version was requested on ${fmtDate(i.exportRequestedAt)}, but Song Catcher cannot tell whether the file was saved. To confirm it, use \u201cCheck a saved file\u201d on the home screen and choose the downloaded file.` };
    if (i.marksResetAt && !((i.verifiedAt || 0) > i.marksResetAt) && !((i.exportRequestedAt || 0) > i.marksResetAt)) return { ok: false, short: 'Check your copy again', long: 'Song Catcher now checks copies with a stronger fingerprint (since version 0.9.3), so your earlier copy has not been checked that way yet. Nothing here has changed. Use “Check a saved file” on your latest backup or copy, or make a new one.' };
    if (i.verifiedAt || i.exportRequestedAt) return { ok: false, short: 'Changed since your copy', long: 'This idea has changed since your last copy. Download a new copy to keep the latest version outside this browser.' };
    return { ok: false, short: 'On this device only', long: 'Saved on this device only. No copy has been downloaded yet.' };
  }

  /* ================= editor state ================= */
  let cur = null; // { idea, sel, region, undo, redo, addMode, audioURL, audioEl }
  let saveTimer = null, saving = false;

  async function openIdea(id, freshAnalysis) {
    stopPlayback();
    if (cur && cur.audioURL) URL.revokeObjectURL(cur.audioURL);
    const idea = await store.get('ideas', id);
    if (!idea) { notice('That idea could not be found.'); renderHome(); show('home'); return; }
    Object.assign(idea, Object.assign(newIdea({}), idea));
    SC.ensureSpans(idea.notes); // before any editing (migration normally did this already)
    idea.lastOpenedAt = Date.now();
    await store.put('ideas', idea);
    const au = await store.get('audio', id);
    cur = { idea, sel: null, region: null, undo: [], redo: [], addMode: false, audioURL: null, audioEl: null };
    if (au) {
      cur.audioURL = URL.createObjectURL(new Blob([au.buf], { type: au.mime || 'audio/wav' }));
      const el = new Audio(); el.preload = 'auto'; el.src = cur.audioURL;
      el.preservesPitch = true; el.mozPreservesPitch = true; el.webkitPreservesPitch = true;
      cur.audioEl = el;
    }
    $('#title').value = idea.title;
    $('#sens').value = idea.sensitivity;
    $('#ornaments').checked = idea.ornaments === true;
    $('#vocalFocus').checked = idea.vocalFocus === true; renderFsTrack(); $('#fsInfo').textContent = '';
    $('#zoom').value = idea.view.zoom;
    $('#spacing').value = idea.spacing;
    $('#gFinger').value = SC.FINGERINGS.includes(idea.fingering) ? idea.fingering : 'easy';
    $('#createdAt').textContent = fmtDate(idea.createdAt);
    $('#progress').hidden = true;
    show('edit');
    renderSaveState();
    renderAll();
    $('#rollScroll').scrollLeft = idea.view.scroll || 0;
    for (const f of core.onOpenIdea) { try { await f(idea); } catch (e) { console.error(e); } } // e.g. which song this recording belongs to
    if (freshAnalysis) await analyze('first');
    // Never replace existing notes automatically: if an idea has notes but no completed analysis
    // (for example its recording was missing and has since been put back), detect while keeping them.
    else if (!idea.analyzedAt && !idea.analysisError) await analyze(idea.notes.length ? 'keep' : 'first');
  }

  async function decodeAudio(id) {
    const au = await store.get('audio', id);
    if (!au) throw new Error('missing');
    if(au.buf.byteLength>window.SongLib.LIMITS.binaryBytes) throw new Error('audio-limit');
    const c = ctx();
    const ab = await new Promise((res, rej) => {
      const p = c.decodeAudioData(au.buf.slice(0), res, rej);
      if (p && p.then) p.then(res, rej);
    });
    if(ab.duration>1800 || ab.numberOfChannels>2 || ab.sampleRate>96000 || ab.length*ab.numberOfChannels>60000000) throw new Error('audio-limit');
    const ch = []; for (let i = 0; i < ab.numberOfChannels; i++) ch.push(ab.getChannelData(i));
    return { mono: SC.mixToMono(ch), ch, sr: ab.sampleRate, duration: ab.duration };
  }

  /* Full song (prototype): an isolated vocal, its instrumental and a chord track, all worked out from the stored
     recording, which is only read. The chord track is editable here and kept by copying it (like the suggestions). */
  let fsTrack = { id: null, segs: [] }, fsBusy = false;
  // a long song takes a while: progress in the card, and leaving the idea stops the work (it is only ever worked out again)
  async function fsSplit(what, part) {
    const id = cur.idea.id, stale = () => !cur || cur.idea.id !== id, a = await decodeAudio(id);
    if (a.ch.length < 2) return { mono: true, mix: a.mono, sr: a.sr, stale };
    const s = await SC.splitCentre(a.ch[0], a.ch[1], a.sr, { part, shouldCancel: stale, onProgress: (p) => { if (!stale()) $('#fsInfo').textContent = `${what}: ${Math.round(p * 100)} %`; } });
    return Object.assign(s, { sr: a.sr, stale });
  }
  // the notes and the full-song work each decode and transform the whole song: never both at once
  const fsWaitForNotes = () => { if ($('#progress').hidden) return false; notice('Wait until the notes are found, then try again.'); return true; };
  // one job at a time: the three buttons are off while one runs, so a tap never seems to do nothing
  function fsWorking(on) { fsBusy = on; for (const b of ['#fsVocal', '#fsInst', '#fsChords']) $(b).disabled = on; }
  async function fsDownload(part) {
    if (fsBusy || fsWaitForNotes()) return; fsWorking(true);
    let s; try { s = await fsSplit(part === 'vocal' ? 'Making the isolated vocal' : 'Making the instrumental', part); }
    catch (e) { $('#fsInfo').textContent = ''; if (!/cancelled/.test(e && e.message)) notice('This recording could not be read on this device (' + (e && e.message === 'audio-limit' ? 'it is too long to decode here' : errName(e)) + '). It is unchanged.', true); return; }
    finally { fsWorking(false); }
    if (s.stale()) return; // another idea is open now: nothing from this one belongs on its screen
    $('#fsInfo').textContent = '';
    if (s.mono) { notice('This recording is mono (one channel), so it cannot be split into a vocal and an instrumental. It is unchanged.', true); return; }
    // deliver: phones also get "Share or Save to Files", a tap of their own (iPhone may drop a download started this late)
    deliver(new Blob([SC.encodeWav(SC.floatToInt16(s[part]), s.sr)], { type: 'audio/wav' }), `${cur.idea.title || 'Song'} - ${part === 'vocal' ? 'isolated vocal' : 'instrumental'} (prototype).wav`);
  }
  const fsStopStale = () => { if (play.on && play.chords && play.chords.fromTrack) stopPlayback(); };
  function renderFsTrack() {
    if (fsTrack.id !== cur.idea.id) fsTrack = { id: cur.idea.id, segs: [] };
    const box = $('#fsTrack'), segs = fsTrack.segs; box.innerHTML = ''; $('#fsCopy').disabled = $('#fsToSong').disabled = !segs.length; $('#fsPlay').disabled = !segs.length || !cur.audioEl; $('#fsPlayChords').disabled = !segs.length;
    // every edit marks the track as yours and stops the chord track if it is playing (it would no longer match; the
    // recording or a preview playing alone goes on); a rebuilt row gets the keyboard focus back
    const edited = (focus, what) => { fsTrack.edited = true; fsStopStale(); renderFsTrack(); if (focus != null) { const r = $('#fsTrack').children[focus], c = r && r.querySelector(what || 'select'); if (c && !c.disabled) c.focus(); } };
    segs.forEach((sg, i) => {
      const row = document.createElement('div'); row.className = 'fs-row'; row.setAttribute('role', 'listitem');
      const sel = document.createElement('select'); sel.setAttribute('aria-label', `Chord ${i + 1}`);
      for (const k of [...CHORD_KEYS, 'N']) sel.appendChild(Object.assign(document.createElement('option'), { value: k, textContent: k === 'N' ? 'No chord' : k }));
      sel.value = CHORD_KEYS.includes(sg.chord) ? sg.chord : 'N';
      sel.onchange = () => { sg.chord = sel.value; fsTrack.edited = true; fsStopStale(); };
      const st = Object.assign(document.createElement('input'), { type: 'number', step: '0.1', min: '0', value: sg.start.toFixed(1), disabled: i === 0 });
      st.setAttribute('aria-label', `Chord ${i + 1} starts at (seconds)`);
      st.onchange = () => { // moving a boundary moves the end of the chord before it; it cannot pass either neighbour
        if (st.value.trim() === '' || !Number.isFinite(+st.value)) { st.value = sg.start.toFixed(1); return; } // not a time: put it back
        const p = segs[i - 1], v = Math.min(sg.end - 0.1, Math.max(p.start + 0.1, +st.value));
        sg.start = p.end = Math.round(v * 10) / 10; edited(i, 'input');
      };
      const split = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Split', disabled: sg.end - sg.start < 0.2, title: 'Make this chord two, each half as long, to add a chord change' });
      split.setAttribute('aria-label', `Split chord ${i + 1} in two`);
      split.onclick = () => {
        const mid = Math.min(sg.end - 0.1, Math.max(sg.start + 0.1, Math.round((sg.start + sg.end) * 5) / 10));
        segs.splice(i + 1, 0, { start: mid, end: sg.end, chord: sg.chord }); sg.end = mid; edited(i + 1);
      };
      const del = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Remove', disabled: segs.length < 2, title: 'Remove this chord change; the chord before it (or after it, for the first) takes its time' });
      del.setAttribute('aria-label', `Remove chord ${i + 1}`);
      del.onclick = () => { if (i) segs[i - 1].end = sg.end; else segs[1].start = 0; segs.splice(i, 1); edited(Math.max(0, i - 1)); };
      const end = Object.assign(document.createElement('span'), { className: 'fs-end', textContent: ` s to ${sg.end.toFixed(1)} s` });
      row.append(sel, ' from ', st, end, split, del);
      box.appendChild(row);
    });
    renderSuite();
  }
  const fsText = () => `Chord track of “${cur.idea.title}” (heard in the ${fsTrack.from}; Song Catcher prototype, check it by ear):\n` + fsTrack.segs.map((s) => `${fmtTime(s.start)}–${fmtTime(s.end)}  ${s.chord === 'N' ? '(no chord)' : s.chord}`).join('\n');

  /* mode: 'first' (new idea), 'keep' (detect again, protecting corrections), 'fresh' (start over) */
  let analysisSerial = 0;
  async function analyze(mode) {
    const editor = cur; if (!editor) return;
    // Detect again and Start over replace the notes: a preview still playing the old notes and chords would no
    // longer match the screen, so it stops first, as the Stop button would (found when integrating SONG WRITERv1/v3)
    if ((mode === 'keep' || mode === 'fresh') && fsBusy) { notice('Wait until the full-song work in progress has finished, then detect again.'); return; }
    if ((mode === 'keep' || mode === 'fresh') && play.on) stopPlayback();
    const idea = editor.idea, job = ++analysisSerial;
    const current = () => cur === editor && job === analysisSerial;
    const pr = $('#progress'); pr.hidden = false; $('#pfill').style.width = '0%';
    try {
      const a = await decodeAudio(idea.id);
      if (!current()) return;
      if (idea.vocalFocus === true && a.ch.length < 2) notice('This recording is mono (one channel), so the notes were found in the whole mix: it cannot be split.');
      const src = idea.vocalFocus === true && a.ch.length === 2 ? await SC.centreFocus(a.ch[0], a.ch[1], { sr: a.sr, shouldCancel: () => !current(), onProgress: (p) => { if (current()) $('#pfill').style.width = Math.round(p * 100) + '%'; } }) : a.mono; // (Full song, prototype; the bar then starts again for the notes)
      if (!current()) return;
      const r = await SC.analyze(src, a.sr, { sensitivity: +idea.sensitivity, ornaments: idea.ornaments === true, shouldCancel:()=>!current() }, (p) => { if (current()) $('#pfill').style.width = Math.round(p * 100) + '%'; });
      if (!current()) return; // navigation or a newer detection owns the screen now
      if (mode === 'keep' || mode === 'fresh') pushUndo();
      if (mode === 'keep') idea.notes = SC.mergeKeepingEdits(r.notes, idea.notes, idea.cleared);
      else { idea.notes = r.notes; idea.cleared = []; }
      idea.line = r.line; idea.tuningCents = r.tuningCents; idea.driftCents = r.driftCents || 0; idea.duration = r.duration;
      idea.analyzedAt = Date.now(); idea.analysisError = '';
      cur.sel = null;
    } catch (e) {
      if (!current()) return;
      idea.analysisError = e && e.message === 'missing' ? 'missing' : e && /limit|supported analysis/.test(e.message) ? 'limit' : 'decode';
      if(idea.analysisError==='limit') notice('This recording is too long for note analysis on this device: about 20 minutes of a mono recording (10 of a stereo file) is the most it can analyse. The recording and any notes are kept. “Keep part as a new idea” can make a shorter stretch of it to analyse.',true);
      if (!idea.notes.length) idea.analyzedAt = 0; // notes already found are kept and still count as analysed
    }
    pr.hidden = true;
    changed();
    renderAll();
  }

  function snap(wholeSong = false) {
    const state = { n: cur.idea.notes, c: cur.idea.cleared || [] };
    if (wholeSong) {
      ensureChordOpts();
      const suite = cur.idea.suite || {};
      state.transpose = { suiteKey: suite.key, suiteChords: suite.chords,
        key: chordOpts.key, picks: chordOpts.picks };
    }
    return JSON.stringify(state);
  }
  // A preview that plays the notes, or chords worked out from them, goes out of date the moment the notes change: it
  // stops, as the Stop button would. Your own recording playing alone is not out of date and keeps playing, so you can
  // listen while you correct. (Every change to the notes passes through pushUndo, and Undo/Redo through applySnap.)
  function stopStalePreview() { if (play.on && (play.mode !== 'orig' || play.chords)) stopPlayback(); }
  function applySnap(t) {
    stopStalePreview();
    const o = JSON.parse(t);
    cur.idea.notes = o.n; cur.idea.cleared = o.c;
    if (o.transpose) {
      const suite = { ...cur.idea.suite };
      if ('suiteKey' in o.transpose) suite.key = o.transpose.suiteKey;
      else delete suite.key;
      if ('suiteChords' in o.transpose) suite.chords = o.transpose.suiteChords;
      else delete suite.chords;
      if (Object.keys(suite).length) cur.idea.suite = suite;
      else delete cur.idea.suite;
      ensureChordOpts();
      chordOpts.key = o.transpose.key;
      chordOpts.picks = o.transpose.picks;
    }
  }
  function pushUndo(wholeSong = false) {
    stopStalePreview();
    cur.undo.push(snap(wholeSong));
    if (cur.undo.length > 150) cur.undo.shift();
    cur.redo = [];
  }
  function changed() {
    cur.idea.updatedAt = Date.now();
    renderSaveState('saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 350);
  }
  async function saveNow() {
    clearTimeout(saveTimer);
    if (!cur) return;
    saving = true;
    try {
      cur.idea.view.scroll = $('#rollScroll').scrollLeft;
      await store.put('ideas', cur.idea);
      renderSaveState('saved');
    } catch (e) {
      renderSaveState('error');
      notice('Song Catcher could not save the latest change on this device (' + (e && e.name) + '). Export a copy to be safe.', true);
    }
    saving = false;
  }
  function renderSaveState(state) {
    if (!cur) return;
    const s = $('#saveState');
    if (state === 'saving') s.textContent = 'Saving…';
    else if (state === 'error') s.textContent = 'Not saved';
    else s.textContent = '✓ Saved on this device';
    const st = exportStatus(cur.idea, !!cur.audioEl);
    const e = $('#exportState');
    e.textContent = st.long; e.className = 'export-state' + (st.ok ? '' : ' warn');
  }

  /* ================= derived guitar data ================= */
  // The guitar this idea's tab is for: a tuning from the song library's list and a capo (since v0.7.0)
  function guitar(idea) {
    const gi = (idea || cur.idea).guitar || {}, id = isTuning(gi.tuning) ? gi.tuning : 'standard', t = window.SongLib.TUNINGS[id];
    return Object.assign(SC.guitarSetup(t.strings, gi.capo), { id, label: id === 'standard' ? 'Standard tuning (E A D G B E)' : t.label, flats: id === 'halfDown' });
  }
  const isPlain = (g) => g.id === 'standard' && !g.capo;
  function validBeat(b) { return !!b && typeof b === 'object' && Number.isInteger(b.bpm) && b.bpm >= 30 && b.bpm <= 260 && [2, 3, 4, 6].includes(b.beats); }
  function isTuning(x) { return typeof x === 'string' && Object.prototype.hasOwnProperty.call(window.SongLib.TUNINGS, x); }
  function octaveShift() {
    const ms = cur.idea.notes.map((n) => n.midi), g = guitar();
    const auto = SC.chooseOctaveShift(ms, g.tuning, g.maxFret, g.comfort);
    return cur.idea.octaveMode === 'auto' ? auto : +cur.idea.octaveMode;
  }
  function tabData() {
    const k = octaveShift(), g = guitar();
    const notes = cur.idea.notes;
    return { k, g, frets: SC.fingerTab(notes.map((n) => n.midi + 12 * k), g.tuning, g.maxFret, g.comfort, cur.idea.fingering) };
  }
  const octLabel = (v) => v === 0 ? 'as sung' : `${Math.abs(v)} octave${Math.abs(v) > 1 ? 's' : ''} ${v > 0 ? 'higher' : 'lower'}`;
  // "low E", "A", ... "high E" in standard tuning; the names follow the tuning
  const stringName = (g, s) => { const n = SC.stringLabels(g.open, g.flats)[s].replace(/^./, (c) => c.toUpperCase()); return s === 0 ? 'low ' + n : s === g.open.length - 1 ? 'high ' + n : n; };
  const octChoice = (v) => '“' + octLabel(v).replace(/^./, (c) => c.toUpperCase()) + '”';
  const noteNames = (ms, idx) => { const u = [...new Set(idx.map((i) => SC.midiName(ms[i])))]; return u.slice(0, 5).join(', ') + (u.length > 5 ? ', …' : ''); };
  const spanWords = (st) => (st >= 12 ? plural(Math.floor(st / 12), 'octave') : '') + (st >= 12 && st % 12 ? ' and ' : '') + (st % 12 ? plural(st % 12, 'semitone') : '');
  /* Why no one "Guitar plays" setting places every note: the melody's lowest and highest notes and
     which of them rules out which settings (SC.rangeConflict). Every note is kept either way. */
  function conflictWords(ms) {
    const g = guitar(), c = SC.rangeConflict(ms, g.tuning, g.maxFret), nm = SC.midiName;
    let s = `No single Guitar plays setting fits this whole melody: it runs from ${nm(c.min)} to ${nm(c.max)}, the guitar reaches ${nm(c.lo)} to ${nm(c.hi)} (${SC.lowEnd(g, g.flats)} to ${SC.highEnd(g, g.flats)}), and one setting applies to every note. `;
    if (c.highAllows < -2) s += `Even at ${octChoice(-2)}, ${nm(c.max)} would be ${nm(c.max - 24)}, above ${nm(c.hi)}.`;
    else if (c.lowNeeds > 2) s += `Even at ${octChoice(2)}, ${nm(c.min)} would be ${nm(c.min + 24)}, below ${nm(c.lo)}.`;
    else if (c.tooWide) s += `The melody spans ${spanWords(c.max - c.min)}, more than the ${spanWords(c.hi - c.lo)} the guitar has.`;
    else s += `At ${octChoice(c.highAllows)}, the highest setting that places ${nm(c.max)}, ${nm(c.min)} would be ${nm(c.min + 12 * c.highAllows)}, below ${nm(c.lo)}; at ${octChoice(c.lowNeeds)}, the lowest setting that places ${nm(c.min)}, ${nm(c.max)} would be ${nm(c.max + 12 * c.lowNeeds)}, above ${nm(c.hi)}.`;
    return s;
  }

  /* ================= rendering ================= */
  const ROW = touchDevice ? 22 : 15; // taller note rows on touch screens, so fingers can hit them
  const HIT = touchDevice ? 8 : 2;    // extra room around a note that still counts as touching it
  let range = { lo: 48, hi: 72 };
  function pitchRange() {
    let lo = Infinity, hi = -Infinity; // a plain loop: a long recording has too many readings for Math.min(...)
    const see = (m) => { if (m < lo) lo = m; if (m > hi) hi = m; };
    cur.idea.notes.forEach((n) => see(n.midi));
    const off = cur.idea.tuningCents / 100;
    if (cur.idea.line && $('#showLine').checked) for (const v of cur.idea.line.m) if (v != null) see(Math.round(v - off));
    if (lo > hi) return { lo: 48, hi: 72 };
    lo -= 3; hi += 3;
    if (hi - lo < 16) { const mid = (lo + hi) / 2; lo = Math.floor(mid - 8); hi = Math.ceil(mid + 8); }
    return { lo: Math.max(0, lo), hi: Math.min(127, hi) };
  }
  const yOf = (m) => (range.hi - m) * ROW + ROW / 2;
  const zoom = () => +cur.idea.view.zoom;
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  function renderAll() {
    renderMsg();
    range = pitchRange();
    drawRoll(); drawRuler(); renderNoteBar(); renderChords(); renderTab(); renderMelody(); renderSheet(); renderAnaInfo(); updateTimeRead(); renderSuite();
  }
  /* The melody as note names, large and in order — the fundamental view of what was sung. This is a
     view only: it never changes the notes, the recording or the original detection. Tapping a chip
     selects the note (and plays it), exactly like tapping the note on the grid. */
  const noteReviewLabel = (n) => n.edited ? 'checked by you' : n.transposed ? 'transposed draft' : 'detected';
  function melodyChipClass(n) {
    return 'mchip ' + (n.edited ? 'chk' : 'det') + (cur.sel === n.id ? ' sel' : '') + (play.on && play.noteId === n.id ? ' playing' : '');
  }
  function renderMelody() {
    const strip = $('#melodyStrip');
    if (!strip || !cur) return;
    const ns = cur.idea.notes;
    if (!ns.length) {
      if (strip.dataset.empty !== '1') { strip.innerHTML = '<p class="muted small">No notes yet — detect again, or add notes on the grid below.</p>'; strip.dataset.empty = '1'; }
      return;
    }
    delete strip.dataset.empty;
    if (strip.childElementCount !== ns.length) {
      strip.innerHTML = '';
      ns.forEach((n, i) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.i = String(i); strip.appendChild(b); });
    }
    ns.forEach((n, i) => {
      const b = strip.children[i];
      b.className = melodyChipClass(n);
      b.textContent = SC.midiName(n.midi);
      const t = `${SC.midiName(n.midi)} · ${fmtTime(n.start)}–${fmtTime(n.end)} · ${noteReviewLabel(n)}`;
      b.title = t;
      b.setAttribute('aria-label', t + ' — tap to select and hear');
    });
    // keep the playing/selected chip in view — by moving the strip's own scroll only, never the
    // page (a page scroll here would move the note grid under the user's finger mid-gesture)
    const focus = strip.querySelector('.playing') || strip.querySelector('.sel');
    if (focus) {
      const r = focus.getBoundingClientRect(), sr = strip.getBoundingClientRect();
      strip.scrollLeft += r.left - sr.left - (strip.clientWidth - r.width) / 2;
    }
  }

  /* ================= sheet music (staff) and piano keyboard ================= */
  /* Both are views of cur.idea.notes like everything else: any correction shows in all of them at
     once, and the playing/selected note is highlighted in each. The staff uses a treble clef; notes
     outside the staff get ledger lines. Horizontal positions use the same zoom as the note grid, so
     the staff scrolls with the grid and the timing shown is the exact sung timing — never snapped to
     a rhythm grid (the card says so). */
  const LSTEP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6]; // semitone -> diatonic letter step (C..B) in the octave
  const dOf = (m) => 7 * Math.floor(m / 12) + LSTEP[m % 12];
  const STAFF_LO = dOf(64), STAFF_HI = dOf(77); // treble staff: bottom line E4 to top line F5
  const NATURAL = [0, 2, 4, 5, 7, 9, 11];
  let sheetSig = '', keysSig = '';
  function renderSheet() {
    const svg = $('#sheet'), keys = $('#keys');
    if (!svg || !keys || !cur) return;
    const ns = cur.idea.notes, z = zoom(), { full } = rollView();
    const L = touchDevice ? 18 : 16, pad = 18;
    // The picture always holds the five staff lines (E4 to F5), and grows above or below for the melody's notes
    // with room for ledger lines, stems and names: a low or a high melody never pushes the staff out of view.
    const dTop = Math.max(dOf(range.hi), STAFF_HI) + 3, dBot = Math.min(dOf(range.lo), STAFF_LO) - 3;
    const yD = (d) => pad + (dTop - d) * (L / 2);
    const y = (m) => yD(dOf(m));
    const h = pad + (dTop - dBot) * (L / 2) + 10;
    const ink = css('--ink'), muted = css('--muted'), accent = css('--accent'), line = css('--line'), rec = css('--rec'), card = css('--card');
    const bars = $('#showBars').checked && ns.length >= 4 ? chordResult() : null;
    const sig = [ns.length, range.lo, range.hi, z, full, cur.idea.duration, ns.map((n) => n.start + ':' + n.end + ':' + n.midi).join(','), bars ? bars.segments.map((s) => s.start.toFixed(2) + ':' + s.chord).join(',') : ''].join('|');
    if (sheetSig !== sig) { // rebuild only when the notes, range, zoom or bars changed; playback only moves highlights
      sheetSig = sig;
      const w = Math.max(320, full), left = 30;
      svg.setAttribute('width', w); svg.setAttribute('height', h);
      $('#sheetSpace').style.width = w + 'px';
      let s = `<rect x="0" y="0" width="${w}" height="${h}" fill="${card}" rx="8"/>`;
      s += `<text x="3" y="${yD(dOf(67)) + L * 1.1}" font-size="${Math.round(L * 2.4)}" fill="${ink}" font-family="serif" aria-hidden="true">𝄞</text>`;
      for (let d = STAFF_LO; d <= STAFF_HI; d += 2) s += `<line x1="${left - 6}" y1="${yD(d)}" x2="${w - 4}" y2="${yD(d)}" stroke="${ink}" stroke-width="1.1"/>`;
      if (bars && bars.bpm && bars.segments.length) {
        bars.segments.forEach((sg, i) => {
          const x = left + sg.start * z;
          s += `<line x1="${x}" y1="${yD(STAFF_HI) - 2}" x2="${x}" y2="${h - 6}" stroke="${line}" stroke-width="${i % (chordOpts.per === 'half' ? 2 : 1) === 0 ? 2 : 1}"/>`;
          s += `<text x="${x + 3}" y="${yD(STAFF_HI) + 4}" font-size="9" fill="${muted}">${i + 1}</text>`;
        });
      }
      let lastLblX = -Infinity, lblBelow = false;
      // The sign each staff position carries now: an accidental is drawn only when it changes (first sharp, or a
      // natural after a sharp), and every position starts fresh at each bar line when bars are shown.
      const accNow = new Map(); let accBar = -1;
      const barOf = (t) => { if (!bars || !bars.segments.length) return 0; let k = 0; bars.segments.forEach((sg, j) => { if (sg.start <= t + 1e-6) k = j; }); return k; };
      ns.forEach((n, i) => {
        const x = left + n.start * z, yy = y(n.midi), d = dOf(n.midi);
        let led = '';
        if (d < STAFF_LO) for (let p = STAFF_LO - 2; p >= d; p -= 2) led += `<line x1="${x - L * 0.8}" y1="${yD(p)}" x2="${x + L * 0.8}" y2="${yD(p)}" stroke="${ink}" stroke-width="1.3"/>`;
        if (d > STAFF_HI) for (let p = STAFF_HI + 2; p <= d; p += 2) led += `<line x1="${x - L * 0.8}" y1="${yD(p)}" x2="${x + L * 0.8}" y2="${yD(p)}" stroke="${ink}" stroke-width="1.3"/>`;
        const up = d < 41; // below the middle line: stem up
        const sx = up ? x + L * 0.42 : x - L * 0.42, sy = up ? yy - L * 2.6 : yy + L * 2.6;
        // the accidental, written before the head like on paper (no key signature is drawn, so a
        // natural sign is only shown when it cancels a sharp/flat earlier in the melody)
        const pc = n.midi % 12;
        let acc = '';
        const bk = barOf(n.start); if (bk !== accBar) { accBar = bk; accNow.clear(); }
        const want = [1, 3, 6, 8, 10].includes(pc) ? '♯' : '♮', had = accNow.get(d) || '♮';
        if (want !== had) acc = want; // (a plain note on a fresh position needs no sign)
        accNow.set(d, want);
        const accEl = acc ? `<text class="acc" x="${(x - L * 1.05).toFixed(1)}" y="${(yy + L * 0.28).toFixed(1)}" font-size="${Math.round(L * 1.05)}" text-anchor="middle" fill="${ink}">${acc}</text>` : '';
        // the note name above the head, moved below it when notes sit close together, so labels never overlap
        let lblEl = '';
        if (x - lastLblX > 30) { lblEl = `<text class="lbl" x="${x}" y="${Math.max(10, yy - L * 0.95).toFixed(1)}" font-size="10" text-anchor="middle" fill="${muted}">${SC.midiName(n.midi)}</text>`; lastLblX = x + 14; lblBelow = false; }
        else if (!lblBelow) { lblEl = `<text class="lbl" x="${x}" y="${(yy + L * 1.15).toFixed(1)}" font-size="10" text-anchor="middle" fill="${muted}">${SC.midiName(n.midi)}</text>`; lblBelow = true; }
        s += `<g data-i="${i}">${led}${accEl}` +
          `<ellipse class="head" cx="${x}" cy="${yy}" rx="${(L * 0.62).toFixed(1)}" ry="${(L * 0.45).toFixed(1)}" transform="rotate(-18 ${x} ${yy})" fill="${ink}"/>` +
          `<line class="stem" x1="${sx.toFixed(1)}" y1="${yy.toFixed(1)}" x2="${sx.toFixed(1)}" y2="${sy.toFixed(1)}" stroke="${ink}" stroke-width="1.4"/>` +
          lblEl +
          `<rect data-i="${i}" x="${x - L}" y="0" width="${L * 2}" height="${h}" fill="transparent" style="cursor:pointer"><title>${SC.midiName(n.midi)} · ${fmtTime(n.start)}–${fmtTime(n.end)} · ${noteReviewLabel(n)} — tap to select and hear</title></rect></g>`;
      });
      svg.innerHTML = s;
      // piano keyboard across the melody's range
      const lo = range.lo, hi = range.hi, kw = touchDevice ? 30 : 34, bh = touchDevice ? 64 : 78;
      const wKeys = [];
      for (let m = lo; m <= hi; m++) if (NATURAL.includes(m % 12)) wKeys.push(m);
      const kwTotal = wKeys.length * kw + 8;
      keys.setAttribute('width', kwTotal); keys.setAttribute('height', bh + 4);
      let ks = `<rect x="0" y="0" width="${kwTotal}" height="${bh + 4}" fill="${card}" rx="8"/>`, wx = 4;
      const blackAt = {};
      for (let m = lo; m <= hi; m++) {
        if (NATURAL.includes(m % 12)) {
          ks += `<g data-m="${m}"><rect class="wk" x="${wx}" y="2" width="${kw - 1}" height="${bh}" fill="#fff" stroke="${line}"/><text x="${wx + kw / 2}" y="${bh - 4}" font-size="${kw > 26 ? 9 : 8}" text-anchor="middle" fill="${muted}">${SC.midiName(m)}</text></g>`;
          wx += kw;
        } else blackAt[m] = wx; // a black key sits on the boundary at the start of the next white key
      }
      for (let m = lo; m <= hi; m++) if (!NATURAL.includes(m % 12)) {
        const x = blackAt[m] - kw * 0.31;
        ks += `<g data-m="${m}"><rect class="bk" x="${x.toFixed(1)}" y="2" width="${(kw * 0.62).toFixed(1)}" height="${(bh * 0.62).toFixed(1)}" rx="2" fill="${ink}"/></g>`;
      }
      keys.innerHTML = ks;
      keysSig = [lo, hi].join('|');
    } else if (keysSig !== [range.lo, range.hi].join('|')) keysSig = '';
    // highlights only (cheap enough to do on every playback frame)
    const selN = selNote(), playN = play.on && play.noteId ? ns.find((x) => x.id === play.noteId) : null;
    svg.querySelectorAll('g[data-i]').forEach((gr) => {
      const n = ns[+gr.dataset.i];
      if (!n) return;
      const on = playN === n, sel = selN === n;
      gr.classList.toggle('playing', on); gr.classList.toggle('sel', sel);
      const head = gr.querySelector('.head');
      if (head) head.setAttribute('fill', on ? rec : sel ? accent : ink);
      const lbl = gr.querySelector('.lbl');
      if (lbl) lbl.setAttribute('fill', on ? rec : sel ? accent : muted);
    });
    const byMidi = {};
    ns.forEach((n) => (byMidi[n.midi] = true));
    keys.querySelectorAll('g[data-m]').forEach((k) => {
      const m = +k.dataset.m;
      k.classList.toggle('has', !!byMidi[m]);
      k.classList.toggle('sel', !!selN && selN.midi === m);
      k.classList.toggle('playing', !!playN && playN.midi === m);
    });
  }
  function renderMsg() {
    const m = $('#analysisMsg');
    if (!cur.audioEl) {
      m.hidden = false;
      m.textContent = 'The original recording for this idea is missing from this device. Your notes and corrections are still here. If you have a Song Catcher copy or backup that contains this idea, use “Restore a backup or copy” on the home screen to put the recording back.';
    } else if (cur.idea.analysisError) {
      m.hidden = false;
      m.textContent = 'Your recording is saved, but this browser could not read the audio to find notes. You can still play and export it. Try converting the file to WAV or MP3 and importing it again.';
    } else if (cur.idea.analyzedAt && !cur.idea.notes.length) {
      m.hidden = false;
      m.textContent = 'No clear notes were found. Your recording is saved. Try moving the detection slider toward “More notes” and detecting again, or record closer to the microphone.';
    } else m.hidden = true;
  }
  /* Sizes a canvas to w x h screen pixels, sharp on high-resolution screens but never larger than
     browsers allow (Safari on iPhone refuses canvases over about 16 million pixels). */
  function sizeCanvas(cv, w, h) {
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.min(dpr, Math.sqrt(16e6 / Math.max(1, w * h)), 16000 / Math.max(1, w, h));
    const pw = Math.max(1, Math.round(w * scale)), ph = Math.max(1, Math.round(h * scale));
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    if (cv.style.width !== w + 'px') cv.style.width = w + 'px';
    if (cv.style.height !== h + 'px') cv.style.height = h + 'px';
    const g = cv.getContext('2d'); g.setTransform(pw / w, 0, 0, ph / h, 0, 0);
    return g;
  }
  /* The note grid scrolls over the whole recording, but only the visible window is drawn. The
     space it scrolls over is as wide as the recording; returns that width, the window's width
     and where the window starts. Drawing then uses positions along the whole recording. */
  function rollView() {
    const sc = $('#rollScroll'), vw = sc.clientWidth || 600;
    const full = Math.max(vw, (cur.idea.duration || 1) * zoom() + 60);
    const space = $('#rollSpace');
    if (space.style.width !== full + 'px') space.style.width = full + 'px';
    return { full, vw, sl: Math.max(0, Math.min(sc.scrollLeft, full - vw)) };
  }
  function drawRoll() {
    const cv = $('#roll');
    const { vw, sl } = rollView(), h = (range.hi - range.lo + 1) * ROW;
    const g = sizeCanvas(cv, vw, h);
    g.translate(-sl, 0);
    const x0 = sl, x1 = sl + vw;
    const sharp = [1, 3, 6, 8, 10];
    g.fillStyle = css('--roll-bg'); g.fillRect(x0, 0, vw, h);
    for (let m = range.lo; m <= range.hi; m++) {
      const y = yOf(m) - ROW / 2;
      if (sharp.includes(((m % 12) + 12) % 12)) { g.fillStyle = css('--roll-sharp'); g.fillRect(x0, y, vw, ROW); }
      if (m % 12 === 0) { g.fillStyle = css('--roll-grid'); g.fillRect(x0, y + ROW - 1, vw, 1); }
    }
    // bars and chords from "Chords that could go with it" (its tempo, bar length and chords), as a guide
    // for reading the rhythm; without them, a line every second
    const bars = $('#showBars').checked && cur.idea.notes.length >= 4 ? chordResult() : null;
    if (bars && bars.bpm && bars.segments.length) {
      const beat = 60 / bars.bpm, first = bars.segments[0].start, perBar = chordOpts.per === 'half' ? 2 : 1;
      g.fillStyle = css('--roll-grid');
      for (let t = first + Math.max(0, Math.floor((x0 / zoom() - first) / beat)) * beat; t * zoom() <= x1; t += beat) g.fillRect(t * zoom(), 0, 1, h);
      bars.segments.forEach((sg, i) => {
        const x = sg.start * zoom();
        if (x < x0 - 2 || x > x1 + 2) return;
        g.fillStyle = css('--accent'); g.globalAlpha = i % perBar === 0 ? 0.45 : 0.22;
        g.fillRect(x - (i % perBar === 0 ? 1 : 0.5), 0, i % perBar === 0 ? 2 : 1, h); g.globalAlpha = 1;
      });
    } else {
      g.fillStyle = css('--roll-grid');
      for (let s = Math.floor(x0 / zoom()); s * zoom() <= x1; s++) g.fillRect(s * zoom(), 0, 1, h);
    }
    if (cur.region) {
      g.fillStyle = 'rgba(46,94,78,0.13)';
      g.fillRect(cur.region.a * zoom(), 0, (cur.region.b - cur.region.a) * zoom(), h);
    }
    // sung pitch line (the expression layer)
    const line = cur.idea.line;
    if (line && $('#showLine').checked) {
      g.strokeStyle = css('--line-pitch'); g.lineWidth = 1.6; g.beginPath();
      let pen = false; const off = cur.idea.tuningCents / 100;
      const i0 = Math.max(0, Math.floor((x0 / zoom() - line.t0) / line.hop) - 1);
      const i1 = Math.min(line.m.length - 1, Math.ceil((x1 / zoom() - line.t0) / line.hop) + 1);
      for (let i = i0; i <= i1; i++) {
        const v = line.m[i];
        if (v == null) { pen = false; continue; }
        const x = (line.t0 + i * line.hop) * zoom(), y = yOf(v - off);
        if (!pen) { g.moveTo(x, y); pen = true; } else g.lineTo(x, y);
      }
      g.stroke();
    }
    // notes
    const acc = css('--accent'), chk = css('--checked');
    for (const n of cur.idea.notes) {
      const x = n.start * zoom(), nw = Math.max(3, (n.end - n.start) * zoom()), y = yOf(n.midi) - ROW / 2 + 1;
      if (x + nw < x0 - 4 || x > x1 + 4) continue;
      g.globalAlpha = n.edited ? 0.95 : (n.conf < 0.6 ? 0.55 : 0.85);
      g.fillStyle = n.edited ? chk : acc;
      const playing = play.on && play.noteId === n.id;
      g.shadowColor = playing ? css('--rec') : 'rgba(0,0,0,.18)'; g.shadowBlur = playing ? 12 : 3; g.shadowOffsetY = playing ? 0 : 1;
      roundRect(g, x, y, nw, ROW - 2, 4); g.fill();
      g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0;
      // a soft highlight along the top of each note
      const sheen = g.createLinearGradient(0, y, 0, y + ROW - 2); sheen.addColorStop(0, 'rgba(255,255,255,.32)'); sheen.addColorStop(0.6, 'rgba(255,255,255,0)');
      g.fillStyle = sheen; roundRect(g, x, y, nw, ROW - 2, 4); g.fill();
      g.globalAlpha = 1;
      if (cur.sel === n.id) { g.strokeStyle = css('--ink'); g.lineWidth = 2.5; roundRect(g, x - 1, y - 1, nw + 2, ROW, 5); g.stroke(); }
      if (nw > 26) { g.fillStyle = '#fff'; g.font = '600 10px system-ui, sans-serif'; g.fillText(SC.midiName(n.midi), x + 4, y + ROW - 5); }
    }
    // the chord of each bar, in a small tag at the top
    if (bars && bars.bpm) {
      g.font = '700 11px system-ui, sans-serif';
      bars.segments.forEach((sg, i) => {
        const x = sg.start * zoom(), wTag = g.measureText(sg.chord).width + 10;
        if (x + wTag < x0 || x > x1) return;
        g.fillStyle = sg.picked ? chk : acc; g.globalAlpha = 0.9; roundRect(g, x + 3, 3, wTag, 16, 8); g.fill(); g.globalAlpha = 1;
        g.fillStyle = '#fff'; g.fillText(sg.chord, x + 8, 15);
        if (chordOpts.per !== 'half' || i % 2 === 0) { g.font = '9px system-ui, sans-serif'; g.fillStyle = css('--muted'); g.fillText(String(chordOpts.per === 'half' ? i / 2 + 1 : i + 1), x + 4, h - 4); g.font = '700 11px system-ui, sans-serif'; }
      });
    }
    // labels at the left edge of the visible area
    g.font = '10px system-ui, sans-serif';
    for (let m = range.lo; m <= range.hi; m++) {
      if (m % 12 !== 0 && m % 12 !== 7) continue;
      g.fillStyle = css('--muted'); g.fillText(SC.midiName(m), x0 + 3, yOf(m) + 4);
    }
    drawHeads(g, h);
  }
  function drawHeads(g, h) {
    const cx = (cur.idea.view.cursor || 0) * zoom();
    g.fillStyle = css('--ink'); g.globalAlpha = 0.5; g.fillRect(cx, 0, 1, h); g.globalAlpha = 1;
    if (play.on) {
      const px = play.t * zoom();
      g.fillStyle = css('--rec'); g.globalAlpha = 0.18; g.fillRect(px - 4, 0, 8, h); g.globalAlpha = 1; // a soft glow around the playhead
      g.fillRect(px - 1, 0, 2, h);
      g.beginPath(); g.moveTo(px - 6, 0); g.lineTo(px + 6, 0); g.lineTo(px, 8); g.closePath(); g.fill();
    }
  }
  function roundRect(g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  function drawRuler() {
    const cv = $('#ruler');
    const { vw, sl } = rollView();
    const g = sizeCanvas(cv, vw, 24);
    g.translate(-sl, 0);
    g.fillStyle = css('--card'); g.fillRect(sl, 0, vw, 24);
    g.fillStyle = css('--line'); g.fillRect(sl, 23, vw, 1);
    if (cur.region) { g.fillStyle = 'rgba(46,94,78,0.35)'; g.fillRect(cur.region.a * zoom(), 0, (cur.region.b - cur.region.a) * zoom(), 23); }
    g.fillStyle = css('--muted'); g.font = '10px system-ui, sans-serif';
    const step = zoom() < 70 ? 2 : 1;
    for (let s = Math.max(0, (Math.floor(sl / zoom() / step) - 1) * step); s * zoom() < sl + vw; s += step) { g.fillRect(s * zoom(), 14, 1, 9); g.fillText(fmtClock(s), s * zoom() + 3, 12); }
    const cx = (cur.idea.view.cursor || 0) * zoom();
    g.fillStyle = css('--ink'); g.fillRect(cx - 1, 0, 2, 23);
    if (play.on) { g.fillStyle = css('--rec'); g.fillRect(play.t * zoom() - 1, 0, 2, 23); }
  }
  const selNote = () => cur.idea.notes.find((n) => n.id === cur.sel) || null;
  function renderNoteBar() {
    const n = selNote();
    $('#selInfo').textContent = n ? `${SC.midiName(n.midi)} · ${fmtTime(n.start)}–${fmtTime(n.end)} · ${noteReviewLabel(n)}` : (cur.addMode ? 'Tap an empty spot to add a note' : 'No note selected');
    for (const b of document.querySelectorAll('#notebar button')) {
      const a = b.dataset.act;
      if (['up', 'down', 'octup', 'octdown', 'split', 'delete'].includes(a)) b.disabled = !n;
      if (a === 'merge') b.disabled = !n || !nextNote(n);
      if (a === 'undo') b.disabled = !cur.undo.length;
      if (a === 'redo') b.disabled = !cur.redo.length;
      if (a === 'check') b.disabled = !cur.idea.notes.some((x) => !x.edited);
    }
    $('#btnAdd').classList.toggle('on', cur.addMode);
    const notes = cur.idea.notes;
    let lo = 127, hi = 0;
    for (const note of notes) { lo = Math.min(lo, note.midi); hi = Math.max(hi, note.midi); }
    $('#transposeInfo').textContent = notes.length
      ? notes.length + ' notes · ' + SC.midiName(lo) + ' to ' + SC.midiName(hi)
      : 'Record or add notes first.';
    $('#transposePlay').disabled = !notes.length;
    for (const b of document.querySelectorAll('[data-transpose]')) {
      const shift = +b.dataset.transpose;
      b.disabled = !notes.length || lo + shift < 0 || hi + shift > 127;
    }
  }
  function renderAnaInfo() {
    const i = cur.idea;
    const t = i.tuningCents;
    let s = i.analyzedAt ? `${i.notes.length} notes. ` : '';
    if (i.analyzedAt) s += Math.abs(t) < 8 ? 'Your singing was close to standard pitch. ' : `Your singing was about ${Math.abs(t)} cents ${t > 0 ? 'sharp' : 'flat'} overall; notes are adjusted for that. `;
    if (i.analyzedAt && i.driftCents >= 25) s += `Your pitch drifted by about ${i.driftCents} cents over the recording (normal when singing without accompaniment); the notes follow the drift, so the melody stays in the key you started in. `;
    s += 'Lighter notes are ones the app was less sure about. Detecting again keeps every note you checked exactly where you left it, and never brings back a note you deleted.';
    $('#anaInfo').textContent = s;
  }

  /* ---------- tab and fretboard ---------- */
  /* The tab and fretboard are built only when the notes, octave, spacing or colours change; choosing a
     note or playback moving to the next one only moves the highlights (a 4-minute melody has
     hundreds of notes, and rebuilding everything on each step made playback stutter on phones). */
  let tabKey = '', tabState = null;
  function renderTab() {
    const notes = cur.idea.notes;
    const g = guitar(), chordSegs = notes.length >= 4 ? chordResult().segments : [];
    const key = [cur.idea.id, cur.idea.octaveMode, g.id, g.capo, chordSegs.map((x) => x.chord).join(' '), cur.idea.spacing, cur.idea.fingering || 'easy', cur.idea.spacing === 'even' ? '' : zoom(), css('--ink'), css('--accent'),
      notes.map((n) => n.id + ':' + n.start + ':' + n.end + ':' + n.midi).join(',')].join('|');
    if (key === tabKey && tabState && $('#tab').firstChild) { renderTabFocus(); return; }
    tabKey = key;
    const { k, frets } = tabData();
    const ms = notes.map((n) => n.midi), auto = SC.chooseOctaveShift(ms, g.tuning, g.maxFret, g.comfort), fit = SC.octaveOptions(ms, g.tuning, g.maxFret);
    $('#gTuning').value = g.id; $('#gCapo').value = String(g.capo);
    const sel = $('#octave');
    const lbl = octLabel;
    sel.innerHTML = '';
    const oa = document.createElement('option'); oa.value = 'auto'; oa.textContent = `Automatic (${lbl(auto)})`; sel.appendChild(oa);
    // Every choice is checked against the whole melody: one that would leave notes without a position
    // (when another places them) is shown but cannot be chosen.
    const why = [];
    for (const v of [0, 1, -1, 2, -2]) {
      const f = fit.options.find((x) => x.k === v), lost = notes.length - f.placed;
      const o = document.createElement('option'); o.value = String(v);
      o.textContent = lbl(v).replace(/^./, (c) => c.toUpperCase()) + (f.available ? '' : ` (${plural(lost, 'note')} would not fit)`);
      o.disabled = !f.available;
      sel.appendChild(o);
      if (!f.available) why.push(`${octChoice(v)}: ${[f.below.length ? noteNames(ms, f.below) + ' would be below ' + SC.lowEnd(g, g.flats) : '', f.above.length ? noteNames(ms, f.above) + ` would be above the ${SC.MAX_FRET}th fret` : ''].filter(Boolean).join('; ')}`);
    }
    sel.value = cur.idea.octaveMode;
    const ow = $('#octaveWhy');
    ow.textContent = (fit.all ? '' : conflictWords(ms) + ' ') + (why.length ? `Not available for this melody, because notes would have no guitar position: ${why.join('. ')}.` : '');
    ow.hidden = !notes.length || !ow.textContent;
    // A saved setting that leaves notes as ? when another setting would place them: offer the fix.
    const curOpt = fit.options.find((x) => x.k === k);
    $('#fitBox').hidden = !notes.length || curOpt.available;
    if (!curOpt.available) {
      const to = SC.fitShift(ms, k, g.tuning, g.maxFret, g.comfort), lost = notes.length - curOpt.placed;
      $('#fitSay').textContent = `${octChoice(k)} leaves ${plural(lost, 'note')} (${noteNames(ms, curOpt.below.concat(curOpt.above))}) without a guitar position. ` +
        (fit.all ? `${octChoice(to)} places every note.` : `${octChoice(to)} places ${fit.best} of ${notes.length}, the most any one setting can.`);
    }
    const out = frets.filter((p) => !p).length;
    let note = `${g.label}, ${g.capo ? `capo ${g.capo} (tab frets count from the capo)` : 'no capo'}. `;
    note += k === 0 ? 'The guitar plays the notes at the pitch you sang them. ' : `The guitar plays ${lbl(k)} than you sang, to fit the guitar’s range. `;
    if (out) {
      // Why a note shows as ?, which notes, and what the user could do: nothing is changed for them.
      const tr = SC.tabRange(notes.map((n) => n.midi), k, g.tuning, g.maxFret), many = tr.out.length > 1;
      const names = [...new Set(tr.out.map((i) => SC.midiName(notes[i].midi)))];
      note += `${tr.out.length} note${many ? 's' : ''} (${names.slice(0, 8).join(', ')}${names.length > 8 ? ', …' : ''}) ${many ? 'are' : 'is'} shown as ?, with the pitch the guitar would need underneath: at this octave setting (${lbl(k)}) the tab reaches sung notes from ${SC.midiName(tr.low)} to ${SC.midiName(tr.high)}, from ${SC.lowEnd(g, g.flats)} to ${SC.highEnd(g, g.flats)}. ${many ? 'These notes are' : 'This note is'} kept exactly as found: ${many ? 'they play' : 'it plays'}, ${many ? 'export' : 'exports'} to MIDI and ${many ? 'stay' : 'stays'} in the note grid. `;
      note += !curOpt.available ? `“Fit melody to guitar” above chooses a setting that places ${fit.all ? 'every note' : 'as many as possible'}. `
        : fit.all ? '' : `No one setting places every note (see above). `;
    }
    const fretted = frets.filter((p) => p && p.f > 0).map((p) => p.f);
    note += cur.idea.fingering === 'position' ? `Fingerings are suggestions that keep your hand in one position${fretted.length ? ` (frets ${Math.min(...fretted)}–${Math.max(...fretted)})` : ''} as far as the melody allows.`
      : cur.idea.fingering === 'closed' ? 'Fingerings are suggestions with no open strings (an open string only for a note that has no other place).'
      : 'Fingerings are suggestions that keep your hand moving as little as possible.';
    $('#tabNote').textContent = notes.length ? note : '';
    const svg = $('#tab');
    const even = cur.idea.spacing === 'even';
    const colW = 34, left = 22, top = 40, gap = 16;
    const xs = notes.map((n, i) => even ? left + 14 + i * colW : left + 14 + n.start * zoom());
    const w = Math.max(320, (xs.length ? xs[xs.length - 1] : 0) + 40);
    const h = top + gap * 5 + 26;
    const ink = css('--ink'), muted = css('--muted'), card = css('--card'), accent = css('--accent'), line = css('--line');
    let s = '';
    const labels = SC.stringLabels(g.open, g.flats).slice().reverse();
    for (let r = 0; r < 6; r++) {
      const y = top + r * gap;
      s += `<line x1="${left}" y1="${y}" x2="${w - 8}" y2="${y}" stroke="${muted}" stroke-width="1"/>`;
      s += `<text x="4" y="${y + 4}" font-size="12" fill="${muted}" font-family="ui-monospace,monospace">${labels[r]}</text>`;
    }
    // two highlight bars (the chosen note and the playing note), moved by renderTabFocus
    s += `<rect id="tabHiSel" x="0" y="4" width="26" height="${h - 8}" rx="5" fill="${accent}" opacity="0.18" visibility="hidden"/>`;
    s += `<rect id="tabHiPlay" x="0" y="4" width="26" height="${h - 8}" rx="5" fill="${accent}" opacity="0.18" visibility="hidden"/>`;
    notes.forEach((n, i) => {
      const x = xs[i], p = frets[i];
      s += `<text x="${x}" y="28" font-size="10" text-anchor="middle" fill="${muted}">${SC.midiName(n.midi)}</text>`;
      if (p) {
        const y = top + (5 - p.s) * gap;
        s += `<rect x="${x - 9}" y="${y - 8}" width="18" height="16" fill="${card}"/>`;
        s += `<text x="${x}" y="${y + 4}" font-size="13" font-weight="700" text-anchor="middle" fill="${ink}" font-family="ui-monospace,monospace">${p.f}</text>`;
      } else {
        // out of the guitar's reach at this setting: the column stays, with the pitch the guitar would need
        const r = SC.noteReach(n.midi, k, g.tuning, g.maxFret);
        s += `<g class="tab-out"><title>${SC.midiName(n.midi)} would be ${SC.midiName(r.target)} on the guitar: ${r.below ? 'below ' + SC.lowEnd(g, g.flats) : `above the ${SC.MAX_FRET}th fret`}</title>`;
        s += `<text x="${x}" y="${top + 4}" font-size="13" font-weight="700" text-anchor="middle" fill="${css('--rec')}">?</text>`;
        s += `<text x="${x}" y="${top + gap * 5 + 20}" font-size="10" text-anchor="middle" fill="${css('--rec')}">${SC.midiName(r.target)}</text></g>`;
      }
      s += `<rect data-i="${i}" x="${x - 14}" y="0" width="28" height="${h}" fill="transparent" style="cursor:pointer"/>`;
    });
    s += `<line x1="${left}" y1="${top}" x2="${left}" y2="${top + gap * 5}" stroke="${line}" stroke-width="2"/>`;
    // the chords suggested below (or chosen there), over the first note of their bar
    for (const sg of chordSegs) {
      const i = notes.findIndex((n) => n.start >= sg.start - 0.02 && n.start < sg.end);
      if (i >= 0) s += `<text class="tab-chord" x="${xs[i] - 6}" y="12" font-size="12" font-weight="700" fill="${accent}">${sg.chord}</text>`;
    }
    svg.setAttribute('width', w); svg.setAttribute('height', h); svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.innerHTML = s;
    tabState = { xs, frets };
    renderFret(frets, k, g);
    $('#noteText').textContent = notes.length ? 'Notes: ' + notes.map((n) => SC.midiName(n.midi)).join(' ') : '';
    renderTabFocus();
  }
  // Scrolls a strip sideways so x is in view, only when what it should show has changed (so it never
  // fights the user scrolling it by hand).
  const shown = {};
  function keepInView(sc, x, key) {
    if (!sc || shown[sc.id || sc.className] === key) return;
    shown[sc.id || sc.className] = key;
    if (x < sc.scrollLeft + 24 || x > sc.scrollLeft + sc.clientWidth - 24) sc.scrollLeft = Math.max(0, x - sc.clientWidth / 2);
  }
  function renderTabFocus() {
    const notes = cur.idea.notes, { xs } = tabState;
    for (const [elId, id] of [['#tabHiSel', cur.sel], ['#tabHiPlay', play.noteId]]) {
      const r = $(elId); if (!r) continue;
      const i = id ? notes.findIndex((n) => n.id === id) : -1;
      if (i >= 0) { r.setAttribute('x', xs[i] - 13); r.setAttribute('visibility', 'visible'); } else r.setAttribute('visibility', 'hidden');
    }
    const fi = notes.findIndex((n) => n.id === (play.noteId || cur.sel));
    if (fi >= 0) keepInView($('#tabScroll'), xs[fi], tabKey + '|' + notes[fi].id);
    renderFretFocus();
  }
  /* The fretboard: SC.MAX_FRET frets (the same range the fingering and the out-of-reach checks use),
     with room on the left and right for a note that would be below the open low E string or above
     the last fret, so a chosen note never just vanishes. */
  function renderFret(frets, k, g) {
    const svg = $('#fret');
    const fw = 42, nut = 58, top = 18, gap = 16, frets_n = SC.MAX_FRET, capo = g.capo;
    const w = nut + fw * frets_n + 40, h = top + gap * 5 + 26;
    const muted = css('--muted'), ink = css('--ink'), accent = css('--accent'), line = css('--line'), checked = css('--checked');
    // f counts from the capo, as the tab does; the board shows where that is on the neck
    const capoX = nut + capo * fw - 9;
    const fx = (f) => (f === 0 ? (capo ? capoX : nut - 14) : nut + (f + capo - 0.5) * fw);
    // a rosewood neck: bone nut, nickel frets, pearl dots (two at the 12th and 24th), silver strings, the low ones thicker
    const top0 = top - 7, nh = gap * 5 + 14, neckW = fw * frets_n;
    let s = '<defs><linearGradient id="fbWood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6e4631"/><stop offset=".55" stop-color="#583620"/><stop offset="1" stop-color="#47291a"/></linearGradient>' +
      '<linearGradient id="fbCapo" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2a2a2a"/><stop offset=".5" stop-color="#5a5a5a"/><stop offset="1" stop-color="#2a2a2a"/></linearGradient></defs>';
    s += `<rect class="neck" x="${nut}" y="${top0}" width="${neckW}" height="${nh}" rx="4" fill="url(#fbWood)"/>`;
    for (const f of [3, 5, 7, 9, 15, 17, 19, 21].filter((x) => x <= frets_n)) s += `<ellipse cx="${nut + (f - 0.5) * fw}" cy="${top + 2.5 * gap}" rx="4.5" ry="4.5" fill="#efe6d2" opacity="0.8"/>`;
    for (const f of [12, 24].filter((x) => x <= frets_n)) for (const r of [1.5, 3.5]) s += `<ellipse cx="${nut + (f - 0.5) * fw}" cy="${top + r * gap}" rx="4.5" ry="4.5" fill="#efe6d2" opacity="0.8"/>`;
    for (let f = 1; f <= frets_n; f++) {
      const x = nut + f * fw;
      s += `<line x1="${x + 1}" y1="${top0}" x2="${x + 1}" y2="${top0 + nh}" stroke="#2b1a10" stroke-width="1.2" opacity="0.6"/><line x1="${x}" y1="${top0}" x2="${x}" y2="${top0 + nh}" stroke="#d9d4ca" stroke-width="2"/>`;
    }
    s += `<rect x="${nut - 5}" y="${top0 - 1}" width="7" height="${nh + 2}" rx="2" fill="#f1ebdd" stroke="#b9ae97" stroke-width="0.8"/>`;
    if (capo) s += `<rect x="${nut}" y="${top0}" width="${capo * fw - 4}" height="${nh}" fill="#000" opacity="0.38"/>`;
    for (const f of [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].filter((x) => x <= frets_n)) s += `<text x="${nut + (f - 0.5) * fw}" y="${top + gap * 5 + 20}" font-size="10" text-anchor="middle" fill="${muted}">${f}</text>`;
    for (let r = 0; r < 6; r++) {
      const y = top + r * gap, sw = 0.8 + r * 0.32; // the high E string at the top, the low E thickest at the bottom
      s += `<line x1="${nut}" y1="${y + 1}" x2="${nut + neckW}" y2="${y + 1}" stroke="#1f120a" stroke-width="${sw}" opacity="0.45"/><line x1="${nut - 6}" y1="${y}" x2="${nut + neckW}" y2="${y}" stroke="${r >= 3 ? '#d9c9a3' : '#eceae4'}" stroke-width="${sw}"/>`;
    }
    if (capo) s += `<rect class="capo" x="${capoX - 6}" y="${top0 - 5}" width="12" height="${nh + 10}" rx="6" fill="url(#fbCapo)" stroke="#111" stroke-width="0.8"><title>Capo on fret ${capo}</title></rect>`;
    const used = new Set();
    frets.forEach((p) => { if (p) used.add(p.s + ':' + p.f); });
    for (const k of used) {
      const [st, f] = k.split(':').map(Number), cx = fx(f), cy = top + (5 - st) * gap;
      s += cx < nut ? `<circle cx="${cx}" cy="${cy}" r="5" fill="none" stroke="${accent}" stroke-width="2"/>` : `<circle cx="${cx}" cy="${cy}" r="5.5" fill="#8fdcb8" stroke="#163328" stroke-width="1.2"/>`;
    }
    s += '<g id="fretFocus"></g>';
    svg.setAttribute('width', w); svg.setAttribute('height', h); svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.innerHTML = s;
    fretGeom = { fx, top, gap, checked, accent, frets, k, g, below: 18, above: nut + fw * frets_n + 22, rec: css('--rec') };
    $('#fretNote').textContent = `Fretboard in ${g.id === 'standard' ? 'standard tuning' : g.label}${capo ? `, capo on fret ${capo} (the tab counts frets from the capo)` : ''}, frets 0–${SC.MAX_FRET} (a full ${SC.MAX_FRET}-fret neck). ` + FRET_BOARD;
  }
  let fretGeom = null;
  const FRET_BOARD = 'Most acoustic guitars have about 20 frets, and frets past the 14th are hard to reach without a cutaway; if a position is too high for your guitar, choose a lower setting under Guitar plays.';
  function renderFretFocus() {
    const g = $('#fretFocus'); if (!g || !fretGeom) return;
    const { fx, top, gap, checked, accent, frets, k, rec, g: gs } = fretGeom;
    const focusId = play.noteId || cur.sel;
    const idx = cur.idea.notes.findIndex((n) => n.id === focusId);
    let s = '', words = '', x = null, key = '';
    if (idx >= 0 && frets[idx]) {
      const p = frets[idx], n = cur.idea.notes[idx];
      x = fx(p.f); key = n.id + ':' + p.s + ':' + p.f;
      s += `<circle cx="${x}" cy="${top + (5 - p.s) * gap}" r="9.5" fill="${n.edited ? checked : accent}" stroke="#fff" stroke-width="1.6"/>`;
      s += `<text x="${x}" y="${top + (5 - p.s) * gap + 3.5}" font-size="9" font-weight="700" text-anchor="middle" fill="#fff">${SC.pitchClass(n.midi)}</text>`;
      const where = gs.capo ? (p.f ? `fret ${p.f} above the capo (fret ${p.f + gs.capo} on the neck)` : 'open, at the capo') : (p.f ? 'fret ' + p.f : 'open');
      words = `${SC.midiName(n.midi)}${k ? ` (played as ${SC.midiName(n.midi + 12 * k)})` : ''}: ${stringName(gs, p.s)} string, ${where}.`;
      // the other places the same note can be played, as dashed rings in the board's mint (the wood is dark in
      // both themes); the tab's choice stays the filled dot
      const alt = SC.positions(n.midi + 12 * k, gs.tuning, gs.maxFret).filter((q) => q.s !== p.s).sort((x, y) => Math.abs(x.f - p.f) - Math.abs(y.f - p.f) || y.s - x.s); // nearest first
      for (const q of alt) s += `<circle class="alt" cx="${fx(q.f)}" cy="${top + (5 - q.s) * gap}" r="8" fill="#8fdcb8" fill-opacity="0.22" stroke="#8fdcb8" stroke-width="2" stroke-dasharray="3 2"><title>Also: ${stringName(gs, q.s)} string, ${q.f ? 'fret ' + q.f : 'open'}</title></circle>`;
      if (alt.length) words += ` Also playable on the ${alt.map((q) => `${stringName(gs, q.s)} string, ${q.f ? 'fret ' + q.f : 'open'}`).join('; ')} (the dashed rings).`;
    } else if (idx >= 0) {
      // Out of reach at this setting: shown beside the board, at the end it falls off, with the reason.
      const n = cur.idea.notes[idx], r = SC.noteReach(n.midi, k, gs.tuning, gs.maxFret);
      x = r.below ? fretGeom.below : fretGeom.above; key = n.id + ':out:' + r.target;
      const y = top + (r.below ? 5 : 0) * gap;
      s += `<circle cx="${x}" cy="${y}" r="11" fill="none" stroke="${rec}" stroke-width="2" stroke-dasharray="3 2"/>`;
      s += `<text x="${x}" y="${y + 3}" font-size="8" font-weight="700" text-anchor="middle" fill="${rec}">${SC.midiName(r.target)}</text>`;
      words = `${SC.midiName(n.midi)} would be ${SC.midiName(r.target)} on the guitar at this setting (${octLabel(k)}): ${r.below ? `lower than ${SC.lowEnd(gs, gs.flats)} (${SC.midiName(r.low)}), the lowest note ${gs.capo ? 'with this capo' : gs.id === 'standard' ? 'in standard tuning' : 'in this tuning'}` : `higher than ${SC.highEnd(gs, gs.flats)} (${SC.midiName(r.high)})`}. The note itself is kept as it is. ` +
        (r.settings.length ? `Choosing “${octLabel(r.settings[0]).replace(/^./, (c) => c.toUpperCase())}” under Guitar plays would place it.` : 'No octave setting places it.');
    }
    g.innerHTML = s;
    const say = $('#fretSay');
    say.textContent = words; say.hidden = !words; say.classList.toggle('warn', idx >= 0 && !frets[idx]);
    if (x != null) keepInView($('#fret').parentNode, x, key);
  }

  /* ================= chords that could go with it ================= */
  /* Suggestions only (SongLib.suggestChords), worked out again whenever the notes or the choices
     change; chords the user taps to choose last while this idea is open. To keep them, they go into
     a song's spare lines. */
  const CHORD_KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B', 'Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];
  let chordOpts = { id: null }, chordMemo = { sig: '', r: null };
  // the choices start afresh for each idea; chords chosen by tapping are dropped when the notes change (the bars move)
  function ensureChordOpts() {
    if (chordOpts.id !== cur.idea.id) {
      const b = validBeat(cur.idea.beat) ? cur.idea.beat : null; // recorded to a beat: its tempo and bar length, bars from its first beat
      chordOpts = { id: cur.idea.id, key: 'auto', beats: b ? b.beats : 4, per: 'bar', bpm: b ? String(b.bpm) : '', style: 'simple', mood: '', picks: {}, notesSig: '' };
      swTaps = []; // (a mood, like every choice here, is only a preview until it is added to a song or copied)
    }
    const ns = cur.idea.notes.map((n) => n.start + ':' + n.end + ':' + n.midi).join(',');
    if (chordOpts.notesSig !== ns) { chordOpts.notesSig = ns; chordOpts.picks = {}; }
    return ns;
  }
  function chordResult() {
    const ns = ensureChordOpts();
    const o = chordOpts, sig = [cur.idea.id, o.key, o.beats, o.per, o.bpm, o.style, o.mood, ns].join('|');
    if (chordMemo.sig !== sig) chordMemo = { sig, r: window.SongLib.suggestChords(cur.idea.notes, { key: o.key === 'auto' ? '' : o.key, beatsPerBar: +o.beats, per: o.per, bpm: +o.bpm || 0, style: o.style, mood: o.mood, origin: sungBeat() ? 0 : null }) };
    const r = chordMemo.r;
    const segments = r.segments.map((sg, i) => {
      const p = o.picks[i], c = p && r.chords.find((x) => x.name === p);
      return c && p !== sg.chord ? Object.assign({}, sg, { chord: p, pcs: c.pcs, picked: true, suggested: sg.chord }) : sg;
    });
    return Object.assign({}, r, { segments });
  }
  // the beat this idea was recorded to, while the chord card still uses its tempo and bar length
  function sungBeat() { const b = validBeat(cur.idea.beat) ? cur.idea.beat : null; return b && +chordOpts.bpm === b.bpm && +chordOpts.beats === b.beats ? b : null; }
  function chordText(r) {
    return window.SongLib.chordChartText(r.segments, chordOpts.per === 'half' ? 2 : 1);
  }
  function renderChords() {
    ensureChordOpts();
    const notes = cur.idea.notes, enough = notes.length >= 4, r = enough ? chordResult() : null;
    const ks = $('#chKey'), autoLabel = r ? `Automatic (${r.autoKey}${r.keyCandidates.uncertain ? ', a guess' : ''})` : 'Automatic';
    if (ks.dataset.auto !== autoLabel) {
      ks.innerHTML = '';
      ks.appendChild(Object.assign(document.createElement('option'), { value: 'auto', textContent: autoLabel }));
      for (const k of CHORD_KEYS) ks.appendChild(Object.assign(document.createElement('option'), { value: k, textContent: k.endsWith('m') ? k.slice(0, -1) + ' minor' : k + ' major' }));
      ks.dataset.auto = autoLabel;
    }
    ks.value = chordOpts.key || 'auto';
    $('#chBeats').value = String(chordOpts.beats || 4); $('#chPer').value = chordOpts.per || 'bar'; $('#chStyle').value = chordOpts.style || 'simple';
    if (document.activeElement !== $('#chBpm')) $('#chBpm').value = chordOpts.bpm || '';
    $('#chBpm').placeholder = r && r.bpm ? String(r.bpm) : '';
    for (const id of ['#chPlayNotes', '#chToSong', '#chCopy']) $(id).disabled = !enough;
    $('#chPlayRec').disabled = !enough || !cur.audioEl;
    const strip = $('#chStrip'); strip.innerHTML = '';
    renderSongwriting(r);
    if (!enough) { $('#chInfo').textContent = 'Chord suggestions need at least four notes.'; return; }
    const ends = SC.pitchClass(notes[notes.length - 1].midi);
    $('#chInfo').textContent = `Key ${r.key.endsWith('m') ? r.key.slice(0, -1) + ' minor' : r.key + ' major'}` +
      (r.keyUncertain ? ` (a guess: ${r.keyCandidates.reason || 'several keys fit'}${r.keyByEnding ? `; chosen because the melody ends on ${ends}` : ''})` : '') + '. ' +
      (sungBeat() ? `${r.bpm} beats per minute, the beat you sang to, with bars of ${chordOpts.beats} counted from the start of the recording. ` : r.bpm ? `About ${r.bpm} beats per minute${r.bpmUncertain ? ` (a guess${r.tempoReason ? ': ' + r.tempoReason : ''})` : ''}, bars of ${chordOpts.beats} beats from the first note. ` : 'No steady beat found, so a chord every 2 seconds. ') +
      'Tap a chord to try the next suggestion. These are suggestions, worked out again each time; to keep them, add them to the song.';
    r.segments.forEach((sg, i) => {
      const bar = chordOpts.per === 'half' ? `${Math.floor(i / 2) + 1}${i % 2 ? '½' : ''}` : String(i + 1);
      const b = document.createElement('button');
      b.className = 'chip' + (sg.picked ? ' picked' : ''); b.dataset.seg = String(i); b.setAttribute('role', 'listitem');
      b.setAttribute('aria-label', `Bar ${bar}: ${sg.chord}${sg.picked ? ', chosen by you' : ''}`);
      b.innerHTML = `<b>${sg.chord}</b><small>bar ${bar}${sg.fit != null && !sg.picked ? ' · ' + Math.round(sg.fit * 100) + '%' : ''}</small>`;
      b.title = sg.picked ? `Chosen by you (suggested: ${sg.suggested})` : `Fits ${Math.round((sg.fit || 0) * 100)}% of the melody in this bar. Other choices: ${sg.alts.join(', ')}`;
      b.onclick = () => {
        const base = chordMemo.r.segments[i], list = [base.chord].concat(base.alts), now = list.indexOf(sg.chord), next = list[(now + 1) % list.length];
        pushUndo(true);
        if (next === base.chord) delete chordOpts.picks[i]; else chordOpts.picks[i] = next;
        renderChords(); renderTab(); drawRoll(); renderNoteBar();
      };
      strip.appendChild(b);
    });
  }
  /* ---------- songwriting: summary, moods, tempo choices (SONG WRITERv1) ----------
     Everything here is a preview worked out from the notes: it never changes the recording or the notes, and only
     "Add to the song" or "Copy as text" keeps a choice. */
  let swTaps = [], swPlaying = null, moodMemo = { sig: '', r: null };
  const moodLabel = (id) => (window.SongLib.MOODS.find((m) => m.id === id) || {}).label || '';
  function tempoInfo() {
    const b = validBeat(cur.idea.beat) ? cur.idea.beat : null;
    return window.SongLib.tempoChoices(cur.idea.notes, b);
  }
  function renderSongwriting(r) {
    const sum = $('#swSummary'), enough = !!r;
    sum.hidden = !enough;
    for (const b of document.querySelectorAll('#swMoods .sw-mood')) {
      b.classList.toggle('on', (b.dataset.mood || '') === (chordOpts.mood || ''));
      b.setAttribute('aria-pressed', String((b.dataset.mood || '') === (chordOpts.mood || '')));
      b.disabled = !enough;
      b.classList.toggle('playing', play.on && swPlaying === (b.dataset.mood || ''));
    }
    $('#swTap').disabled = !enough;
    $('#swHear').querySelector('option[value="orig"]').disabled = !cur.audioEl;
    if (!enough) { $('#swMoodNote').hidden = true; $('#swTempoWords').textContent = ''; $('#swTempoChips').innerHTML = ''; return; }
    // the summary under the notes: tempo, key and the chords now chosen
    const ti = tempoInfo(), manual = +chordOpts.bpm > 0 && !(ti.recorded && +chordOpts.bpm === ti.bpm);
    // free time is never shown as a steady beat: it leads with "Free time", and the number is only "about"
    $('#swTempo').textContent = !r.bpm ? 'Free time' : manual ? `${r.bpm} BPM (your choice)` : ti.recorded ? `${r.bpm} BPM (your beat)` : ti.free ? `Free time (about ${r.bpm})` : `${r.bpm} BPM${r.bpmUncertain ? ' (a guess)' : ''}`;
    $('#swKey').textContent = (r.key.endsWith('m') ? r.key.slice(0, -1) + ' minor' : r.key + ' major') + (chordOpts.key === 'auto' && r.keyUncertain ? ' (others fit too)' : '');
    $('#swProgLabel').textContent = chordOpts.mood ? `Chords · ${moodLabel(chordOpts.mood)}` : 'Chords';
    const prog = r.segments.map((x) => x.chord), shown = prog.slice(0, 12).join(' ') + (prog.length > 12 ? ' …' : '');
    $('#swProg').textContent = shown;
    // the range of the notes as they stand, lowest to highest (helps to check that the lowest and highest were caught)
    const vr = window.SongLib.vocalRange(cur.idea.notes); $('#swRange').textContent = vr ? vr.words : '';
    // what the chosen mood does, and whether the melody leaves it room
    const note = $('#swMoodNote');
    if (chordOpts.mood) {
      const o = chordOpts, sig = [cur.idea.id, o.key, o.beats, o.per, r.bpm, chordOpts.notesSig].join('|');
      if (moodMemo.sig !== sig) moodMemo = { sig, r: window.SongLib.moodArrangements(cur.idea.notes, { key: r.key, beatsPerBar: +o.beats, per: o.per, bpm: r.bpm || 0, origin: sungBeat() ? 0 : null }) };
      const mm = moodMemo.r, me = mm.moods.find((m) => m.id === chordOpts.mood), same = mm.moods.filter((m) => m.id !== chordOpts.mood && me && m.progression === me.progression).map((m) => m.label);
      note.textContent = `${moodLabel(chordOpts.mood)}: ${(window.SongLib.MOODS.find((m) => m.id === chordOpts.mood) || {}).words}. A creative possibility, not a rule. A mood uses its own chords; tap Standard to use the list in “Choose from”.` +
        (mm.distinct === 1 ? ' ' + mm.note : same.length ? ` Here it gives the same chords as ${same.join(' and ')}: the melody’s notes outline them.` : '');
      note.hidden = false;
    } else note.hidden = true;
    // tempo: the measured (or recorded) tempo, half-time and double-time, your own, tap tempo
    $('#swTempoWords').textContent = ti.words + (manual ? ` Now using ${chordOpts.bpm} BPM, your choice.` : '');
    const chips = $('#swTempoChips'); chips.innerHTML = '';
    const now = +chordOpts.bpm || ti.bpm;
    for (const c of ti.choices) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = `${c.label} ${c.bpm}`;
      b.classList.toggle('on', now === c.bpm); b.setAttribute('aria-pressed', String(now === c.bpm));
      b.onclick = () => { chordOpts.bpm = c.label === 'Measured' ? '' : String(c.bpm); chordOpts.picks = {}; renderChords(); renderTab(); drawRoll(); };
      chips.appendChild(b);
    }
  }
  function chordNow(t) {
    // the chord track's row that is sounding now lights up (and is announced as current), kept in view inside the list
    const box = $('#fsTrack'), live = t != null && play.chords && play.chords.fromTrack;
    fsTrack.segs.forEach((sg, i) => {
      const row = box.children[i], on = !!(live && t >= sg.start && t < sg.end);
      if (!row || row.classList.contains('now') === on) return;
      row.classList.toggle('now', on);
      if (on) { row.setAttribute('aria-current', 'true'); if (row.offsetTop < box.scrollTop || row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop - 8; } // the list is positioned, so offsetTop is inside it
      else row.removeAttribute('aria-current');
    });
    if (t == null) { swPlaying = null; for (const b of document.querySelectorAll('#swMoods .sw-mood')) b.classList.remove('playing'); }
    for (const b of document.querySelectorAll('#chStrip .chip')) {
      const sg = t != null && play.chords && play.chords[+b.dataset.seg];
      b.classList.toggle('now', !!(sg && t >= sg.start && t < sg.end));
    }
  }
  function chordChange(field) {
    return (e) => { if (field === 'key' && chordOpts.key !== e.target.value) pushUndo(true); chordOpts[field] = field === 'bpm' ? (Math.round(+e.target.value) >= 30 && Math.round(+e.target.value) <= 260 ? String(Math.round(+e.target.value)) : '') : e.target.value; chordOpts.picks = {}; renderChords(); renderTab(); drawRoll(); renderNoteBar(); };
  }

  /* ================= editing ================= */
  function sortNotes() { cur.idea.notes.sort((a, b) => a.start - b.start); }
  function nextNote(n) { const ns = cur.idea.notes; const i = ns.indexOf(n); return i >= 0 ? ns[i + 1] || null : null; }
  function select(id, audition) {
    cur.sel = id; cur.addMode = false;
    const n = selNote();
    if (n && audition && !play.on) blip(n.midi);
    drawRoll(); renderNoteBar(); renderTab(); renderMelody(); renderSheet();
  }
  function transposeWholeSong(shift) {
    const idea = cur.idea, notes = idea.notes, lib = window.SongLib;
    if (![1, -1, 12, -12].includes(shift) || !notes.length) return;
    if (fsBusy || !$('#progress').hidden) { notice('Wait for the current analysis to finish.'); return; }
    if (notes.some((n) => n.midi + shift < 0 || n.midi + shift > 127)) {
      notice('This shift would put a note outside the MIDI range. No notes were changed.');
      return;
    }
    // Explicit Suite facts move with the melody; the recording and raw analysis stay intact.
    let nextSuite = idea.suite;
    try {
      if (idea.suite && shift % 12 !== 0) {
        const previous = suiteState(), nextKey = previous.key.name
          ? lib.transposeKey(previous.key.name, shift) : null;
        const edit = (row, field, value) => {
          if (value === row[field]) return row;
          const detail = 'Transposed ' + (shift > 0 ? '+' : '') + shift + ' semitones from ' + row[field] + ' (' + row.source + '). ';
          const originalDetail = row.sourceDetail || '';
          return { ...row, [field]: value, source: 'USER_EDITED',
            sourceDetail: detail.length + originalDetail.length <= 500 ? detail + originalDetail : originalDetail };
        };
        nextSuite = { ...idea.suite };
        if (nextKey) nextSuite.key = edit(idea.suite.key, 'name', nextKey);
        if (previous.chords.length) {
          nextSuite.chords = idea.suite.chords.map((row) =>
            edit(row, 'chord', lib.transposeChord(row.chord, shift, lib.prefersFlats(nextKey))));
        }
        window.SongSuite.validateSuite(nextSuite, lib);
      }
    } catch (e) {
      notice('The draft key or chord data could not be transposed: ' + errName(e), true);
      return;
    }
    ensureChordOpts();
    const key = chordOpts.key === 'auto' || shift % 12 === 0 ? chordOpts.key : lib.transposeKey(chordOpts.key, shift);
    const picks = shift % 12 === 0 ? chordOpts.picks :
      Object.fromEntries(Object.entries(chordOpts.picks).map(([i, chord]) =>
        [i, lib.transposeChord(chord, shift, lib.prefersFlats(key === 'auto' ? null : key))]));
    pushUndo(true);
    for (const note of notes) { note.midi += shift; note.transposed = true; }
    if (idea.suite) idea.suite = nextSuite;
    ensureChordOpts();
    chordOpts.key = key;
    chordOpts.picks = picks;
    changed(); renderAll();
    notice('Whole song transposed ' + (shift > 0 ? '+' : '') + shift + ' semitone' + (Math.abs(shift) === 1 ? '' : 's') + '.');
  }
  function act(a) {
    const ns = cur.idea.notes, n = selNote();
    const edit = (fn) => { pushUndo(); fn(); sortNotes(); changed(); renderAll(); };
    switch (a) {
      case 'up': case 'down': case 'octup': case 'octdown':
        if (!n) return;
        edit(() => { n.midi = Math.max(0, Math.min(127, n.midi + { up: 1, down: -1, octup: 12, octdown: -12 }[a])); n.edited = true; });
        blip(n.midi); break;
      case 'delete':
        if (!n) return;
        edit(() => {
          const i = ns.indexOf(n); ns.splice(i, 1);
          (cur.idea.cleared = cur.idea.cleared || []).push(SC.protectedSpan(n)); // detecting again must not bring it back
          cur.sel = (ns[i] || ns[i - 1] || {}).id || null;
        });
        break;
      case 'split': {
        if (!n) return;
        let t = cur.idea.view.cursor;
        if (!(t > n.start + 0.03 && t < n.end - 0.03)) t = (n.start + n.end) / 2;
        edit(() => {
          const b = Object.assign({}, n, { id: uid('n'), start: +t.toFixed(3), edited: true });
          n.end = +t.toFixed(3); n.edited = true;
          ns.splice(ns.indexOf(n) + 1, 0, b);
        });
        break;
      }
      case 'merge': {
        const nx = n && nextNote(n);
        if (!nx) return;
        edit(() => {
          const longer = (nx.end - nx.start) > (n.end - n.start) ? nx : n;
          const a = SC.protectedSpan(n), b = SC.protectedSpan(nx);
          n.midi = longer.midi; n.end = Math.max(n.end, nx.end); n.edited = true; n.span = [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
          ns.splice(ns.indexOf(nx), 1);
        });
        break;
      }
      case 'add': cur.addMode = !cur.addMode; cur.sel = null; drawRoll(); renderNoteBar(); break;
      case 'check': edit(() => ns.forEach((x) => (x.edited = true))); break;
      case 'undo': if (cur.undo.length) { const previous = cur.undo.pop(); cur.redo.push(snap(!!JSON.parse(previous).transpose)); applySnap(previous); keepSel(); changed(); renderAll(); } break;
      case 'redo': if (cur.redo.length) { const next = cur.redo.pop(); cur.undo.push(snap(!!JSON.parse(next).transpose)); applySnap(next); keepSel(); changed(); renderAll(); } break;
    }
  }
  // after undo or redo the chosen note stays chosen (and on the tab and fretboard) if it still exists
  function keepSel() { if (!cur.idea.notes.some((x) => x.id === cur.sel)) cur.sel = null; }
  function addNoteAt(t, midi) {
    const ns = cur.idea.notes;
    if (ns.some((x) => x.start <= t && x.end > t)) { notice('A note is already playing there. Tap a spot where no note is, or shorten that note first.'); return; }
    const after = ns.find((x) => x.start > t);
    const end = Math.min(t + 0.3, after ? after.start : cur.idea.duration || t + 0.3);
    if (end - t < 0.04) { notice('There is no room for a new note there. Shorten a neighbouring note first.'); return; }
    pushUndo();
    const n = { id: uid('n'), start: +t.toFixed(3), end: +end.toFixed(3), span: [+t.toFixed(3), +end.toFixed(3)], midi, cents: 0, conf: 1, edited: true };
    ns.push(n); sortNotes(); cur.sel = n.id; cur.addMode = false; changed(); renderAll(); blip(midi);
  }

  /* ---------- pointer handling on the note grid ---------- */
  function setupRoll() {
    const cv = $('#roll'), sc = $('#rollScroll');
    let drag = null;
    // positions along the whole recording: the space scrolls, the canvas stays pinned in view
    const spaceX = (e) => e.clientX - $('#rollSpace').getBoundingClientRect().left;
    const pos = (e) => ({ x: spaceX(e), y: e.clientY - cv.getBoundingClientRect().top });
    // Finds the note under the finger or pointer; when touch areas overlap, the nearest note wins.
    const hit = (p) => {
      let best = null, bestD = Infinity;
      for (const n of cur.idea.notes) {
        const x0 = n.start * zoom(), x1 = Math.max(x0 + 3, n.end * zoom()), y0 = yOf(n.midi) - ROW / 2;
        if (p.y >= y0 - HIT && p.y <= y0 + ROW + HIT && p.x >= x0 - 6 - HIT && p.x <= x1 + 6 + HIT) {
          const dx = p.x < x0 ? x0 - p.x : p.x > x1 ? p.x - x1 : 0;
          const dy = p.y < y0 ? y0 - p.y : p.y > y0 + ROW ? p.y - y0 - ROW : 0;
          const d = dx + dy;
          if (d < bestD) {
            const edge = touchDevice ? ((x1 - x0) > 40 ? 14 : 5) : ((x1 - x0) > 18 ? 7 : 3);
            best = { n, part: p.x < x0 + edge ? 'start' : p.x > x1 - edge ? 'end' : 'body' };
            bestD = d;
          }
        }
      }
      return best;
    };
    // One finger edits; two fingers pinch to zoom (a second finger cancels any drag and puts the note back),
    // keeping the moment between the fingers where it is on the screen.
    const fingers = new Map(); let pinch = null, pinchRaf = 0;
    const pinchDist = () => { const [a, b] = [...fingers.values()]; return Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)); };
    const pinchMid = () => { const [a, b] = [...fingers.values()]; return (a.x + b.x) / 2; };
    const applyZoom = (z, clientX, t) => {
      const zi = $('#zoom'), lo = +zi.min || 40, hi = +zi.max || 400;
      z = Math.round(Math.max(lo, Math.min(hi, z)));
      if (z === zoom()) return;
      cur.idea.view.zoom = z; zi.value = String(z);
      renderAll();
      sc.scrollLeft = Math.max(0, t * z - (clientX - sc.getBoundingClientRect().left));
    };
    const cancelDrag = () => {
      if (drag && drag.moved && drag.mode !== 'pan') { Object.assign(drag.n, drag.orig); cur.undo.pop(); sortNotes(); renderAll(); }
      drag = null;
    };
    cv.addEventListener('pointerdown', (e) => {
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 2 && e.pointerType === 'touch') {
        cancelDrag();
        const mid = pinchMid();
        pinch = { d0: pinchDist(), z0: zoom(), t: Math.max(0, (mid - $('#rollSpace').getBoundingClientRect().left) / zoom()) };
        try { cv.setPointerCapture(e.pointerId); } catch (x) {}
        return;
      }
      if (fingers.size > 1) { if (drag && drag.id !== e.pointerId) cancelDrag(); return; }
      const p = pos(e);
      const t = Math.max(0, p.x / zoom());
      const h = hit(p);
      cv.setPointerCapture(e.pointerId);
      if (h) {
        cur.idea.view.cursor = t;
        const wasSel = cur.sel === h.n.id;
        select(h.n.id, !wasSel);
        drawRuler();
        drag = { id: e.pointerId, mode: h.part, n: h.n, x: p.x, y: p.y, orig: { start: h.n.start, end: h.n.end, midi: h.n.midi, edited: h.n.edited }, moved: false };
      } else if (cur.addMode) {
        addNoteAt(t, Math.round(range.hi - (p.y - ROW / 2) / ROW));
        drag = null;
      } else {
        drag = { id: e.pointerId, mode: 'pan', x: e.clientX, y: e.clientY, sl: sc.scrollLeft, st: sc.scrollTop, moved: false, t };
      }
    });
    cv.addEventListener('pointermove', (e) => {
      if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch) {
        if (fingers.size === 2 && !pinchRaf) pinchRaf = requestAnimationFrame(() => { pinchRaf = 0; if (pinch && fingers.size === 2) applyZoom(pinch.z0 * pinchDist() / pinch.d0, pinchMid(), pinch.t); });
        return;
      }
      if (drag && drag.id !== e.pointerId) return;
      const p = pos(e);
      if (!drag) {
        const h = hit(p);
        cv.style.cursor = h ? (h.part === 'body' ? 'ns-resize' : 'ew-resize') : (cur.addMode ? 'copy' : 'default');
        return;
      }
      if (drag.mode === 'pan') {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        sc.scrollLeft = drag.sl - dx; sc.scrollTop = drag.st - dy;
        return;
      }
      const n = drag.n;
      if (!drag.moved && Math.abs(p.x - drag.x) + Math.abs(p.y - drag.y) < 4) return;
      if (!drag.moved) { pushUndo(); drag.moved = true; }
      if (drag.mode === 'body') {
        const nm = Math.max(0, Math.min(127, drag.orig.midi + Math.round((drag.y - p.y) / ROW)));
        if (nm !== n.midi) { n.midi = nm; blip(nm); }
      } else {
        const t = Math.max(0, Math.min(cur.idea.duration || 1e9, p.x / zoom()));
        const ns = cur.idea.notes, i = ns.indexOf(n);
        if (drag.mode === 'start') {
          const lo = i > 0 ? ns[i - 1].end : 0;
          n.start = +Math.min(n.end - 0.03, Math.max(lo, t)).toFixed(3);
        } else {
          const hi = ns[i + 1] ? ns[i + 1].start : (cur.idea.duration || 1e9);
          n.end = +Math.max(n.start + 0.03, Math.min(hi, t)).toFixed(3);
        }
      }
      n.edited = true;
      drawRoll(); renderNoteBar(); renderMelody(); renderSheet();
    });
    const end = (e) => {
      if (e) fingers.delete(e.pointerId);
      if (pinch) { if (!fingers.size) { pinch = null; changed(); } return; } // the zoom is kept with the idea, like the slider's
      if (drag && e && drag.id !== e.pointerId) return;
      if (drag && drag.mode === 'pan' && !drag.moved) {
        cur.idea.view.cursor = drag.t; cur.sel = null; drawRoll(); drawRuler(); renderNoteBar(); renderTab(); renderMelody(); renderSheet(); updateTimeRead(); changed();
      } else if (drag && drag.moved && drag.mode !== 'pan') { sortNotes(); changed(); renderAll(); }
      else if (drag && drag.mode === 'pan') changed();
      drag = null;
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('dblclick', (e) => {
      const p = pos(e);
      if (!hit(p)) addNoteAt(Math.max(0, p.x / zoom()), Math.round(range.hi - (p.y - ROW / 2) / ROW));
    });
    sc.addEventListener('scroll', () => { if (cur && !$('#edit').hidden) { drawRoll(); drawRuler(); $('#sheetScroll').scrollLeft = sc.scrollLeft; } }, { passive: true });
    $('#sheetScroll').addEventListener('scroll', () => { // the staff scrolls with the note grid, and back
      const sh = $('#sheetScroll');
      if (cur && !$('#edit').hidden && Math.abs(sc.scrollLeft - sh.scrollLeft) > 1) sc.scrollLeft = sh.scrollLeft;
    }, { passive: true });

    // time strip: tap to place the cursor, drag to select a phrase
    const ru = $('#ruler');
    let rd = null;
    ru.addEventListener('pointerdown', (e) => {
      ru.setPointerCapture(e.pointerId);
      const t = Math.max(0, Math.min(cur.idea.duration, spaceX(e) / zoom()));
      rd = { t0: t };
    });
    ru.addEventListener('pointermove', (e) => {
      if (!rd) return;
      const t = Math.max(0, Math.min(cur.idea.duration, spaceX(e) / zoom()));
      if (Math.abs(t - rd.t0) * zoom() > 5) { cur.region = { a: Math.min(rd.t0, t), b: Math.max(rd.t0, t) }; drawRuler(); drawRoll(); updateTimeRead(); }
    });
    const rend = (e) => {
      if (!rd) return;
      const t = Math.max(0, Math.min(cur.idea.duration, spaceX(e) / zoom()));
      if (Math.abs(t - rd.t0) * zoom() <= 5 || !cur.region) { cur.region = null; cur.idea.view.cursor = t; }
      else cur.idea.view.cursor = cur.region.a;
      rd = null; drawRuler(); drawRoll(); updateTimeRead();
    };
    ru.addEventListener('pointerup', rend);
    ru.addEventListener('pointercancel', () => (rd = null));

    $('#tab').addEventListener('click', (e) => {
      const i = e.target.getAttribute && e.target.getAttribute('data-i');
      if (i == null) return;
      const n = cur.idea.notes[+i];
      cur.idea.view.cursor = n.start;
      select(n.id, true);
      const x = n.start * zoom();
      if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = x - 60;
      drawRuler();
    });
    // tapping a note on the staff selects and plays it, like the grid, the strip and the tab
    $('#sheet').addEventListener('click', (e) => {
      const i = e.target.getAttribute && e.target.getAttribute('data-i');
      if (i == null || !cur) return;
      const n = cur.idea.notes[+i];
      if (!n) return;
      cur.idea.view.cursor = n.start;
      select(n.id, true);
      const x = n.start * zoom();
      if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = x - 60;
      drawRuler();
    });
    // tapping a piano key hears that pitch and selects the first melody note on it, if any
    $('#keys').addEventListener('click', (e) => {
      const m = e.target.closest && e.target.closest('g[data-m]');
      if (!m || !cur) return;
      const midi = +m.dataset.m;
      const n = cur.idea.notes.find((x) => x.midi === midi);
      if (n) select(n.id, true); else blip(midi);
    });
  }
  function updateTimeRead() {
    if (!cur) return;
    const r = cur.region;
    $('#timeRead').textContent = (play.on ? fmtTime(play.t) : fmtTime(cur.idea.view.cursor)) + ' / ' + fmtTime(cur.idea.duration) + (r ? `  (selection ${fmtTime(r.a)}–${fmtTime(r.b)})` : '');
  }

  /* ================= playback ================= */
  const play = { on: false, mode: '', t: 0, oscs: [], raf: 0, noteId: null };
  /* Playback sounds: small voices synthesized in the browser — approximations, not recordings —
     so they work offline with no samples or services. gm is the matching General MIDI program for
     MIDI export (piano 0, acoustic guitar 24, trumpet 56, flute 73; the basic sound keeps the
     guitar program the exports always used). */
  const INSTRUMENTS = {
    basic: { label: 'Basic', gm: 25 },
    piano: { label: 'Piano', gm: 0 },
    guitar: { label: 'Acoustic guitar', gm: 24 },
    trumpet: { label: 'Trumpet', gm: 56 },
    flute: { label: 'Flute', gm: 73 },
  };
  const instr = () => (INSTRUMENTS[$('#instr').value] ? $('#instr').value : 'basic');
  function voiceNote(c, midi, when, dur, gainV, instrument) {
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    const g = c.createGain(); g.gain.value = 0;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.value = instrument === 'trumpet' ? 4200 : instrument === 'flute' ? 5200 : instrument === 'guitar' ? 3200 : 2600;
    g.connect(lp); lp.connect(c.destination);
    const peak = gainV || 0.22, end = when + Math.max(0.05, dur);
    const attack = instrument === 'trumpet' ? 0.06 : instrument === 'flute' ? 0.09 : 0.012;
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(peak, when + attack);
    g.gain.setValueAtTime(peak, Math.max(when + attack + 0.001, end - 0.03));
    g.gain.linearRampToValueAtTime(0, end + 0.05);
    const oscs = [];
    const tone = (type, freq, g0, decayTo) => {
      const o = c.createOscillator(), og = c.createGain();
      o.type = type; o.frequency.value = freq;
      og.gain.setValueAtTime(g0, when);
      og.gain.exponentialRampToValueAtTime(Math.max(0.0006, g0 * (decayTo == null ? 0.9 : decayTo)), Math.max(when + 0.05, end));
      o.connect(og); og.connect(g); o.start(when); o.stop(end + 0.08); oscs.push(o);
    };
    const vibrato = (rate, amt) => {
      const v = c.createOscillator(), vg = c.createGain();
      v.frequency.value = rate; vg.gain.value = f * amt;
      v.connect(vg); oscs.forEach((o) => vg.connect(o.frequency));
      v.start(when); v.stop(end + 0.08); oscs.push(v);
    };
    /* Each instrument's partials [oscillator type, frequency multiple, relative level, decay].
       Levels are normalized below so every instrument plays at the same peak loudness and none
       clips when its partials sum. */
    const PARTS = {
      piano: [['triangle', 1, 1, 0.2], ['sine', 2, 0.32, 0.1], ['sine', 3.01, 0.12, 0.05], ['sine', 4.2, 0.05, 0.03]],
      guitar: [['triangle', 1, 1, 0.32], ['triangle', 2.01, 0.38, 0.18], ['sine', 3.02, 0.16, 0.1], ['sine', 4.05, 0.07, 0.05]],
      trumpet: [['sawtooth', 1, 1, 0.75], ['sawtooth', 2, 0.24, 0.5]],
      flute: [['sine', 1, 1, 0.85], ['sine', 2, 0.09, 0.3]],
      basic: [['triangle', 1, 1, 0.9], ['sine', 2, 0.18, 0.9]],
    };
    const parts = PARTS[instrument] || PARTS.basic;
    const sum = parts.reduce((a, p) => a + p[2], 0);
    // The partials share out a level of 1; the envelope above applies the note's peak, once.
    for (const [type, mult, rel, decayTo] of parts) tone(type, f * mult, rel / sum, decayTo);
    if (instrument === 'trumpet') vibrato(5.5, 0.006);
    else if (instrument === 'flute') vibrato(5, 0.004);
    return oscs;
  }
  // A soft strummed chord: the root low, the three chord notes above it
  function chordVoice(c, pcs, when, dur) {
    const end = when + Math.max(0.12, dur), bus = c.createGain(), lp = c.createBiquadFilter(), out = [];
    lp.type = 'lowpass'; lp.frequency.value = 1500; bus.connect(lp); lp.connect(c.destination);
    bus.gain.setValueAtTime(0, when); bus.gain.linearRampToValueAtTime(1, when + 0.03);
    bus.gain.setValueAtTime(1, Math.max(when + 0.04, end - 0.1)); bus.gain.linearRampToValueAtTime(0, end + 0.03);
    const tone = (midi, type, gain, at) => {
      const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(gain, at + 0.015); g.gain.exponentialRampToValueAtTime(gain * 0.45, Math.max(at + 0.05, end));
      o.connect(g); g.connect(bus); o.start(at); o.stop(end + 0.06); out.push(o);
    };
    tone(40 + ((pcs[0] - 4 + 12) % 12), 'sine', 0.1, when);
    pcs.forEach((pc, i) => tone(52 + ((pc - 4 + 12) % 12), 'triangle', 0.045, when + 0.012 * (i + 1)));
    return out;
  }
  function blip(midi) { try { if (!Rec.active) audioSession('playback'); const c = ctx(); voiceNote(c, midi, c.currentTime + 0.01, 0.32, 0.2, instr()); } catch (e) {} }

  async function startPlayback(mode, opts) {
    if (!cur) return;
    const chords = opts && opts.chords;
    const whole = opts && opts.whole;
    stopPlayback();
    audioSession('playback');
    const c = ctx();
    const resumed = c.resume().catch(() => {}); // not awaited yet: the recording must start inside the tap (iPhone)
    const dur = cur.idea.duration || (cur.audioEl ? cur.audioEl.duration : 0) || 0;
    const r = whole ? null : cur.region;
    let from = whole ? 0 : r ? r.a : cur.idea.view.cursor || 0;
    if (from >= dur - 0.05) from = 0;
    const to = r ? r.b : dur;
    const speed = +$('#speed').value;
    const wantOrig = mode !== 'notes' && mode !== 'chords' && cur.audioEl; // 'chords': the chord track alone
    const wantNotes = mode !== 'orig' && mode !== 'chords';
    const gen = play.gen = (play.gen || 0) + 1; // a newer tap on Play makes this one stand down quietly
    Object.assign(play, { on: true, mode, from, to, speed, t: from, oscs: [], startCtx: 0, chords: chords || null });
    if (wantOrig) {
      const el = cur.audioEl;
      el.playbackRate = speed; el.volume = mode === 'both' ? 0.75 : 1;
      let started;
      try { el.currentTime = from; started = el.play(); } catch (e) { started = Promise.reject(e); }
      try { await started; } catch (e) {
        if (gen !== play.gen || !play.on) return; // replaced or stopped meanwhile: not an error
        notice('This browser could not play the recording (' + errName(e) + '). Tap play again.'); stopPlayback(); return;
      }
      if (gen !== play.gen) return;
      if (!play.on) { el.pause(); return; }
    }
    await resumed;
    if (gen !== play.gen || !play.on) return;
    if (wantNotes) {
      const base = c.currentTime + 0.04;
      const offset = wantOrig ? cur.audioEl.currentTime - from : 0;
      play.startCtx = base - offset / speed;
      for (const n of cur.idea.notes) {
        if (n.end <= from || n.start >= to) continue;
        const s = Math.max(n.start, from), e = Math.min(n.end, to);
        const when = play.startCtx + (s - from) / speed;
        if (when + (e - s) / speed < c.currentTime) continue;
        play.oscs.push(...voiceNote(c, n.midi, Math.max(c.currentTime, when), (e - s) / speed, mode === 'both' ? 0.16 : 0.22, instr()));
      }
    } else play.startCtx = c.currentTime + 0.04; // the same start the chords get when nothing else plays
    if (chords) {
      // the chords follow the same clock as the notes (or the recording)
      const t0 = wantNotes ? play.startCtx : c.currentTime + 0.04 - (wantOrig ? cur.audioEl.currentTime - from : 0) / speed;
      for (const sg of chords) {
        if (sg.end <= from || sg.start >= to) continue;
        const s = Math.max(sg.start, from), e = Math.min(sg.end, to), when = t0 + (s - from) / speed;
        if (when + (e - s) / speed < c.currentTime) continue;
        play.oscs.push(...chordVoice(c, sg.pcs, Math.max(c.currentTime, when), (e - s) / speed));
      }
    }
    const loopFn = () => {
      if (!play.on) return;
      play.t = wantOrig ? cur.audioEl.currentTime : play.from + (c.currentTime - play.startCtx) * play.speed;
      const n = cur.idea.notes.find((x) => play.t >= x.start && play.t < x.end);
      const nid = n ? n.id : null;
      if (nid !== play.noteId) { play.noteId = nid; renderTab(); renderMelody(); renderSheet(); }
      if (play.chords) chordNow(play.t);
      drawRoll(); drawRuler(); updateTimeRead();
      const sc = $('#rollScroll'), x = play.t * zoom();
      if (x > sc.scrollLeft + sc.clientWidth - 40 || x < sc.scrollLeft) sc.scrollLeft = x - 40;
      if (play.t >= play.to - 0.01 || (wantOrig && cur.audioEl.ended)) {
        if (!whole && $('#loop').checked && cur.region) { startPlayback(mode, chords ? { chords } : undefined); return; }
        stopPlayback(); return;
      }
      play.raf = requestAnimationFrame(loopFn);
    };
    play.raf = requestAnimationFrame(loopFn);
  }
  function stopPlayback() {
    cancelAnimationFrame(play.raf);
    for (const o of play.oscs) { try { o.stop(); } catch (e) {} }
    play.oscs = [];
    if (cur && cur.audioEl) { try { cur.audioEl.pause(); } catch (e) {} }
    const was = play.on;
    play.on = false; play.noteId = null; play.chords = null; chordNow(null);
    if (was && cur) { drawRoll(); drawRuler(); renderTab(); renderMelody(); renderSheet(); updateTimeRead(); }
  }

  /* ================= Suite lanes 1–2 (local capture and draft notation) =================
     Explicit facts only: this card never reads the chord card's automatic tempo/key/chord guesses.
     Author: Vibe Computer Code, 2026-12-18. */
  function suiteState() { return window.SongSuite.normalizeSuite(cur.idea, window.SongLib); }
  function suiteBusy() { return fsBusy || !$('#progress').hidden; }
  function renderSuite() {
    if (!cur || !$('#suiteCard')) return;
    const bpm = $('#suiteBpm'), beats = $('#suiteBeats'), key = $('#suiteKey');
    let s;
    try { s = suiteState(); }
    catch (e) {
      $('#suiteStatus').textContent = 'Suite facts are damaged: ' + errName(e) + ' No package was created; restore a checked copy or correct the imported data.';
      $('#suiteCapture').disabled = $('#suiteNotation').disabled = $('#suiteUseFsChords').disabled = true;
      $('#suiteBpmDown').disabled = $('#suiteBpmUp').disabled = true;
      return;
    }
    if (!key.dataset.ready) {
      for (const k of CHORD_KEYS) key.appendChild(Object.assign(document.createElement('option'), { value: k, textContent: k.endsWith('m') ? k.slice(0, -1) + ' minor' : k + ' major' }));
      key.dataset.ready = '1';
    }
    const keyName = s.key.name || '';
    // A valid imported spelling outside the short chord-card list still gets its own option;
    // assigning select.value must never silently turn it into a blank/pending key on the next edit.
    for (const option of Array.from(key.options)) if (option.dataset.importedSpelling === '1') option.remove();
    if (keyName && !Array.from(key.options).some((o) => o.value === keyName)) {
      const option = Object.assign(document.createElement('option'), { value: keyName, textContent: keyName + ' (imported spelling)' });
      option.dataset.importedSpelling = '1'; key.appendChild(option);
    }
    if (document.activeElement !== bpm) bpm.value = s.tempo.bpm == null ? '' : String(s.tempo.bpm);
    if (document.activeElement !== beats) beats.value = String(s.tempo.beatsPerBar || 4);
    key.value = keyName;
    const tempo = s.tempo.status === 'PENDING_ANALYSIS' ? 'Tempo: PENDING (not guessed).' : `Tempo: ${s.tempo.bpm} BPM, ${s.tempo.beatsPerBar} beats/bar (${s.tempo.source}).`;
    const keyWords = s.key.status === 'PENDING_ANALYSIS' ? 'Key: PENDING (not guessed).' : `Key: ${s.key.name} (${s.key.source}).`;
    const chords = !s.chords.length ? 'Chords: PENDING.' : `Chords: ${s.chords.length} draft row(s); review required.`;
    $('#suiteStatus').textContent = tempo + ' ' + keyWords + ' ' + chords + ' Accuracy is DO NOT KNOW until listening and human notation review.';
    $('#suiteUseFsChords').disabled = !(fsTrack.id === cur.idea.id && fsTrack.segs.some((x) => x.chord !== 'N'));
    $('#suiteBpmDown').disabled = $('#suiteBpmUp').disabled = s.tempo.bpm == null;
    $('#suiteCapture').disabled = $('#suiteNotation').disabled = suiteBusy();
  }
  function saveSuiteInputs(event) {
    let before;
    try { before = suiteState(); }
    catch (e) { notice('Suite facts were not saved because the stored data is damaged: ' + errName(e), true); return; }
    const field = event && event.target ? event.target.id : 'suiteBpm';
    const raw = $('#suiteBpm').value.trim(), bpm = raw === '' ? null : Number(raw);
    const beatsPerBar = Number($('#suiteBeats').value), keyName = $('#suiteKey').value || null;
    const sameTempo = before.tempo.bpm === bpm && before.tempo.beatsPerBar === beatsPerBar, sameKey = before.key.name === keyName;
    const tempoSource = sameTempo ? before.tempo.source : (!before.tempo.bpm || before.tempo.source === 'USER_ENTERED' ? 'USER_ENTERED' : 'USER_EDITED');
    const tempoDetail = sameTempo ? before.tempo.sourceDetail : (before.tempo.bpm == null ? '' :
      'Edited from ' + before.tempo.source + (before.tempo.sourceDetail ? ': ' + before.tempo.sourceDetail : ''));
    const keySource = sameKey ? before.key.source : (!before.key.name || before.key.source === 'USER_ENTERED' ? 'USER_ENTERED' : 'USER_EDITED');
    const keyDetail = sameKey ? before.key.sourceDetail : (before.key.name == null ? '' :
      'Edited from ' + before.key.source + (before.key.sourceDetail ? ': ' + before.key.sourceDetail : ''));
    const next = {
      key: keyName ? { name: keyName, source: keySource, sourceDetail: keyDetail } :
        { name: null, source: null, sourceDetail: '' },
      chords: before.chords
    };
    const stored = cur.idea.suite && typeof cur.idea.suite === 'object' ? cur.idea.suite : null;
    const hasStoredTempo = stored && Object.prototype.hasOwnProperty.call(stored, 'tempo');
    // Editing only the key must not turn an idea.beat fallback into a new stored tempo fact.
    if (hasStoredTempo || field === 'suiteBpm' || field === 'suiteBeats') next.tempo = bpm == null ?
      { bpm: null, beatsPerBar: null, origin: null, source: null, sourceDetail: '' } : {
        bpm, beatsPerBar, origin: sameTempo ? before.tempo.origin : null,
        source: tempoSource, sourceDetail: tempoDetail };
    try { window.SongSuite.validateSuite(next, window.SongLib); }
    catch (e) { notice('Suite facts were not saved: ' + e.message, true); renderSuite(); return; }
    if (!sameKey) pushUndo(true);
    cur.idea.suite = next; changed(); renderSuite(); renderNoteBar();
  }
  function bumpSuiteTempo(delta) {
    let s;
    try { s = suiteState(); }
    catch (e) { notice('Suite tempo was not changed because the stored data is damaged: ' + errName(e), true); return; }
    if (s.tempo.bpm == null) { notice('Enter an explicit tempo first. The Suite will not choose one for you.'); return; }
    $('#suiteBpm').value = String(Math.max(30, Math.min(260, s.tempo.bpm + delta)));
    saveSuiteInputs();
  }
  function useFsChordsForSuite() {
    if (fsTrack.id !== cur.idea.id || !fsTrack.segs.some((x) => x.chord !== 'N')) { notice('Find the full-song chord track first.'); return; }
    let before;
    try { before = suiteState(); }
    catch (e) { notice('The chord track was not copied because the stored Suite data is damaged: ' + errName(e), true); return; }
    const chords = fsTrack.segs.filter((x) => x.chord !== 'N').map((x) => ({ start: x.start, end: x.end, chord: x.chord,
      source: fsTrack.edited ? 'USER_EDITED' : 'LOCAL_DETECTION_DRAFT', sourceDetail: 'Full-song prototype chord track; not a trained transcription' }));
    const next = { key: { name: before.key.name, source: before.key.source, sourceDetail: before.key.sourceDetail }, chords };
    const stored = cur.idea.suite && typeof cur.idea.suite === 'object' ? cur.idea.suite : null;
    if (stored && Object.prototype.hasOwnProperty.call(stored, 'tempo')) next.tempo = { bpm: before.tempo.bpm, beatsPerBar: before.tempo.beatsPerBar,
      origin: before.tempo.origin, source: before.tempo.source, sourceDetail: before.tempo.sourceDetail };
    try { window.SongSuite.validateSuite(next, window.SongLib); }
    catch (e) { notice('The chord track could not be copied into the Suite: ' + e.message, true); return; }
    pushUndo(true);
    cur.idea.suite = next; changed(); renderSuite(); renderNoteBar();
    notice('Copied ' + chords.length + ' chord row(s) into this idea as a draft. The full-song track and recording are unchanged; review the chords before using them.');
  }
  async function exportSuiteCapture() {
    if (suiteBusy()) { notice('Wait until the current analysis finishes, then make the Suite package.'); return; }
    await saveNow();
    try {
      if (!(await recordingOk(cur.idea, 'the Suite capture package was not created'))) return;
      const st = await storedAudio(cur.idea.id, cur.idea.audioCrc, cur.idea.audioSize, cur.idea.audioSha256);
      const au = await store.get('audio', cur.idea.id);
      if (!au || !au.buf) throw new Error('the original recording is missing');
      const pkg = window.SongSuite.capturePackage({ idea: cur.idea, audio: { buf: au.buf, name: au.name, mime: au.mime },
        expectedSha256: st.sha, suite: suiteState(), sc: SC, lib: window.SongLib, now: Date.now(), appVersion: VERSION });
      const pending = pkg.manifest.pendingAnalysis.join(', ') || 'none';
      deliver(pkg.blob, safeName(cur.idea.title) + ' - Lane 1 capture.zip',
        'Capture package download requested. Original audio is byte-for-byte; pending fields: ' + pending + '. Accuracy is DO NOT KNOW until review.', true);
    } catch (e) { notice('Capture package was not created: ' + errName(e), true); }
  }
  async function exportSuiteNotation() {
    if (suiteBusy()) { notice('Wait until the current analysis finishes, then make the Suite package.'); return; }
    await saveNow();
    try {
      if (!(await recordingOk(cur.idea, 'the Suite notation package was not created'))) return;
      const st = await storedAudio(cur.idea.id, cur.idea.audioCrc, cur.idea.audioSize, cur.idea.audioSha256), au = await store.get('audio', cur.idea.id);
      if (!au || !au.buf) throw new Error('the original recording is missing');
      const pkg = window.SongSuite.notationPackage({ idea: cur.idea, suite: suiteState(), sc: SC, lib: window.SongLib,
        audioSha256: st.sha, audioName: au.name, audioBytes: au.buf.byteLength, now: Date.now(), appVersion: VERSION,
        program: INSTRUMENTS[instr()].gm });
      deliver(pkg.blob, safeName(cur.idea.title) + ' - Lane 2 notation draft.zip',
        'Notation draft download requested: chord sheet, lead and full single-line MusicXML, and melody-only MIDI. Accuracy is DO NOT KNOW until listening and a human reader’s review.', true);
    } catch (e) {
      notice(e instanceof window.SongSuite.PendingAnalysisError ? e.message + ' Enter them in the Suite card; automatic chord-card guesses are not used.' : 'Notation package was not created: ' + errName(e), true);
    }
  }

  /* ================= exports ================= */
  async function exportAudio() {
    const au = await store.get('audio', cur.idea.id);
    if (!au) { notice('The original recording is missing.'); return; }
    deliver(new Blob([au.buf], { type: au.mime || 'application/octet-stream' }), au.name || safeName(cur.idea.title) + '.wav');
  }
  function exportMidi() {
    if (!cur.idea.notes.length) { notice('There are no notes to export yet.'); return; }
    deliver(new Blob([SC.midiFile(cur.idea.notes, 0, INSTRUMENTS[instr()].gm)], { type: 'audio/midi' }), safeName(cur.idea.title) + '.mid');
  }
  function exportTab() {
    if (!cur.idea.notes.length) { notice('There are no notes to export yet.'); return; }
    const { k, frets, g } = tabData();
    const txt = cur.idea.title + '\n' + SC.textTab(cur.idea.notes, frets, k, g);
    deliver(new Blob([txt], { type: 'text/plain' }), safeName(cur.idea.title) + ' - tab.txt');
  }
  /* Sheet music for notation programs: the notes as corrected, the rhythm rounded to sixteenths at
     the tempo and bar length shown under "Chords that could go with it", with its chords. */
  function exportXml() {
    if (!cur.idea.notes.length) { notice('There are no notes to export yet.'); return; }
    ensureChordOpts();
    const r = cur.idea.notes.length >= 4 ? chordResult() : null;
    const x = window.SongLib.musicXML(cur.idea.notes, { title: cur.idea.title, bpm: (r && r.bpm) || (sungBeat() || {}).bpm || +chordOpts.bpm || 100, beatsPerBar: +(chordOpts.beats || 4), key: r ? r.key : '', chords: r ? r.segments : [], origin: sungBeat() ? 0 : null });
    deliver(new Blob([x.xml], { type: 'application/vnd.recordare.musicxml+xml' }), safeName(cur.idea.title) + '.musicxml',
      `Sheet music for MuseScore, Finale, Sibelius or Dorico: ${x.measures} bar${x.measures === 1 ? '' : 's'} at ${x.bpm} BPM. The notes are as you corrected them; the rhythm is rounded to sixteenth notes, so check it (set the tempo and bar length under “Chords that could go with it”).`);
  }
  /* Joining and keeping part build a new recording from stored ones, and give it its own check value:
     so first make sure each stored recording is exactly the one its idea was saved with, or a damaged
     recording would come out looking saved and checked. */
  async function recordingOk(idea, what) {
    const st = await storedAudio(idea.id, idea.audioCrc, idea.audioSize, idea.audioSha256);
    if (st.state === 'ok') return true;
    notice(`The recording of “${idea.title}” ${st.state === 'missing' ? 'is not on this device' : st.state === 'unreadable' ? 'could not be read on this device' : 'no longer matches the check value it was saved with (it has been damaged on this device; a checked backup can put it back)'}, so ${what}`, true);
    return false;
  }
  /* Joining two ideas (a verse hum and a chorus hum, say): a new idea with this recording, half a
     second of silence, then the other one, and both sets of notes (corrections, deletions and the sung
     line moved along with them). Both ideas stay exactly as they are. */
  async function joinIdeas() {
    await saveNow();
    const a = cur.idea, otherId = await core.lib.pickIdea('Join with which idea? It goes after this one.', a.id);
    if (!otherId) return;
    const b = await store.get('ideas', otherId);
    for (const x of [a, b]) if (!(await recordingOk(x, 'they could not be joined. Both are unchanged.'))) return;
    let da, db;
    try { da = await decodeAudio(a.id); db = await decodeAudio(b.id); } catch (e) { notice('One of the two recordings could not be read on this device (' + errName(e) + '), so they could not be joined. Both are unchanged.', true); return; }
    const sr = da.sr, gap = 0.5, offset = da.duration + gap, at = Math.round(offset * sr);
    const pcm = new Float32Array(at + db.mono.length);
    pcm.set(da.mono, 0); pcm.set(db.mono, at);
    const wav = SC.encodeWav(SC.floatToInt16(pcm), sr), crc = SC.crc32(new Uint8Array(wav));
    if (wav.byteLength > window.SongLib.LIMITS.binaryBytes) { notice('Joined, the two recordings would be over the 128 MB limit a backup can hold, so they were not joined. Both are unchanged.', true); return; }
    const move = (n, d) => Object.assign({}, n, { id: uid('n'), start: +(n.start + d).toFixed(3), end: +(n.end + d).toFixed(3) }, SC.validSpan(n.span) ? { span: [+(n.span[0] + d).toFixed(3), +(n.span[1] + d).toFixed(3)] } : {});
    let line = null;
    if (a.line && b.line && a.line.hop === b.line.hop) { // the sung lines too, when both were measured the same way
      const m = a.line.m.slice(), start = Math.round((offset + b.line.t0 - a.line.t0) / a.line.hop);
      while (m.length < start) m.push(null);
      line = { t0: a.line.t0, hop: a.line.hop, m: m.concat(b.line.m) };
    }
    const idea = newIdea({
      title: `${a.title} + ${b.title}`.slice(0, 80), source: 'join', joinedFrom: [a.id, b.id], audioName: safeName(a.title) + ' + ' + safeName(b.title) + '.wav', audioMime: 'audio/wav',
      audioSize: wav.byteLength, audioCrc: crc, audioSha256: SC.sha256(new Uint8Array(wav)), duration: pcm.length / sr, notes: a.notes.map((n) => move(n, 0)).concat(b.notes.map((n) => move(n, offset))),
      cleared: (a.cleared || []).concat((b.cleared || []).map((c) => [+(c[0] + offset).toFixed(3), +(c[1] + offset).toFixed(3)])), line,
      tuningCents: a.tuningCents, sensitivity: a.sensitivity, octaveMode: a.octaveMode, ...(a.ornaments === true ? { ornaments: true } : {}), ...(a.vocalFocus === true ? { vocalFocus: true } : {}), analyzedAt: a.analyzedAt && b.analyzedAt ? Date.now() : 0,
    });
    if (a.guitar) idea.guitar = Object.assign({}, a.guitar);
    if (a.fingering) idea.fingering = a.fingering;
    try {
      await txn(['ideas', 'audio'], (t) => { t.objectStore('audio').put({ buf: wav, mime: 'audio/wav', name: idea.audioName }, idea.id); t.objectStore('ideas').put(idea); });
      const back = await storedAudio(idea.id, crc, wav.byteLength);
      if (back.state !== 'ok') throw new Error('the saved recording did not match when read back');
    } catch (e) {
      try { await txn(['ideas', 'audio'], (t) => { t.objectStore('ideas').delete(idea.id); t.objectStore('audio').delete(idea.id); }); } catch (x) {}
      notice('The joined idea could not be saved on this device (' + errName(e) + '). Both ideas are unchanged.', true);
      return;
    }
    await openIdea(idea.id);
    notice(`Joined: “${a.title}”, then “${b.title}” (${fmtClock(da.duration)} + ${fmtClock(db.duration)}), as a new idea with all ${idea.notes.length} notes and your corrections. Both originals are unchanged.`);
  }
  /* Keeping part of an idea (the good take in a long voice memo, say): a new idea with just that stretch
     of the recording and the notes in it (corrections, deletions and the sung line cut to it and moved to
     the start). This idea stays exactly as it is. */
  async function keepPart() {
    await saveNow();
    const a = cur.idea, r = cur.region;
    let dur = a.duration || 0;
    if (!dur) { try { const st0 = await store.get('audio', a.id), w0 = st0 && SC.wavInfo(st0.buf); if (w0) dur = w0.duration; } catch (e) {} } // an imported WAV too long to analyse has no measured length yet
    const from0 = r ? r.a : Math.min(cur.idea.view.cursor || 0, Math.max(0, dur - 1)), to0 = r ? r.b : dur;
    const num = (id, v) => Object.assign(document.createElement('input'), { id, value: fmtTime(v), autocomplete: 'off', size: 7 });
    const secs = (x) => { const m = /^\s*(?:(\d+):)?(\d+(?:[.,]\d*)?)\s*$/.exec(x); return m ? (+(m[1] || 0)) * 60 + +m[2].replace(',', '.') : NaN; }; // 1:05.2 or 65.2
    const box = document.createElement('div'), f = num('kpFrom', from0), t = num('kpTo', to0);
    const lab = (txt, inp) => { const l = document.createElement('label'); l.className = 'kp-field'; l.append(txt, inp); return l; };
    const p = document.createElement('p');
    p.textContent = `Choose the stretch to keep, as minutes:seconds or just seconds (this recording is ${fmtTime(dur)} long). It becomes a new idea with the notes in it and your corrections; “${a.title}” stays as it is.` + (r ? '' : ' Tip: drag along the time strip above the notes to choose it there first.');
    box.append(p, lab('From ', f), lab(' to ', t));
    const go = await core.lib.modal('Keep part as a new idea', box, [{ label: 'Cancel', value: false }, { label: 'Make the new idea', value: true, primary: true }]);
    if (!go) return;
    const exact = (inp, v) => inp.value === fmtTime(v) ? v : secs(inp.value); // a time strip selection is used exactly unless retyped
    const A = Math.max(0, exact(f, from0));
    let B = Math.min(dur, exact(t, to0));
    if (!Number.isFinite(A) || !Number.isFinite(B)) { notice('The times could not be read. Write them like 0:12.5 or 12.5. Nothing was made.'); return; }
    if (!(B - A >= 0.3)) { notice('Choose a part at least a third of a second long (the “to” time after the “from” time). Nothing was made.'); return; }
    if (!(await recordingOk(a, 'no part was made. It is unchanged.'))) return;
    let d;
    // A plain WAV (every recording made in Song Catcher) is cut straight from its bytes: exact, and possible even for
    // a recording too long to decode on this device. Other files (an imported voice memo) are decoded first.
    const stored = await store.get('audio', a.id), wi = stored && SC.wavInfo(stored.buf);
    let wav, len;
    if (wi) {
      B = Math.min(B, wi.duration);
      if (!(B - A >= 0.3)) { notice('That part is past the end of the recording. Nothing was made.'); return; }
      const sl = SC.wavSlice(stored.buf, A, B); wav = sl.buf; len = sl.frames / sl.sr;
    } else {
      try { d = await decodeAudio(a.id); } catch (e) { notice('This recording could not be read on this device (' + (e && e.message === 'audio-limit' ? 'it is too long to decode here' : errName(e)) + '), so no part was made. It is unchanged.', true); return; }
      B = Math.min(B, d.duration); // (a decoder can give a little less sound than was measured when the idea was made)
      if (!(B - A >= 0.3)) { notice('That part is past the end of the recording as it plays on this device. Nothing was made.'); return; }
      const sr = d.sr, i0 = Math.round(A * sr), i1 = Math.min(d.mono.length, Math.round(B * sr));
      const pcm = d.mono.slice(i0, i1); len = pcm.length / sr;
      wav = SC.encodeWav(SC.floatToInt16(pcm), sr);
    }
    if (wav.byteLength > window.SongLib.LIMITS.binaryBytes) { notice('That part would be over the 128 MB limit a backup can hold, so it was not made. Choose a shorter stretch. The original is unchanged.', true); return; }
    const crc = SC.crc32(new Uint8Array(wav));
    const cut = (x) => +Math.min(len, Math.max(0, x - A)).toFixed(3);
    const notes = [];
    const keepClear = []; // where a corrected note left out of the part had protected time inside it
    for (const n of a.notes) {
      const s = Math.max(n.start, A), e = Math.min(n.end, B);
      if (e - s < 0.05 || cut(e) - cut(s) < 0.05) { // outside the part, or only a sliver of it inside
        if (n.edited || n.transposed) { const ps = SC.protectedSpan(n), x0 = Math.max(ps[0], A), x1 = Math.min(ps[1], B); if (x1 > x0) keepClear.push([cut(x0), cut(x1)]); }
        continue;
      }
      const m = Object.assign({}, n, { id: uid('n'), start: cut(s), end: cut(e) });
      if (SC.validSpan(n.span)) { const ps = Math.max(n.span[0], A), pe = Math.min(n.span[1], B); m.span = pe > ps ? [cut(Math.min(ps, s)), cut(Math.max(pe, e))] : [cut(s), cut(e)]; }
      notes.push(m);
    }
    const cleared = (a.cleared || []).map((c) => [Math.max(c[0], A), Math.min(c[1], B)]).filter((c) => c[1] > c[0]).map((c) => [cut(c[0]), cut(c[1])]).concat(keepClear.filter((c) => c[1] > c[0]));
    let line = null;
    if (a.line && a.line.hop > 0 && Array.isArray(a.line.m)) {
      const j0 = Math.max(0, Math.ceil((A - a.line.t0) / a.line.hop)), j1 = Math.floor((B - a.line.t0) / a.line.hop);
      if (j1 >= j0) line = { t0: +(a.line.t0 + j0 * a.line.hop - A).toFixed(4), hop: a.line.hop, m: a.line.m.slice(j0, j1 + 1) };
    }
    const span = `${fmtTime(A)}–${fmtTime(B)}`;
    const idea = newIdea({
      title: `${a.title} (${span})`.slice(0, 80), source: 'part', partOf: { id: a.id, from: +A.toFixed(3), to: +B.toFixed(3) }, audioName: safeName(a.title) + ' part.wav', audioMime: 'audio/wav',
      audioSize: wav.byteLength, audioCrc: crc, audioSha256: SC.sha256(new Uint8Array(wav)), duration: len, notes, cleared, line,
      tuningCents: a.tuningCents, sensitivity: a.sensitivity, octaveMode: a.octaveMode, ...(a.ornaments === true ? { ornaments: true } : {}), ...(a.vocalFocus === true ? { vocalFocus: true } : {}), analyzedAt: a.analyzedAt ? Date.now() : 0, // (never analysed, e.g. too long: the part is analysed when it opens)
    });
    if (a.guitar) idea.guitar = Object.assign({}, a.guitar);
    if (a.fingering) idea.fingering = a.fingering;
    try {
      await txn(['ideas', 'audio'], (tx) => { tx.objectStore('audio').put({ buf: wav, mime: 'audio/wav', name: idea.audioName }, idea.id); tx.objectStore('ideas').put(idea); });
      const back = await storedAudio(idea.id, crc, wav.byteLength);
      if (back.state !== 'ok') throw new Error('the saved recording did not match when read back');
    } catch (e) {
      try { await txn(['ideas', 'audio'], (tx) => { tx.objectStore('ideas').delete(idea.id); tx.objectStore('audio').delete(idea.id); }); } catch (x) {}
      notice('The new idea could not be saved on this device (' + errName(e) + '). “' + a.title + '” is unchanged.', true);
      return;
    }
    await openIdea(idea.id);
    notice(`Kept ${span} of “${a.title}” as a new idea (${fmtTime(len)}, ${plural(notes.length, 'note')} with your corrections). The original is unchanged.`);
  }
  async function deleteIdea() {
    const id = cur.idea.id;
    const songs = (await store.all('songs')).filter((s) => (s.recordingIds || []).includes(id));
    const also = songs.length ? ` It is a recording of ${quoteList(songs.map((s) => s.title))}; ${songs.length === 1 ? 'that song keeps' : 'those songs keep'} everything else.` : '';
    if (!confirm(`Delete “${cur.idea.title}” from this browser? This removes the recording and notes from Song Catcher.${also} Any copies you exported are not affected.`)) return;
    stopPlayback();
    await txn(['ideas', 'audio'], (t) => { t.objectStore('ideas').delete(id); t.objectStore('audio').delete(id); });
    // Songs no longer point to a recording that is gone, and their history says what happened.
    for (const s of songs) {
      s.recordingIds = s.recordingIds.filter((x) => x !== id);
      s.history = (s.history || []).concat({ id: uid('h'), at: Date.now(), kind: 'note', text: `Recording “${cur.idea.title}” deleted` });
      s.updatedAt = Date.now();
      await store.put('songs', s);
    }
    for (const f of core.onIdeaDeleted) { try { f(id); } catch (e) {} }
    cur = null;
    await renderHome(); show('home');
  }

  /* ================= wiring ================= */
  function wire() {
    $('#ver').textContent = VERSION;
    $('#goHome').onclick = () => { if (!busy()) navigate('capture'); };
    for (const b of document.querySelectorAll('#nav [data-tab]')) b.onclick = () => navigate(b.dataset.tab);
    $('#btnRecord').onclick = startRecording;
    $('#btnStop').onclick = () => stopRecording('user');
    $('#fileAudio').onchange = (e) => { importAudio(e.target.files[0]); e.target.value = ''; };
    $('#fileRestore').onchange = (e) => { restoreFile(e.target.files[0]); e.target.value = ''; };
    $('#btnBackup').onclick = exportBackup;
    $('#title').oninput = (e) => { cur.idea.title = e.target.value || 'Song idea'; changed(); };
    $('#pOrig').onclick = () => startPlayback('orig');
    $('#pNotes').onclick = () => startPlayback('notes');
    $('#transposePlay').onclick = () => startPlayback('notes', { whole: true });
    $('#transposeStop').onclick = stopPlayback;
    $('#pBoth').onclick = () => startPlayback('both');
    $('#pStop').onclick = stopPlayback;
    $('#showLine').onchange = () => renderAll();
    $('#zoom').oninput = (e) => { cur.idea.view.zoom = +e.target.value; renderAll(); changed(); };
    $('#octave').onchange = (e) => {
      const v = e.target.value, ms = cur.idea.notes.map((n) => n.midi);
      const g = guitar(), f = v === 'auto' ? null : SC.octaveOptions(ms, g.tuning, g.maxFret).options.find((o) => o.k === +v);
      if (f && !f.available) { // (only if a browser lets a disabled choice through)
        e.target.value = cur.idea.octaveMode;
        notice(`${octChoice(+v)} would leave ${plural(ms.length - f.placed, 'note')} without a guitar position, so the tab was not changed.`);
        return;
      }
      cur.idea.octaveMode = v; renderTab(); changed();
    };
    // The guitar the tab is for: a tuning and a capo, kept with the idea (only when not standard, no capo)
    for (const [id, t] of Object.entries(window.SongLib.TUNINGS)) $('#gTuning').appendChild(Object.assign(document.createElement('option'), { value: id, textContent: id === 'standard' ? 'Standard' : t.label.replace(/ \(.*\)$/, ''), title: t.label }));
    for (let c = 0; c <= 11; c++) $('#gCapo').appendChild(Object.assign(document.createElement('option'), { value: String(c), textContent: c ? 'Capo ' + c : 'No capo' }));
    const setGuitar = () => {
      const t = $('#gTuning').value, c = +$('#gCapo').value;
      if (t === 'standard' && !c) delete cur.idea.guitar; else cur.idea.guitar = { tuning: t, capo: c };
      renderTab(); changed();
    };
    $('#gTuning').onchange = setGuitar; $('#gCapo').onchange = setGuitar;
    $('#ideaSearch').oninput = filterIdeas;
    const beatChanged = async () => { $('#recBeatsWrap').hidden = !+$('#recBeat').value; try { await store.put('settings', { key: 'recBeat', value: { bpm: +$('#recBeat').value, beats: +$('#recBeats').value } }); } catch (e) {} };
    $('#recBeat').onchange = beatChanged; $('#recBeats').onchange = beatChanged;
    $('#instr').onchange = async (e) => { if (!INSTRUMENTS[e.target.value]) e.target.value = 'basic'; try { await store.put('settings', { key: 'instr', value: e.target.value }); } catch (x) {} };
    $('#btnJoin').onclick = () => joinIdeas();
    $('#btnPart').onclick = () => keepPart();
    $('#showBars').onchange = () => drawRoll();
    $('#welcomeDone').onclick = async () => { core.showWelcome = false; try { await store.put('settings', { key: 'welcomeSeen', value: Date.now() }); } catch (e) {} await renderHome(); };
    $('#welcomeAgain').onclick = async () => { core.showWelcome = true; await renderHome(); $('#welcome').scrollIntoView({ block: 'start', behavior: 'smooth' }); };
    $('#chKey').onchange = chordChange('key'); $('#chBeats').onchange = chordChange('beats'); $('#chPer').onchange = chordChange('per');
    $('#chStyle').onchange = (e) => { chordOpts.mood = ''; chordChange('style')(e); }; $('#chBpm').onchange = chordChange('bpm'); // (a chord list chosen here is Standard: a mood has its own)
    $('#chPlayNotes').onclick = () => startPlayback('notes', { chords: chordResult().segments });
    $('#chPlayRec').onclick = () => startPlayback('orig', { chords: chordResult().segments });
    $('#chStop').onclick = () => stopPlayback();
    const chordLabel = () => { const r = chordResult(); return `Chords suggested for “${cur.idea.title}” (${chordOpts.mood ? `mood: ${moodLabel(chordOpts.mood)}, ` : ''}key ${r.key}, ${chordOpts.per === 'half' ? 'two chords' : 'one chord'} a bar of ${chordOpts.beats} beats${r.bpm ? `, about ${r.bpm} BPM` : ''}):\n` + chordText(r); };
    // the one way a mood (or any chord choice) is kept: this tap, which adds the chords as shown, with the mood
    // named, to the song's spare lines (never its lyrics); previews and mood choices are never stored
    $('#chToSong').onclick = async () => { await saveNow(); await core.lib.addChordsToSong(cur.idea, chordLabel()); };
    // Moods: one tap chooses a mood and plays it (with the notes or your recording); a tap on the one playing stops it
    for (const b of document.querySelectorAll('#swMoods .sw-mood')) b.onclick = () => {
      const m = b.dataset.mood || '';
      if (play.on && swPlaying === m) { stopPlayback(); return; }
      if (chordOpts.mood !== m) { chordOpts.mood = m; chordOpts.picks = {}; }
      renderChords(); renderTab(); drawRoll();
      if (cur.idea.notes.length < 4) return;
      const src = $('#swHear').value === 'orig' && cur.audioEl ? 'orig' : 'notes';
      startPlayback(src, { chords: chordResult().segments }); // (stops whatever was playing first, inside the tap for iPhone)
      swPlaying = m; renderSongwriting(chordResult());
    };
    $('#swSummary').onclick = () => $('#chordCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('#swTap').onclick = () => {
      const t = performance.now();
      if (swTaps.length && t - swTaps[swTaps.length - 1] > 3000) swTaps = [];
      swTaps.push(t);
      const bpm = window.SongLib.tapTempo(swTaps);
      $('#swTap').textContent = bpm ? `Tap tempo: ${bpm}` : `Tap tempo (${swTaps.length}/3)`;
      if (bpm && bpm >= 30 && bpm <= 260) { chordOpts.bpm = String(bpm); chordOpts.picks = {}; renderChords(); renderTab(); drawRoll(); }
    };
    $('#chCopy').onclick = async () => {
      const text = chordLabel();
      try { await navigator.clipboard.writeText(text); notice('Chords copied: paste them wherever you like.'); }
      catch (e) {
        const ta = Object.assign(document.createElement('textarea'), { value: text, rows: 6, readOnly: true, className: 'copy-box' });
        await core.lib.modal('Copy these chords', ta, [{ label: 'Done', value: true }]);
      }
    };
    $('#btnFit').onclick = () => {
      // one setting for the whole melody, checked before it is applied; the notes themselves never change
      const ms = cur.idea.notes.map((n) => n.midi), g = guitar(), r = SC.octaveOptions(ms, g.tuning, g.maxFret), to = SC.fitShift(ms, octaveShift(), g.tuning, g.maxFret, g.comfort);
      const f = r.options.find((o) => o.k === to);
      if (!f || !f.available) { notice('No setting could be found that places more notes; nothing was changed.'); return; }
      cur.idea.octaveMode = String(to); renderTab(); changed();
      notice(r.all ? `Guitar plays is now ${octChoice(to)}: all ${ms.length} notes have a guitar position.`
        : `Guitar plays is now ${octChoice(to)}: ${f.placed} of ${ms.length} notes have a guitar position, the most any one setting allows. The rest stay ?, and the tab says why.`);
    };
    $('#spacing').onchange = (e) => { cur.idea.spacing = e.target.value; renderTab(); changed(); };
    $('#gFinger').onchange = (e) => { if (e.target.value === 'easy') delete cur.idea.fingering; else cur.idea.fingering = e.target.value; renderTab(); changed(); };
    $('#sens').onchange = (e) => { cur.idea.sensitivity = +e.target.value; changed(); };
    // a detection setting like the slider: used the next time the notes are detected (absent = off)
    $('#ornaments').onchange = (e) => { if (e.target.checked) cur.idea.ornaments = true; else delete cur.idea.ornaments; changed(); };
    $('#vocalFocus').onchange = (e) => { if (e.target.checked) cur.idea.vocalFocus = true; else delete cur.idea.vocalFocus; changed(); notice('Tap Detect again to find the notes ' + (e.target.checked ? 'in the isolated vocal.' : 'in the whole mix.')); };
    $('#fsVocal').onclick = () => fsDownload('vocal');
    $('#fsInst').onclick = () => fsDownload('instrumental');
    $('#fsChords').onclick = async () => {
      if (fsBusy || fsWaitForNotes()) return;
      if (fsTrack.edited && fsTrack.id === cur.idea.id && fsTrack.segs.length && !confirm('Find the chords again? This replaces the chord track and your changes to it. Add it to the song or copy it first to keep them.')) return;
      fsWorking(true);
      const id = cur.idea.id, stale = () => !cur || cur.idea.id !== id; $('#fsInfo').textContent = 'Listening for chords…';
      let s, segs;
      try {
        s = await fsSplit('Finding the instrumental', 'instrumental');
        if (stale()) return;
        segs = await SC.chordTrack(s.mono ? s.mix : s.instrumental, s.sr, { shouldCancel: stale, onProgress: (p) => { $('#fsInfo').textContent = `Listening for chords: ${Math.round(p * 100)} %`; } });
      } catch (e) { if (!stale()) $('#fsInfo').textContent = /cancelled/.test(e && e.message) ? '' : 'This recording could not be read on this device (' + (e && e.message === 'audio-limit' ? 'it is too long to decode here' : errName(e)) + '). It is unchanged.'; return; }
      finally { fsWorking(false); }
      if (stale()) return;
      fsTrack = { id, segs, from: s.mono ? 'whole mix' : 'instrumental' };
      $('#fsInfo').textContent = `${fsTrack.segs.filter((x) => x.chord !== 'N').length} chords, heard in the ${s.mono ? 'whole mix (a mono file cannot be split)' : 'instrumental'}. Major and minor chords only. Change a chord, move where it starts, split one to add a change or remove one; the track is not saved with the idea, so add it to the song or copy it to keep it.`;
      renderFsTrack();
    };
    // triads only (as heard), from the cursor or the chosen stretch: with the recording, or the chords alone
    const fsPlayTrack = (mode) => {
      const chords = fsTrack.segs.filter((s) => s.chord !== 'N').map((s) => { const q = window.SongLib.parseChord(s.chord); return Object.assign({}, s, { pcs: [0, q.quality === 'm' ? 3 : 4, 7].map((x) => (q.root + x) % 12) }); });
      chords.fromTrack = true; // so an edit stops this, and only this; and its rows light up as they sound
      startPlayback(mode, { chords });
    };
    $('#fsPlay').onclick = () => fsPlayTrack('orig');
    $('#fsPlayChords').onclick = () => fsPlayTrack('chords');
    $('#fsStop').onclick = () => stopPlayback();
    $('#fsToSong').onclick = async () => { await saveNow(); await core.lib.addChordsToSong(cur.idea, fsText(), 'The chord track heard in'); };
    $('#fsCopy').onclick = async () => {
      const text = fsText();
      try { await navigator.clipboard.writeText(text); notice('Chord track copied.'); }
      catch (e) { await core.lib.modal('Copy the chord track', Object.assign(document.createElement('textarea'), { value: text, rows: 8, readOnly: true, className: 'copy-box' }), [{ label: 'Done', value: true }]); }
    };
    $('#btnReanalyze').onclick = () => analyze('keep');
    $('#btnStartOver').onclick = () => {
      if (confirm('Start over? This detects the notes from scratch and discards every correction you made to this idea\u2019s notes. Your recording is not touched, and Undo can bring your corrections back.')) analyze('fresh');
    };
    $('#fileCheck').onchange = (e) => { checkFile(e.target.files[0]); e.target.value = ''; };
    $('#suiteBpm').onchange = saveSuiteInputs;
    $('#suiteBeats').onchange = saveSuiteInputs;
    $('#suiteKey').onchange = saveSuiteInputs;
    $('#suiteBpmDown').onclick = () => bumpSuiteTempo(-5);
    $('#suiteBpmUp').onclick = () => bumpSuiteTempo(5);
    $('#suiteUseFsChords').onclick = useFsChordsForSuite;
    $('#suiteCapture').onclick = exportSuiteCapture;
    $('#suiteNotation').onclick = exportSuiteNotation;
    $('#xCopy').onclick = exportCopy;
    $('#xAudio').onclick = exportAudio;
    $('#xMidi').onclick = exportMidi;
    $('#xTab').onclick = exportTab;
    $('#xXml').onclick = exportXml;
    $('#btnDelete').onclick = deleteIdea;
    for (const b of document.querySelectorAll('#notebar button')) b.onclick = () => act(b.dataset.act);
    for (const b of document.querySelectorAll('[data-transpose]')) b.onclick = () => transposeWholeSong(+b.dataset.transpose);
    // tapping a note name in the melody strip selects that note and plays it, and brings it into view on the grid
    $('#melodyStrip').addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b || !cur) return;
      const n = cur.idea.notes[+b.dataset.i];
      if (!n) return;
      select(n.id, true);
      const sc = $('#rollScroll');
      sc.scrollLeft = Math.max(0, n.start * zoom() - (sc.clientWidth || 600) / 2);
    });
    document.addEventListener('keydown', (e) => {
      if (!cur || $('#edit').hidden) return;
      if (e.target.matches('input, select, textarea')) return;
      const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); act('undo'); }
      else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); act('redo'); }
      else if (k === 'arrowup') { e.preventDefault(); act(e.shiftKey ? 'octup' : 'up'); }
      else if (k === 'arrowdown') { e.preventDefault(); act(e.shiftKey ? 'octdown' : 'down'); }
      else if (k === 'delete' || k === 'backspace') { e.preventDefault(); act('delete'); }
      else if (k === 's' && !mod) act('split');
      else if (k === 'm' && !mod) act('merge');
      else if (k === 'arrowright' || k === 'arrowleft') {
        e.preventDefault();
        const ns = cur.idea.notes; if (!ns.length) return;
        let i = ns.findIndex((n) => n.id === cur.sel);
        i = i < 0 ? 0 : Math.max(0, Math.min(ns.length - 1, i + (k === 'arrowright' ? 1 : -1)));
        cur.idea.view.cursor = ns[i].start; select(ns[i].id, true); drawRuler();
      } else if (k === ' ') { e.preventDefault(); play.on ? stopPlayback() : startPlayback('both'); }
    });
    // Leaving the page (switching apps, locking the phone): store what is held in memory at once,
    // because a phone may close a page in the background without warning.
    const leaving = () => { if (Rec.active) flushRec(); saveNow(); };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leaving(); });
    window.addEventListener('pagehide', leaving);
    window.addEventListener('resize', () => { if (cur && !$('#edit').hidden) renderAll(); });
    setupRoll();
  }

  /* Brings ideas saved by earlier versions up to date, before anything can be edited:
     check values, protected spans for older notes, and the newer fingerprint. */
  async function migrate() {
    for (const old of await store.all('ideas')) {
      const i = Object.assign(newIdea({}), JSON.parse(JSON.stringify(old)));
      let dirty = Object.keys(i).length !== Object.keys(old).length;
      if (i.audioCrc == null) {
        const au = await store.get('audio', i.id);
        if (au) { i.audioCrc = SC.crc32(new Uint8Array(au.buf)); i.audioSize = au.buf.byteLength; dirty = true; }
      }
      if (!i.audioSha256) {
        const au=await store.get('audio',i.id);
        if(au && (i.audioCrc>>>0)===SC.crc32(new Uint8Array(au.buf))) {i.audioSha256=SC.sha256(new Uint8Array(au.buf));dirty=true;}
      }
      if (SC.ensureSpans(i.notes)) dirty = true; // notes from version 0.1.0
      if ((old.keySchema || 0) < KEY_SCHEMA) { // read from the stored record: new ideas default to the current version
        if (old.lastExportedAt && !i.exportRequestedAt) {
          // version 0.1.0 export record
          i.exportRequestedAt = old.lastExportedAt;
          i.exportRequestedKey = old.exportedVersion === old.updatedAt ? contentKey(i) : '';
        } else {
          // version 0.2.0 marks: keep them only if they matched this idea exactly as it stands
          if (i.verifiedAt || i.exportRequestedAt) i.marksResetAt = Date.now(); // said as "Check your copy again", not "changed"
          i.verifiedKey = ''; i.verifiedAt=0; // legacy CRC marks need a fresh, strong file check
          i.exportRequestedKey = '';
        }
        i.keySchema = KEY_SCHEMA;
        dirty = true;
      }
      if ('lastExportedAt' in i) { delete i.lastExportedAt; delete i.exportedVersion; dirty = true; }
      if (dirty) await store.put('ideas', i);
    }
  }

  async function boot() {
    const swOk = 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
    if (swOk) {
      const hadVersion = !!navigator.serviceWorker.controller; // the first install is not an update
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadVersion) { updateReady = true; whenFree(); } });
    }
    wire();
    for (const f of core.onWire) f();
    try { await openDB(); } catch (e) {
      notice('This browser is not letting Song Catcher store anything (private browsing can cause this). Recordings cannot be saved here.', true);
      return;
    }
    try { await migrate(); } catch (e) {}
    try { // the beat to sing to and the playback sound, as last chosen on this device
      const rb = await store.get('settings', 'recBeat');
      if (rb && rb.value && validBeat({ bpm: rb.value.bpm, beats: rb.value.beats })) { $('#recBeat').value = String(rb.value.bpm); $('#recBeats').value = String(rb.value.beats); }
      $('#recBeatsWrap').hidden = !+$('#recBeat').value;
      const ins = await store.get('settings', 'instr');
      if (ins && ins.value && INSTRUMENTS[ins.value]) $('#instr').value = ins.value;
    } catch (e) {}
    await renderHome();
    show('home');
    for (const f of core.onReady) { try { await f(); } catch (e) { console.error(e); } } // e.g. return to a performance in progress
    if (swOk) {
      // Song Catcher opens from its saved copy. When a newer version has been fetched in the
      // background, say so in a small bar of its own (never in place of an important message),
      // and never during a recording or a performance.
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !busy()) reg.update().catch(() => {}); });
      }).catch(() => {});
    }
  }
  let updateReady = false;
  function showUpdate() {
    const bar = $('#update');
    bar.innerHTML = '';
    const s = document.createElement('span'); s.textContent = 'A new version of Song Catcher is ready. It will be used the next time you open Song Catcher.';
    const b = document.createElement('button'); b.className = 'primary'; b.textContent = 'Use it now';
    b.onclick = async () => {
      if (recBusy()) { notice('Finish the recording first; the new version can wait.'); return; }
      if (core.performing) { notice('Finish the performance first; the new version can wait.'); return; }
      await saveNow();
      if (core.beforeReload) await core.beforeReload();
      location.reload();
    };
    bar.append(s, b);
    bar.hidden = false;
  }
  // defineProperties, not Object.assign: assign would copy the getters' values once (db, cur and
  // updateReady would stay frozen at their start-up values) instead of reading them live.
  Object.defineProperties(core, Object.getOwnPropertyDescriptors({
    $, uid, safeName, fmtClock, fmtDate, fmtTime, errName, notice, show, navigate, b64, unb64, download, deliver, shareAction, quoteList, plural,
    store, txn, req, get db() { return db; }, get rec() { return Rec; }, get cur() { return cur; },
    startRecording, openIdea, importAudio, renderHome, storedAudio, ctx, audioSession, stopPlayback, saveNow,
    exportBackup, exportSongCopy, checkFile, restoreFile, whenFree, defaultTitle, newIdea,
    get updateReady() { return updateReady; }, showUpdate,
  }));
  window.SongCatcher = {
    get cur() { return cur; }, get rec() { return Rec; }, get playing() { return play.on ? play.mode + (play.chords && play.mode !== 'chords' ? '+chords' : '') : ''; }, get rescues() { return rescues; }, get audio() { return actx; }, get rowHeight() { return ROW; }, act, startPlayback, stopPlayback, contentKey, exportStatus, voiceNote,
    // where a note sits on screen (used by automated tests)
    noteBox(i) { const n = cur.idea.notes[i]; const s = $('#rollSpace').getBoundingClientRect(), r = $('#roll').getBoundingClientRect(); return { x0: s.left + n.start * zoom(), x1: s.left + n.end * zoom(), y: r.top + yOf(n.midi) }; },
  };
  // Start once every part of the app (library.js, perform.js) has loaded.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
