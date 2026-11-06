/* Song Catcher — the Perform screens (setlists, preparing a show, performance mode) and the Tuner
   screen with a metronome. Builds on app.js (window.SCCore), songs.js (window.SongLib),
   tuner.js (window.SCTuner) and library.js (SCCore.lib). */
(() => {
  'use strict';
  const C = window.SCCore, L = window.SongLib, T = window.SCTuner;
  const $ = (s) => document.querySelector(s);
  const el = C.lib.el, modal = C.lib.modal;
  const safeSet = (s) => {
    if(!s) return s;
    if(!L.validSnapshot(s.snapshot)) { C.notice('A saved performance copy is damaged. Its setlist can still be opened, removed, or prepared again.',true); return Object.assign({},s,{snapshot:null}); }
    return s;
  };
  const sets = { all: async () => (await C.store.all('setlists')).map(safeSet), get: async (id) => safeSet(await C.store.get('setlists', id)), put: (s) => C.store.put('setlists', s), del: (id) => C.store.del('setlists', id) };
  const songsById = async () => Object.fromEntries((await C.store.all('songs')).map((s) => [s.id, L.normalizeSong(s)]));

  /* ================= setlists ================= */
  let set = null, setTimer = null, stageShapes = false;
  C.onReady.push(async () => { try { const st = await C.store.get('settings', 'stageShapes'); stageShapes = !!(st && st.value); } catch (e) {} });
  async function showPerform() {
    C.show('perform');
    await renderSetlists();
    if (set) await renderSet();
  }
  async function renderSetlists() {
    const all = (await sets.all()).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || b.updatedAt - a.updatedAt);
    const byId = await songsById();
    const ul = $('#setlistList'); ul.innerHTML = '';
    $('#setEmpty').hidden = all.length > 0;
    for (const l of all) {
      const d = L.setlistDuration(l, byId);
      ul.appendChild(el('li', {}, el('button', { class: 'open', 'data-set': l.id, onclick: () => openSet(l.id) },
        el('span', { class: 't' }, l.name), el('span', { class: 'm' }, [l.date, l.venue, `${l.items.length} song${l.items.length === 1 ? '' : 's'}`, 'about ' + L.fmtDuration(d.total)].filter(Boolean).join(' · '),
          el('span', { class: 'badge' + (l.snapshot ? ' ok' : '') }, l.snapshot ? 'Prepared ' + C.fmtDate(l.snapshot.takenAt) : 'Not prepared')))));
    }
  }
  async function newSetlist() {
    await saveSetNow(); // the one being left keeps its last edit (the list is redrawn below)
    const d = new Date();
    set = L.newSetlist({ name: 'Setlist ' + d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), date: d.toISOString().slice(0, 10) });
    await sets.put(set);
    await renderSetlists(); await renderSet();
    $('#sName').select();
  }
  async function openSet(id) { await saveSetNow(); renderSetlists(); set = await sets.get(id); $('#sChecks').innerHTML = ''; await renderSet(); $('#setEdit').scrollIntoView({ block: 'start' }); }
  function setChanged(rerender) {
    set.updatedAt = Date.now();
    clearTimeout(setTimer);
    setTimer = setTimeout(async () => { await sets.put(set); renderSetlists(); }, 300);
    if (rerender) renderSet();
  }
  async function saveSetNow() { clearTimeout(setTimer); if (set) await sets.put(set); }
  async function renderSet() {
    if (!set) { $('#setEdit').hidden = true; return; }
    const byId = await songsById();
    $('#setEdit').hidden = false;
    $('#sName').value = set.name; $('#sDate').value = set.date || ''; $('#sVenue').value = set.venue || ''; $('#sGap').value = set.gapSec;
    const ol = $('#sItems'); ol.innerHTML = '';
    set.items.forEach((it, i) => {
      const s = byId[it.songId];
      const snap = set.snapshot && set.snapshot.items.find((x) => x.itemId === it.id);
      const flags = [];
      if (!s) flags.push(snap ? 'no longer in the library (the prepared copy will be shown)' : 'no longer in the library');
      else {
        if (!L.performanceVersion(s) && !(s.performAttachmentIds || []).length) flags.push('no performance version chosen');
        if (snap && L.snapshotChanged(snap, s, it.arrangementId)) flags.push('changed since the show was prepared');
        if (set.snapshot && !snap) flags.push('added since the show was prepared');
      }
      const arrSel = el('select', { 'aria-label': 'Arrangement', onchange: (e) => { it.arrangementId = e.target.value || null; setChanged(true); } }, el('option', { value: '' }, 'Performance arrangement'));
      for (const a of s ? s.arrangements : []) arrSel.appendChild(el('option', { value: a.id }, a.name + (a.key ? ' (' + a.key + (a.capo ? ', capo ' + a.capo : '') + ')' : '')));
      arrSel.value = it.arrangementId || '';
      // look the row up when tapped: a double tap must not act on a row that has since moved
      const move = (d) => { const k = set.items.indexOf(it), j = k + d; if (k < 0 || j < 0 || j >= set.items.length) return; [set.items[k], set.items[j]] = [set.items[j], set.items[k]]; setChanged(true); };
      ol.appendChild(el('li', { 'data-item': it.id },
        el('div', { class: 'row-between wrap' },
          el('span', {}, el('strong', {}, s ? s.title : snap ? snap.title : 'Missing song'), s && s.durationSec ? ` · ${L.fmtDuration(s.durationSec)}` : ' · length not known',
            flags.length ? el('span', { class: 'badge' }, flags.join('; ')) : ''),
          el('span', { class: 'buttons' },
            el('button', { 'aria-label': 'Move up', onclick: () => move(-1), disabled: i === 0 }, '↑'),
            el('button', { 'aria-label': 'Move down', onclick: () => move(1), disabled: i === set.items.length - 1 }, '↓'),
            el('button', { onclick: () => { const k = set.items.indexOf(it); if (k >= 0) { set.items.splice(k, 1); setChanged(true); } } }, 'Remove'))),
        el('div', { class: 'inline wrap' }, arrSel,
          el('label', { class: 'inline' }, 'Introduction', el('input', { size: 3, inputmode: 'numeric', value: it.introSec || '', placeholder: '0', 'aria-label': 'Introduction seconds', onchange: (e) => { it.introSec = Math.max(0, Math.round(+e.target.value || 0)); setChanged(true); } }), 's'),
          el('input', { value: it.note || '', placeholder: 'Note for this show', 'aria-label': 'Note for this show', oninput: (e) => { it.note = e.target.value; setChanged(); } }))));
    });
    const d = L.setlistDuration(set, byId);
    $('#sDuration').textContent = set.items.length
      ? `About ${L.fmtDuration(d.total)} with ${d.songs} song${d.songs === 1 ? '' : 's'}, introductions (${L.fmtDuration(d.intros)}) and pauses (${L.fmtDuration(d.gaps)}).${d.estimated ? ` ${d.estimated} song${d.estimated === 1 ? ' has' : 's have'} no length yet and ${d.estimated === 1 ? 'is' : 'are'} counted as ${L.fmtDuration(L.DEFAULT_SONG_SEC)}.` : ''}`
      : 'No songs yet: add some below.';
    $('#sDuration').append(el('br'), el('span', { class: 'muted small' }, set.snapshot ? `Prepared for the show on ${C.fmtDate(set.snapshot.takenAt)}: performing shows exactly what was prepared, even if songs are edited later. Prepare again to bring in later changes.` : 'Not prepared yet. Preparing freezes each song’s performance version, so later writing cannot change the show.'));
  }
  async function renderAddResults() {
    const q = $('#sAddSearch').value;
    const ul = $('#sAddResults'); ul.innerHTML = '';
    if (!q.trim()) return;
    const res = L.search((await C.store.all('songs')).map(L.normalizeSong), q).slice(0, 8);
    if (!res.length) ul.appendChild(el('li', { class: 'muted small' }, 'No songs found.'));
    for (const { song } of res) ul.appendChild(el('li', {}, el('button', { onclick: () => { set.items.push(L.newSetItem(song.id)); $('#sAddSearch').value = ''; ul.innerHTML = ''; setChanged(true); } }, '+ ' + song.title)));
  }

  /* Freezes the show and checks it will work offline. */
  async function prepare() {
    await saveSetNow();
    const byId = await songsById();
    const { snapshot, problems, notes } = L.snapshotSetlist(set, byId);
    set.snapshot = snapshot;
    await sets.put(set);
    const checks = await offlineChecks(set, problems, notes);
    try { await C.lib.pruneFiles(); } catch (e) {} // attachments kept only for the show this replaces
    renderChecks(checks);
    await renderSet(); await renderSetlists();
    return checks;
  }
  async function offlineChecks(l, problems, notes) {
    const out = [];
    // 1. Song Catcher itself saved for use without a connection
    let app = { ok: false, text: 'Song Catcher itself is not saved for offline use here. Open it once from its web address (with a connection) as a Home Screen app.' };
    if (location.protocol === 'file:') app = { ok: false, text: 'Opened from a file: Song Catcher cannot save itself for offline use this way. Use its web address.' };
    else if ('serviceWorker' in navigator && navigator.serviceWorker.controller && window.caches) {
      try {
        const c = await caches.open('song-catcher-' + C.VERSION);
        const need = ['index.html', 'style.css', 'detect.js', 'songs.js', 'tuner.js', 'app.js', 'library.js', 'perform.js'];
        const have = await Promise.all(need.map((f) => c.match(f)));
        app = have.every(Boolean) ? { ok: true, text: 'Song Catcher itself is saved on this device and opens without a connection.' } : { ok: false, text: 'Song Catcher’s offline copy is incomplete. Open it once with a connection and prepare again.' };
      } catch (e) {}
    }
    out.push(app);
    // 2. Every song's chart is part of the prepared show
    const total = l.snapshot.items.length, missing = l.items.length - total;
    if (missing) problems = [{ text: `${missing} song${missing === 1 ? ' is' : 's are'} no longer in the library` }].concat(problems.filter((p) => !/no longer in the library/.test(p.text)));
    out.push(problems.length ? { ok: false, text: 'Not ready: ' + problems.map((p) => p.text).join('; ') + '.' } : { ok: true, text: `All ${total} song${total === 1 ? '' : 's'} ${total === 1 ? 'is' : 'are'} frozen in the show${(notes || []).length ? '' : ', each with its performance version'}.` });
    if ((notes || []).length) out.push({ ok: null, text: notes.map((n) => n.text).join('; ') + '. Choose a performance version in Write and prepare again to use that instead.' });
    // 3. Attachments shown on stage are on this device and intact
    const atts = [...new Set(l.snapshot.items.flatMap((x) => x.attachmentIds || []))];
    if (atts.length) {
      const bad = [];
      for (const id of atts) { const f = await C.store.get('files', id); if (!f || !f.buf || (f.crc != null && SC.crc32(new Uint8Array(f.buf)) !== (f.crc >>> 0))) bad.push(f ? f.name : 'an attachment'); }
      out.push(bad.length ? { ok: false, text: `Missing or damaged on this device: ${bad.join(', ')}.` } : { ok: true, text: `${atts.length} attachment${atts.length === 1 ? '' : 's'} shown on stage ${atts.length === 1 ? 'is' : 'are'} on this device and intact.` });
    }
    // 4. PDF charts: how much shows inside Song Catcher depends on the browser
    const pdfs = [];
    for (const id of atts) { const f = await C.store.get('files', id); if (f && C.lib.fileKind(f) === 'pdf') pdfs.push(f.name); }
    if (pdfs.length) out.push({ ok: null, text: `PDF chart${pdfs.length === 1 ? '' : 's'} on stage (${pdfs.join(', ')}): on iPhone, a PDF inside Song Catcher may show only its first page. Try ${pdfs.length === 1 ? 'it' : 'them'} on stage before the show; the “full screen” button opens the whole PDF, and a picture of each page always shows in full.` });
    // 5. Things that are good to know
    let persisted = null; try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch (e) {}
    out.push({ ok: null, text: persisted ? 'This browser has agreed to keep Song Catcher’s data.' : 'This browser has not promised to keep Song Catcher’s data; keep a backup.' });
    out.push({ ok: null, text: 'wakeLock' in navigator ? 'This browser says it can keep the screen on during the show. Check it once before the show: if the screen still dims, set Auto-Lock to Never (on iPhone: Settings › Display & Brightness › Auto-Lock).' : 'This browser cannot keep the screen on. On iPhone, set Settings › Display & Brightness › Auto-Lock to Never for the show.' });
    return out;
  }
  function renderChecks(checks) {
    const box = $('#sChecks'); box.innerHTML = '';
    box.appendChild(el('h3', {}, 'Ready for the show?'));
    const ul = el('ul', { class: 'check-list' });
    for (const c of checks) ul.appendChild(el('li', { class: c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'info' }, (c.ok === true ? '✓ ' : c.ok === false ? '✗ ' : 'ⓘ ') + c.text));
    box.appendChild(ul);
  }
  async function deleteSet() {
    const ok = await modal('Delete setlist?', `Delete “${set.name}”? The songs themselves are not affected.`, [{ label: 'Delete', value: true, danger: true }, { label: 'Cancel', value: false }]);
    if (!ok) return;
    clearTimeout(setTimer); // a pending save must not bring the deleted setlist back
    await sets.del(set.id); set = null; $('#setEdit').hidden = true;
    try { await C.lib.pruneFiles(); } catch (e) {}
    await renderSetlists();
  }
  async function printSongbook() {
    await saveSetNow();
    const byId = await songsById();
    const pages = [];
    for (const it of set.items) {
      const snap = set.snapshot && set.snapshot.items.find((x) => x.itemId === it.id);
      const s = byId[it.songId];
      const arr = snap ? snap.arrangement : s && (s.arrangements.find((a) => a.id === it.arrangementId) || C.lib.performArr(s));
      const text = snap ? snap.text : s ? (L.performanceVersion(s) || { text: s.draft }).text : '';
      const v = L.arrangementView(arr || L.newArrangement());
      pages.push({ title: snap ? snap.title : s ? s.title : 'Missing song', text, setup: s ? C.lib.setupLine(s, arr) : '', shift: v.shiftForShapes, flats: L.prefersFlats(v.shapesKey), arrangement: arr });
    }
    C.lib.doPrint(pages);
  }

  /* ================= performance mode ================= */
  let perf = null, wake = null, scrollRaf = 0, lastFrame = 0;
  const PERF_KEY = 'performance';
  async function itemsForSet(l, byId) {
    return l.items.map((it) => {
      const snap = l.snapshot && l.snapshot.items.find((x) => x.itemId === it.id);
      const s = byId[it.songId];
      if (snap) return { itemId: it.id, songId: it.songId, title: snap.title, text: snap.text, arrangement: snap.arrangement, attachmentIds: snap.attachmentIds || [], note: it.note || '', changed: s ? L.snapshotChanged(snap, s, it.arrangementId) : false, durationSec: snap.durationSec, draftShown: !!snap.draftUsed, prepared: true };
      // not prepared (the whole setlist, or this song added since): what would be prepared now
      const arr = s ? (s.arrangements.find((a) => a.id === it.arrangementId) || C.lib.performArr(s)) : L.newArrangement();
      const v = s && L.performanceVersion(s);
      return { itemId: it.id, songId: it.songId, title: s ? s.title : 'Missing song', text: v ? v.text : s ? s.draft || '' : '', arrangement: arr, attachmentIds: s ? s.performAttachmentIds || [] : [], note: it.note || '', unprepared: !l.snapshot, addedLater: !!l.snapshot, draftShown: !!s && !v, durationSec: s && s.durationSec };
    });
  }
  async function startSet() {
    await saveSetNow();
    if (!set.items.length) { C.notice('Add songs to the setlist first.'); return; }
    if (!set.snapshot) {
      const ok = await modal('Prepare the show first?', 'This setlist has not been prepared. Preparing freezes each song’s performance version, so later writing cannot change the show.', [{ label: 'Prepare and start', value: true, primary: true }, { label: 'Cancel', value: false }]);
      if (!ok) return;
      await prepare();
    }
    const byId = await songsById();
    perf = { setId: set.id, title: set.name, items: await itemsForSet(set, byId), index: 0, size: C.lib.layout.size || 24, startedAt: Date.now() };
    await enterStage();
  }
  async function stageSong(songId) {
    const s = L.normalizeSong(await C.store.get('songs', songId));
    const v = L.performanceVersion(s);
    perf = { songId, title: s.title, items: [{ itemId: 'single', songId, title: s.title, text: v ? v.text : s.draft, arrangement: C.lib.performArr(s), attachmentIds: s.performAttachmentIds || [], note: '', draftShown: !v }], index: 0, size: C.lib.layout.size || 24, startedAt: Date.now() };
    await enterStage();
  }
  async function enterStage(resumed) {
    await C.lib.loadLayout();
    C.performing = true;
    C.show('stage');
    $('#update').hidden = true; // never offer an update in the middle of a show
    await requestWake();
    await saveState();
    await renderStage(resumed);
  }
  async function saveState() { if (perf) await C.store.put('settings', { key: PERF_KEY, value: { setId: perf.setId || null, songId: perf.songId || null, index: perf.index, size: perf.size, startedAt: perf.startedAt, extras: perf.items.map((x, at) => (x.extra ? { songId: x.songId, at } : null)).filter(Boolean) } }); }
  let urls = [], renderGen = 0;
  function stageNotes(it, resumed) {
    const notes = [];
    if (resumed) notes.push('Returned to your performance where you left it.');
    if (it.changed) notes.push('This song has changed since the show was prepared; the prepared version is shown.');
    if (it.unprepared) notes.push('This setlist is not prepared: showing the current performance version.');
    if (it.addedLater) notes.push('Added since the show was prepared: showing it as it is now.');
    if (it.draftShown) notes.push(it.prepared ? 'No performance version chosen: showing the writing draft as it was when the show was prepared.' : 'No performance version chosen: showing the writing draft.');
    if (it.extra) notes.push('Not in the setlist (found with Find).');
    if (wakeNote) notes.push(wakeNote);
    $('#stNotice').hidden = !notes.length; $('#stNotice').textContent = notes.join(' ');
  }
  async function renderStage(resumed) {
    stopScroll();
    const gen = ++renderGen; // a newer render (a quick second tap on Next) makes this one stop
    const it = perf.items[perf.index];
    urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
    $('#stPos').textContent = perf.items.length > 1 ? `${perf.index + 1} / ${perf.items.length}` : '';
    $('#stProgress').hidden = perf.items.length < 2; $('#stProgress span').style.width = ((perf.index + 1) / perf.items.length * 100).toFixed(1) + '%'; // how far through the set
    $('#stSong').textContent = it.title;
    const v = L.arrangementView(it.arrangement || L.newArrangement());
    const setup = [it.arrangement && it.arrangement.key ? `Key ${it.arrangement.key}` : '', v.capo ? `Capo ${v.capo}${it.arrangement.key ? ` (${v.shapesKey} shapes)` : ''}` : 'No capo',
      v.tuningLabel, it.arrangement && it.arrangement.harmonicaKey ? `Harmonica ${it.arrangement.harmonicaKey}${it.arrangement.harmonicaPosition ? ' ' + ({ 1: '1st', 2: '2nd', 3: '3rd' }[it.arrangement.harmonicaPosition] || it.arrangement.harmonicaPosition + 'th') + ' pos.' : ''}` : ''].filter(Boolean);
    $('#stSetup').textContent = setup.join(' · ') + (it.arrangement && it.arrangement.notes ? ' — ' + it.arrangement.notes : '') + (it.note ? ' — ' + it.note : '');
    stageNotes(it, resumed);
    const box = $('#stChart');
    C.lib.renderChart(box, it.text, { size: perf.size, shift: v.shiftForShapes, flats: L.prefersFlats(v.shapesKey), empty: it.attachmentIds.length ? '' : 'No lyrics or chords for this song.' });
    if (stageShapes && it.text) { const sb = el('div', { class: 'shapes stage-shapes' }); C.lib.renderShapes(sb, it.text, it.arrangement); box.prepend(sb); }
    $('#stShapes').classList.toggle('on', stageShapes); $('#stShapes').setAttribute('aria-pressed', String(stageShapes));
    for (const id of it.attachmentIds) {
      const f = await C.store.get('files', id);
      if (gen !== renderGen) return;
      if (!f) { box.appendChild(el('p', { class: 'muted' }, 'An attachment for this song is missing from this device.')); continue; }
      const u = URL.createObjectURL(new Blob([f.buf], { type: L.previewType(f) })); urls.push(u);
      const kind = C.lib.fileKind(f);
      if (kind === 'image') box.appendChild(el('img', { src: u, alt: f.name, class: 'stage-image' }));
      else if (kind === 'pdf') {
        // Browsers differ: some show every page here, iPhone may show only the first, some none.
        // The buttons always work: a full-screen view, or (on phones) Files or Books via the share sheet.
        const share = C.shareAction(new Blob([f.buf], { type: 'application/pdf' }), f.name);
        box.appendChild(el('div', { class: 'stage-pdf' },
          el('iframe', { src:u, title:f.name, sandbox:'', class:'att-pdf' }),
          el('div', { class: 'stage-pdf-tools' },
            // full screen: the PDF stored on this device (checked to be a PDF by its first bytes), typed as a PDF
            el('button', { class: 'stage-btn', onclick: () => window.open(u, '_blank') }, 'Open ' + f.name + ' full screen'),
            share ? '' : el('button', { class: 'stage-btn', onclick: () => C.download(new Blob([f.buf],{type:'application/pdf'}),f.name) }, 'Download ' + f.name),
            share ? el('button', { class: 'stage-btn', onclick: share.fn }, 'Open in Files or Books') : '')));
      }
      else if (kind === 'text') box.appendChild(el('pre', { class: 'ch-pre' }, new TextDecoder().decode(f.buf)));
    }
    box.scrollTop = 0;
    $('#stPrev').disabled = perf.index === 0; $('#stNext').disabled = perf.index >= perf.items.length - 1;
    $('#stPrev').textContent = perf.index > 0 ? '‹ ' + perf.items[perf.index - 1].title : '‹ Previous';
    $('#stNext').textContent = perf.index < perf.items.length - 1 ? perf.items[perf.index + 1].title + ' ›' : 'Next ›';
  }
  async function go(d) {
    const j = perf.index + d;
    if (j < 0 || j >= perf.items.length) return;
    perf.index = j; await saveState(); await renderStage();
  }
  async function setSize(d) { perf.size = Math.max(14, Math.min(72, perf.size + d)); await saveState(); await renderStage(); }
  // Optional scrolling, with an obvious pause: about the song's length to reach the end.
  function toggleScroll() { if (scrollRaf) stopScroll(); else startScroll(); }
  function startScroll() {
    const box = $('#stChart'), it = perf.items[perf.index];
    const dist = box.scrollHeight - box.clientHeight;
    if (dist <= 2) { C.notice('This song fits on the screen; nothing to scroll.'); return; }
    const speed = dist / Math.max(60, (it.durationSec || L.DEFAULT_SONG_SEC) * 0.9);
    let pos = box.scrollTop;
    lastFrame = performance.now();
    $('#stScroll').textContent = 'Pause'; $('#stScroll').classList.add('on');
    const step = (now) => {
      pos += speed * (now - lastFrame) / 1000; lastFrame = now;
      box.scrollTop = pos;
      if (pos >= dist) { stopScroll(); return; }
      scrollRaf = requestAnimationFrame(step);
    };
    scrollRaf = requestAnimationFrame(step);
  }
  function stopScroll() { cancelAnimationFrame(scrollRaf); scrollRaf = 0; const b = $('#stScroll'); if (b) { b.textContent = 'Scroll'; b.classList.remove('on'); } }
  let wakeNote = '';
  async function requestWake() {
    try {
      if ('wakeLock' in navigator) {
        wake = await navigator.wakeLock.request('screen');
        wake.addEventListener('release', () => { wake = null; });
        wakeNote = '';
        return true;
      }
    } catch (e) { /* refused (battery saver, for example) */ }
    wake = null;
    wakeNote = 'This browser cannot keep the screen on by itself. On iPhone, set Settings › Display & Brightness › Auto-Lock to Never for the show.';
    return false;
  }
  async function leaveStage() {
    const ok = await modal('Leave the performance?', perf.setId ? 'You can log this show in each song’s history.' : '', perf.setId
      ? [{ label: 'Leave and log the show', value: 'log', primary: true }, { label: 'Leave', value: 'leave' }, { label: 'Stay', value: null }]
      : [{ label: 'Leave', value: 'leave', primary: true }, { label: 'Stay', value: null }]);
    if (!ok) return;
    if (ok === 'log') await logShow();
    await endPerformance();
    if (perf && perf.setId) { set = await sets.get(perf.setId); }
    const back = perf && perf.songId && !perf.setId ? perf.songId : null;
    perf = null;
    if (back) await C.navigate('write', back); else await showPerform();
  }
  async function endPerformance() {
    stopScroll();
    try { if (wake) await wake.release(); } catch (e) {}
    wake = null;
    C.performing = false;
    await C.store.del('settings', PERF_KEY);
    C.whenFree();
  }
  async function logShow() {
    const l = await sets.get(perf.setId);
    const label = `Performed in “${l.name}”${l.venue ? ' at ' + l.venue : ''}${l.date ? ' (' + l.date + ')' : ''}`;
    for (const id of [...new Set(perf.items.filter((x) => !x.extra).map((x) => x.songId))]) {
      const entry = { id: L.newId('h'), at: Date.now(), kind: 'performance', text: label };
      const cur = C.lib.current;
      if (cur && cur.id === id) { cur.history.push(entry); await C.lib.saveSong(true); continue; } // the copy open in Write is the one that gets saved
      const s = await C.store.get('songs', id);
      if (!s) continue;
      s.history = (s.history || []).concat(entry);
      await C.store.put('songs', s);
    }
  }
  async function renderFind() {
    const q = $('#stFindInput').value;
    const ul = $('#stFindResults'); ul.innerHTML = '';
    const nq = L.norm(q);
    perf.items.forEach((it, i) => { if (!nq || L.norm(it.title).includes(nq)) ul.appendChild(el('li', {}, el('button', { onclick: () => { closeFind(); perf.index = i; saveState(); renderStage(); } }, `${i + 1}. ${it.title}`))); });
    if (nq) {
      const inSet = new Set(perf.items.map((x) => x.songId));
      for (const { song } of L.search((await C.store.all('songs')).map(L.normalizeSong), q).filter((x) => !inSet.has(x.song.id)).slice(0, 6)) {
        ul.appendChild(el('li', {}, el('button', { onclick: () => playExtra(song) }, `${song.title} (not in the setlist)`)));
      }
    }
  }
  async function playExtra(song) {
    closeFind();
    const v = L.performanceVersion(song);
    perf.items.splice(perf.index + 1, 0, { itemId: 'extra-' + song.id, songId: song.id, title: song.title, text: v ? v.text : song.draft, arrangement: C.lib.performArr(song), attachmentIds: song.performAttachmentIds || [], note: '', extra: true, draftShown: !v });
    perf.index++;
    await saveState(); await renderStage();
  }
  const closeFind = () => { $('#stFindBox').hidden = true; $('#stFindInput').value = ''; };
  // After the page was closed or reloaded in the middle of a show, go straight back to it.
  async function recover() {
    const st = await C.store.get('settings', PERF_KEY);
    if (!st || !st.value || Date.now() - st.value.startedAt > 24 * 3600e3) { if (st) await C.store.del('settings', PERF_KEY); return; }
    const v = st.value;
    const byId = await songsById();
    if (v.setId) {
      const l = await sets.get(v.setId);
      if (!l) { await C.store.del('settings', PERF_KEY); return; }
      set = l;
      perf = { setId: l.id, title: l.name, items: await itemsForSet(l, byId), index: 0, size: v.size, startedAt: v.startedAt };
      // Songs added with Find go back exactly where they were (their place in the list as it was
      // saved; "after" is how version 0.6.1 saved them). One whose song has gone is left out.
      let skipped = 0;
      for (const x of (v.extras || []).map((e) => ({ songId: e.songId, at: e.at != null ? e.at : e.after + 1 })).sort((a, b) => a.at - b.at)) {
        const s = byId[x.songId]; if (!s) { skipped++; continue; }
        const pv = L.performanceVersion(s);
        perf.items.splice(Math.min(x.at - skipped, perf.items.length), 0, { itemId: 'extra-' + s.id, songId: s.id, title: s.title, text: pv ? pv.text : s.draft, arrangement: C.lib.performArr(s), attachmentIds: s.performAttachmentIds || [], note: '', extra: true, draftShown: !pv });
      }
    } else if (v.songId && byId[v.songId]) {
      const s = byId[v.songId], pv = L.performanceVersion(s);
      perf = { songId: s.id, title: s.title, items: [{ itemId: 'single', songId: s.id, title: s.title, text: pv ? pv.text : s.draft, arrangement: C.lib.performArr(s), attachmentIds: s.performAttachmentIds || [], note: '', draftShown: !pv }], index: 0, size: v.size, startedAt: v.startedAt };
    } else { await C.store.del('settings', PERF_KEY); return; }
    perf.index = Math.min(v.index || 0, perf.items.length - 1);
    await enterStage(true);
  }

  /* ================= tuner ================= */
  const tun = { on: false, stream: null, src: null, an: null, timer: 0, target: null, tuning: 'standard', steady: new T.Steady(), buf: null };
  function showTuner() {
    C.show('tuner');
    renderStrings();
    renderReading(null);
  }
  function renderStrings() {
    const sel = $('#tTuning');
    if (!sel.options.length) for (const [k, t] of Object.entries(L.TUNINGS)) sel.appendChild(el('option', { value: k }, t.label));
    sel.value = tun.tuning;
    const box = $('#tStrings'); box.innerHTML = '';
    const strings = L.TUNINGS[tun.tuning].strings;
    const btn = (label, target) => el('button', { class: 'string' + (tun.target === target ? ' on' : ''), 'aria-pressed': String(tun.target === target), onclick: () => { tun.target = target; tun.steady.reset(); renderStrings(); } }, label);
    box.appendChild(btn('Auto', null));
    strings.forEach((m) => box.appendChild(btn(T.noteName(m) + T.octave(m), m)));
  }
  async function startTuner() {
    if (C.rec.active) { C.notice('The tuner cannot run during a recording.'); return; }
    if (tun.on || tun.starting) return; // a second tap while the microphone is being opened
    tun.starting = true; $('#tStart').disabled = true;
    try { await startTunerInner(); } finally { tun.starting = false; if (!tun.on) $('#tStart').disabled = false; }
  }
  async function startTunerInner() {
    stopMetronome();
    C.stopPlayback();
    C.audioSession('play-and-record');
    const c = C.ctx();
    try { c.resume().catch(() => {}); } catch (e) {}
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
    catch (e) { C.audioSession('playback'); C.notice('The tuner could not use the microphone (' + C.errName(e) + '). Check the microphone permission for this site.', true); return; }
    // Left the screen, hid the app or started recording while the microphone was being opened: let it go.
    if (C.rec.active || C.view !== 'tuner' || document.visibilityState === 'hidden') { stream.getTracks().forEach((t) => t.stop()); C.audioSession('playback'); return; }
    try { await c.resume(); } catch (e) {}
    tun.stream = stream; tun.src = c.createMediaStreamSource(stream);
    // Enough samples for two cycles of the low E string (82 Hz), even on 176.4 or 192 kHz audio interfaces
    tun.an = c.createAnalyser(); tun.an.fftSize = c.sampleRate > 100000 ? 8192 : 4096;
    tun.src.connect(tun.an);
    tun.buf = new Float32Array(tun.an.fftSize);
    tun.steady.reset(); tun.on = true;
    $('#tStart').disabled = true; $('#tStop').disabled = false;
    tun.timer = setInterval(() => {
      tun.an.getFloatTimeDomainData(tun.buf);
      const p = T.detect(tun.buf, c.sampleRate);
      renderReading(tun.steady.push(T.reading(p, tun.target), performance.now()), true);
    }, 60);
    stream.getAudioTracks().forEach((t) => { t.onended = () => stopTuner(); });
  }
  // Lets go of the microphone completely.
  function stopTuner() {
    clearInterval(tun.timer); tun.timer = 0;
    try { if (tun.src) tun.src.disconnect(); } catch (e) {}
    try { if (tun.stream) tun.stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    const was = tun.on;
    tun.on = false; tun.stream = null; tun.src = null; tun.an = null;
    if (was && !C.rec.active) C.audioSession('playback');
    $('#tStart').disabled = false; $('#tStop').disabled = true;
    renderReading(null);
  }
  function renderReading(s, listening) {
    const note = $('#tNote'), cents = $('#tCents'), hint = $('#tHint'), needle = $('#tNeedle'), disp = $('#tDisplay');
    disp.classList.toggle('in-tune', !!(s && s.inTune));
    if (!s) {
      note.textContent = '–'; cents.textContent = ''; needle.style.transform = 'rotate(0deg)'; needle.classList.add('idle');
      hint.textContent = listening || tun.on ? 'Play one string.' : 'Tap Start and play one string.';
      return;
    }
    needle.classList.remove('idle');
    note.textContent = s.name; note.appendChild(el('sub', {}, String(s.octave)));
    const c = Math.round(s.cents);
    cents.textContent = (c > 0 ? '+' : c < 0 ? '−' : '±') + Math.abs(c) + ' cents';
    needle.style.transform = `rotate(${(Math.max(-50, Math.min(50, s.cents)) * 1.2).toFixed(1)}deg)`; // ±50 cents across the arc
    needle.classList.toggle('in', !!s.inTune);
    hint.textContent = s.inTune ? 'In tune' : Math.abs(s.cents) > 150 && tun.target != null ? (s.cents > 0 ? 'Much too high: tune down (or is it another string?)' : 'Much too low: tune up (or is it another string?)') : s.direction === 'tune up' ? 'Too low: tune up' : 'Too high: tune down';
    if (s.faint) hint.textContent += ' · sound is fading, pluck again';
    if (s.octaveFolded) hint.textContent += ' · heard an octave away; the cents are still right';
  }

  /* ================= metronome ================= */
  const met = { on: false, timer: 0, next: 0, beat: 0, taps: [] };
  function startMetronome() {
    if (C.rec.active) { C.notice('The metronome cannot run during a recording.'); return; }
    if (met.on) stopMetronome(); // pressing Start again (for a new tempo) replaces the running one
    if (tun.on) stopTuner();
    const bpm = Math.max(30, Math.min(300, +$('#mBpm').value || 90));
    $('#mBpm').value = bpm;
    C.audioSession('playback');
    const c = C.ctx(); c.resume().catch(() => {});
    met.on = true; met.beat = 0; met.next = c.currentTime + 0.1;
    const beats = +$('#mBeats').value, sub = Math.max(1, +$('#mSub').value || 1);
    // a light for each beat of the bar (the accented one stands out), lit as its click sounds
    const lights = $('#mLights'); lights.innerHTML = '';
    for (let i = 0; i < (beats || 1); i++) lights.appendChild(el('span', { class: 'met-light' + (beats && i === 0 ? ' accent' : '') }));
    met.tick = 0;
    const run = met.run = (met.run || 0) + 1; // lights still pending from an earlier run stay out
    met.timer = setInterval(() => {
      while (met.next < c.currentTime + 0.12) {
        const onBeat = met.tick % sub === 0, accent = onBeat && beats && met.beat % beats === 0;
        const o = c.createOscillator(), g = c.createGain();
        o.frequency.value = accent ? 1600 : onBeat ? 1000 : 760;
        const peak = accent ? 0.5 : onBeat ? 0.3 : 0.12;
        g.gain.setValueAtTime(0.0001, met.next); g.gain.exponentialRampToValueAtTime(peak, met.next + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, met.next + 0.05);
        o.connect(g); g.connect(c.destination); o.start(met.next); o.stop(met.next + 0.06);
        if (onBeat) {
          const n = beats ? met.beat % beats : 0, wait = Math.max(0, (met.next - c.currentTime) * 1000);
          setTimeout(() => { if (!met.on || met.run !== run) return; lights.querySelectorAll('.met-light').forEach((x, k) => x.classList.toggle('lit', k === n)); }, wait);
          met.beat++;
        }
        met.next += 60 / bpm / sub; met.tick++;
      }
    }, 25);
    $('#mInfo').textContent = `${bpm} beats per minute${sub > 1 ? (sub === 2 ? ', with eighth notes' : ', with triplets') : ''} · ${tempoWord(bpm)}.`;
  }
  // the usual Italian name for a tempo, as printed on sheet music
  const tempoWord = (b) => (b < 60 ? 'largo (slow)' : b < 76 ? 'adagio (slow)' : b < 108 ? 'andante to moderato (walking pace)' : b < 120 ? 'moderato' : b < 156 ? 'allegro (lively)' : 'presto (fast)');
  function stopMetronome() { clearInterval(met.timer); met.timer = 0; met.on = false; document.querySelectorAll('#mLights .met-light').forEach((x) => x.classList.remove('lit')); }

  /* ================= wiring ================= */
  C.onWire.push(() => {
    $('#newSetlist').onclick = newSetlist;
    $('#sName').oninput = (e) => { set.name = e.target.value || 'Setlist'; setChanged(); };
    $('#sDate').onchange = (e) => { set.date = e.target.value; setChanged(); };
    $('#sVenue').oninput = (e) => { set.venue = e.target.value; setChanged(); };
    $('#sGap').onchange = (e) => { set.gapSec = Math.max(0, Math.round(+e.target.value || 0)); setChanged(true); };
    let t = 0;
    $('#sAddSearch').oninput = () => { clearTimeout(t); t = setTimeout(renderAddResults, 120); };
    $('#sPrepare').onclick = prepare;
    $('#sStart').onclick = startSet;
    $('#sPrint').onclick = printSongbook;
    $('#sDelete').onclick = deleteSet;
    $('#stExit').onclick = leaveStage;
    $('#stPrev').onclick = () => go(-1);
    $('#stNext').onclick = () => go(1);
    $('#stBigger').onclick = () => setSize(2);
    $('#stSmaller').onclick = () => setSize(-2);
    $('#stScroll').onclick = toggleScroll;
    $('#stChart').addEventListener('pointerdown', () => { if (scrollRaf) stopScroll(); }); // touching the words pauses scrolling
    // chord diagrams on stage: shown or not, remembered on this device
    $('#stShapes').onclick = async () => {
      stageShapes = !stageShapes;
      try { await C.store.put('settings', { key: 'stageShapes', value: stageShapes }); } catch (e) {}
      if (!perf) return;
      const box = $('#stChart'), before = box.scrollTop, strip = box.querySelector('.stage-shapes'), was = strip ? strip.offsetHeight : 0;
      await renderStage(); // the same song, redrawn: the place in it is kept
      const now = box.querySelector('.stage-shapes');
      box.scrollTop = Math.max(0, before + (now ? now.offsetHeight : 0) - was);
    };
    $('#stFind').onclick = () => { const b = $('#stFindBox'); b.hidden = !b.hidden; if (!b.hidden) { $('#stFindInput').focus(); renderFind(); } };
    $('#stFindInput').oninput = renderFind;
    document.addEventListener('keydown', (e) => {
      if (C.view !== 'stage' || !perf || $('#modal').open || e.target.matches('input, textarea, select')) return;
      if (['ArrowRight', 'PageDown'].includes(e.key)) { e.preventDefault(); go(1); }
      else if (['ArrowLeft', 'PageUp'].includes(e.key)) { e.preventDefault(); go(-1); }
    });
    document.addEventListener('visibilitychange', () => {
      // Back from the lock screen: ask again to keep the screen on, without redrawing the song (that would jump to the top)
      if (document.visibilityState === 'visible' && C.performing && !wake && perf) requestWake().then(() => { if (perf) stageNotes(perf.items[perf.index]); });
      if (document.visibilityState === 'hidden') { if (tun.on) stopTuner(); stopMetronome(); }
    });
    $('#tTuning').onchange = (e) => { tun.tuning = e.target.value; tun.target = null; tun.steady.reset(); renderStrings(); };
    $('#tStart').onclick = startTuner;
    $('#tStop').onclick = stopTuner;
    $('#tStop').disabled = true;
    $('#mStart').onclick = startMetronome;
    $('#mStop').onclick = stopMetronome;
    $('#mTap').onclick = () => { const now = performance.now(); if (met.taps.length && now - met.taps[met.taps.length - 1] > 3000) met.taps = []; met.taps.push(now); const b = L.tapTempo(met.taps); if (b) { $('#mBpm').value = b; $('#mInfo').textContent = `Tapped: ${b} beats per minute.`; if (met.on) { stopMetronome(); startMetronome(); } } };
  });
  C.tabs.perform = showPerform;
  C.tabs.tuner = showTuner;
  C.tabs.stageSong = stageSong;
  C.onShow.push((v) => { if (v !== 'tuner') { if (tun.on) stopTuner(); stopMetronome(); } });
  C.onRecordStart.push(() => { if (tun.on) stopTuner(); stopMetronome(); });
  C.onReady.push(recover);
  window.SCPerform = { get perf() { return perf; }, get tuner() { return tun; }, get metronomeOn() { return met.on; }, get wakeHeld() { return !!wake; }, prepare: () => prepare(), offlineChecks };
})();
