/* Song Catcher — the Songs and Write screens: the song library, one song's lyrics and chords,
   versions, arrangements, credits, recordings, attachments and history, and importing a song list.
   Builds on app.js (window.SCCore) and songs.js (window.SongLib). */
(() => {
  'use strict';
  const C = window.SCCore, L = window.SongLib;
  const $ = (s) => document.querySelector(s);
  // A small helper for building screen elements: el('div', {class: 'x'}, 'text', child, ...)
  const el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v; else if (k.startsWith('on')) e[k] = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : String(k));
    return e;
  };
  const songsStore = { all: () => C.store.all('songs'), get: (id) => C.store.get('songs', id), put: (s) => C.store.put('songs', s), del: (id) => C.store.del('songs', id) };

  /* ================= dialog ================= */
  // Shows a dialog and resolves with the value of the button chosen (null if it was dismissed with
  // Escape). Only Escape ("cancel") is listened for: a "close" event can arrive late from the
  // previous dialog and must not close the next one.
  let closeModal = null;
  function modal(title, body, buttons) {
    return new Promise((resolve) => {
      const d = $('#modal');
      let done = false;
      const onCancel = (e) => { e.preventDefault(); finish(null); };
      // Enter (iPhone "return") in a text box submits the dialog's form (with several boxes too, thanks to
      // the invisible submit button in the page): treat it as the main button, never as a silent close
      // that leaves the action half done.
      const main = (buttons || []).find((x) => x.primary);
      const onSubmit = (e) => {
        e.preventDefault();
        const a = document.activeElement, typing = a && ((a.tagName === 'INPUT' && /^(text|search|email|url|tel|number|password|date)$/.test(a.type)));
        if (e.submitter && e.submitter.classList.contains('md-enter') && !typing) return; // Return on a checkbox or a button is not "save"
        if (main) finish(typeof main.value === 'function' ? main.value() : main.value);
      };
      const native = typeof d.showModal === 'function';
      const finish = (v) => {
        if (done) return;
        done = true; closeModal = null;
        d.removeEventListener('cancel', onCancel);
        d.querySelector('form').removeEventListener('submit', onSubmit);
        if (native) { try { if (d.open) d.close(); } catch (e) { d.removeAttribute('open'); } } else { d.removeAttribute('open'); d.classList.remove('no-native'); }
        resolve(v);
      };
      closeModal = finish;
      $('#mdTitle').textContent = title;
      const b = $('#mdBody'); b.innerHTML = '';
      if (typeof body === 'string') b.appendChild(el('p', {}, body)); else if (body) b.appendChild(body);
      const bs = $('#mdButtons'); bs.innerHTML = '';
      for (const x of buttons || [{ label: 'OK', value: true, primary: true }]) {
        bs.appendChild(el('button', { type: 'button', class: x.primary ? 'primary' : x.danger ? 'danger' : '', 'data-value': String(x.value), onclick: () => finish(typeof x.value === 'function' ? x.value() : x.value) }, x.label));
      }
      d.addEventListener('cancel', onCancel);
      d.querySelector('form').addEventListener('submit', onSubmit);
      if (native) { if (!d.open) d.showModal(); } else { d.classList.add('no-native'); d.setAttribute('open', ''); }
    });
  }

  /* ================= chart layout (provisional) ================= */
  // Until Jason approves a layout, this one is provisional and says so where it can be changed.
  const DEFAULT_LAYOUT = { font: 'sans', size: 20, chordScale: 0.9, lineHeight: 1.35, margin: 16, chordColor: 'accent', sectionStyle: 'bold', showChords: true, shapes: false, approved: false };
  let layout = Object.assign({}, DEFAULT_LAYOUT);
  async function loadLayout() {
    try { const s = await C.store.get('settings', 'chartLayout'); layout = Object.assign({}, DEFAULT_LAYOUT, s && s.value); } catch (e) {}
    return layout;
  }
  const FONTS = { sans: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: 'ui-monospace, Menlo, Consolas, monospace' };
  function applyLayout(box, size) {
    const l = layout;
    box.style.setProperty('--chart-font', FONTS[l.font] || FONTS.sans);
    box.style.setProperty('--chart-size', (size || l.size) + 'px');
    box.style.setProperty('--chord-scale', l.chordScale);
    box.style.setProperty('--chart-line', l.lineHeight);
    box.style.setProperty('--chart-margin', l.margin + 'px');
    box.style.setProperty('--chord-color', l.chordColor === 'accent' ? 'var(--accent)' : l.chordColor === 'ink' ? 'var(--ink)' : 'var(--rec)');
    box.dataset.sections = l.sectionStyle;
  }
  /* Draws a chart: chords above the syllables they belong to, sections, comments and stanza
     breaks as written. shift moves chords for capo shapes. Nothing in the text is changed. */
  function renderChart(box, text, o) {
    o = o || {};
    box.innerHTML = '';
    applyLayout(box, o.size);
    const showChords = o.showChords != null ? o.showChords : layout.showChords;
    const p = L.parseChart(text);
    let any = false;
    for (const line of p.lines) {
      if (line.type === 'section') { box.appendChild(el('div', { class: 'ch-section' }, line.label)); any = true; continue; }
      if (line.type === 'comment') { box.appendChild(el('div', { class: 'ch-comment' }, line.text)); continue; }
      if (line.type === 'blank') { box.appendChild(el('div', { class: 'ch-blank' })); continue; }
      if (line.type === 'pre') { box.appendChild(el('pre', { class: 'ch-pre' }, line.text)); continue; }
      if (line.type !== 'lyric') continue;
      any = true;
      const syl = o.syllables && /[a-z]/i.test(line.text) ? L.lineSyllables(line.text) : 0;
      const count = () => (syl ? el('span', { class: 'ch-syl', title: `About ${syl} syllable${syl === 1 ? '' : 's'}` }, String(syl)) : '');
      if (!line.chords.length || !showChords) { box.appendChild(el('div', { class: 'ch-line' + (syl ? ' counted' : '') }, line.text || ' ', count())); continue; }
      const row = el('div', { class: 'ch-line has-chords' + (syl ? ' counted' : '') });
      for (const c of L.chunks(line, o.shift || 0, o.flats)) row.appendChild(el('span', { class: 'ch-chunk' }, el('span', { class: 'ch-chord' }, c.chord || ' '), el('span', { class: 'ch-lyric' }, c.text || ' ')));
      if (syl) row.appendChild(count());
      box.appendChild(row);
    }
    if (!any && o.empty) box.appendChild(el('p', { class: 'muted' }, o.empty));
    return p;
  }

  /* Chord diagrams for a chart: the shapes played (with a capo, frets count from the capo) in the
     arrangement's tuning. Standard tuning uses the usual open and barre shapes; other tunings get
     one worked-out way to play each chord. A song tuned a half step down uses standard shapes. */
  function renderShapes(box, text, a) {
    box.innerHTML = '';
    a = a || L.newArrangement();
    const v = L.arrangementView(a), shift = v.shiftForShapes, flats = L.prefersFlats(v.shapesKey);
    const written = L.chartChords(text || '', 0, flats);
    if (!written.length) { box.hidden = true; return; }
    box.hidden = false;
    if (a.tuning === 'custom') { box.appendChild(el('p', { class: 'muted small' }, 'Chord shapes are not drawn for a custom tuning.')); return; }
    const t = a.tuning === 'halfDown' || !L.TUNINGS[a.tuning] ? L.TUNINGS.standard : L.TUNINGS[a.tuning];
    box.appendChild(el('p', { class: 'muted small shapes-note' }, a.tuning === 'halfDown' ? `Standard chord shapes (the guitar is tuned a half step down)${v.capo ? `, capo ${v.capo}: frets count from the capo` : ''}.`
      : `Chord shapes in ${a.tuning === 'standard' ? 'standard tuning' : t.label}${v.capo ? `, capo ${v.capo}: frets count from the capo` : ''}${a.tuning !== 'standard' ? '. Worked out for this tuning: one way to play each chord' : ''}.`));
    const row = el('div', { class: 'shapes-row' });
    for (const c of written) {
      const name = L.transposeChord(c, shift, flats), sh = L.chordShape(name, t.strings);
      const fig = el('figure', { class: 'shape' }, el('figcaption', {}, el('b', {}, name), v.capo ? el('small', {}, 'sounds ' + L.transposeChord(name, v.capo, L.prefersFlats(v.sounding))) : ''));
      if (sh) fig.insertAdjacentHTML('beforeend', L.chordDiagram(sh)); else fig.appendChild(el('span', { class: 'muted small' }, 'no shape found'));
      row.appendChild(fig);
    }
    box.appendChild(row);
  }

  /* ================= status words ================= */
  const songKeyOf = (s) => L.songKey(L.normalizeSong(JSON.parse(JSON.stringify(s))));
  function songStatus(s) {
    const key = songKeyOf(s);
    if (s.verifiedKey && s.verifiedKey === key) return { ok: true, short: 'Copy checked', long: `On ${C.fmtDate(s.verifiedAt)} Song Catcher read back a saved file and confirmed it holds this song exactly as it is now.` };
    if (s.exportRequestedKey && s.exportRequestedKey === key) return { ok: false, short: 'Download requested', long: `A copy of this version was requested on ${C.fmtDate(s.exportRequestedAt)}; use “Check a saved file” on the Capture screen to confirm it.` };
    if ((L.legacyKey(s.verifiedKey) || L.legacyKey(s.exportRequestedKey)) && !(s.verifiedKey && !L.legacyKey(s.verifiedKey)) && !(s.exportRequestedKey && !L.legacyKey(s.exportRequestedKey))) return { ok: false, short: 'Check your copy again', long: 'Song Catcher now checks copies with a stronger fingerprint (since version 0.9.3), so your earlier copy has not been checked that way yet. Nothing here has changed. Use “Check a saved file” on your latest backup or copy, or make a new one.' };
    if (s.verifiedAt || s.exportRequestedAt) return { ok: false, short: 'Changed since your copy', long: 'This song has changed since your last copy or backup.' };
    return { ok: false, short: 'On this device only', long: 'Saved on this device only. Make a backup or a song copy to keep it somewhere else.' };
  }
  const statusLabel = (st) => (st && L.STATUS[st] ? ` (${L.STATUS[st]})` : '');

  /* ================= Songs: the library ================= */
  let searchTimer = null;
  async function showSongs() {
    C.show('songs');
    await renderSongList();
  }
  async function renderSongList() {
    const all = await songsStore.all();
    const results = L.search(all, $('#songSearch').value, { authorship: $('#fltAuthor').value, readiness: $('#fltReady').value });
    const list = $('#songList'); list.innerHTML = '';
    $('#songEmpty').hidden = all.length > 0;
    $('#songCount').textContent = all.length ? `${results.length} of ${all.length} song${all.length === 1 ? '' : 's'}` : '';
    if (!$('#songSearch').value && !$('#fltAuthor').value && !$('#fltReady').value) results.sort((a, b) => String(a.song.title).localeCompare(String(b.song.title)));
    for (const { song: s, where } of results.slice(0, 500)) {
      const a = s.arrangements.find((x) => x.id === s.performArrangementId) || s.arrangements[0];
      const who = s.authorship === 'cover' ? (s.artist || (s.songwriters[0] && s.songwriters[0].name) || 'cover') : (s.songwriters.map((w) => w.name).join(', ') || L.AUTHORSHIP[s.authorship]);
      const st = songStatus(s);
      const meta = [L.AUTHORSHIP[s.authorship], who !== L.AUTHORSHIP[s.authorship] ? who : '', a && a.key ? 'key ' + a.key + (a.capo ? ', capo ' + a.capo : '') : '', L.READINESS[s.readiness], s.durationSec ? L.fmtDuration(s.durationSec) : '', where && where !== 'title' ? 'found in ' + where : ''].filter(Boolean).join(' · ');
      list.appendChild(el('li', { class: 'ready-' + s.readiness }, el('button', { class: 'open', 'data-song': s.id, 'data-initial': (String(s.title).trim()[0] || '♪').toUpperCase(), onclick: () => openSong(s.id) },
        el('span', { class: 't' }, s.title), el('span', { class: 'm' }, meta, el('span', { class: 'badge' + (st.ok ? ' ok' : '') }, st.short)))));
    }
    if (results.length > 500) list.appendChild(el('li', { class: 'muted small' }, `…and ${results.length - 500} more. Search to narrow the list.`));
  }

  async function newSong(fields) {
    const s = L.newSong(Object.assign({ title: 'New song' }, fields || {}));
    s.history.push({ id: L.newId('h'), at: Date.now(), kind: 'note', text: 'Song started' });
    await songsStore.put(s);
    await openSong(s.id);
    if (!fields || !fields.title) { $('#wTitle').select(); }
    return s;
  }

  /* ================= Write: one song ================= */
  // dirty: the song open here has changes not yet saved. Only then is it written back, so this
  // screen never puts an older copy over something another screen saved meanwhile (a logged show,
  // a recording added from Capture, a "Copy checked" mark).
  let current = null, dirty = false, saveTimer = null, previewTimer = null, lastSongId = null, taps = [];
  async function openSong(id) {
    if (practice) closePractice(); // the practice player belongs to the song it was opened from
    if (current) await saveSong();
    const s = await songsStore.get(id);
    if (!s) { C.notice('That song could not be found.'); return; }
    current = L.normalizeSong(s); dirty = false;
    lastSongId = id;
    await loadLayout();
    fillWrite();
    C.show('write');
  }
  function showWrite(id) {
    if (id || lastSongId) return openSong(id || lastSongId);
    $('#writeNone').hidden = false; $('#writeSong').hidden = true;
    C.show('write');
  }
  function changed(what) {
    if (!current) return;
    current.updatedAt = Date.now(); dirty = true;
    $('#wSave').textContent = 'Saving…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveSong, 400);
    if (what === 'status') renderStatus();
  }
  async function saveSong(force) {
    clearTimeout(saveTimer);
    if (!current || (!dirty && !force)) return;
    try { await songsStore.put(current); dirty = false; $('#wSave').textContent = '✓ Saved on this device'; }
    catch (e) { $('#wSave').textContent = 'Not saved'; C.notice('Song Catcher could not save this song on this device (' + C.errName(e) + '). Download a song copy to be safe.', true); }
    renderStatus();
  }
  function renderStatus() {
    if (!current) return;
    const st = songStatus(current);
    const e = $('#wStatus'); e.textContent = st.long; e.className = 'export-state' + (st.ok ? '' : ' warn');
  }
  function fillWrite() {
    const s = current;
    $('#writeNone').hidden = true; $('#writeSong').hidden = false;
    $('#wTitle').value = s.title;
    $('#wDraft').value = s.draft;
    $('#wSpare').value = s.spare || '';
    $('#wPrivate').value = s.privateNotes || '';
    $('#wAuthorship').value = s.authorship;
    $('#wArtist').value = s.artist || '';
    $('#wAlt').value = (s.altTitles || []).join('; ');
    $('#wTags').value = (s.tags || []).join('; ');
    $('#wReady').value = s.readiness;
    $('#wLength').value = s.durationSec ? L.fmtDuration(s.durationSec) : '';
    $('#wTempo').value = s.tempo == null ? '' : s.tempo;
    $('#wSave').textContent = '✓ Saved on this device';
    renderPreview(); renderVersions(); renderArrangements(); renderWriters(); renderRecordings(); renderFiles(); renderHistory(); renderStatus();
  }
  function renderPreview() {
    if (!current) return;
    const a = performArr(current);
    const v = L.arrangementView(a);
    renderChart($('#wPreview'), current.draft, { size: 15, shift: 0, syllables: $('#wSyl').checked, empty: 'The preview of your lyrics and chords appears here.' });
    $('#wPreview').dataset.capo = v.capo ? `Capo ${v.capo}` : '';
    renderShapes($('#wShapes'), current.draft, a);
  }
  const performArr = (s) => s.arrangements.find((a) => a.id === s.performArrangementId) || s.arrangements[0];
  const addHistory = (kind, text) => current.history.push({ id: L.newId('h'), at: Date.now(), kind, text });

  /* ---------- versions ---------- */
  function renderVersions() {
    const s = current, box = $('#wVersions'); box.innerHTML = '';
    const pv = L.performanceVersion(s);
    const pvText = $('#wPerfVersion');
    pvText.textContent = pv ? `Performance version: “${pv.label}” (saved ${C.fmtDate(pv.at)}). Performing uses this version, not the writing draft.` : 'No performance version chosen yet. Save the draft as a version and choose it for performance; until then, setlists will say this song is not ready.';
    pvText.className = 'perf-version' + (pv ? '' : ' warn');
    if (pv && pv.text !== s.draft) pvText.textContent += ' The writing draft has changed since then.';
    if (!s.versions.length) return;
    const ul = el('ul', { class: 'versions' });
    for (const v of s.versions.slice().reverse()) {
      ul.appendChild(el('li', {},
        el('span', {}, el('strong', {}, v.label), ` · ${C.fmtDate(v.at)}`, v.id === s.performVersionId ? el('span', { class: 'badge ok' }, 'for performance') : ''),
        el('span', { class: 'buttons' },
          v.id === s.performVersionId ? '' : el('button', { onclick: () => usePerformance(v.id) }, 'Use for performance'),
          el('button', { onclick: () => compareVersion(v) }, 'Compare with draft'),
          el('button', { onclick: () => copyToDraft(v) }, 'Copy into draft'))));
    }
    box.appendChild(ul);
  }
  async function saveVersion(label) {
    if (label == null) {
      const input = el('input', { value: 'Version ' + (current.versions.length + 1), 'aria-label': 'Version name' });
      const body = el('div', {}, el('p', {}, 'Saves the writing draft exactly as it is now, so you can come back to it, compare it, or perform it.'), input);
      setTimeout(() => input.select(), 50);
      const ok = await modal('Save as a version', body, [{ label: 'Save', value: true, primary: true }, { label: 'Cancel', value: false }]);
      if (!ok) return null;
      label = input.value.trim() || 'Version ' + (current.versions.length + 1);
    }
    const v = { id: L.newId('ver'), at: Date.now(), label, text: current.draft };
    current.versions.push(v);
    addHistory('version', `Saved version “${label}”`);
    if (!current.performVersionId) {
      const use = await modal('Use it for performance?', `This song has no performance version yet. Use “${label}” when performing?`, [{ label: 'Use for performance', value: true, primary: true }, { label: 'Not now', value: false }]);
      if (use) current.performVersionId = v.id;
    }
    changed(); renderVersions(); renderHistory();
    return v;
  }
  function usePerformance(id) {
    const v = current.versions.find((x) => x.id === id);
    current.performVersionId = id;
    addHistory('version', `Chose “${v.label}” for performance`);
    changed(); renderVersions(); renderHistory();
  }
  async function compareVersion(v) {
    let d; try { d = L.diffLines(v.text, current.draft); } catch(e) { C.notice(e.message,true); return; }
    const body = el('div', { class: 'diff' }, el('p', { class: 'muted small' }, `Lines only in “${v.label}” are struck through; lines only in the writing draft are marked +.`));
    if (d.every((x) => x.op === 'same')) body.appendChild(el('p', {}, 'They are identical.'));
    for (const x of d) body.appendChild(el('div', { class: 'diff-' + x.op }, (x.op === 'added' ? '+ ' : x.op === 'removed' ? '− ' : '  ') + (x.text || ' ')));
    await modal(`“${v.label}” compared with the draft`, body, [{ label: 'Close', value: true }]);
  }
  async function copyToDraft(v) {
    const ok = await modal('Copy into the draft?', `The writing draft will be replaced by “${v.label}”. The current draft is kept first as a version named “Draft before ${v.label}”, so nothing is lost.`, [{ label: 'Copy into draft', value: true, primary: true }, { label: 'Cancel', value: false }]);
    if (!ok) return;
    if (current.draft !== v.text) current.versions.push({ id: L.newId('ver'), at: Date.now(), label: 'Draft before ' + v.label, text: current.draft });
    current.draft = v.text; $('#wDraft').value = v.text;
    addHistory('version', `Copied “${v.label}” into the draft`);
    changed(); renderPreview(); renderVersions(); renderHistory();
  }
  async function convertChordsOver() {
    const r = L.chordsOverLyricsToChordPro(current.draft);
    if (!r.converted) { await modal('Nothing to convert', 'No lines with only chord names were found. This is for lyric sheets where the chords are written on their own line above the words.', [{ label: 'OK', value: true }]); return; }
    const prev = el('div', { class: 'chart preview' });
    renderChart(prev, r.text, { size: 14 });
    const body = el('div', {}, el('p', {}, `${r.converted} chord line${r.converted === 1 ? '' : 's'} would be anchored to the words below ${r.converted === 1 ? 'it' : 'them'}. Check the result before accepting. Your current draft will be kept as a version.`), prev, el('pre', { class: 'raw' }, r.text));
    const ok = await modal('Chords above the words → chords in the words', body, [{ label: 'Use this', value: true, primary: true }, { label: 'Cancel', value: false }]);
    if (!ok) return;
    current.versions.push({ id: L.newId('ver'), at: Date.now(), label: 'Before chord conversion', text: current.draft });
    current.draft = r.text; $('#wDraft').value = r.text;
    addHistory('version', 'Converted chords written above the words (previous draft kept as a version)');
    changed(); renderPreview(); renderVersions(); renderHistory();
  }

  /* ---------- arrangements ---------- */
  const keyOptions = ['', 'C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B', 'Cm', 'C#m', 'Dm', 'D#m', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];
  function renderArrangements() {
    const box = $('#wArrangements'); box.innerHTML = '';
    current.arrangements.forEach((a) => {
      const v = L.arrangementView(a);
      const sel = (opts, value, on, label) => { const s = el('select', { 'aria-label': label, onchange: on }); for (const [val, text] of opts) s.appendChild(el('option', { value: val }, text)); s.value = value; return s; };
      const upd = (fn) => (e) => { fn(e.target.value); changed(); renderArrangements(); renderPreview(); };
      const card = el('div', { class: 'arr', 'data-arr': a.id },
        el('div', { class: 'row-between wrap' },
          el('input', { class: 'arr-name', value: a.name, 'aria-label': 'Arrangement name', oninput: (e) => { a.name = e.target.value || 'Arrangement'; changed(); } }),
          el('label', { class: 'inline' }, el('input', { type: 'radio', name: 'perfArr', checked: a.id === current.performArrangementId, onchange: () => { current.performArrangementId = a.id; changed(); renderArrangements(); } }), 'Use for performance')),
        el('div', { class: 'form-grid' },
          el('label', {}, 'Sounding key', sel(keyOptions.map((k) => [k, k || 'Not set']).concat(a.key && !keyOptions.includes(a.key) ? [[a.key, a.key]] : []), a.key, upd((x) => { a.key = x; a.keyStatus = x ? 'entered' : ''; }), 'Sounding key'),
            el('span', { class: 'muted small' }, a.key ? statusLabel(a.keyStatus) : ''), el('button', { type: 'button', class: 'link', onclick: () => suggestKey(a) }, 'Suggest from recordings')),
          el('label', {}, 'Capo', sel(Array.from({ length: 10 }, (_, i) => [String(i), i ? 'Fret ' + i : 'No capo']), String(a.capo || 0), upd((x) => { a.capo = +x; }), 'Capo')),
          el('label', {}, 'Tuning', sel(Object.entries(L.TUNINGS).map(([k, t]) => [k, t.label]).concat([['custom', 'Other…']]), a.tuning, upd((x) => { a.tuning = x; }), 'Tuning'),
            a.tuning === 'custom' ? el('input', { value: a.tuningCustom || '', placeholder: 'e.g. C G D G B D', oninput: (e) => { a.tuningCustom = e.target.value; changed(); } }) : ''),
          el('label', {}, 'Chords in the chart are', sel([['shapes', 'the shapes I play'], ['sounding', 'the sounding chords']], a.chordsAre, upd((x) => { a.chordsAre = x; }), 'Chords in the chart are')),
          el('label', {}, 'Harmonica', el('span', { class: 'inline' },
            el('input', { size: 4, value: a.harmonicaKey || '', placeholder: 'key', 'aria-label': 'Harmonica key', oninput: (e) => { a.harmonicaKey = e.target.value.trim(); a.harmonicaStatus = a.harmonicaKey ? 'entered' : ''; changed(); } }),
            sel([['', 'position'], ['1', '1st'], ['2', '2nd'], ['3', '3rd'], ['4', '4th'], ['5', '5th'], ['12', '12th']], String(a.harmonicaPosition || ''), upd((x) => { a.harmonicaPosition = x; }), 'Harmonica position')),
            el('span', { class: 'muted small' }, a.harmonicaKey ? statusLabel(a.harmonicaStatus) : ''), el('button', { type: 'button', class: 'link', onclick: () => suggestHarp(a) }, 'Suggest'))),
        el('p', { class: 'muted small' }, a.key ? `Sounds in ${a.key}${v.capo ? `; with capo ${v.capo} you play ${v.shapesKey} shapes` : ''}. ${a.chordsAre === 'sounding' && v.capo ? 'On stage the chords are shown as the shapes you play.' : ''}` : 'Set the sounding key when you know it; “not set” is fine.'),
        el('textarea', { rows: 2, placeholder: 'Performance notes (shown on stage under the song title)', 'aria-label': 'Performance notes', oninput: (e) => { a.notes = e.target.value; changed(); } }, a.notes || ''),
        current.arrangements.length > 1 ? el('button', { class: 'danger', onclick: () => removeArrangement(a) }, 'Remove this arrangement') : '');
      box.appendChild(card);
    });
  }
  async function suggestKey(a) {
    const notes = [];
    for (const id of current.recordingIds) { const i = await C.store.get('ideas', id); if (i) notes.push(...i.notes); }
    const k = L.keyCandidates(notes);
    if (!k.candidates.length) { await modal('No suggestion', 'There are not enough notes in this song’s recordings to suggest a key. Attach a recording with its notes found, or set the key yourself.', [{ label: 'OK', value: true }]); return; }
    const body = el('div', {}, el('p', {}, k.uncertain ? `Uncertain (${k.reason}). These keys fit the notes of this song’s recordings about equally; choose only if one sounds right, or leave the key unset.` : 'These keys fit the notes of this song’s recordings, best first. A suggestion is only a starting point.'));
    const choice = await modal('Key suggestions', body, k.candidates.map((c, i) => ({ label: `${c.key} (fit ${Math.round(c.score * 100)}%)`, value: c.key, primary: i === 0 && !k.uncertain })).concat([{ label: 'Leave unset', value: null }]));
    if (!choice) return;
    a.key = choice; a.keyStatus = 'suggested';
    changed(); renderArrangements();
  }
  async function suggestHarp(a) {
    if (!a.key) { await modal('Set the key first', 'A harmonica suggestion needs the song’s sounding key.', [{ label: 'OK', value: true }]); return; }
    const sug = L.harmonicaSuggestions(a.key);
    const choice = await modal('Harmonica', `For a song in ${a.key}:`, sug.map((x) => ({ label: `${x.harp} harp, ${x.position === 1 ? '1st' : x.position === 2 ? '2nd' : x.position === 3 ? '3rd' : x.position + 'th'} position`, value: x }))
      .concat([{ label: 'Cancel', value: null }]));
    if (!choice) return;
    a.harmonicaKey = choice.harp; a.harmonicaPosition = String(choice.position); a.harmonicaStatus = 'suggested';
    changed(); renderArrangements();
  }
  async function removeArrangement(a) {
    const ok = await modal('Remove arrangement?', `Remove “${a.name}”?`, [{ label: 'Remove', value: true, danger: true }, { label: 'Cancel', value: false }]);
    if (!ok) return;
    current.arrangements = current.arrangements.filter((x) => x !== a);
    if (current.performArrangementId === a.id) current.performArrangementId = current.arrangements[0].id;
    changed(); renderArrangements(); renderPreview();
  }

  /* ---------- credits ---------- */
  function renderWriters() {
    const box = $('#wWriters'); box.innerHTML = '';
    if (!current.songwriters.length) { box.appendChild(el('p', { class: 'muted small' }, 'No songwriters entered.')); return; }
    const ul = el('ul', { class: 'writers' });
    current.songwriters.forEach((w, i) => {
      ul.appendChild(el('li', {}, el('span', {}, w.name, el('span', { class: 'muted small' }, ' ' + statusLabel(w.status).trim())),
        w.status === 'imported' ? el('button', { onclick: () => { w.status = 'confirmed'; addHistory('credit', `Confirmed songwriter ${w.name}`); changed(); renderWriters(); renderHistory(); } }, 'Confirm') : '',
        el('button', { onclick: () => { current.songwriters.splice(i, 1); addHistory('credit', `Removed songwriter ${w.name}`); changed(); renderWriters(); renderHistory(); } }, 'Remove')));
    });
    box.appendChild(ul);
  }

  /* ---------- recordings ---------- */
  let pendingScratch = null, scratchStarting = false;
  async function renderRecordings() {
    const box = $('#wRecordings'); box.innerHTML = '';
    if (!current.recordingIds.length) { box.appendChild(el('p', { class: 'muted small' }, 'No recordings attached yet.')); return; }
    const ul = el('ul', { class: 'recs' });
    for (const id of current.recordingIds) {
      const i = await C.store.get('ideas', id);
      if (!i) {
        ul.appendChild(el('li', {}, el('span', { class: 'muted' }, 'A recording that is no longer on this device'), el('button', { onclick: () => unlink(id) }, 'Remove link')));
        continue;
      }
      ul.appendChild(el('li', { 'data-idea': id }, el('span', {}, el('strong', {}, i.title), ` · ${C.fmtDate(i.createdAt)} · ${C.fmtClock(i.duration)}${i.notes.length ? ` · ${i.notes.length} notes` : ''}`),
        el('span', { class: 'buttons' }, el('button', { onclick: () => playIdea(id, ul) }, 'Play'), el('button', { onclick: () => openIdeaFromSong(id) }, 'Open notes and tab'), el('button', { onclick: () => unlink(id) }, 'Detach'))));
    }
    box.appendChild(ul);
  }
  /* The practice player: a song's recording with a position bar, 5-second steps, a slower or
     faster speed that keeps the pitch, and a loop between two points (A and B). One player at a
     time; it stops for a scratch take and when Write is left. */
  let player = null, practice = null, playGen = 0;
  async function playIdea(id) {
    const gen = ++playGen; // a quicker second tap wins; this one stands down after its reads
    const au = await C.store.get('audio', id), idea = au && await C.store.get('ideas', id);
    if (gen !== playGen) return;
    if (!au) { C.notice('That recording is missing from this device.'); return; }
    const keep = practice && practice.id === id ? practice : null;
    if (player) { player.pause(); URL.revokeObjectURL(player.src); }
    C.audioSession('playback');
    player = new Audio(URL.createObjectURL(new Blob([au.buf], { type: au.mime || 'audio/wav' })));
    player.preservesPitch = true; player.mozPreservesPitch = true; player.webkitPreservesPitch = true;
    practice = { id, title: idea ? idea.title : 'Recording', a: keep ? keep.a : null, b: keep ? keep.b : null, speed: keep ? keep.speed : 1 };
    player.playbackRate = practice.speed;
    renderPractice();
    player.play().catch((e) => C.notice('This browser could not play the recording (' + C.errName(e) + ').'));
  }
  const stopPlayer = () => { if (player) { player.pause(); } };
  const pfmt = (t) => C.fmtClock(Math.max(0, t || 0));
  function renderPractice() {
    const box = $('#wPractice');
    if (!practice || !player) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false; box.innerHTML = '';
    const p = player, st = practice;
    const toggle = el('button', { class: 'primary pp-play', onclick: () => { if (p.paused) { C.audioSession('playback'); p.play().catch(() => {}); } else p.pause(); } }, 'Pause');
    const time = el('span', { class: 'pp-time mono' }, '0:00 / 0:00');
    const bar = el('input', { type: 'range', min: 0, max: 1, step: 0.01, value: 0, class: 'pp-bar', 'aria-label': 'Position in the recording', oninput: (e) => { p.currentTime = +e.target.value; draw(); } });
    const loopBand = el('span', { class: 'pp-band' });
    const loopInfo = el('span', { class: 'muted small pp-loopinfo' });
    const speed = el('select', { 'aria-label': 'Speed', onchange: (e) => { st.speed = +e.target.value; p.playbackRate = st.speed; draw(); } });
    for (const v of [0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1, 1.1, 1.25]) speed.appendChild(el('option', { value: String(v) }, Math.round(v * 100) + '%'));
    speed.value = String(st.speed);
    const draw = () => {
      const d = isFinite(p.duration) ? p.duration : 0;
      bar.max = String(d || 1); if (document.activeElement !== bar) bar.value = String(p.currentTime || 0);
      time.textContent = `${pfmt(p.currentTime)} / ${pfmt(d)}`;
      toggle.textContent = p.paused ? '▶ Play' : '❚❚ Pause';
      const on = st.a != null && st.b != null;
      loopBand.hidden = !on || !d;
      if (on && d) { loopBand.style.left = (st.a / d * 100) + '%'; loopBand.style.width = ((st.b - st.a) / d * 100) + '%'; }
      loopInfo.textContent = on ? `Looping ${pfmt(st.a)}–${pfmt(st.b)}` : st.a != null ? `A set at ${pfmt(st.a)}: now set B` : 'No loop';
      box.dataset.loop = on ? `${st.a.toFixed(2)}-${st.b.toFixed(2)}` : '';
    };
    const tick = () => {
      if (practice !== st || player !== p) return;
      if (st.a != null && st.b != null && p.currentTime >= st.b - 0.02) p.currentTime = st.a; // round and round the loop
      draw();
      if (!p.paused) st.raf = requestAnimationFrame(tick);
    };
    p.onplay = () => { cancelAnimationFrame(st.raf); st.raf = requestAnimationFrame(tick); draw(); };
    p.onpause = draw; p.onloadedmetadata = draw; p.ontimeupdate = () => { if (p.paused) draw(); };
    p.onended = () => { if (st.a != null && st.b != null) { p.currentTime = st.a; p.play().catch(() => {}); } else draw(); };
    const step = (s) => { p.currentTime = Math.max(0, Math.min((p.duration || 0), p.currentTime + s)); draw(); };
    const setA = () => { st.a = p.currentTime; if (st.b != null && st.b <= st.a + 0.2) st.b = null; draw(); };
    const setB = () => { const t = p.currentTime; if (st.a == null || t <= st.a + 0.2) { st.a = Math.max(0, t - 5); } st.b = Math.max(t, st.a + 0.2); p.currentTime = st.a; draw(); };
    const logIt = () => {
      addHistory('practice', `Practised with “${st.title}”${st.speed !== 1 ? ` at ${Math.round(st.speed * 100)}% speed` : ''}${st.a != null && st.b != null ? `, looping ${pfmt(st.a)}–${pfmt(st.b)}` : ''}`);
      changed(); renderHistory(); C.notice('Practice logged in this song’s history.');
    };
    box.append(
      el('div', { class: 'row-between wrap' }, el('strong', {}, 'Practice: ' + st.title), el('button', { class: 'link', onclick: () => { stopPlayer(); practice = null; renderPractice(); } }, 'Close')),
      el('div', { class: 'pp-barwrap' }, el('div', { class: 'pp-track' }, loopBand), bar),
      el('div', { class: 'buttons pp-controls' }, toggle, el('button', { onclick: () => step(-5), 'aria-label': 'Back 5 seconds' }, '−5 s'), el('button', { onclick: () => step(5), 'aria-label': 'Forward 5 seconds' }, '+5 s'), time),
      el('div', { class: 'buttons pp-controls' }, el('label', { class: 'inline' }, 'Speed', speed), el('button', { onclick: setA }, 'Set A'), el('button', { onclick: setB }, 'Set B'),
        el('button', { onclick: () => { st.a = null; st.b = null; draw(); } }, 'Clear loop'), loopInfo),
      el('p', { class: 'muted small' }, 'Slower speeds keep the pitch, for learning a part; Set A and Set B loop the stretch between them. ', el('button', { class: 'link', onclick: logIt }, 'Log this practice')));
    draw();
  }
  async function openIdeaFromSong(id) { stopPlayer(); await saveSong(); await C.openIdea(id); }
  function closePractice() { stopPlayer(); if (player) URL.revokeObjectURL(player.src); player = null; practice = null; renderPractice(); }
  async function linkIdea(id) {
    if (!current.recordingIds.includes(id)) { current.recordingIds.push(id); const i = await C.store.get('ideas', id); addHistory('recording', `Attached recording “${i ? i.title : id}”`); }
    changed(); await renderRecordings(); renderHistory();
  }
  async function unlink(id) {
    current.recordingIds = current.recordingIds.filter((x) => x !== id);
    addHistory('recording', 'Detached a recording (it stays in Capture)');
    changed(); await renderRecordings(); renderHistory();
  }
  async function chooseIdea() {
    const ideas = (await C.store.all('ideas')).sort((a, b) => b.createdAt - a.createdAt).filter((i) => !current.recordingIds.includes(i.id));
    if (!ideas.length) { await modal('Nothing to attach', 'There are no other captured ideas on this device.', [{ label: 'OK', value: true }]); return; }
    const body = el('div', { class: 'pick' });
    for (const i of ideas.slice(0, 200)) body.appendChild(el('button', { type: 'button', class: 'pick-item', onclick: () => closeModal(i.id) }, `${i.title} · ${C.fmtDate(i.createdAt)} · ${C.fmtClock(i.duration)}`));
    const chosen = await modal('Attach a captured idea', body, [{ label: 'Cancel', value: null }]);
    if (chosen) await linkIdea(chosen);
  }
  async function recordScratch() {
    stopPlayer(); // one thing uses the sound at a time
    await saveSong();
    pendingScratch = current.id; scratchStarting = true;
    await C.startRecording();
    scratchStarting = false;
    if (!C.rec.active) pendingScratch = null;
  }

  /* ---------- attachments ---------- */
  const fileKind = (f) => { const type=L.previewType(f); return type.startsWith('image/') ? 'image' : type==='application/pdf' ? 'pdf' : type==='text/plain' ? 'text' : 'other'; };
  const fmtSize = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
  async function renderFiles() {
    const box = $('#wFiles'); box.innerHTML = '';
    if (!current.attachmentIds.length) { box.appendChild(el('p', { class: 'muted small' }, 'No attachments.')); return; }
    const ul = el('ul', { class: 'files' });
    for (const id of current.attachmentIds) {
      const f = await C.store.get('files', id);
      if (!f) { ul.appendChild(el('li', {}, el('span', { class: 'muted' }, 'An attachment that is no longer on this device'), el('button', { onclick: () => removeFile(id, true) }, 'Remove link'))); continue; }
      const kind = fileKind(f), onStage = (current.performAttachmentIds || []).includes(id);
      ul.appendChild(el('li', { 'data-file': id }, el('span', {}, el('strong', {}, f.name), ` · ${fmtSize(f.size)}`, onStage ? el('span', { class: 'badge ok' }, 'shown when performing') : ''),
        el('span', { class: 'buttons' },
          el('button', { onclick: () => viewFile(f) }, 'View'),
          kind !== 'other' ? el('button', { onclick: () => toggleStage(id) }, onStage ? 'Do not show when performing' : 'Show when performing') : '',
          kind === 'text' ? el('button', { onclick: () => useAsChart(f) }, 'Use the text as the chart…') : '',
          el('button', { class: 'danger', onclick: () => removeFile(id) }, 'Remove'))));
    }
    box.appendChild(ul);
  }
  async function addFile(file) {
    if(file.size>L.LIMITS.binaryBytes) { C.notice('Attachments must be under 128 MB. Your original file is unchanged.',true); return; }
    let buf;
    try { buf = await file.arrayBuffer(); } catch (e) { C.notice('That file could not be read (' + C.errName(e) + ').', true); return; }
    const rec = { id: L.newId('file'), songId: current.id, name: file.name, mime: file.type || '', size: buf.byteLength, crc: SC.crc32(new Uint8Array(buf)), buf, addedAt: Date.now(), role: 'attachment' };
    try {
      await C.store.put('files', rec);
      const back = await C.store.get('files', rec.id);
      if (!back || SC.crc32(new Uint8Array(back.buf)) !== rec.crc) throw new Error('it did not match when read back');
    } catch (e) { C.notice(`Song Catcher could not keep “${file.name}” on this device (${C.errName(e)}). Your original file is untouched.`, true); return; }
    current.attachmentIds.push(rec.id);
    addHistory('attachment', `Attached “${file.name}”`);
    changed(); await renderFiles(); renderHistory();
  }
  let viewUrl = null;
  async function viewFile(f) {
    if (viewUrl) URL.revokeObjectURL(viewUrl);
    const kind = fileKind(f);
    viewUrl = URL.createObjectURL(new Blob([f.buf], { type: L.previewType(f) }));
    let body;
    if (kind === 'image') body = el('img', { src: viewUrl, alt: f.name, class: 'att-image' });
    else if (kind === 'pdf') body = el('div', {}, el('iframe', { src: viewUrl, title: f.name, class: 'att-pdf', sandbox:'' }), el('p', { class: 'muted small' }, 'If the PDF does not show here, or only its first page shows (as on iPhone), use Open' + (C.shareAction(new Blob(), 'x.pdf') ? ' or “Share or Save to Files” to read it in Files or Books.' : ' or Download.')));
    else if (kind === 'text') body = el('pre', { class: 'raw' }, new TextDecoder().decode(f.buf));
    else body = el('p', {}, 'Song Catcher keeps this attachment unchanged. Download it to open it in an appropriate application.');
    // Open and Share run inside the tap itself: phones refuse new windows and the share sheet otherwise.
    const blob = new Blob([f.buf], { type: L.previewType(f) });
    const share = C.shareAction(blob, f.name);
    // Open (a new tab) only for a real PDF or picture, checked by its first bytes and typed as exactly that (since the
    // security review a file is never opened as anything that could run scripts).
    const r = await modal(f.name, body, (kind === 'pdf' || kind === 'image' ? [{ label: 'Open', value: () => { window.open(viewUrl, '_blank'); return 'open'; } }] : [])
      .concat([{ label: 'Download', value: 'download' }])
      .concat(share ? [{ label: share.label, value: () => { share.fn(); return 'share'; } }] : [])
      .concat([{ label: 'Close', value: null, primary: true }]));
    if (r === 'download') C.download(blob, f.name);
  }
  function toggleStage(id) {
    const on = current.performAttachmentIds.includes(id);
    current.performAttachmentIds = on ? current.performAttachmentIds.filter((x) => x !== id) : current.performAttachmentIds.concat(id);
    changed(); renderFiles();
  }
  async function useAsChart(f) {
    const text = new TextDecoder().decode(f.buf);
    const conv = L.chordsOverLyricsToChordPro(text);
    const prev = el('div', { class: 'chart preview' });
    renderChart(prev, conv.converted ? conv.text : text, { size: 14 });
    const body = el('div', {}, el('p', {}, `The text of “${f.name}”${conv.converted ? `, with ${conv.converted} chord line${conv.converted === 1 ? '' : 's'} anchored to the words below ${conv.converted === 1 ? 'it' : 'them'}` : ''}. The attachment itself stays exactly as it is.`), prev);
    const r = await modal('Use the text as the chart?', body, [{ label: 'Replace the draft', value: 'replace', primary: true }, { label: 'Add to the end of the draft', value: 'append' }, { label: 'Cancel', value: null }]);
    if (!r) return;
    const t = conv.converted ? conv.text : text;
    const after = r === 'replace' ? t.length : current.draft.length + 2 + t.length;
    if (after > L.LIMITS.textChars) { C.notice(`That would make the draft about ${Math.round(after / 1000)},000 characters, more than the ${L.LIMITS.textChars / 1000},000 a song's draft can hold and still be backed up. The draft is unchanged; use a shorter text, or keep the file as an attachment.`, true); return; }
    if (current.draft.trim()) current.versions.push({ id: L.newId('ver'), at: Date.now(), label: 'Draft before “' + f.name + '”', text: current.draft });
    current.draft = r === 'replace' ? t : current.draft + (current.draft.endsWith('\n') ? '' : '\n') + '\n' + t;
    $('#wDraft').value = current.draft;
    addHistory('version', `${r === 'replace' ? 'Replaced the draft with' : 'Added to the draft'} the text of “${f.name}”${current.versions.length ? ' (previous draft kept as a version)' : ''}`);
    changed(); renderPreview(); renderVersions(); renderHistory();
  }
  async function removeFile(id, linkOnly) {
    if (!linkOnly) {
      const f = await C.store.get('files', id);
      const ok = await modal('Remove attachment?', `Remove “${f ? f.name : 'this attachment'}” from this song and from this device? Copies you have elsewhere are not affected.`, [{ label: 'Remove', value: true, danger: true }, { label: 'Cancel', value: false }]);
      if (!ok) return;
      const kept = !(await deleteFileUnlessShown(id));
      addHistory('attachment', `Removed attachment “${f ? f.name : id}”` + (kept ? ' (still kept on this device: another song or a prepared show uses it)' : ''));
    }
    current.attachmentIds = current.attachmentIds.filter((x) => x !== id);
    current.performAttachmentIds = current.performAttachmentIds.filter((x) => x !== id);
    changed(); await renderFiles(); renderHistory();
  }

  // A show that was already prepared keeps the attachments it shows: such a file is only marked,
  // and goes once no prepared show and no song uses it (see pruneFiles, after Prepare or Delete setlist).
  async function deleteFileUnlessShown(id) {
    // Another song may use the same file (a "restored copy" shares its attachments): then it stays.
    const others = (await C.store.all('songs')).some((x) => x.id !== (current && current.id) && (x.attachmentIds || []).concat(x.performAttachmentIds || []).includes(id));
    if (others) return false;
    const shown = (await C.store.all('setlists')).some((l) => l.snapshot && l.snapshot.items.some((x) => (x.attachmentIds || []).includes(id)));
    if (!shown) { await C.store.del('files', id); return true; }
    const f = await C.store.get('files', id);
    if (f && !f.keptForShow) { f.keptForShow = true; await C.store.put('files', f); }
    return false;
  }
  async function pruneFiles() {
    const used = new Set();
    for (const s of await C.store.all('songs')) for (const id of (s.attachmentIds || []).concat(s.performAttachmentIds || [])) used.add(id);
    for (const l of await C.store.all('setlists')) if (l.snapshot) for (const x of l.snapshot.items) for (const id of x.attachmentIds || []) used.add(id);
    for (const id of await C.store.keys('files')) { if (used.has(id)) continue; const f = await C.store.get('files', id); if (f && f.keptForShow) await C.store.del('files', id); }
  }

  /* ---------- history ---------- */
  const KIND = { practice: 'Practice', performance: 'Performance', note: 'Note', version: 'Writing', recording: 'Recording', attachment: 'Attachment', credit: 'Credits', import: 'Import' };
  function renderHistory() {
    const ul = $('#wHistory'); ul.innerHTML = '';
    for (const h of current.history.slice().reverse().slice(0, 100)) ul.appendChild(el('li', {}, el('span', { class: 'muted small' }, C.fmtDate(h.at) + ' · ' + (KIND[h.kind] || h.kind)), ' ', h.text));
  }

  /* ---------- delete, print ---------- */
  async function deleteSong() {
    const sets = (await C.store.all('setlists')).filter((l) => l.items.some((it) => it.songId === current.id));
    const ok = await modal('Delete this song?', `Delete “${current.title}” with its lyrics, versions, arrangements, history and attachments from this device? Its recordings stay in Capture.${sets.length ? ` It is in ${sets.length === 1 ? 'a setlist' : sets.length + ' setlists'} (${sets.map((l) => l.name).join(', ')}); a show that was already prepared keeps its frozen copy.` : ''} Copies and backups you have elsewhere are not affected.`, [{ label: 'Delete', value: true, danger: true }, { label: 'Cancel', value: false }]);
    if (!ok) return;
    clearTimeout(saveTimer);
    for (const id of current.attachmentIds) { try { await deleteFileUnlessShown(id); } catch (e) {} }
    await songsStore.del(current.id);
    current = null; lastSongId = null;
    await showSongs();
  }
  function setupLine(s, a, extra) {
    const v = L.arrangementView(a);
    return [a.key ? 'Key ' + a.key + (v.capo ? ` (capo ${v.capo}: ${v.shapesKey} shapes)` : '') : '', !a.key && v.capo ? 'Capo ' + v.capo : '', a.tuning !== 'standard' ? v.tuningLabel : '',
      a.harmonicaKey ? `Harmonica ${a.harmonicaKey}${a.harmonicaPosition ? ', ' + ordinal(a.harmonicaPosition) + ' position' : ''}` : '', s.tempo ? (s.tempo === 'free' ? 'free time' : s.tempo + ' BPM') : '', extra || ''].filter(Boolean).join(' · ');
  }
  const ordinal = (n) => ({ 1: '1st', 2: '2nd', 3: '3rd' }[n] || n + 'th');
  async function doPrint(pages) {
    const area = $('#printArea'); area.innerHTML = '';
    for (const pg of pages) {
      const page = el('section', { class: 'print-page' }, el('h1', {}, pg.title), pg.setup ? el('p', { class: 'print-setup' }, pg.setup) : '');
      if (layout.shapes && pg.text) { const sb = el('div', { class: 'shapes print-shapes' }); renderShapes(sb, pg.text, pg.arrangement); page.appendChild(sb); }
      const box = el('div', { class: 'chart print-chart' });
      renderChart(box, pg.text, { size: 14, shift: pg.shift || 0, flats: pg.flats });
      page.appendChild(box); area.appendChild(page);
    }
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    try { window.print(); } catch (e) {}
    setTimeout(done, 60000); // only the print preview uses this layout; iPhone returns from print() before showing it
  }

  /* ---------- layout settings ---------- */
  async function editLayout() {
    await loadLayout();
    const l = Object.assign({}, layout);
    const prev = el('div', { class: 'chart preview' });
    const sample = current && current.draft.trim() ? current.draft.split('\n').slice(0, 8).join('\n') : '{c: Verse 1}\n[G]Down by the [C]river where the [D]willows grow\n[G]I set my [Em]lantern [C]low\n\n[Chorus]\n[C]Carry me [G]home';
    const draw = () => { const keep = layout; layout = l; renderChart(prev, sample, {}); layout = keep; };
    const field = (label, input) => el('label', {}, label, input);
    const sel = (key, opts) => { const s = el('select', { onchange: (e) => { l[key] = isNaN(+e.target.value) || e.target.value === '' ? e.target.value : +e.target.value; draw(); } }); for (const [v, t] of opts) s.appendChild(el('option', { value: v }, t)); s.value = String(l[key]); return s; };
    const body = el('div', {},
      el('p', { class: 'muted small' }, l.approved ? 'This layout was marked as approved.' : 'Provisional layout: not yet approved by Jason. Adjust it, and mark it approved once a real chart looks right.'),
      el('div', { class: 'form-grid' },
        field('Typeface', sel('font', [['sans', 'Plain (sans-serif)'], ['serif', 'Book (serif)'], ['mono', 'Typewriter (monospace)']])),
        field('Text size on stage', sel('size', [16, 18, 20, 24, 28, 32, 40].map((x) => [String(x), x + ' px']))),
        field('Chord size', sel('chordScale', [['0.75', 'Smaller'], ['0.9', 'Slightly smaller'], ['1', 'Same as words']])),
        field('Line spacing', sel('lineHeight', [['1.2', 'Tight'], ['1.35', 'Normal'], ['1.6', 'Loose']])),
        field('Margins', sel('margin', [['8', 'Narrow'], ['16', 'Normal'], ['32', 'Wide']])),
        field('Chord colour', sel('chordColor', [['accent', 'Green'], ['ink', 'Same as words'], ['rec', 'Red']])),
        field('Section labels', sel('sectionStyle', [['bold', 'Bold'], ['italic', 'Italic'], ['boxed', 'Boxed']])),
        field('Chords', sel('showChords', [['true', 'Show chords'], ['false', 'Words only']])),
        field('Chord shapes on printed charts', sel('shapes', [['false', 'Not printed'], ['true', 'Printed under the title']]))),
      el('label', { class: 'inline' }, el('input', { type: 'checkbox', checked: l.approved, onchange: (e) => { l.approved = e.target.checked; } }), 'Jason has approved this layout'),
      prev);
    draw();
    const ok = await modal('Chart layout', body, [{ label: 'Save layout', value: true, primary: true }, { label: 'Cancel', value: false }]);
    if (!ok) return;
    l.showChords = l.showChords === true || l.showChords === 'true';
    l.shapes = l.shapes === true || l.shapes === 'true';
    layout = l;
    await C.store.put('settings', { key: 'chartLayout', value: l });
    if (current) renderPreview();
  }

  /* ---------- importing a song list ---------- */
  let imp = null;
  async function startImport(file) {
    if (!file) return;
    if(file.size>L.LIMITS.zipBytes) { C.notice('Song lists must be under 20 MB. Nothing was imported.',true); return; }
    let buf;
    try { buf = await file.arrayBuffer(); } catch (e) { C.notice('That file could not be read (' + C.errName(e) + '). Nothing was imported.', true); return; }
    let sheets;
    try {
      if (/\.xlsx$/i.test(file.name) || /spreadsheetml/.test(file.type)) sheets = await L.readXlsx(buf);
      else if (/\.xls$/i.test(file.name)) throw new Error('older Excel files (.xls) cannot be read; in Excel choose Save As, and pick “Excel Workbook (.xlsx)” or “CSV”');
      else sheets = [{ name: file.name, rows: L.parseCSV(L.decodeText(buf), /\.tsv$/i.test(file.name) ? '\t' : undefined) }];
    } catch (e) { C.notice(`“${file.name}” could not be read as a song list: ${e.message || C.errName(e)}. Nothing was imported.`, true); return; }
    sheets = sheets.filter((s) => s.rows.length);
    if (!sheets.length) { C.notice(`“${file.name}” has no rows to import. Nothing was imported.`, true); return; }
    imp = { file, buf, sheets, sheet: 0, songs: await C.store.all('songs') };
    imp.plan = L.planImport(imp.sheets[0].rows, { songs: imp.songs });
    renderImport();
  }
  function renderImport() {
    const box = $('#importPanel'); box.hidden = false; box.innerHTML = '';
    const sh = imp.sheets[imp.sheet], plan = imp.plan;
    const replan = (opts) => { imp.page = 0; imp.plan = L.planImport(sh.rows, Object.assign({ songs: imp.songs, headerRow: imp.plan.headerRow }, opts)); renderImport(); };
    box.appendChild(el('h2', {}, `Import from “${imp.file.name}”`));
    box.appendChild(el('p', { class: 'muted small' }, 'Nothing has been imported yet. Check how the columns are read and what will happen to each row, then choose Import. Original values are kept with every song, and the file itself is kept unchanged as an attachment record.'));
    if (imp.sheets.length > 1) {
      const s = el('select', { 'aria-label': 'Sheet', onchange: (e) => { imp.sheet = +e.target.value; imp.plan = L.planImport(imp.sheets[imp.sheet].rows, { songs: imp.songs }); renderImport(); } });
      imp.sheets.forEach((x, i) => s.appendChild(el('option', { value: String(i) }, x.name)));
      s.value = String(imp.sheet);
      box.appendChild(el('label', { class: 'inline' }, 'Sheet', s));
    }
    box.appendChild(el('p', {}, plan.headerRow >= 0 ? `Column names found in row ${(sh.rows[plan.headerRow] && sh.rows[plan.headerRow].n) || plan.headerRow + 1}.` : 'No column names found: the first column is read as the title.'));
    const mapTable = el('div', { class: 'map-grid' });
    plan.headers.forEach((h, i) => {
      const s = el('select', { 'aria-label': 'Field for ' + h, 'data-col': String(i), onchange: (e) => { const m = plan.mapping.slice(); m[i] = e.target.value; replan({ mapping: m }); } });
      s.appendChild(el('option', { value: '' }, '(not imported)'));
      for (const [k, t] of Object.entries(L.IMPORT_FIELDS)) s.appendChild(el('option', { value: k }, t));
      s.value = plan.mapping[i] || '';
      mapTable.appendChild(el('label', {}, el('span', { class: 'map-col' }, h || `Column ${i + 1}`), s));
    });
    box.appendChild(el('details', { open: true }, el('summary', {}, 'How the columns are read'), mapTable));
    const counts = Object.entries(plan.counts).map(([k, n]) => `${n} ${k}`).join(' · ');
    box.appendChild(el('p', { id: 'importSummary' }, `${counts}. ${plan.issues ? plan.issues + ' value' + (plan.issues === 1 ? '' : 's') + ' not understood (left empty, kept in the original row).' : ''}`));
    const table = el('table', { class: 'import-table' }, el('thead', {}, el('tr', {}, el('th', {}, 'Row'), el('th', {}, 'Title'), el('th', {}, 'What happens'), el('th', {}, 'Notes'))));
    const tb = el('tbody');
    const pageSize = 100, pages = Math.max(1, Math.ceil(plan.items.length / pageSize));
    imp.page = Math.min(imp.page || 0, pages - 1);
    for (const it of plan.items.slice(imp.page * pageSize, (imp.page + 1) * pageSize)) {
      const act = el('select', { 'aria-label': 'Action for row ' + it.row, 'data-row': String(it.row), onchange: (e) => { it.action = e.target.value; renderImportButton(); } });
      const opts = it.status === 'no title' ? [['skip', 'Skip (no title)']] : it.match ? [['skip', 'Skip (already in your library)'], ['fill', 'Fill in empty fields only'], ['add', 'Add as a separate song']] : it.status === 'repeated in this file' ? [['skip', 'Skip (repeat of row ' + it.firstRow + ')'], ['add', 'Add anyway']] : [['add', 'Add'], ['skip', 'Skip']];
      for (const [v, t] of opts) act.appendChild(el('option', { value: v }, t));
      act.value = it.action;
      const notes = [].concat(it.issues, it.notes || [], it.note ? [it.note] : [], (it.differences || []).map((d) => `${d.field}: here “${d.have}”, in the file “${d.file}”`));
      tb.appendChild(el('tr', { class: it.status === 'new' ? '' : 'flag' }, el('td', {}, String(it.row)), el('td', {}, it.fields.title || el('em', {}, '(none)')), el('td', {}, act), el('td', { class: 'small' }, notes.join('; '))));
    }
    table.appendChild(tb);
    box.appendChild(el('div', { class: 'table-scroll' }, table));
    if (pages > 1) box.appendChild(el('div', { class: 'buttons' },
      el('button', { id: 'importPrevious', disabled: imp.page === 0, onclick: () => { imp.page--; renderImport(); } }, 'Previous rows'),
      el('span', {}, `Page ${imp.page + 1} of ${pages} · ${plan.items.length} rows total`),
      el('button', { id: 'importNext', disabled: imp.page === pages - 1, onclick: () => { imp.page++; renderImport(); } }, 'Next rows')));
    box.appendChild(el('div', { class: 'buttons' }, el('button', { id: 'importGo', class: 'primary', onclick: commitImport }, ''), el('button', { onclick: () => { imp = null; box.hidden = true; } }, 'Cancel')));
    renderImportButton();
  }
  function renderImportButton() {
    const n = imp.plan.items.filter((x) => x.action === 'add').length, f = imp.plan.items.filter((x) => x.action === 'fill').length;
    const b = $('#importGo'); if (!b) return;
    b.textContent = `Import: add ${n} song${n === 1 ? '' : 's'}${f ? `, fill in ${f}` : ''}`;
    b.disabled = !n && !f;
  }
  async function commitImport() {
    if (!imp || imp.busy) return;
    const job = imp;
    // A backup holds at most LIMITS.elements records in all (recordings, songs, setlists, attachments, settings):
    // never import more songs than could still be backed up.
    const adding = job.plan.items.filter((it) => it.action === 'add').length;
    const have = (await C.store.keys('ideas')).length + (await C.store.keys('songs')).length + (await C.store.keys('setlists')).length + (await C.store.keys('files')).length + (await C.store.keys('settings')).length;
    if (have + adding + 1 > L.LIMITS.elements) { C.notice(`Importing ${adding} songs would give this library more than the ${L.LIMITS.elements.toLocaleString()} records a backup can hold (it has ${have.toLocaleString()} now). Nothing was imported; import a smaller part of the list.`, true); return; }
    job.busy = true;
    $('#importPanel').querySelectorAll('button, select').forEach((b) => { b.disabled = true; });
    const ctx = { fileName: job.file.name, sheet: job.sheets[job.sheet].name, now: Date.now() };
    let added = 0, filled = 0; const failed = [];
    // The list itself is kept exactly as it was, so every imported value can be traced back.
    const src = { id: L.newId('file'), songId: null, name: job.file.name, mime: job.file.type || '', size: job.buf.byteLength, crc: SC.crc32(new Uint8Array(job.buf)), buf: job.buf, addedAt: ctx.now, role: 'import-source' };
    try {
      await C.store.put('files', src);
      const back = await C.store.get('files', src.id);
      if (!back || !back.buf || back.buf.byteLength !== src.size || SC.crc32(new Uint8Array(back.buf)) !== src.crc) throw new Error('The saved source file did not match');
    } catch (e) {
      job.busy = false;
      C.notice(`No songs were imported because the original list could not be kept (${C.errName(e)}). The preview is still available; free some space and try again.`, true);
      if (imp === job) renderImport();
      return;
    }
    for (const it of job.plan.items) {
      if (it.action !== 'add' && it.action !== 'fill') continue;
      try {
        const target = it.action === 'fill' ? await C.store.get('songs', it.match) : null;
        if (it.action === 'fill' && !target) throw new Error('The song is no longer in the library');
        const r = L.applyImport(it, target, ctx);
        const srcRec = target ? r.song.imports[r.song.imports.length - 1] : r.song.source;
        srcRec.fileId = src.id; // which kept file this row came from
        await songsStore.put(r.song);
        if (target) filled++; else added++;
      } catch (e) { failed.push(`row ${it.row} (${C.errName(e)})`); }
    }
    job.busy = false;
    if (imp === job) { $('#importPanel').hidden = true; imp = null; }
    C.notice(`Song list imported: ${added} song${added === 1 ? '' : 's'} added${filled ? `, ${filled} filled in (only empty fields)` : ''}. Nothing already in your library was overwritten.${failed.length ? ' Problems: ' + failed.join('; ') + '.' : ''}`, true);
    await renderSongList();
  }

  /* ---------- a captured idea and its song ---------- */
  async function renderIdeaSong(idea) {
    const box = $('#ideaSong'); box.innerHTML = '';
    const songs = (await songsStore.all()).filter((s) => s.recordingIds.includes(idea.id));
    if (songs.length) {
      box.append('A recording of: ', ...songs.map((s) => el('button', { class: 'link', onclick: () => C.navigate('write', s.id) }, s.title)));
      return;
    }
    box.append(el('span', { class: 'muted small' }, 'Not part of a song yet. '),
      el('button', { onclick: () => makeSongFromIdea(idea) }, 'Make it a song'),
      el('button', { onclick: () => addIdeaToSong(idea) }, 'Add to a song…'));
  }
  async function makeSongFromIdea(idea) {
    await C.saveNow();
    const s = L.newSong({ title: idea.title, recordingIds: [idea.id], readiness: 'writing', source: { kind: 'idea', ideaId: idea.id } });
    s.authorship = 'original'; // a melody Jason caught himself
    const k = L.keyCandidates(idea.notes || []);
    if (k.candidates.length && !k.uncertain) { s.arrangements[0].key = k.candidates[0].key; s.arrangements[0].keyStatus = 'suggested'; }
    s.history.push({ id: L.newId('h'), at: Date.now(), kind: 'note', text: `Song started from the captured idea “${idea.title}”` + (s.arrangements[0].key ? ` (key ${s.arrangements[0].key} suggested from its notes)` : '') });
    await songsStore.put(s);
    await C.navigate('write', s.id);
  }
  async function addIdeaToSong(idea) {
    const all = (await songsStore.all()).sort((a, b) => a.title.localeCompare(b.title));
    if (!all.length) return makeSongFromIdea(idea);
    const body = el('div', { class: 'pick' });
    for (const s of all.slice(0, 300)) body.appendChild(el('button', { type: 'button', class: 'pick-item', onclick: () => closeModal(s.id) }, s.title));
    const chosen = await modal('Add this recording to a song', body, [{ label: 'Cancel', value: null }]);
    if (!chosen) return;
    await editStoredSong(chosen, (s) => {
      if (s.recordingIds.includes(idea.id)) return false;
      s.recordingIds.push(idea.id);
      s.history.push({ id: L.newId('h'), at: Date.now(), kind: 'recording', text: `Attached recording “${idea.title}”` });
    });
    renderIdeaSong(idea);
  }
  /* A change made to a song from another screen: always to the stored song (Write's copy may be older
     than what other screens have stored since), and Write's copy follows: replaced by the stored one
     when it has no unsaved changes, otherwise given the same change so its next save keeps it. */
  async function editStoredSong(id, change) {
    const s = await songsStore.get(id);
    if (!s || change(s) === false) return s;
    s.updatedAt = Date.now();
    await songsStore.put(s);
    if (current && current.id === id) { if (dirty) change(current); else current = L.normalizeSong(JSON.parse(JSON.stringify(s))); }
    return s;
  }

  /* ================= wiring ================= */
  C.onWire.push(() => {
    $('#newSong').onclick = () => newSong();
    $('#fileSongList').onchange = (e) => { startImport(e.target.files[0]); e.target.value = ''; };
    $('#songSearch').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderSongList, 150); };
    $('#fltAuthor').onchange = renderSongList; $('#fltReady').onchange = renderSongList;
    $('#wTitle').oninput = (e) => { current.title = e.target.value.trim() || 'Untitled song'; changed(); };
    // syllable counts in the preview (a writing aid; never on stage or in print), remembered on this device
    $('#wSyl').onchange = async () => { renderPreview(); try { await C.store.put('settings', { key: 'syllables', value: $('#wSyl').checked }); } catch (e) {} };
    C.onReady.push(async () => { try { const st = await C.store.get('settings', 'syllables'); $('#wSyl').checked = !!(st && st.value); } catch (e) {} if (current) renderPreview(); });
    $('#wDraft').maxLength = L.LIMITS.textChars; // (a longer draft could not be backed up)
    $('#wDraft').oninput = (e) => { current.draft = e.target.value; current.draftUpdatedAt = Date.now(); changed(); clearTimeout(previewTimer); previewTimer = setTimeout(() => { renderPreview(); renderVersions(); }, 200); };
    $('#wSpare').oninput = (e) => { current.spare = e.target.value; changed(); };
    $('#wPrivate').oninput = (e) => { current.privateNotes = e.target.value; changed(); };
    $('#wAuthorship').onchange = (e) => { current.authorship = e.target.value; addHistory('credit', `Marked as ${L.AUTHORSHIP[current.authorship].toLowerCase()}`); changed(); renderHistory(); };
    $('#wArtist').oninput = (e) => { current.artist = e.target.value.trim(); changed(); };
    const list = (v) => v.split(/\s*;\s*/).map((x) => x.trim()).filter(Boolean);
    $('#wAlt').oninput = (e) => { current.altTitles = list(e.target.value); changed(); };
    $('#wTags').oninput = (e) => { current.tags = list(e.target.value); changed(); };
    $('#wReady').onchange = (e) => { current.readiness = e.target.value; addHistory('note', `Readiness: ${L.READINESS[current.readiness]}`); changed(); renderHistory(); };
    $('#wLength').onchange = (e) => { const d = L.parseDuration(e.target.value.trim()); current.durationSec = d.value; current.durationStatus = d.value ? 'entered' : ''; e.target.value = d.value ? L.fmtDuration(d.value) : ''; if (d.issue && e.target.value) C.notice('Length not understood; use minutes and seconds, like 3:30.'); changed(); };
    $('#wTempo').onchange = (e) => { const v = e.target.value.trim(); current.tempo = /^free/i.test(v) ? 'free' : +v >= 30 && +v <= 300 ? Math.round(+v) : null; current.tempoStatus = current.tempo ? 'entered' : ''; e.target.value = current.tempo == null ? '' : current.tempo; changed(); };
    $('#wTap').onclick = () => { const now = performance.now(); if (taps.length && now - taps[taps.length - 1] > 3000) taps = []; taps.push(now); const b = L.tapTempo(taps); if (b) { current.tempo = b; current.tempoStatus = 'tapped'; $('#wTempo').value = b; changed(); } };
    $('#wAddWriter').onclick = () => { const n = $('#wWriterName').value.trim(); if (!n) return; current.songwriters.push({ name: n, status: 'entered' }); addHistory('credit', `Added songwriter ${n}`); $('#wWriterName').value = ''; changed(); renderWriters(); renderHistory(); };
    $('#wConvert').onclick = convertChordsOver;
    $('#wSaveVersion').onclick = () => saveVersion();
    $('#wLayout').onclick = editLayout;
    $('#wAddArr').onclick = () => { const a = L.newArrangement({ name: 'Arrangement ' + (current.arrangements.length + 1) }); current.arrangements.push(a); changed(); renderArrangements(); };
    $('#wScratch').onclick = recordScratch;
    $('#wLinkIdea').onclick = chooseIdea;
    $('#wAudioFile').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const id = await C.importAudio(f, { stay: true }); if (id) await linkIdea(id); };
    $('#wFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) addFile(f); };
    $('#wLogPractice').onclick = () => { addHistory('practice', $('#wHistNote').value.trim() || 'Practised'); $('#wHistNote').value = ''; changed(); renderHistory(); };
    $('#wLogNote').onclick = () => { const t = $('#wHistNote').value.trim(); if (!t) return; addHistory('note', t); $('#wHistNote').value = ''; changed(); renderHistory(); };
    $('#wDelete').onclick = deleteSong;
    $('#wCopy').onclick = async () => {
      await saveSong();
      let omitPrivate = false;
      if ((current.privateNotes || '').trim()) {
        const r = await modal('Include the private notes?', 'This song has private notes. Include them if the copy is for you, to keep or to move to another device. Leave them out if the copy is for someone else.', [{ label: 'Include them (a copy for me)', value: 'keep', primary: true }, { label: 'Leave them out (to share)', value: 'omit' }, { label: 'Cancel', value: null }]);
        if (!r) return;
        omitPrivate = r === 'omit';
      }
      await C.exportSongCopy(current.id, { omitPrivate });
      const s = await songsStore.get(current.id); current.exportRequestedAt = s.exportRequestedAt; current.exportRequestedKey = s.exportRequestedKey; renderStatus(); };
    $('#wPrint').onclick = () => { const a = performArr(current); const v = L.arrangementView(a); doPrint([{ title: current.title, text: current.draft, setup: setupLine(current, a), shift: v.shiftForShapes, flats: L.prefersFlats(v.shapesKey), arrangement: a }]); };
    $('#wPerform').onclick = async () => { await saveSong(); if (C.tabs.stageSong) C.tabs.stageSong(current.id); };
  });
  C.tabs.songs = showSongs;
  C.tabs.write = (id) => showWrite(id);
  C.beforeLeave = async () => { if (current) await saveSong(); stopPlayer(); return true; };
  C.beforeReload = async () => { if (current) await saveSong(); };
  C.onOpenIdea.push(renderIdeaSong);
  C.onRecordStart.push(() => { if (!scratchStarting) pendingScratch = null; }); // an ordinary recording is never a scratch take
  C.onRecorded.push(async (idea) => {
    if (!pendingScratch) return;
    const s = await songsStore.get(pendingScratch);
    pendingScratch = null;
    if (!s) return;
    s.recordingIds.push(idea.id);
    s.history.push({ id: L.newId('h'), at: Date.now(), kind: 'recording', text: `Scratch take “${idea.title}” recorded` });
    s.updatedAt = Date.now();
    await songsStore.put(s);
    if (current && current.id === s.id) current = L.normalizeSong(s);
  });
  C.onShow.push((v, why) => { if (why === 'checked' && v === 'write' && current) songsStore.get(current.id).then((s) => { if (s) { current.verifiedAt = s.verifiedAt; current.verifiedKey = s.verifiedKey; renderStatus(); } }); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && current) saveSong(); });

  /* Chords suggested on the Capture screen go into the spare lines of a song this idea belongs to
     (never into the draft: the writer decides what to use). */
  async function addChordsToSong(idea, text, what = 'Chord suggestions from') {
    const linked = (await songsStore.all()).filter((s) => s.recordingIds.includes(idea.id)).sort((a, b) => a.title.localeCompare(b.title));
    if (!linked.length) { C.notice('This idea is not part of a song yet. Use “Make it a song” or “Add to a song…” above, then add the chords.'); return false; }
    let id = linked[0].id;
    if (linked.length > 1) {
      const body = el('div', { class: 'pick' });
      for (const s of linked) body.appendChild(el('button', { type: 'button', class: 'pick-item', onclick: () => closeModal(s.id) }, s.title));
      id = await modal('Add the chords to which song?', body, [{ label: 'Cancel', value: null }]);
      if (!id) return false;
    }
    const s = await editStoredSong(id, (x) => {
      x.spare = (x.spare && x.spare.trim() ? x.spare.replace(/\s+$/, '') + '\n\n' : '') + text;
      x.history.push({ id: L.newId('h'), at: Date.now(), kind: 'note', text: `${what} the captured idea “${idea.title}” added to the spare lines` });
    });
    if (!s) { C.notice('That song could not be found.'); return false; }
    C.notice(`Added to the spare lines of “${s.title}” (under Spare lines and alternate verses in Write). Nothing in its lyrics was changed.`, false, [{ label: 'Open it', fn: () => C.navigate('write', s.id) }]);
    return true;
  }
  // Choose one of the other captured ideas (newest first); null when cancelled
  async function pickIdea(title, exceptId) {
    const ideas = (await C.store.all('ideas')).filter((i) => i.id !== exceptId).sort((a, b) => b.createdAt - a.createdAt);
    if (!ideas.length) { await modal(title, 'There are no other captured ideas on this device.', [{ label: 'OK', value: null }]); return null; }
    const body = el('div', { class: 'pick' });
    for (const i of ideas.slice(0, 200)) body.appendChild(el('button', { type: 'button', class: 'pick-item', 'data-idea': i.id, onclick: () => closeModal(i.id) }, `${i.title} · ${C.fmtDate(i.createdAt)} · ${C.fmtClock(i.duration)}`));
    return modal(title, body, [{ label: 'Cancel', value: null }]);
  }
  C.lib = { pickIdea, addChordsToSong, renderShapes, renderChart, applyLayout, loadLayout, get layout() { return layout; }, modal, el, openSong, setupLine, doPrint, performArr, songStatus, fileKind, saveSong, pruneFiles, get current() { return current; } };
})();
