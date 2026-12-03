/* DICOMx Studio (NMCalc): application. */
(function () {
  'use strict';
  const D = window.DCM, A = window.ANON, DD = window.DDIR, PIX = window.PIX, TX = window.TX, EXP = window.EXP, REID = window.REID;
  D.loadDict(window.DICT_DATA);
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hex8 = D.hex8, tagStr = D.tagStr;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const fmtSize = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB';
  const fmtDate = (s) => /^\d{8}$/.test(s) ? s.slice(6, 8) + '-' + s.slice(4, 6) + '-' + s.slice(0, 4) : s;
  const fmtTime = (s) => /^\d{4}/.test(s) ? s.slice(0, 2) + ':' + s.slice(2, 4) + (s.length >= 6 ? ':' + s.slice(4, 6) : '') : s;
  const pn = (s) => (s || '').replace(/\^+$/, '').replace(/\^/g, ' ').trim();

  const TS_NAMES = {
    '1.2.840.10008.1.2': 'Implicit VR Little Endian', '1.2.840.10008.1.2.1': 'Explicit VR Little Endian', '1.2.840.10008.1.2.2': 'Explicit VR Big Endian',
    '1.2.840.10008.1.2.4.50': 'JPEG Baseline', '1.2.840.10008.1.2.4.51': 'JPEG Extended', '1.2.840.10008.1.2.4.57': 'JPEG Lossless', '1.2.840.10008.1.2.4.70': 'JPEG Lossless SV1',
    '1.2.840.10008.1.2.4.80': 'JPEG-LS Lossless', '1.2.840.10008.1.2.4.81': 'JPEG-LS Near-lossless', '1.2.840.10008.1.2.4.90': 'JPEG 2000 Lossless', '1.2.840.10008.1.2.4.91': 'JPEG 2000', '1.2.840.10008.1.2.5': 'RLE Lossless'
  };
  const HINTS = {
    DA: 'Date as YYYYMMDD. You can also type 2026-01-31 or 31/01/2026 (day first).', TM: 'Time as HHMMSS. You can also type 10:15 or 10:15:30.', DT: 'YYYYMMDDHHMMSS, or 2026-01-31 10:15:30.',
    AS: 'Age as nnnD, nnnW, nnnM or nnnY, e.g. 045Y.', PN: 'Family^Given^Middle^Prefix^Suffix, e.g. DOE^JANE.', UI: 'Digits and dots only, max 64 characters.',
    CS: 'Uppercase letters, digits, space, underscore. Max 16.', IS: 'Whole number.', DS: 'Decimal number, max 16 characters.', LO: 'Up to 64 characters.', SH: 'Up to 16 characters.',
    US: 'Whole number 0 to 65535.', SS: 'Whole number -32768 to 32767.', UL: 'Whole number 0 to 4294967295.', SL: 'Whole number.', FL: 'Number (32-bit float).', FD: 'Number (64-bit float).',
    AT: 'Tag as gggg,eeee in hex.', LT: 'Free text, up to 10240 characters.', ST: 'Free text, up to 1024 characters.', UT: 'Free text.'
  };
  const MULTI = ['SH', 'LO', 'CS', 'DS', 'IS', 'DA', 'TM', 'PN', 'UI', 'AS', 'DT', 'AE'];
  const ADD_VRS = ['AE', 'AS', 'AT', 'CS', 'DA', 'DS', 'DT', 'FD', 'FL', 'IS', 'LO', 'LT', 'OB', 'OW', 'PN', 'SH', 'SL', 'SS', 'ST', 'TM', 'UC', 'UI', 'UL', 'UN', 'UR', 'US', 'UT'];

  const S = {
    entries: [], source: '', cur: null, curBytes: null, parsed: null, parseError: null,
    ops: [], opReport: [], expanded: new Set(), sel: null, filter: '', changedOnly: false, add: null,
    tab: 'tags', treeOpen: new Set(), treeQ: '', busy: false, editResults: null, anonResults: null, lastSession: null,
    anon: { preset: 'clinical', opts: Object.assign({}, A.PRESETS.clinical.opts), idPrefix: 'ANON', start: 1, digits: 4, shiftMode: 'random', shiftMax: 365, shiftDays: 100, rename: true, overrides: new Map(), custom: new Map(), showAll: false,
      mode: 'anon', reidFields: new Set(REID.FIELDS.filter(f => f.def).map(f => f.id)), reidUids: true, reidPassword: '', lastKey: null, loadedKey: null, pendingKey: null, reidResults: null },
    out: { mode: 'zip', ts: 'keep' },
    exp: { format: 'niigz', withIds: false, results: null }
  };
  let nextId = 1;

  /* ================= theme ================= */
  function applyThemeIcon() {
    const t = document.documentElement.getAttribute('data-theme');
    const dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    $('#icoMoon').hidden = dark; $('#icoSun').hidden = !dark;
  }
  $('#btnTheme').onclick = () => {
    const t = document.documentElement.getAttribute('data-theme');
    const dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    const nt = dark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', nt);
    try { localStorage.setItem('dicomstudio-theme', nt); } catch (e) { /* storage unavailable */ }
    applyThemeIcon();
  };
  applyThemeIcon();

  /* ================= status / dialog ================= */
  function setStatus(t) { S.statusMsg = t || ''; const el = $('#status'); if (el) el.textContent = S.statusMsg; }
  function dialog(html, buttons) {
    return new Promise((res) => {
      $('#dlg').innerHTML = html + '<div class="btns" style="justify-content:flex-end">' + buttons.map((b, i) => '<button class="btn' + (b.primary ? ' primary' : '') + '" data-i="' + i + '">' + esc(b.label) + '</button>').join('') + '</div>';
      $('#dlgOv').hidden = false;
      $('#dlg').querySelectorAll('[data-i]').forEach(btn => btn.onclick = () => { $('#dlgOv').hidden = true; res(buttons[+btn.dataset.i].value); });
      const first = $('#dlg').querySelector('.btn.primary') || $('#dlg').querySelector('.btn'); if (first) first.focus();
    });
  }

  /* ================= scanning ================= */
  const PLAUS = new Set([0x0002, 0x0004, 0x0008, 0x0010, 0x0018, 0x0020, 0x0028, 0x0040, 0x0054]);
  function isZip(u8) { return u8.length > 4 && u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 0x03 && u8[3] === 0x04; }
  function plausible(u8) {
    if (u8.length >= 132 && u8[128] === 0x44 && u8[129] === 0x49 && u8[130] === 0x43 && u8[131] === 0x4D) return 'dicm';
    if (u8.length < 16) return false;
    const gl = u8[0] | (u8[1] << 8), gb = (u8[0] << 8) | u8[1];
    return (PLAUS.has(gl) || PLAUS.has(gb)) ? 'raw' : false;
  }
  async function getBytes(e) { return e.src instanceof Uint8Array ? e.src : new Uint8Array(await e.src.arrayBuffer()); }
  function summarize(p) {
    const r = p.root, g = (t) => D.getStr(p, r, t).trim(), n = (t) => { const v = D.getNums(p, r, t); return v.length ? v[0] : null; };
    return {
      patName: g(0x00100010), patId: g(0x00100020), birth: g(0x00100030), sex: g(0x00100040),
      studyUID: g(0x0020000D), studyDate: g(0x00080020), studyTime: g(0x00080030), studyDesc: g(0x00081030), accession: g(0x00080050),
      seriesUID: g(0x0020000E), seriesNum: n(0x00200011), seriesDesc: g(0x0008103E), modality: g(0x00080060), seriesTime: g(0x00080031),
      sop: g(0x00080018), sopClass: g(0x00080016), inst: n(0x00200013), rows: n(0x00280010), cols: n(0x00280011), frames: n(0x00280008) || 1,
      ts: p.tsUID || (p.mode.explicit ? (p.mode.le ? '1.2.840.10008.1.2.1' : '1.2.840.10008.1.2.2') : '1.2.840.10008.1.2'), noMeta: !p.hasPreamble, pixels: !!D.getNode(r, 0x7FE00010)
    };
  }
  async function classify(e) {
    let u8;
    try { u8 = await getBytes(e); } catch (err) { e.kind = 'bad'; e.error = 'Could not read the file: ' + err.message; return; }
    e.size = u8.length;
    const pl = plausible(u8);
    if (!pl) { e.kind = 'other'; if (!(e.src instanceof Uint8Array)) e.src = e.src; return; }
    try {
      const p = D.parseFile(u8);
      if (DD.isDicomdir(p)) { e.kind = 'dicomdir'; try { e.ddSum = DD.summarize(p); } catch (x) { e.ddSum = null; e.ddError = x.message; } }
      else if (p.root.children.length >= 2) { e.kind = 'dicom'; e.sum = summarize(p); e.notes = p.notes; }
      else e.kind = 'other';
    } catch (err) {
      if (pl === 'dicm') { e.kind = 'bad'; e.error = err.message; } else e.kind = 'other';
    }
  }
  function normPath(p) { return (p || '').replace(/\\/g, '/').replace(/^\/+/, ''); }

  async function openInputs(list, label) {
    // list: array of {file?:File, bytes?:Uint8Array, path}
    if (!list.length) return;
    S.busy = true;
    showHomeProgress('Reading files…');
    const ents = [];
    for (const it of list) {
      let isz = /\.zip$/i.test(it.path);
      if (!isz && it.file && it.file.size > 4) { try { isz = isZip(new Uint8Array(await it.file.slice(0, 4).arrayBuffer())); } catch (e) { isz = false; } }
      if (isz) {
        try {
          const buf = it.bytes || new Uint8Array(await it.file.arrayBuffer());
          showHomeProgress('Unpacking ' + it.path + '…');
          let files;
          if (typeof Worker === 'undefined' || buf.length < 8e6) files = window.fflate.unzipSync(buf);
          else files = await new Promise((res, rej) => { try { window.fflate.unzip(buf, (err, out) => err ? rej(err) : res(out)); } catch (x) { rej(x); } }).catch(() => window.fflate.unzipSync(buf));
          for (const [name, data] of Object.entries(files)) {
            if (name.endsWith('/') || /(^|\/)__MACOSX\//.test(name) || /(^|\/)\.DS_Store$/.test(name)) continue;
            ents.push({ id: nextId++, path: normPath(name), src: data, size: data.length, checked: true, removed: false });
          }
        } catch (err) { ents.push({ id: nextId++, path: it.path, kind: 'bad', error: 'Could not unpack this zip: ' + (err.message || err), checked: false, removed: false, src: new Uint8Array(0) }); }
      } else ents.push({ id: nextId++, path: normPath(it.path), src: it.file || it.bytes, size: it.file ? it.file.size : it.bytes.length, checked: true, removed: false });
    }
    let i = 0;
    for (const e of ents) {
      if (!e.kind) await classify(e);
      if (++i % 20 === 0) { showHomeProgress('Scanning ' + i + ' of ' + ents.length + ' files…'); await sleep(0); }
    }
    S.statusMsg = ''; S.tab = 'tags'; S.entries = ents; S.source = label || ''; S.ops = []; S.sel = null; S.add = null; S.editResults = null; S.anonResults = null; S.anon.overrides = new Map(); S.anon.custom = new Map();
    S.treeOpen = new Set(); S.expanded = new Set();
    const dic = ents.filter(e => e.kind === 'dicom');
    for (const e of dic) { S.treeOpen.add('p:' + pkey(e)); S.treeOpen.add('s:' + skey(e)); }
    const series = new Set(dic.map(skeyR)); if (series.size <= 3) series.forEach(k => S.treeOpen.add('r:' + k));
    S.busy = false; hideHomeProgress();
    if (!dic.length) {
      const others = ents.length;
      await dialog('<h2>No DICOM images found</h2><p>' + others + ' file' + (others === 1 ? ' was' : 's were') + ' read, but none of them is a DICOM image. ' + (ents.some(e => e.kind === 'dicomdir') ? 'A DICOMDIR was found, but the image files it lists were not included. Open the whole CD or folder instead of the DICOMDIR alone.' : '') + '</p>', [{ label: 'OK', value: 1, primary: true }]);
      if (!ents.some(e => e.kind === 'dicomdir')) { S.entries = []; render(); return; }
    }
    const order = treeOrder();
    S.cur = order.length ? order[0] : (ents.find(e => e.kind === 'dicomdir') || {}).id || null;
    await loadCurrent();
  }
  function showHomeProgress(t) { let el = $('#homeProg'); if (!el) { el = document.createElement('div'); el.id = 'homeProg'; el.className = 'banner info'; el.style.borderRadius = '8px'; $('.home-wrap').prepend(el); } el.textContent = t; }
  function hideHomeProgress() { const el = $('#homeProg'); if (el) el.remove(); }

  /* drag & drop with folders */
  async function entriesFromDrop(dt) {
    const out = [];
    const items = dt.items ? Array.from(dt.items).map(i => i.webkitGetAsEntry ? i.webkitGetAsEntry() : null) : [];
    if (!items.length || items.every(x => !x)) { for (const f of dt.files) out.push({ file: f, path: f.name }); return out; }
    const readAll = (dirReader) => new Promise((res) => { const acc = []; const step = () => dirReader.readEntries((b) => { if (!b.length) res(acc); else { acc.push(...b); step(); } }, () => res(acc)); step(); });
    const walk = async (en, prefix) => {
      if (!en) return;
      if (en.isFile) { const f = await new Promise((res, rej) => en.file(res, rej)).catch(() => null); if (f) out.push({ file: f, path: prefix + f.name }); }
      else if (en.isDirectory) { const kids = await readAll(en.createReader()); for (const k of kids) await walk(k, prefix + en.name + '/'); }
    };
    for (const en of items) await walk(en, '');
    return out;
  }

  /* ================= tree ================= */
  const pkey = (e) => (e.sum.patId || '') + '|' + (e.sum.patName || '');
  const skey = (e) => pkey(e) + '|' + (e.sum.studyUID || ('nostudy:' + e.sum.studyDate));
  const skeyR = (e) => skey(e) + '|' + (e.sum.seriesUID || ('noseries:' + e.sum.seriesNum + e.sum.seriesDesc));
  function buildTree() {
    const pats = new Map();
    for (const e of S.entries) {
      if (e.kind !== 'dicom') continue;
      const s = e.sum;
      let p = pats.get(pkey(e)); if (!p) { p = { key: pkey(e), name: pn(s.patName) || '(no name)', id: s.patId, birth: s.birth, sex: s.sex, studies: new Map() }; pats.set(p.key, p); }
      let st = p.studies.get(skey(e)); if (!st) { st = { key: skey(e), date: s.studyDate, time: s.studyTime, desc: s.studyDesc, series: new Map() }; p.studies.set(st.key, st); }
      let se = st.series.get(skeyR(e)); if (!se) { se = { key: skeyR(e), num: s.seriesNum, desc: s.seriesDesc, mod: s.modality, time: s.seriesTime, files: [] }; st.series.set(se.key, se); }
      se.files.push(e);
    }
    const out = Array.from(pats.values()).sort((a, b) => a.name.localeCompare(b.name));
    for (const p of out) {
      p.studies = Array.from(p.studies.values()).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      for (const st of p.studies) {
        st.series = Array.from(st.series.values()).sort((a, b) => ((a.num ?? 1e9) - (b.num ?? 1e9)) || (a.time || '').localeCompare(b.time || '') || (a.desc || '').localeCompare(b.desc || ''));
        for (const se of st.series) se.files.sort((a, b) => ((a.sum.inst ?? 1e9) - (b.sum.inst ?? 1e9)) || a.path.localeCompare(b.path, undefined, { numeric: true }));
      }
    }
    return out;
  }
  function treeOrder() { const ids = []; for (const p of buildTree()) for (const st of p.studies) for (const se of st.series) for (const f of se.files) ids.push(f.id); return ids; }
  function filesUnder(node) {
    if (node.files) return node.files;
    if (node.series) return node.series.flatMap(filesUnder);
    if (node.studies) return node.studies.flatMap(filesUnder);
    return [];
  }
  function checkState(files) { const c = files.filter(f => f.checked).length; return c === 0 ? 0 : c === files.length ? 2 : 1; }
  function treeMatches(node, q) {
    if (!q) return true;
    const hay = (node.name || '') + ' ' + (node.id || '') + ' ' + (node.desc || '') + ' ' + (node.mod || '') + ' ' + (node.date || '');
    return hay.toLowerCase().includes(q);
  }
  function renderTree() {
    const q = S.treeQ.trim().toLowerCase();
    const tree = buildTree();
    let h = '';
    const row = (key, depth, open, hasKids, files, label, cnt, cls, extra) => {
      const st = checkState(files), rm = files.length && files.every(f => f.removed);
      return '<div class="tnode ' + cls + (rm ? ' removed' : '') + (extra || '') + '" data-key="' + esc(key) + '" role="treeitem"' + (hasKids ? ' aria-expanded="' + open + '"' : '') + ' style="padding-left:' + (6 + depth * 14) + 'px">' +
        '<span class="tw" data-tw="1">' + (hasKids ? (open ? '▾' : '▸') : '') + '</span>' +
        '<input type="checkbox" data-chk="1" aria-label="Select" ' + (st === 2 ? 'checked' : '') + (st === 1 ? ' data-ind="1"' : '') + '>' +
        '<span class="lbl">' + label + '</span><span class="cnt">' + cnt + '</span>' +
        '<button class="rm" data-rm="1" title="' + (rm ? 'Include again in the saved copy' : 'Leave out of the saved copy') + '" aria-label="' + (rm ? 'Include again' : 'Leave out') + '">' + (rm ? '↺' : '✕') + '</button></div>';
    };
    for (const p of tree) {
      const pf = filesUnder(p);
      const pMatch = treeMatches(p, q);
      const studies = p.studies.map(st => ({ st, match: pMatch || treeMatches(st, q), series: st.series.filter(se => pMatch || treeMatches(st, q) || treeMatches(se, q) || se.files.some(f => f.path.toLowerCase().includes(q))) })).filter(x => x.match || x.series.length);
      if (q && !studies.length) continue;
      const po = S.treeOpen.has('p:' + p.key) || !!q;
      h += row('p:' + p.key, 0, po, true, pf, esc(p.name) + (p.id ? '<small>' + esc(p.id) + '</small>' : ''), pf.length, 'lvl-p');
      if (!po) continue;
      for (const { st, series } of studies) {
        const sf = filesUnder(st), so = S.treeOpen.has('s:' + st.key) || !!q;
        h += row('s:' + st.key, 1, so, true, sf, esc(st.desc || 'Study') + '<small>' + esc(fmtDate(st.date)) + '</small>', sf.length, 'lvl-s');
        if (!so) continue;
        for (const se of series) {
          const ro = S.treeOpen.has('r:' + se.key);
          const cur = se.files.some(f => f.id === S.cur) && !ro;
          h += row('r:' + se.key, 2, ro, true, se.files, esc((se.mod ? se.mod + ' · ' : '') + (se.desc || 'Series ' + (se.num ?? ''))) + (se.time ? '<small>' + esc(fmtTime(se.time)) + '</small>' : ''), se.files.length + (se.files.length === 1 ? ' file' : ' files'), 'lvl-r', cur ? ' cur' : '');
          if (!ro) continue;
          for (const f of se.files) {
            const lab = (f.sum.inst != null ? 'Image ' + f.sum.inst : 'Image') + (f.sum.frames > 1 ? ' · ' + f.sum.frames + ' frames' : '');
            h += row('f:' + f.id, 3, false, false, [f], esc(lab) + '<small>' + esc(f.path.split('/').pop()) + '</small>', '', 'lvl-f', f.id === S.cur ? ' cur' : '');
          }
        }
      }
    }
    const dd = S.entries.filter(e => e.kind === 'dicomdir'), oth = S.entries.filter(e => e.kind === 'other'), bad = S.entries.filter(e => e.kind === 'bad');
    if (dd.length) {
      h += '<div class="tsection">DICOMDIR index</div>';
      for (const e of dd) h += '<div class="tnode' + (e.id === S.cur ? ' cur' : '') + '" data-key="f:' + e.id + '" style="padding-left:10px"><span class="tw"></span><span class="lbl">' + esc(e.path) + '<small>' + (e.ddSum ? esc(Object.entries(e.ddSum.count).map(([k, v]) => v + ' ' + k.toLowerCase()).join(', ')) : 'unreadable') + '</small></span></div>';
    }
    if (oth.length) h += '<div class="tsection">Other files (' + oth.length + ')</div><div class="hint" style="padding:0 12px">' + esc(oth.slice(0, 6).map(e => e.path).join(', ') + (oth.length > 6 ? ', …' : '')) + '. Copied unchanged when saving edits; left out when anonymising.</div>';
    if (bad.length) h += '<div class="tsection">Could not read (' + bad.length + ')</div>' + bad.slice(0, 20).map(e => '<div class="hint" style="padding:2px 12px" title="' + esc(e.error) + '">' + esc(e.path) + ': ' + esc((e.error || '').slice(0, 90)) + '</div>').join('');
    $('#tree').innerHTML = h || '<div class="empty">No matches.</div>';
    $('#tree').querySelectorAll('input[data-ind]').forEach(c => { c.indeterminate = true; });
    const dic = S.entries.filter(e => e.kind === 'dicom');
    $('#selCount').textContent = dic.filter(e => e.checked).length + ' of ' + dic.length + ' selected';
  }
  function nodeByKey(key) {
    const t = buildTree();
    for (const p of t) {
      if ('p:' + p.key === key) return p;
      for (const st of p.studies) {
        if ('s:' + st.key === key) return st;
        for (const se of st.series) if ('r:' + se.key === key) return se;
      }
    }
    return null;
  }
  let lastClick = { key: null, t: 0 };
  $('#tree').addEventListener('click', async (ev) => {
    const row = ev.target.closest('.tnode'); if (!row) return;
    const key = row.dataset.key;
    if (!ev.target.closest('[data-chk],[data-rm]')) {
      const now = Date.now(), dbl = lastClick.key === key && now - lastClick.t < 400;
      lastClick = { key, t: now };
      if (dbl) {
        lastClick = { key: null, t: 0 };
        if (key.startsWith('f:')) { const e = S.entries.find(x => x.id === +key.slice(2)); if (e && e.kind === 'dicom') openViewer(e.id); }
        else { const n = nodeByKey(key); if (n && n.files) openViewer(n.files[0].id); }
        return;
      }
    }
    if (key.startsWith('f:')) {
      const e = S.entries.find(x => x.id === +key.slice(2));
      if (ev.target.closest('[data-chk]')) { e.checked = ev.target.checked; refreshAfterSelection(); return; }
      if (ev.target.closest('[data-rm]')) { e.removed = !e.removed; S.editResults = null; render(); return; }
      if (e && e.id !== S.cur) { S.cur = e.id; S.sel = null; S.add = null; await loadCurrent(); }
      return;
    }
    const node = nodeByKey(key); if (!node) return;
    const files = filesUnder(node);
    if (ev.target.closest('[data-chk]')) { const on = checkState(files) !== 2; files.forEach(f => f.checked = on); refreshAfterSelection(); return; }
    if (ev.target.closest('[data-rm]')) { const on = !files.every(f => f.removed); files.forEach(f => f.removed = on); S.editResults = null; render(); return; }
    if (S.treeOpen.has(key)) S.treeOpen.delete(key); else S.treeOpen.add(key);
    if (key.startsWith('r:') && files.length && !files.some(f => f.id === S.cur)) { S.cur = files[0].id; S.sel = null; await loadCurrent(); return; }
    renderTree();
  });
  function refreshAfterSelection() { S.anonResults = null; S.exp.results = null; rebuildCurrent(); }
  $('#btnAll').onclick = () => { S.entries.forEach(e => { if (e.kind === 'dicom') e.checked = true; }); refreshAfterSelection(); };
  $('#btnNone').onclick = () => { S.entries.forEach(e => { if (e.kind === 'dicom') e.checked = false; }); refreshAfterSelection(); };
  let tq; $('#treeQ').addEventListener('input', (e) => { clearTimeout(tq); tq = setTimeout(() => { S.treeQ = e.target.value; renderTree(); }, 120); });

  /* ================= current file ================= */
  const curEntry = () => S.entries.find(e => e.id === S.cur) || null;
  const isMulti = () => S.entries.filter(e => e.kind === 'dicom').length > 1 || S.entries.some(e => e.kind === 'dicomdir');
  function opsFor(e) { return S.ops.filter(o => o.scope === 'one' ? o.eid === e.id : e.checked); }
  async function loadCurrent() {
    const e = curEntry();
    S.curBytes = e ? await getBytes(e) : null;
    rebuildCurrent();
  }
  function rebuildCurrent() {
    const e = curEntry();
    if (!e || !S.curBytes) { S.parsed = null; S.parseError = e ? 'No data.' : null; render(); return; }
    try {
      const p = D.parseFile(S.curBytes);
      if (e.kind === 'dicomdir') p.readOnlyReason = 'This is the DICOMDIR index of the disc. It is shown read-only. It is rebuilt automatically when you save edited or anonymised files.';
      S.opReport = e.kind === 'dicom' ? D.applyOps(p, opsFor(e)) : [];
      S.parsed = p; S.parseError = null;
    } catch (err) { S.parsed = null; S.parseError = err.message; }
    render();
  }

  /* ================= render ================= */
  function render() {
    const has = S.entries.length > 0;
    $('#home').hidden = has; $('#ws').hidden = !has; $('#btnCloseAll').hidden = !has;
    if (!has) return;
    $('#layout').classList.toggle('single', !isMulti());
    renderWsbar(); renderTree(); renderTabs();
    if (S.tab === 'tags') renderTags(); else if (S.tab === 'anon') renderAnon(); else renderExport();
  }
  function renderWsbar() {
    const dic = S.entries.filter(e => e.kind === 'dicom');
    const pats = new Set(dic.map(pkey)), studies = new Set(dic.map(skey)), series = new Set(dic.map(skeyR));
    const dd = S.entries.filter(e => e.kind === 'dicomdir'), oth = S.entries.filter(e => e.kind === 'other'), bad = S.entries.filter(e => e.kind === 'bad');
    let h = '<span class="stat"><b>' + dic.length + '</b> DICOM file' + (dic.length === 1 ? '' : 's') + '</span>';
    if (dic.length > 1 || pats.size > 1) h += '<span class="stat"><b>' + pats.size + '</b> patient' + (pats.size === 1 ? '' : 's') + ' · <b>' + studies.size + '</b> stud' + (studies.size === 1 ? 'y' : 'ies') + ' · <b>' + series.size + '</b> series</span>';
    if (dd.length) h += '<span class="chip ok">DICOMDIR found</span>';
    if (oth.length) h += '<span class="chip">' + oth.length + ' other file' + (oth.length === 1 ? '' : 's') + '</span>';
    if (bad.length) h += '<span class="chip warn">' + bad.length + ' unreadable</span>';
    const nh = dic.filter(e => e.sum.noMeta).length;
    if (nh) h += '<span class="chip warn" title="Files without the standard DICOM file header (ACR-NEMA style). Choose a Save format to add one.">' + nh + ' without DICOM header</span>';
    const fm = new Map(); for (const e of dic) { const k = TX.TS_NAME[e.sum.ts] || e.sum.ts || 'no header'; fm.set(k, (fm.get(k) || 0) + 1); }
    if (fm.size) h += '<span class="stat" title="Transfer syntaxes (data formats) in this set">Format: ' + Array.from(fm).map(([k, v]) => esc(k) + (fm.size > 1 ? ' (' + v + ')' : '')).join(', ') + '</span>';
    if (S.source) h += '<span class="stat">' + esc(S.source) + '</span>';
    $('#wsbar').innerHTML = h;
  }
  function renderTabs() {
    for (const [t, tab, pane] of [['tags', '#tabTags', '#paneTags'], ['anon', '#tabAnon', '#paneAnon'], ['export', '#tabExport', '#paneExport']]) { $(tab).setAttribute('aria-selected', S.tab === t); $(pane).classList.toggle('on', S.tab === t); }
    const e = curEntry();
    $('#curfile').innerHTML = e ? 'Viewing <b title="' + esc(e.path) + '">' + esc(e.path) + '</b>' + (e.kind === 'dicom' ? ' <span class="chip" title="Transfer syntax (data format) of this file">' + esc(TX.TS_NAME[e.sum.ts] || e.sum.ts) + (e.sum.noMeta ? ', no file header' : '') + '</span>' : '') : '';
    let b = '';
    const p = S.parsed;
    if (S.tab === 'tags') {
      if (S.parseError) b += '<div class="banner err">This file cannot be opened for editing: ' + esc(S.parseError) + '</div>';
      if (p && p.readOnlyReason) b += '<div class="banner info">' + esc(p.readOnlyReason) + '</div>';
      if (p) for (const n of p.notes) b += '<div class="banner warn">' + esc(n) + '</div>';
      if (p && e && e.kind === 'dicom' && !p.hasPreamble) {
        const rc = D.getStr(p, p.root, 0x00080010).trim();
        b += '<div class="banner warn" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span><b>' + (/ACR-NEMA/i.test(rc) ? esc(rc) + ' file' : 'ACR-NEMA style file') + ':</b> it has no standard DICOM file header (preamble and File Meta Information). Many viewers and PACS expect one.</span><button class="btn sm" id="btnFixHeader">Add standard DICOM header</button></div>';
      }
    }
    $('#banners').innerHTML = b;
    const fh = $('#btnFixHeader');
    if (fh) fh.onclick = () => {
      const cur = curEntry(); if (!cur) return;
      S.out.ts = cur.sum.ts; cur.checked = true;
      S.tab = 'tags'; render();
      setStatus('Save format set to ' + (TX.TS_NAME[cur.sum.ts] || cur.sum.ts) + ' (same encoding). Saving adds the standard DICOM header.');
      const sb = $('#btnSaveEdits'); if (sb && sb.scrollIntoView) sb.scrollIntoView({ block: 'nearest' });
    };
  }
  $('#tabTags').onclick = () => { S.tab = 'tags'; render(); };
  $('#tabAnon').onclick = () => { S.tab = 'anon'; render(); };
  $('#tabExport').onclick = () => { S.tab = 'export'; render(); };

  /* ================= tags tab ================= */
  function nameOf(tag) { const i = D.tagInfo(tag); return i.kw ? D.humanName(i.kw) : (i.priv ? (i.kw === 'PrivateCreator' ? 'Private Creator' : 'Private element') : 'Unknown element'); }
  function prettyPath(path) {
    if (!path) return 'Data set';
    const s = path.split('/'), out = [];
    for (let i = 0; i < s.length; i += 2) out.push(nameOf(parseInt(s[i], 16)) + ' › item ' + (parseInt(s[i + 1], 10) + 1));
    return out.join(' › ');
  }
  let ROWS = [], ROWMAP = new Map();
  function buildRows() {
    const p = S.parsed, q = S.filter.trim().toLowerCase(), active = !!q || S.changedOnly;
    ROWMAP = new Map();
    const matches = (n, d) => {
      if (S.changedOnly && !n.status) return false;
      if (!q) return true;
      const i = D.tagInfo(n.tag);
      return (tagStr(n.tag) + ' ' + hex8(n.tag) + ' ' + (i.kw || '') + ' ' + nameOf(n.tag) + ' ' + (d ? d.display : '')).toLowerCase().includes(q);
    };
    const walk = (cont, path, depth) => {
      const out = [];
      for (const n of cont.children) {
        const key = path + '#' + hex8(n.tag);
        const d = n.items ? { display: 'Sequence, ' + n.items.length + ' item' + (n.items.length === 1 ? '' : 's') } : D.describe(n, p);
        if (n.vr === 'UN' && !n.items && n.value) { const dv = D.tagInfo(n.tag).vr; if (D.TEXT_VRS.has(dv)) d.display = D.decodeText(n.value, dv, p.charset) + '  (stored as UN)'; }
        const row = { type: 'el', node: n, key, path, depth, d };
        const kids = [], open = active || S.expanded.has(key);
        if (n.items) n.items.forEach((it, idx) => {
          const cpath = (path ? path + '/' : '') + hex8(n.tag) + '/' + idx, sub = walk(it, cpath, depth + 2), ikey = 'item:' + cpath;
          const irow = { type: 'item', item: it, idx, key: ikey, path: cpath, depth: depth + 1, seq: n };
          if (!active || sub.length) { kids.push(irow); ROWMAP.set(ikey, irow); kids.push(...sub); }
        });
        if (active && !matches(n, d) && !kids.some(k => k.type === 'el')) continue;
        out.push(row); ROWMAP.set(key, row);
        if (open) out.push(...kids);
      }
      return out;
    };
    const rows = [];
    const m = walk(p.metaCont, '', 0);
    if (m.length) { rows.push({ type: 'head', label: 'File Meta Information (group 0002)' }); rows.push(...m); }
    rows.push({ type: 'head', label: 'Data set' }); rows.push(...walk(p.root, '', 0));
    ROWS = rows;
  }
  function rowHTML(r) {
    if (r.type === 'head') return '<div class="rowhead">' + esc(r.label) + '</div>';
    if (r.type === 'item') return '<div class="row item' + (S.sel === r.key ? ' sel' : '') + '" data-key="' + esc(r.key) + '" tabindex="0"><span style="padding-left:' + (r.depth * 16) + 'px">Item ' + (r.idx + 1) + ' of ' + esc(nameOf(r.seq.tag)) + '</span></div>';
    const n = r.node, i = D.tagInfo(n.tag), lock = D.lockReason(n.tag);
    const cls = ['row']; if (n.status) cls.push('st-' + n.status); if (S.sel === r.key) cls.push('sel');
    const open = S.expanded.has(r.key) || S.filter.trim() || S.changedOnly, nm = i.kw ? D.humanName(i.kw) : null;
    const pill = n.status ? '<span class="pill">' + (n.status === 'modified' ? 'edited' : n.status === 'added' ? 'new' : 'deleted') + '</span>' : (lock ? '<span class="pill lock">locked</span>' : (i.retired ? '<span class="pill ret" title="Retired from the DICOM standard. Still readable, but no longer used in new files.">retired</span>' : ''));
    const val = r.d.display.slice(0, 300);
    return '<div class="' + cls.join(' ') + '" data-key="' + esc(r.key) + '" tabindex="0" style="--d:' + r.depth + '"><span class="tag">(' + tagStr(n.tag) + ')</span><span class="vr">' + esc(n.vr || '') + '</span>' +
      '<span class="name"><span style="width:' + (r.depth * 16) + 'px;flex:none"></span><span class="tgl" data-tgl="1">' + (n.items ? (open ? '▾' : '▸') : '') + '</span><span class="t' + (nm ? '' : ' unk') + '">' + esc(nm || nameOf(n.tag)) + '</span>' + pill + '</span>' +
      '<span class="val" title="' + esc(val) + '">' + esc(val) + '</span></div>';
  }
  function renderTags() {
    const p = S.parsed;
    if (p) { buildRows(); $('#list').innerHTML = ROWS.map(rowHTML).join('') || '<div class="empty">No elements match.</div>'; }
    else $('#list').innerHTML = '<div class="empty">' + esc(S.parseError || 'Select a file on the left.') + '</div>';
    const order = treeOrder(), idx = order.indexOf(S.cur);
    $('#btnPrevF').disabled = idx <= 0; $('#btnNextF').disabled = idx < 0 || idx >= order.length - 1;
    $('#btnPrevF').hidden = $('#btnNextF').hidden = order.length < 2;
    const e = curEntry();
    $('#btnView').disabled = !(e && e.kind === 'dicom' && e.sum.pixels);
    renderEditor(); renderOps(); renderEditResults(); renderSaveEdits();
  }
  function findOp(key, scope) { return S.ops.findIndex(o => D.opKey(o) === key && o.scope === scope && (scope === 'checked' || o.eid === S.cur)); }
  function opScopeDefault() { return isMulti() && S.entries.filter(e => e.kind === 'dicom' && e.checked).length > 1 ? 'checked' : 'one'; }
  let editScope = null;
  function scopeHTML() {
    const n = S.entries.filter(e => e.kind === 'dicom' && e.checked).length;
    if (!isMulti() || n < 2) return '';
    const sc = editScope || opScopeDefault();
    return '<div><label class="l">Apply to</label><div class="seg" role="group" aria-label="Apply to"><button type="button" data-scope="one" aria-pressed="' + (sc === 'one') + '">This file</button><button type="button" data-scope="checked" aria-pressed="' + (sc === 'checked') + '">All ' + n + ' selected files</button></div></div>';
  }
  function bindScope(el) { el.querySelectorAll('[data-scope]').forEach(b => b.onclick = () => { editScope = b.dataset.scope; el.querySelectorAll('[data-scope]').forEach(x => x.setAttribute('aria-pressed', x === b)); }); }
  function curScope() { const n = S.entries.filter(e => e.kind === 'dicom' && e.checked).length; return !isMulti() || n < 2 ? 'one' : (editScope || opScopeDefault()); }
  function stageOp(op) {
    op.scope = curScope(); op.eid = S.cur;
    const i = S.ops.findIndex(o => D.opKey(o) === D.opKey(op) && o.scope === op.scope && (op.scope === 'checked' || o.eid === op.eid));
    if (i >= 0) { const prev = S.ops[i]; if ('old' in prev) { op.old = prev.old; op.wasNew = prev.wasNew; } S.ops.splice(i, 1); }
    S.ops.push(op); S.editResults = null; S.anonResults = null;
  }
  function renderEditor() {
    const el = $('#editor'), p = S.parsed;
    if (!p) { el.innerHTML = ''; return; }
    if (S.add) { renderAdd(el); return; }
    const row = S.sel ? ROWMAP.get(S.sel) : null;
    if (!row) {
      el.innerHTML = '<div class="card"><h3>Edit</h3><div class="hint">Select an element to see or edit its value, or add a new tag. Locked elements describe the image itself and cannot be changed. Double-click a file on the left to view the image.</div>' + (p.readOnlyReason ? '' : '<div class="btns"><button class="btn" id="btnAddOpen">Add a tag…</button></div>') + '</div>';
      const b = $('#btnAddOpen'); if (b) b.onclick = () => openAdd('');
      return;
    }
    if (row.type === 'item') {
      el.innerHTML = '<div class="card"><h3>Sequence item</h3><h4>Item ' + (row.idx + 1) + ' of ' + esc(nameOf(row.seq.tag)) + '</h4><div class="hint">Select its elements to edit them, or add a new element inside this item.</div>' + (p.readOnlyReason ? '' : '<div class="btns"><button class="btn" id="btnAddOpen">Add element in this item…</button></div>') + '</div>';
      const b = $('#btnAddOpen'); if (b) b.onclick = () => openAdd(row.path);
      return;
    }
    const n = row.node, lock = D.lockReason(n.tag), ro = p.readOnlyReason;
    const opIdx = S.ops.findIndex(o => D.opKey(o) === row.key && (o.scope === 'checked' || o.eid === S.cur));
    let h = '<div class="card"><h3>Element</h3><h4>' + esc(nameOf(n.tag)) + (D.tagInfo(n.tag).retired ? ' <span class="pill ret">retired</span>' : '') + '</h4><div class="meta">(' + tagStr(n.tag) + ') · ' + esc(n.vr) + ' · ' + (n.items ? n.items.length + ' items' : (n.value ? n.value.length + ' bytes' : 'encapsulated')) + (row.path ? ' · in ' + esc(prettyPath(row.path)) : '') + '</div>';
    const d = row.d;
    if (n.status === 'deleted') h += '<div class="msgs"><div class="w">Staged for deletion.</div></div><div class="btns"><button class="btn" id="btnRevert">Undo delete</button></div>';
    else if (ro) h += '<div class="lockbox">' + esc(d.display || '') + '</div>';
    else if (lock) h += '<div class="lockbox"><b>Locked.</b> ' + esc(lock) + '</div><div class="meta">' + esc(d.display || '') + '</div>';
    else if (n.items) h += '<div class="hint">Sequences are edited through their items. You can delete the whole sequence.</div>' + scopeHTML() + '<div class="btns"><button class="btn danger" id="btnDelete">Delete sequence</button>' + (opIdx >= 0 ? '<button class="btn" id="btnRevert">Revert</button>' : '') + '</div>';
    else if (n.encapsulated) h += '<div class="lockbox">Compressed image fragments are never edited.</div>';
    else if (!d.editKind) h += '<div class="lockbox">' + esc(d.note || 'This value is shown read-only.') + '</div>' + scopeHTML() + '<div class="btns"><button class="btn danger" id="btnDelete">Delete element</button></div>';
    else {
      const lab = d.editKind === 'hex' ? 'Raw bytes (hex)' : 'Value', rowsN = ['LT', 'ST', 'UT'].includes(n.vr) ? 6 : 2;
      h += '<label class="l" for="edVal">' + lab + '</label><textarea id="edVal" rows="' + rowsN + '" spellcheck="false">' + esc(d.editText) + '</textarea>';
      h += '<div class="hint">' + esc(d.note || (d.editKind === 'hex' ? 'Two hex digits per byte.' : (HINTS[n.vr] || '') + (D.NUM_VRS[n.vr] || MULTI.includes(n.vr) ? ' Several values: separate with \\.' : ''))) + '</div>';
      h += '<div class="msgs" id="edMsg"></div>' + scopeHTML() + '<div class="btns"><button class="btn primary" id="btnStage">Stage change</button><button class="btn danger" id="btnDelete">Delete element</button>' + (opIdx >= 0 ? '<button class="btn" id="btnRevert">Revert</button>' : '') + '</div>';
    }
    h += '</div>';
    el.innerHTML = h; bindScope(el);
    const ta = $('#edVal');
    if (ta) {
      const orig = d.editText, hex = d.editKind === 'hex';
      const check = () => {
        const r = D.prepareValue(n.vr, ta.value, p, hex, n.tag);
        let m = r.errors.map(x => '<div class="e">' + esc(x) + '</div>').join('') + r.warnings.map(x => '<div class="w">' + esc(x) + '</div>').join('');
        if (!m) m = '<div class="ok">' + (r.bytes ? r.bytes.length + ' bytes after padding' : '') + '</div>';
        $('#edMsg').innerHTML = m; $('#btnStage').disabled = r.errors.length > 0 || ta.value === orig;
      };
      ta.addEventListener('input', check); check();
      ta.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !['LT', 'ST', 'UT'].includes(n.vr) && !$('#btnStage').disabled) { ev.preventDefault(); $('#btnStage').click(); } });
      $('#btnStage').onclick = () => { stageOp({ type: 'set', path: row.path, tag: n.tag, vr: n.vr, text: ta.value, hex, label: nameOf(n.tag), old: orig, wasNew: !!n.isNew }); rebuildCurrent(); };
    }
    const bd = $('#btnDelete');
    if (bd) bd.onclick = () => {
      if (n.isNew) { const k = S.ops.findIndex(o => D.opKey(o) === row.key && (o.scope === 'checked' || o.eid === S.cur)); if (k >= 0) S.ops.splice(k, 1); S.sel = null; }
      else stageOp({ type: 'delete', path: row.path, tag: n.tag, label: nameOf(n.tag), old: n.items ? n.items.length + ' item' + (n.items.length === 1 ? '' : 's') : (d.editKind === 'text' || d.editKind === 'numeric' ? d.editText : d.display) });
      rebuildCurrent();
    };
    const br = $('#btnRevert');
    if (br) br.onclick = () => { const k = S.ops.findIndex(o => D.opKey(o) === row.key && (o.scope === 'checked' || o.eid === S.cur)); if (k >= 0) S.ops.splice(k, 1); S.editResults = null; rebuildCurrent(); };
  }
  function openAdd(path) { S.add = { path }; renderEditor(); }
  function renderAdd(el) {
    const path = S.add.path;
    el.innerHTML = '<div class="card"><h3>Add element</h3><div class="hint">Adding to: <b>' + esc(prettyPath(path)) + '</b></div>' +
      '<label class="l" for="addTag">Tag or name</label><input type="text" id="addTag" autocomplete="off" spellcheck="false" placeholder="PatientComments, 0010,4000, 0009,1001…"><div class="sug" id="addSug" hidden></div>' +
      '<label class="l" for="addVR">Value representation</label><select class="f" id="addVR"></select>' +
      '<label class="l" for="addVal">Value</label><textarea id="addVal" rows="3" spellcheck="false"></textarea><div class="hint" id="addHint"></div><div class="msgs" id="addMsg"></div>' + scopeHTML() +
      '<div class="btns"><button class="btn primary" id="btnAdd" disabled>Stage new element</button><button class="btn" id="btnAddCancel">Cancel</button></div></div>';
    bindScope(el);
    const tagIn = $('#addTag'), vrSel = $('#addVR'), val = $('#addVal'), msg = $('#addMsg'), sug = $('#addSug'), btn = $('#btnAdd');
    let tag = null;
    const setVRs = (info) => { const list = info && info.kw && info.vr !== 'UN' ? info.vrs.filter(v => D.VR_SET.has(v) && v !== 'SQ') : ADD_VRS; vrSel.innerHTML = list.map(v => '<option>' + v + '</option>').join(''); if (info && list.includes(info.vr)) vrSel.value = info.vr; };
    const parseTag = (s) => { s = s.trim(); const c = s.replace(/[(),\s]/g, ''); if (/^[0-9a-fA-F]{8}$/.test(c)) return parseInt(c, 16) >>> 0; const k = D.lookupKeyword(s.replace(/\s+/g, '')); return k == null ? null : k; };
    const validate = () => {
      $('#addHint').textContent = HINTS[vrSel.value] || (D.HEX_VRS.has(vrSel.value) ? 'Hex bytes, two digits per byte.' : '');
      const errs = [], warns = [];
      if (tag == null) errs.push('Enter a valid tag (gggg,eeee in hex) or a standard attribute name.');
      else {
        const lock = D.lockReason(tag); if (lock) errs.push(tagStr(tag) + ' is locked. ' + lock);
        if ((tag >>> 16) === 0xFFFE) errs.push('Item and delimiter tags cannot be added.');
        if ((tag >>> 16) === 2 && path) errs.push('Group 0002 belongs to the file meta header only.');
        if ((tag >>> 16) === 2 && !S.parsed.hasPreamble) errs.push('This file has no File Meta header.');
        if ((tag & 0xFFFF) === 0) warns.push('Group length elements are obsolete. Avoid adding them.');
        let cont = null; try { cont = D.containerFor(S.parsed, path, tag); } catch (x) { cont = null; }
        if (cont && cont.children.some(c => c.tag === tag && !c.deleted)) warns.push('This element already exists here. Staging will overwrite its value.');
        if (((tag >>> 16) & 1) && (tag & 0xFFFF) > 0xFF && cont) {
          const creator = ((tag & 0xFFFF0000) | ((tag >>> 8) & 0xFF)) >>> 0;
          if (!cont.children.some(c => c.tag === creator && !c.deleted)) warns.push('No private creator element (' + tagStr(creator) + ') here. Other software may not be able to interpret this element.');
        }
        if (!errs.length) { const r = D.prepareValue(vrSel.value, val.value, S.parsed, false, tag); errs.push(...r.errors); warns.push(...r.warnings); }
      }
      msg.innerHTML = errs.map(x => '<div class="e">' + esc(x) + '</div>').join('') + warns.map(x => '<div class="w">' + esc(x) + '</div>').join('');
      btn.disabled = errs.length > 0;
    };
    tagIn.addEventListener('input', () => {
      tag = parseTag(tagIn.value); const q = tagIn.value.trim();
      if (tag != null) { setVRs(D.tagInfo(tag)); sug.hidden = true; }
      else if (q.length >= 2) {
        const res = D.searchDict(q, 8); sug.hidden = !res.length;
        sug.innerHTML = res.map(t => '<button type="button" data-t="' + t + '"><span>' + esc(D.humanName(D.tagInfo(t).kw)) + (D.tagInfo(t).retired ? ' (retired)' : '') + '</span><span class="m">' + tagStr(t) + ' ' + D.tagInfo(t).vr + '</span></button>').join('');
        setVRs(null);
      } else { sug.hidden = true; setVRs(null); }
      validate();
    });
    sug.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; tag = parseInt(b.dataset.t, 10); tagIn.value = tagStr(tag) + '  ' + nameOf(tag); setVRs(D.tagInfo(tag)); sug.hidden = true; validate(); val.focus(); });
    tagIn.addEventListener('change', () => { tag = parseTag(tagIn.value.split('  ')[0]); validate(); });
    vrSel.addEventListener('change', validate); val.addEventListener('input', validate);
    $('#btnAddCancel').onclick = () => { S.add = null; renderEditor(); };
    btn.onclick = () => {
      let old = null; try { const cont = D.containerFor(S.parsed, path, tag), ex = cont && cont.children.find(c => c.tag === tag && !c.deleted); if (ex && !ex.items) { const dd = D.describe(ex, S.parsed); old = dd.editKind ? dd.editText : dd.display; } } catch (x) { old = null; }
      stageOp({ type: 'set', path, tag, vr: vrSel.value, text: val.value, label: nameOf(tag), old, wasNew: old == null });
      S.add = null; S.sel = path + '#' + hex8(tag); rebuildCurrent();
    };
    setVRs(null); validate(); tagIn.focus();
  }
  function renderOps() {
    const el = $('#ops');
    if (!S.ops.length) { el.innerHTML = '<div class="card"><h3>Staged changes</h3><div class="hint">Nothing staged. The original files stay untouched; you always save a copy.</div></div>'; return; }
    const fails = new Map(S.opReport.filter(r => !r.ok).map(r => [D.opKey(r.op) + r.op.scope, r.msg]));
    const short = (t) => { t = String(t == null ? '' : t); return t.length > 160 ? t.slice(0, 160) + '\u2026' : t; };
    el.innerHTML = '<div class="card"><h3>Staged changes (' + S.ops.length + ')</h3><ul class="ops">' + S.ops.map((o, i) => {
      const ent = S.entries.find(x => x.id === o.eid);
      const sc = o.scope === 'checked' ? 'All selected files' : 'Only ' + (ent ? ent.path.split('/').pop() : 'one file');
      const hasOld = 'old' in o && o.old != null && !o.wasNew;
      let diff;
      if (o.type === 'delete') diff = '<span class="o-old">' + esc(short(hasOld ? (o.old === '' ? '(empty)' : o.old) : 'value')) + '</span><span class="o-arrow" aria-label="becomes">\u2192</span><span class="o-gone">deleted</span>';
      else if (!hasOld) diff = '<span class="o-tagnew">new</span><span class="o-arrow" aria-label="becomes">\u2192</span><span class="o-new">' + esc(short(o.text === '' ? '(empty)' : o.text)) + '</span>';
      else diff = '<span class="o-old">' + esc(short(o.old === '' ? '(empty)' : o.old)) + '</span><span class="o-arrow" aria-label="becomes">\u2192</span><span class="o-new">' + esc(short(o.text === '' ? '(empty)' : o.text)) + '</span>';
      return '<li><div><div class="o-t">' + esc(o.label || nameOf(o.tag)) + ' <span class="meta">(' + tagStr(o.tag) + ')</span></div>' +
        (o.path ? '<div class="meta">' + esc(prettyPath(o.path)) + '</div>' : '') +
        '<div class="o-diff">' + diff + '</div>' +
        (isMulti() ? '<div class="o-s">' + esc(sc) + (o.scope === 'checked' && hasOld ? ' \u00B7 old value shown from the file you edited; others may differ' : '') + '</div>' : '') +
        (fails.has(D.opKey(o) + o.scope) ? '<div class="msgs"><div class="e">Not possible in this file: ' + esc(fails.get(D.opKey(o) + o.scope)) + '</div></div>' : '') +
        '</div><button class="btn sm" data-rmop="' + i + '" aria-label="Remove this change">Remove</button></li>';
    }).join('') + '</ul><div class="btns"><button class="btn sm" id="btnClearOps">Clear all</button></div></div>';
    el.querySelectorAll('[data-rmop]').forEach(b => b.onclick = () => { S.ops.splice(+b.dataset.rmop, 1); S.editResults = null; rebuildCurrent(); });
    $('#btnClearOps').onclick = () => { S.ops = []; S.editResults = null; rebuildCurrent(); };
  }
  function renderSaveEdits() {
    const removed = S.entries.filter(e => e.removed).length;
    const n = S.ops.length;
    const can = (n || removed || S.out.ts !== 'keep') && !S.busy;
    const many = S.entries.length > 1;
    let h = '<span class="hint">' + (n ? n + ' staged change' + (n > 1 ? 's' : '') : 'No staged changes') + (removed ? ' · ' + removed + ' file' + (removed > 1 ? 's' : '') + ' left out' : '') + '</span><span class="grow"></span><span id="status" role="status" aria-live="polite">' + esc(S.statusMsg || '') + '</span>';
    const verb = n || removed ? 'edited' : (S.out.ts !== 'keep' ? 'converted' : 'edited');
    h += formatSelectHTML('outTsEdit') + outputChoiceHTML(many) + '<button class="btn primary" id="btnSaveEdits"' + (can ? '' : ' disabled') + '>' + (many ? 'Save ' + verb + ' copy' : 'Save ' + verb + ' file') + '</button>';
    const note = formatNote(); if (note) h += '<div style="flex-basis:100%;text-align:right">' + note + '</div>';
    $('#saveEdits').innerHTML = h; bindOutputChoice($('#saveEdits')); bindFormatSelect($('#saveEdits'), renderSaveEdits);
    $('#btnSaveEdits').onclick = guard(saveEdits, () => { renderTags(); renderSaveEdits(); });
  }
  function renderEditResults() {
    const el = $('#editResults'); const R = S.editResults;
    if (!R) { el.innerHTML = ''; return; }
    el.innerHTML = '<div class="card"><h3>Integrity report</h3><div class="report">' + R.summary.map(x => '<div class="rep">' + x + '</div>').join('') + R.files.slice(0, 200).map(r => {
      let h = '<div class="rep"><div class="mono" style="color:var(--ink)">' + esc(r.path) + '</div>';
      if (r.error) h += '<div class="bad">' + esc(r.error) + '</div>';
      else if (r.copied) h += '<div>Copied unchanged.</div>';
      if (!r.error && r.v) {
        h += '<div class="good">Verified</div><div>' + r.v.edited + ' element' + (r.v.edited === 1 ? '' : 's') + ' edited, ' + r.v.checked + ' left byte-for-byte identical.</div>';
        h += r.v.pixel ? '<div>Pixel data identical (' + fmtSize(r.v.pixel.bytes) + (r.v.pixel.hash ? ', SHA-256 ' + r.v.pixel.hash.slice(0, 12) + '…' : '') + '). Transfer syntax unchanged.</div>' : '<div>No pixel data in this file. Transfer syntax unchanged.</div>';
      }
      if (r.conv) h += (r.v ? '' : '<div class="good">Converted and verified</div>') + convHTML(r.conv);
      if (r.convError) h += '<div class="bad">' + esc(r.convError) + '</div>';
      if (r.skipped && r.skipped.length) h += '<div class="mono">Skipped: ' + esc(r.skipped.join(' | ')) + '</div>';
      return h + '</div>';
    }).join('') + (R.files.length > 200 ? '<div class="hint">…and ' + (R.files.length - 200) + ' more files.</div>' : '') + '</div></div>';
  }

  /* list events */
  $('#list').addEventListener('click', (ev) => {
    const row = ev.target.closest('.row'); if (!row) return;
    const key = row.dataset.key, r = ROWMAP.get(key);
    const toggle = () => { if (S.expanded.has(key)) S.expanded.delete(key); else S.expanded.add(key); };
    const mobile = window.matchMedia && window.matchMedia('(max-width: 760px)').matches;
    if (r && r.type === 'el' && r.node.items && (ev.target.closest('[data-tgl]') || S.sel === key || mobile)) toggle();
    S.sel = key; S.add = null; renderTags();
    if (mobile && r && !(r.type === 'el' && r.node.items)) { const ed = $('#editor'); if (ed && ed.scrollIntoView) ed.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
  $('#list').addEventListener('keydown', (ev) => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.classList.contains('row')) { ev.preventDefault(); ev.target.click(); } });
  let qt; $('#q').addEventListener('input', (ev) => { clearTimeout(qt); qt = setTimeout(() => { S.filter = ev.target.value; if (S.parsed) renderTags(); }, 120); });
  $('#chkChanged').addEventListener('change', (ev) => { S.changedOnly = ev.target.checked; if (S.parsed) renderTags(); });
  $('#btnExpand').onclick = () => {
    if (!S.parsed) return;
    const all = new Set(); (function w(c, path) { for (const n of c.children) if (n.items) { all.add(path + '#' + hex8(n.tag)); n.items.forEach((it, i) => w(it, (path ? path + '/' : '') + hex8(n.tag) + '/' + i)); } })(S.parsed.root, '');
    S.expanded = S.expanded.size ? new Set() : all; renderTags();
  };
  $('#btnAddTop').onclick = () => { if (S.parsed && !S.parsed.readOnlyReason) { const r = S.sel && ROWMAP.get(S.sel); openAdd(r && r.type === 'item' ? r.path : ''); } };
  $('#btnPrevF').onclick = async () => { const o = treeOrder(), i = o.indexOf(S.cur); if (i > 0) { S.cur = o[i - 1]; await loadCurrent(); } };
  $('#btnNextF').onclick = async () => { const o = treeOrder(), i = o.indexOf(S.cur); if (i >= 0 && i < o.length - 1) { S.cur = o[i + 1]; await loadCurrent(); } };
  $('#btnView').onclick = () => { if (S.cur) openViewer(S.cur); };
  $('#btnCsv').onclick = async () => {
    const p = S.parsed; if (!p) return;
    const lines = [['Path', 'Tag', 'VR', 'Name', 'Value'].join(',')];
    const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
    const walk = (cont, path) => { for (const n of cont.children) { if (n.deleted) continue; lines.push([q(prettyPath(path)), q('(' + tagStr(n.tag) + ')'), n.vr, q(nameOf(n.tag)), q(n.items ? n.items.length + ' items' : D.describe(n, p).display)].join(',')); if (n.items) n.items.forEach((it, i) => walk(it, (path ? path + '/' : '') + hex8(n.tag) + '/' + i)); } };
    walk(p.metaCont, ''); walk(p.root, '');
    const e = curEntry();
    await deliverOne(new TextEncoder().encode('﻿' + lines.join('\r\n')), (e ? e.path.split('/').pop().replace(/\.[^.]*$/, '') : 'dicom') + '_tags.csv', 'text/csv');
  };

  /* ================= save format (transfer syntax) ================= */
  function formatSelectHTML(id) {
    const groups = {};
    for (const t of TX.TARGETS) (groups[t.group] = groups[t.group] || []).push(t);
    let h = '<label class="hint" for="' + id + '" style="display:flex;gap:6px;align-items:center">Save format <select id="' + id + '" data-outts="1" class="f" style="width:auto;max-width:260px;padding:4px 6px" title="Transfer syntax of the saved files">';
    h += '<option value="keep"' + (S.out.ts === 'keep' ? ' selected' : '') + '>Keep original (recommended)</option>';
    for (const [g, list] of Object.entries(groups)) h += '<optgroup label="' + esc(g) + '">' + list.map(t => '<option value="' + t.uid + '"' + (S.out.ts === t.uid ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('') + '</optgroup>';
    return h + '</select></label>';
  }
  function bindFormatSelect(el, rerender) {
    const sel = el.querySelector('[data-outts]'); if (!sel) return;
    sel.onchange = () => { S.out.ts = sel.value; S.editResults = null; S.anonResults = null; rerender(); };
  }
  function formatNote() {
    if (S.out.ts === 'keep') return '';
    const t = TX.TARGETS.find(x => x.uid === S.out.ts);
    return '<span class="hint" style="color:' + (t.lossy ? 'var(--warn)' : 'var(--muted)') + '">' + esc(t.note) + ' Applies to selected files.</span>';
  }
  async function prepareConversion(files) {
    // returns false if the user cancels; loads codecs when needed
    if (S.out.ts === 'keep') return true;
    const t = TX.TARGETS.find(x => x.uid === S.out.ts);
    if (t.lossy) {
      const ok = await dialog('<h2>Use lossy compression?</h2><p><b>' + esc(t.name) + '</b> changes pixel values permanently. Counts and SUV-type measurements will no longer be exact, so it is not suitable for quantitative nuclear medicine or PET. Each converted image is also given a new SOP Instance UID, as the DICOM standard requires.</p>', [{ label: 'Cancel', value: false }, { label: 'Convert with loss', value: true, primary: true }]);
      if (!ok) return false;
    }
    const need = files.some(e => TX.needsCodecs(e.sum.ts, S.out.ts));
    if (need && !TX.codecsReady()) {
      setStatus('Loading image codecs (about 5 MB, first time only)…');
      try { await TX.loadCodecs('vendor/'); setStatus(''); }
      catch (err) {
        if (t.codec) { setStatus(err.message); await dialog('<h2>Compression is not available</h2><p>' + esc(err.message) + '</p>', [{ label: 'OK', value: 1, primary: true }]); return false; }
        setStatus('Image codecs unavailable: compressed source files will be saved without conversion.');
      }
    }
    return true;
  }
  function convertOne(parsedOrBytes, label) {
    // returns {bytes, file, conv} or throws
    const f = parsedOrBytes.u8 ? parsedOrBytes : D.parseFile(parsedOrBytes);
    const src = f.tsUID || (f.mode.explicit ? (f.mode.le ? TX.UID.ELE : TX.UID.EBE) : TX.UID.ILE);
    if (S.out.ts === 'keep' || (src === S.out.ts && f.hasPreamble)) return null;
    const t = TX.TARGETS.find(x => x.uid === S.out.ts);
    const res = TX.transcode(f, S.out.ts, { newUID: A.newUID });
    const v = TX.verify(f, res.bytes, S.out.ts, !!t.lossy);
    if (!v.ok) throw new Error('Conversion to ' + t.name + ' failed its check (' + v.problems.slice(0, 2).join(' ') + '). The file was saved in its original format instead.');
    return { bytes: res.bytes, file: D.parseFile(res.bytes), conv: { from: TX.TS_NAME[src] || src, to: t.name, pixel: v.pixel, notes: res.notes, checked: v.checked, lossy: !!t.lossy } };
  }
  function convHTML(c) {
    if (!c) return '';
    let h = '<div>Converted from ' + esc(c.from) + ' to <b>' + esc(c.to) + '</b>. ';
    if (c.pixel) h += c.lossy ? 'Lossy: largest pixel change ' + c.pixel.maxDiff + (isFinite(c.pixel.psnr) ? ', PSNR ' + c.pixel.psnr.toFixed(1) + ' dB' : '') + '.' : (c.pixel.identical ? 'Every pixel value checked: identical' + (c.pixel.withinStored ? ' (within Bits Stored)' : '') + '.' : '');
    h += ' ' + c.checked + ' header values checked: unchanged.</div>';
    for (const n of c.notes || []) h += '<div class="hint">' + esc(n) + '</div>';
    return h;
  }

  /* ================= output helpers ================= */
  const canFolder = () => typeof window.showDirectoryPicker === 'function';
  function outputChoiceHTML(many) {
    if (!many) return '';
    return '<div class="seg" role="group" aria-label="Save as"><button type="button" data-out="zip" aria-pressed="' + (S.out.mode === 'zip') + '">.zip</button>' + (canFolder() ? '<button type="button" data-out="folder" aria-pressed="' + (S.out.mode === 'folder') + '">Into a folder</button>' : '') + '</div>';
  }
  function bindOutputChoice(el) { el.querySelectorAll('[data-out]').forEach(b => b.onclick = () => { S.out.mode = b.dataset.out; document.querySelectorAll('[data-out]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.out === S.out.mode))); }); }
  function commonRoot(paths) {
    if (!paths.length) return '';
    const split = paths.map(p => p.split('/'));
    if (split.some(s => s.length < 2)) return '';
    const first = split[0][0];
    return split.every(s => s[0] === first) ? first + '/' : '';
  }
  // Ask for a folder, make sure we may write to it, and pick a new subfolder name inside it (created when writing starts)
  async function pickFolder(subName) {
    let dir;
    try { dir = await window.showDirectoryPicker({ id: 'dicomx-out', mode: 'readwrite' }); }
    catch (e) {
      if (e && e.name === 'AbortError') { await dialog('<h2>Nothing was saved</h2><p>No folder was chosen, or the browser’s question <b>“Let this site edit files?”</b> was cancelled. To save into a folder, choose it again and answer <b>Edit files</b>. Or switch to <b>.zip</b>.</p>', [{ label: 'OK', value: 1, primary: true }]); return 'cancel'; }
      await dialog('<h2>That folder can’t be used</h2><p>' + esc((e && e.message) || 'The browser refused the folder.') + '</p><p>Browsers block some locations (your home folder, Desktop on some systems, and system folders). Make or choose an ordinary folder, such as one inside Documents, or switch to <b>.zip</b>.</p>', [{ label: 'OK', value: 1, primary: true }]);
      return 'cancel';
    }
    try {
      let st = dir.queryPermission ? await dir.queryPermission({ mode: 'readwrite' }) : 'granted';
      if (st !== 'granted' && dir.requestPermission) st = await dir.requestPermission({ mode: 'readwrite' });
      if (st !== 'granted') { await dialog('<h2>No permission to write there</h2><p>The browser did not allow this site to edit files in <b>' + esc(dir.name) + '</b>, so nothing was saved. Choose the folder again and answer <b>Edit files</b>, or switch to <b>.zip</b>.</p>', [{ label: 'OK', value: 1, primary: true }]); return 'cancel'; }
    } catch (e) { /* older browsers: try writing anyway */ }
    let name = subName, k = 1;
    const taken = async (n) => { try { await dir.getDirectoryHandle(n); return true; } catch (e) { try { await dir.getFileHandle(n); return true; } catch (e2) { return false; } } };
    while (await taken(name)) name = subName + ' (' + (++k) + ')';
    return { parent: dir, name, label: dir.name + '/' + name };
  }
  const clean = (n) => n.replace(/[<>:"\\|?*\x00-\x1F]/g, '_').replace(/[. ]+$/, '_') || '_';
  async function writeFolder(target, files) {
    const dir = await target.parent.getDirectoryHandle(target.name, { create: true });
    let n = 0;
    for (const f of files) {
      const parts = f.path.split('/').filter(Boolean).map(clean); let d = dir;
      for (const part of parts.slice(0, -1)) d = await d.getDirectoryHandle(part, { create: true });
      const fh = await d.getFileHandle(parts[parts.length - 1], { create: true });
      const w = await fh.createWritable(); await w.write(f.data); await w.close();
      ++n; if (BP.on) { if (await busyStep(n, files.length, 0.93, 1, 'Writing file ' + n + ' of ' + files.length + ' into the folder')) throw new Error('stopped by you after ' + n + ' of ' + files.length + ' files'); } else if (n % 10 === 0) setStatus('Writing ' + n + ' of ' + files.length + '…');
    }
  }
  async function claudeDownloads() { try { if (window.claude && window.claude.use) return await window.claude.use('downloads'); } catch (e) { /* not in Claude */ } return null; }
  async function deliverOne(data, name, mime) {
    const dl = await claudeDownloads();
    if (dl && !/\.(csv|txt|json|zip)$/i.test(name)) { await deliver([{ path: name, data }], name.replace(/\.[^.]*$/, '') + '.zip', null); return true; }
    if (dl) { try { await dl.save({ filename: name, data: new Blob([data]) }); setStatus('Saved ' + name + '.'); return true; } catch (e) { setStatus(e && e.code === 'declined' ? 'Save cancelled.' : (e && e.code === 'rejected_extension' ? 'This file type cannot be downloaded in this view.' : 'Could not save: ' + ((e && e.message) || 'unavailable here'))); return false; } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: mime || 'application/octet-stream' })); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    setStatus('Download started: ' + name);
    return true;
  }
  async function deliver(files, zipName, folder) {
    if (!files.length) { setStatus('Nothing to save.'); return; }
    if (folder && folder !== 'cancel') {
      try { await writeFolder(folder, files); S.savedTo = folder.label; setStatus('Saved ' + files.length + ' files into ' + folder.label + '.'); return 'folder'; }
      catch (e) {
        if (BP.stop) { setStatus('Stopped while writing. Delete the folder ' + folder.label + ', it is incomplete.'); return 'stopped'; }
        await dialog('<h2>Writing to the folder failed</h2><p>' + esc(e.message || String(e)) + '</p><p>A .zip will be downloaded instead. Any files already written are in <b>' + esc(folder.label) + '</b> and are incomplete; delete that folder.</p>', [{ label: 'OK', value: 1, primary: true }]);
        setStatus('Writing to the folder failed (' + e.message + '). Downloading a .zip instead.');
      }
    }
    let total = 0; for (const f of files) total += f.data.length;
    if (total > 3.9e9) { setStatus('Too large for one .zip (4 GB). Use "Into a folder", or select fewer files.'); return; }
    const parts = BP.on ? await D.makeZipAsync(files.map(f => ({ name: f.path, data: f.data })), (d, t) => busyShow(0.93 + 0.07 * (t ? d / t : 1), 'Packing ' + zipName + ' · ' + fmtSize(d) + ' of ' + fmtSize(t)), stopped)
      : D.makeZip(files.map(f => ({ name: f.path, data: f.data })));
    if (!parts) { setStatus('Stopped. Nothing was saved.'); return 'stopped'; }
    if (BP.on) busyShow(1, 'Handing ' + zipName + ' to your browser…');
    const dl = await claudeDownloads();
    if (dl) { try { await dl.save({ filename: zipName, data: new Blob(parts, { type: 'application/zip' }) }); setStatus('Saved ' + zipName + ' (' + files.length + ' files).'); } catch (e) { setStatus(e && e.code === 'declined' ? 'Save cancelled.' : 'Could not save: ' + ((e && e.message) || 'unavailable here')); } return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(parts, { type: 'application/zip' })); a.download = zipName;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 120000);
    setStatus('Download started: ' + zipName + ' (' + files.length + ' files, ' + fmtSize(total) + ').');
  }
  /* ---------- progress bar pinned to the top while a long job runs ---------- */
  const BP = { on: false, t0: 0, yieldAt: 0, title: '', unit: '', stop: false, frac: 0, shown: 0, title0: '' };
  function busyStart(title, unit) {
    let el = $('#busyBar');
    if (!el) {
      el = document.createElement('div'); el.id = 'busyBar'; el.setAttribute('role', 'progressbar'); el.setAttribute('aria-valuemin', '0'); el.setAttribute('aria-valuemax', '100');
      el.innerHTML = '<div class="bb-track"><div class="bb-fill"></div></div><div class="bb-pill"><span class="bb-spin" aria-hidden="true"></span><div class="bb-text"><b class="bb-title"></b><span class="bb-detail"></span></div><span class="bb-pct"></span><button type="button" class="bb-stop">Stop</button></div>';
      document.body.appendChild(el);
      el.querySelector('.bb-stop').onclick = () => { BP.stop = true; const b = el.querySelector('.bb-stop'); b.disabled = true; b.textContent = 'Stopping…'; };
    }
    clearTimeout(BP.hideT);
    Object.assign(BP, { on: true, t0: performance.now(), yieldAt: performance.now(), title, unit: unit || '', stop: false, frac: 0, title0: BP.on ? BP.title0 : document.title });
    const b = el.querySelector('.bb-stop'); b.disabled = false; b.textContent = 'Stop'; b.hidden = false;
    el.classList.remove('done', 'stopped'); el.hidden = false;
    busyShow(0, 'Starting…');
  }
  function busyShow(frac, detail) {
    if (!BP.on) return;
    const el = $('#busyBar'); if (!el) return;
    BP.frac = Math.max(0, Math.min(1, frac));
    const pct = Math.floor(BP.frac * 100), secs = (performance.now() - BP.t0) / 1000;
    let eta = '';
    if (BP.frac > 0.04 && BP.frac < 0.995 && secs > 2) { const left = secs * (1 - BP.frac) / BP.frac; eta = left < 60 ? ' · about ' + Math.max(1, Math.round(left / 5) * 5 || 1) + ' s left' : ' · about ' + Math.round(left / 60) + ' min left'; }
    el.querySelector('.bb-fill').style.width = (BP.frac * 100).toFixed(1) + '%';
    el.querySelector('.bb-title').textContent = BP.title;
    el.querySelector('.bb-detail').textContent = (detail || '') + eta;
    el.querySelector('.bb-pct').textContent = pct + '%';
    el.setAttribute('aria-valuenow', String(pct)); el.setAttribute('aria-valuetext', BP.title + ' ' + pct + '%');
    document.title = '(' + pct + '%) ' + BP.title0;
  }
  // Report item i of n for a stage spanning [a,b] of the whole job; yields to the page every ~50 ms so the bar actually moves
  async function busyStep(i, n, a, b, detail) {
    busyShow(a + (b - a) * (n ? i / n : 1), detail);
    if (performance.now() - BP.yieldAt > 50) { await sleep(0); BP.yieldAt = performance.now(); }
    return BP.stop;
  }
  function busyEnd(msg, stopped) {
    const el = $('#busyBar'); BP.on = false; document.title = BP.title0 || document.title;
    if (!el) return;
    el.classList.add(stopped ? 'stopped' : 'done');
    el.querySelector('.bb-fill').style.width = stopped ? el.querySelector('.bb-fill').style.width : '100%';
    el.querySelector('.bb-pct').textContent = stopped ? '' : '100%';
    el.querySelector('.bb-detail').textContent = msg || '';
    el.querySelector('.bb-stop').hidden = true;
    clearTimeout(BP.hideT); BP.hideT = setTimeout(() => { if (!BP.on) el.hidden = true; }, stopped ? 4000 : 2500);
  }
  const stopped = () => BP.stop;
  function progress() { /* replaced by the top progress bar */ }
  const fmtName = (id) => { const f = EXP.FORMATS.find(f => f.id === id); return f ? f.name : id; };

  /* ================= save edits ================= */
  async function saveEdits() {
    if (S.busy) return;
    const many = S.entries.length > 1;
    let folder = null;
    if (many && S.out.mode === 'folder' && canFolder()) { folder = await pickFolder(clean((commonRoot(S.entries.filter(e => !e.removed).map(e => e.path)).replace(/\/$/, '') || 'dicom') + '_edited')); if (folder === 'cancel') return; }
    if (!(await prepareConversion(S.entries.filter(e => e.kind === 'dicom' && e.checked && !e.removed)))) return;
    S.busy = true; renderSaveEdits();
    busyStart('Saving edits', 'files');
    const outs = [], results = [], byPath = new Map(), bySop = new Map();
    const dicom = S.entries.filter(e => e.kind === 'dicom' || e.kind === 'other' || e.kind === 'bad');
    const root = commonRoot(S.entries.filter(e => !e.removed).map(e => e.path));
    const rel = (p) => root && p.startsWith(root) ? p.slice(root.length) : p;
    let i = 0;
    for (const e of dicom) {
      if (await busyStep(i++, dicom.length, 0, 0.9, 'File ' + i + ' of ' + dicom.length + (S.out.ts !== 'keep' ? ' · editing and converting' : ' · editing and verifying'))) break;
      if (e.removed) continue;
      const bytes = await getBytes(e);
      if (e.kind !== 'dicom') { outs.push({ path: rel(e.path), data: bytes }); continue; }
      const ops = opsFor(e), r = { path: rel(e.path) };
      const wantConv = S.out.ts !== 'keep' && e.checked && (e.sum.ts !== S.out.ts || e.sum.noMeta);
      try {
        if (!ops.length && !wantConv) { outs.push({ path: rel(e.path), data: bytes }); r.copied = true; const ent = { outPath: rel(e.path), file: null, changed: new Set(), sop: e.sum.sop }; byPath.set(e.path.toLowerCase(), ent); bySop.set(e.sum.sop, ent); results.push(r); continue; }
        let out = bytes, changed = new Set(), outFile = null;
        if (ops.length) {
          const p = D.parseFile(bytes);
          const rep = D.applyOps(p, ops);
          r.skipped = rep.filter(x => !x.ok).map(x => tagStr(x.op.tag) + ': ' + x.msg);
          D.walk(p.root, (n) => { if (n.status) changed.add(n.tag >>> 0); return false; });
          out = D.concat(D.serialize(p));
          const v = await D.verify(p, out);
          if (!v.ok) throw new Error('Integrity check failed: ' + v.problems.slice(0, 3).join(' ') + ' This file was not changed.');
          r.v = v;
        }
        if (wantConv) {
          try {
            const c = convertOne(out);
            if (c) { out = c.bytes; outFile = c.file; r.conv = c.conv; changed.add(0x00080018); changed.add(0x00280004); }
          } catch (err) { r.convError = err.message; }
        }
        outs.push({ path: rel(e.path), data: out });
        const ent = { outPath: rel(e.path), file: outFile || D.parseFile(out), changed, sop: e.sum.sop };
        byPath.set(e.path.toLowerCase(), ent); bySop.set(e.sum.sop, ent);
      } catch (err) {
        r.error = err.message; outs.push({ path: rel(e.path), data: bytes });
        const ent = { outPath: rel(e.path), file: null, changed: new Set(), sop: e.sum.sop }; byPath.set(e.path.toLowerCase(), ent); bySop.set(e.sum.sop, ent);
      }
      results.push(r);
    }
    if (BP.stop) { busyEnd('Stopped after ' + (i - 1) + ' of ' + dicom.length + ' files. Nothing was saved.', true); setStatus('Stopped. Nothing was saved.'); S.busy = false; renderTags(); renderSaveEdits(); return; }
    for (const e of S.entries) if (e.removed && e.kind === 'dicom') { const ent = { removed: true }; byPath.set(e.path.toLowerCase(), ent); if (e.sum.sop) bySop.set(e.sum.sop, ent); }
    const summary = [];
    for (const dd of S.entries.filter(x => x.kind === 'dicomdir')) {
      busyShow(0.91, 'Updating the DICOMDIR index');
      try {
        const p = D.parseFile(await getBytes(dd));
        const dir = dd.path.includes('/') ? dd.path.slice(0, dd.path.lastIndexOf('/')) : '';
        const res = DD.rewrite(p, { dirPrefix: dir, resolve: (lp, sop) => { const ent = byPath.get(lp) || (sop ? bySop.get(sop) : null); if (!ent) return null; if (ent.removed) return { removed: true }; return { outPath: root + ent.outPath, file: ent.file, changed: ent.changed }; } });
        const outPaths = new Set(outs.map(o => o.path.toLowerCase()));
        const ddRel = rel(dd.path), ddDir = ddRel.includes('/') ? ddRel.slice(0, ddRel.lastIndexOf('/') + 1) : '';
        const chk = DD.check(res.bytes, (fid) => outPaths.has((ddDir + fid).toLowerCase()));
        outs.push({ path: ddRel, data: res.bytes });
        summary.push('<div class="' + (chk.ok ? 'good' : 'bad') + '">DICOMDIR ' + (chk.ok ? 'updated and verified' : 'updated with problems') + '</div><div>' + chk.leaves + ' image record' + (chk.leaves === 1 ? '' : 's') + ', every one pointing to a file in the saved copy.' + (res.report.removed ? ' ' + res.report.removed + ' record(s) removed for files left out.' : '') + (res.report.repaired ? ' ' + res.report.repaired + ' broken or moved file reference(s) repaired.' : '') + '</div>' + chk.problems.concat(res.report.notes).map(x => '<div class="wn">' + esc(x) + '</div>').join(''));
      } catch (err) { summary.push('<div class="bad">DICOMDIR could not be updated: ' + esc(err.message) + '. It was left out of the saved copy, so the disc will not have an index.</div>'); }
    }
    progress(null);
    S.editResults = { files: results, summary };
    if (!many) { const e = S.entries[0]; if (outs.length) { const base = e.path.split('/').pop(); const nm = /\.[A-Za-z0-9]{2,5}$/.test(base) ? base.replace(/(\.[^.]*)$/, '_edited$1') : base + '_edited.dcm'; await deliverOne(outs[0].data, nm, 'application/dicom'); } }
    else if (await deliver(outs, (root ? root.replace(/\/$/, '') : 'dicom') + '_edited.zip', folder) === 'stopped') { busyEnd('Stopped while packing. Nothing was saved.', true); S.busy = false; renderTags(); renderSaveEdits(); return; }
    busyEnd(results.length + ' file' + (results.length === 1 ? '' : 's') + ' saved' + (folder ? ' into ' + folder.label : ''));
    S.busy = false; renderTags(); renderSaveEdits();
  }

  /* ================= anonymise tab ================= */
  function anonSettings() {
    const a = S.anon;
    return { opts: a.opts, idPrefix: a.idPrefix, namePrefix: a.idPrefix, startNumber: a.start, digits: a.digits, shiftMode: a.shiftMode, shiftMax: a.shiftMax, shiftDays: a.shiftDays, overrides: a.overrides };
  }
  function makeSession() {
    const sess = A.createSession(anonSettings());
    const orig = sess.patientFor.bind(sess);
    sess.patientFor = (id, name, birth) => {
      const p = orig(id, name, birth), c = S.anon.custom.get((id || '') + '|' + (name || ''));
      if (c) { p.newId = c; p.newName = c; }
      return p;
    };
    return sess;
  }
  const selectedDicom = () => { const o = treeOrder(); return S.entries.filter(e => e.kind === 'dicom' && e.checked).sort((x, y) => o.indexOf(x.id) - o.indexOf(y.id)); };
  function modeSwitchHTML() {
    return '<div class="card"><div class="seg" role="group" aria-label="Mode" style="align-self:start"><button type="button" data-amode="anon" aria-pressed="' + (S.anon.mode === 'anon') + '">Anonymise</button><button type="button" data-amode="reid" aria-pressed="' + (S.anon.mode === 'reid') + '">Re-identify</button></div><div class="hint">' + (S.anon.mode === 'anon' ? 'Remove patient identity. Optionally keep a key that can reverse it later.' : 'Put patient identity back into anonymised files, using a key saved by DICOMx Studio.') + '</div></div>';
  }
  function bindModeSwitch() { $('#anonSet').querySelectorAll('[data-amode]').forEach(b => b.onclick = () => { S.anon.mode = b.dataset.amode; renderAnon(); }); }
  function renderAnon() {
    if (S.anon.mode === 'reid') { renderReid(); return; }
    const a = S.anon, o = a.opts;
    const presetBtn = (k) => '<button class="preset" data-preset="' + k + '" aria-pressed="' + (a.preset === k) + '"><b>' + esc(A.PRESETS[k].label) + (k === 'clinical' ? ' <span class="def">Default</span>' : '') + '</b><span>' + esc(A.PRESETS[k].blurb) + '</span></button>';
    const cb = (id, on, label, sub) => '<label class="opt"><input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '><span>' + label + '</span>' + (sub ? '<small>' + sub + '</small>' : '') + '</label>';
    let h = modeSwitchHTML() + '<div class="card"><h3>Profile</h3><div class="presets">' + presetBtn('clinical') + presetBtn('tcia') + presetBtn('basic') + (a.preset === 'custom' ? '<div class="hint">Custom: you changed options below.</div>' : '') + '</div></div>';
    h += '<div class="card"><h3>Options (DICOM PS3.15)</h3>' +
      '<label class="l" for="oDates">Dates</label><select class="f" id="oDates"><option value="keep"' + (o.dates === 'keep' ? ' selected' : '') + '>Keep real dates and times</option><option value="shift"' + (o.dates === 'shift' ? ' selected' : '') + '>Shift dates (intervals kept)</option><option value="remove"' + (o.dates === 'remove' ? ' selected' : '') + '>Remove dates</option></select>' +
      (o.dates === 'shift' ? '<div class="grid2"><select class="f" id="oShiftMode"><option value="random"' + (a.shiftMode === 'random' ? ' selected' : '') + '>Random per patient, up to</option><option value="fixed"' + (a.shiftMode === 'fixed' ? ' selected' : '') + '>Fixed: back by</option></select><input type="number" id="oShiftN" min="1" max="36500" value="' + (a.shiftMode === 'fixed' ? a.shiftDays : a.shiftMax) + '" aria-label="Days"></div><div class="hint">Days. Each patient’s dates move by the same amount, so scan intervals stay correct. Times of day are kept.</div>' : '') +
      cb('oPc', o.pc, 'Keep patient characteristics', 'Age, sex, weight, height. Needed for SUV and dosimetry. Birth date is always removed.') +
      cb('oDv', o.dv, 'Keep device identity', 'Scanner model, serial number, station name.') +
      cb('oIn', o.inst, 'Keep institution identity', 'Hospital name and department.') +
      cb('oDesc', o.desc, 'Keep descriptions (scrubbed)', 'Study and series descriptions such as FULL or EMPTY, with patient details removed from the text.') +
      cb('oUid', o.uids, 'Keep original UIDs', 'Not recommended: UIDs can be traced back to the hospital.') +
      '<label class="l" for="oPriv">Private (vendor) tags</label><select class="f" id="oPriv"><option value="keep"' + (o.priv === 'keep' ? ' selected' : '') + '>Keep, with patient identifiers scrubbed out</option><option value="remove"' + (o.priv === 'remove' ? ' selected' : '') + '>Remove</option></select>' +
      '<div class="hint">' + (o.priv === 'keep' ? 'Keeps vendor data (e.g. GE Xeleris) so studies can be reprocessed. Any private value containing the patient’s name, ID or birth date is blanked, and UIDs inside private tags are replaced consistently.' : 'Standard-compliant. Vendor workstations may not be able to reprocess the anonymised study.') + '</div></div>';
    h += '<div class="card"><h3>New identity</h3><div class="grid2"><div><label class="l" for="oPrefix">ID prefix</label><input type="text" id="oPrefix" value="' + esc(a.idPrefix) + '" maxlength="12"></div><div><label class="l" for="oStart">First number</label><input type="number" id="oStart" min="0" value="' + a.start + '"></div></div><div class="hint">Patient name and ID both become e.g. ' + esc(a.idPrefix + String(a.start).padStart(a.digits, '0')) + '. You can type a specific ID per patient on the right.</div>' +
      cb('oRename', a.rename, 'Rename folders and files', 'Folder names often contain the patient’s name. New layout: ID / ST01 / SE001 / IM00001.') + '</div>';
    h += '<div class="card"><h3>Re-identification key (reversible)</h3><div class="hint">Choose which original details to keep in a separate key file, together with each patient\u2019s new ID. With the key, the data can be re-identified later in Re-identify mode. Without it, the anonymisation cannot be reversed.</div>' +
      '<div class="grid2">' + REID.FIELDS.map(fd => '<label class="opt"><input type="checkbox" data-rf="' + fd.id + '"' + (a.reidFields.has(fd.id) ? ' checked' : '') + '><span>' + esc(fd.label) + '</span></label>').join('') + '</div>' +
      cb('oRUid', a.reidUids, 'Keep original UIDs in the key', 'Needed to restore study, series and image UIDs exactly, so re-identified files match the originals in PACS.') +
      '<label class="l" for="oRPw">Password for the key file (optional)</label><input type="password" id="oRPw" autocomplete="new-password" value="' + esc(a.reidPassword) + '" placeholder="Leave empty for an unprotected key">' +
      '<div class="hint">With a password the key file is encrypted (AES-256). There is no way to recover a forgotten password.</div></div>';
    $('#anonSet').innerHTML = h;
    bindAnonSettings(); bindModeSwitch();
    $('#anonSet').querySelectorAll('[data-rf]').forEach(c => c.onchange = () => { if (c.checked) a.reidFields.add(c.dataset.rf); else a.reidFields.delete(c.dataset.rf); });
    $('#oRUid').onchange = (e) => { a.reidUids = e.target.checked; };
    $('#oRPw').oninput = (e) => { a.reidPassword = e.target.value; };
    renderAnonMain();
  }
  function setPreset(k) { S.anon.preset = k; S.anon.opts = Object.assign({}, A.PRESETS[k].opts); S.anonResults = null; renderAnon(); }
  function bindAnonSettings() {
    const a = S.anon, o = a.opts;
    $('#anonSet').querySelectorAll('[data-preset]').forEach(b => b.onclick = () => setPreset(b.dataset.preset));
    const custom = () => { a.preset = 'custom'; for (const k of Object.keys(A.PRESETS)) if (JSON.stringify(A.PRESETS[k].opts) === JSON.stringify(o)) a.preset = k; S.anonResults = null; renderAnon(); };
    $('#oDates').onchange = (e) => { o.dates = e.target.value; custom(); };
    const sm = $('#oShiftMode'); if (sm) sm.onchange = (e) => { a.shiftMode = e.target.value; renderAnon(); };
    const sn = $('#oShiftN'); if (sn) sn.onchange = (e) => { const v = Math.max(1, parseInt(e.target.value, 10) || 1); if (a.shiftMode === 'fixed') a.shiftDays = v; else a.shiftMax = Math.max(31, v); renderAnon(); };
    $('#oPc').onchange = (e) => { o.pc = e.target.checked; custom(); };
    $('#oDv').onchange = (e) => { o.dv = e.target.checked; custom(); };
    $('#oIn').onchange = (e) => { o.inst = e.target.checked; custom(); };
    $('#oDesc').onchange = (e) => { o.desc = e.target.checked; custom(); };
    $('#oUid').onchange = (e) => { o.uids = e.target.checked; custom(); };
    $('#oPriv').onchange = (e) => { o.priv = e.target.value; custom(); };
    $('#oPrefix').onchange = (e) => { a.idPrefix = (e.target.value || 'ANON').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase() || 'ANON'; renderAnon(); };
    $('#oStart').onchange = (e) => { a.start = Math.max(0, parseInt(e.target.value, 10) || 0); renderAnon(); };
    $('#oRename').onchange = (e) => { a.rename = e.target.checked; };
  }
  let previewCache = null;
  function renderAnonMain() {
    const sel = selectedDicom(), e = curEntry();
    const a = S.anon;
    let h = '';
    // patients
    const pats = new Map(); for (const f of sel) { const k = pkey(f); if (!pats.has(k)) pats.set(k, { f, n: 0 }); pats.get(k).n++; }
    const sess = makeSession();
    h += '<div class="card"><h3>Patients in the selection (' + pats.size + ')</h3>';
    if (!sel.length) h += '<div class="msgs"><div class="w">No files selected. Tick patients, studies or series on the left.</div></div>';
    else {
      h += '<div class="tblwrap" style="max-height:220px"><table class="tbl patients"><thead><tr><th>Original</th><th>Files</th><th>New ID and name</th>' + (a.opts.dates === 'shift' ? '<th>Date shift</th>' : '') + '</tr></thead><tbody>';
      for (const [k, { f, n }] of pats) {
        const p = sess.patientFor(f.sum.patId, f.sum.patName, f.sum.birth);
        h += '<tr><td>' + esc(pn(f.sum.patName) || '(no name)') + '<div class="meta">' + esc(f.sum.patId) + '</div></td><td>' + n + '</td><td><input type="text" data-pid="' + esc(k) + '" value="' + esc(p.newId) + '" aria-label="New ID"></td>' + (a.opts.dates === 'shift' ? '<td class="meta">' + (a.shiftMode === 'fixed' ? p.shiftDays + ' days' : 'random') + '</td>' : '') + '</tr>';
      }
      h += '</tbody></table></div>';
    }
    h += '</div>';
    // preview for current file
    if (e && e.kind === 'dicom' && S.curBytes) {
      let plan = null, warn = [];
      try {
        const p = D.parseFile(S.curBytes); D.applyOps(p, opsFor(e));
        plan = A.plan(p, sess); warn = A.warnings(p);
        previewCache = { p };
      } catch (err) { h += '<div class="card"><div class="msgs"><div class="e">' + esc(err.message) + '</div></div></div>'; }
      if (plan) {
        h += '<div class="card"><h3>What changes in ' + esc(e.path.split('/').pop()) + (e.checked ? '' : ' (not selected)') + '</h3>';
        for (const w of warn) h += '<div class="banner warn" style="border-radius:7px">' + esc(w) + '</div>';
        const all = [];
        const changedKeys = new Set(plan.changes.map(c => c.path + '#' + c.tag));
        if (a.showAll) { const p2 = previewCache.p; D.walk(p2.root, (n, cont, path) => { if (!changedKeys.has(path + '#' + n.tag)) all.push({ path, tag: n.tag, vr: n.vr, act: 'K', why: A.actionFor(n.tag, n.vr, a.opts, a.overrides).why, before: n.items ? n.items.length + ' item(s)' : D.describe(n, p2).display, after: '' }); }); }
        const rows = plan.changes.concat(all).sort((x, y) => (x.path + hex8(x.tag)).localeCompare(y.path + hex8(y.tag)));
        h += '<div class="btns"><span class="hint">' + plan.changes.length + ' element' + (plan.changes.length === 1 ? '' : 's') + ' will change. The image pixels are never altered.</span><span class="grow" style="flex:1"></span><label class="hint" style="display:flex;gap:5px;align-items:center"><input type="checkbox" id="oShowAll"' + (a.showAll ? ' checked' : '') + '> Show kept tags too</label>' + (a.overrides.size ? '<button class="btn sm" id="btnClearOv">Reset ' + a.overrides.size + ' override' + (a.overrides.size > 1 ? 's' : '') + '</button>' : '') + '</div>';
        h += '<div class="tblwrap"><table class="tbl"><thead><tr><th>Tag</th><th>Name</th><th>Original</th><th>Result</th><th>Your choice</th></tr></thead><tbody>';
        for (const c of rows) {
          const cls = c.act === 'X' || c.act === 'Z' ? 'x' : c.act === 'K' ? 'k' : 'c';
          const ov = a.overrides.get(c.tag >>> 0) || '';
          const locked = (c.tag >>> 0) === 0x00100010 || (c.tag >>> 0) === 0x00100020 || D.lockReason(c.tag);
          h += '<tr class="' + cls + '"><td class="m" style="white-space:nowrap">' + (c.path ? ' ' : '') + '(' + tagStr(c.tag) + ')</td><td>' + esc(nameOf(c.tag)) + '<div class="hint">' + esc(c.why) + '</div></td><td class="m">' + esc(String(c.before).slice(0, 120)) + '</td><td class="m res">' + esc(c.act === 'K' ? 'kept' : String(c.after).slice(0, 120)) + '</td><td>' +
            (locked ? '<span class="hint">fixed</span>' : '<select data-ov="' + (c.tag >>> 0) + '" aria-label="Override for ' + esc(nameOf(c.tag)) + '"><option value=""' + (!ov ? ' selected' : '') + '>Default</option><option value="K"' + (ov === 'K' ? ' selected' : '') + '>Keep</option><option value="X"' + (ov === 'X' ? ' selected' : '') + '>Remove</option><option value="Z"' + (ov === 'Z' ? ' selected' : '') + '>Empty</option></select>') + '</td></tr>';
        }
        h += '</tbody></table></div><div class="hint">Your choices apply to this tag in every selected file. Keeping a tag the standard removes may leave the data identifiable.</div></div>';
      }
    } else h += '<div class="card"><div class="hint">Select a DICOM file on the left to preview what will change.</div></div>';
    // results
    if (S.anonResults) h += anonResultsHTML(S.anonResults);
    h += '<div class="savebox"><span class="hint">' + sel.length + ' file' + (sel.length === 1 ? '' : 's') + ' selected' + (S.ops.length ? ' · your ' + S.ops.length + ' staged edit' + (S.ops.length > 1 ? 's are' : ' is') + ' applied first' : '') + '</span><span class="grow"></span><span id="status" role="status" aria-live="polite">' + esc(S.statusMsg || '') + '</span>' + formatSelectHTML('outTsAnon') + outputChoiceHTML(sel.length > 1 || S.entries.some(x => x.kind === 'dicomdir')) +
      '<button class="btn primary" id="btnAnon"' + (sel.length && !S.busy ? '' : ' disabled') + '>Anonymise ' + (sel.length === 1 ? 'file' : sel.length + ' files') + '</button>' + (formatNote() ? '<div style="flex-basis:100%;text-align:right">' + formatNote() + '</div>' : '') + '</div>';
    $('#anonMain').innerHTML = h; bindOutputChoice($('#anonMain')); bindFormatSelect($('#anonMain'), renderAnonMain);
    $('#anonMain').querySelectorAll('[data-pid]').forEach(inp => inp.onchange = () => { const v = inp.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''); if (v) S.anon.custom.set(inp.dataset.pid, v); else S.anon.custom.delete(inp.dataset.pid); renderAnonMain(); });
    $('#anonMain').querySelectorAll('[data-ov]').forEach(s => s.onchange = () => { const t = +s.dataset.ov; if (s.value) a.overrides.set(t, s.value); else a.overrides.delete(t); S.anonResults = null; renderAnonMain(); });
    const sa = $('#oShowAll'); if (sa) sa.onchange = () => { a.showAll = sa.checked; renderAnonMain(); };
    const co = $('#btnClearOv'); if (co) co.onclick = () => { a.overrides.clear(); renderAnonMain(); };
    $('#btnAnon').onclick = guard(runAnon, renderAnonMain);
    const mk = $('#btnKey'); if (mk) mk.onclick = downloadKey;
    const mj = $('#btnKeyJson'); if (mj) mj.onclick = downloadKeyJson;
  }
  function anonResultsHTML(R) {
    let h = '<div class="card"><h3>Result</h3><div class="report">';
    h += '<div class="rep"><div class="' + (R.failed ? 'bad' : 'good') + '">' + (R.ok + ' file' + (R.ok === 1 ? '' : 's') + ' anonymised and verified') + (R.failed ? ', ' + R.failed + ' failed' : '') + '</div><div>Pixel data identical to the original in every saved file. ' + R.patients + ' patient' + (R.patients === 1 ? '' : 's') + ' mapped to new IDs. ' + R.excluded + ' non-DICOM file' + (R.excluded === 1 ? '' : 's') + ' left out (they can contain the patient’s name).</div>' +
      (S.anon.keySaved ? '<div class="good" style="margin-top:6px">Key saved as ' + esc(S.anon.keySaved) + ', separately from the anonymised files.</div>' : '<div class="bad" style="margin-top:6px">The key has not been saved yet. Download it now, or these files can never be re-identified.</div>') + '<div class="btns" style="margin-top:6px"><button class="btn sm" id="btnKeyJson">' + (S.anon.keySaved ? 'Download the key again' : 'Download re-identification key') + ' (.json' + (S.anon.reidPassword ? ', password-protected' : '') + ')</button><button class="btn sm" id="btnKey">Download key as table (.csv)</button></div><div class="hint">Keep the .json key to reverse this later in Re-identify mode; the .csv is a readable list (' + esc(REID.FIELDS.filter(fd => S.anon.reidFields.has(fd.id)).map(fd => fd.label).join(', ') || 'new IDs only') + '). Both contain patient identity: store them securely and never share them with the anonymised data.' + (S.anon.reidPassword ? ' The .csv is never encrypted.' : '') + '</div></div></div>';
    for (const x of R.summary) h += '<div class="rep">' + x + '</div>';
    const conv = R.files.filter(f => f.conv);
    if (conv.length) { const c0 = conv[0].conv, allId = conv.every(f => f.conv.lossy || (f.conv.pixel && f.conv.pixel.identical)); h += '<div class="rep"><div class="good">' + conv.length + ' file' + (conv.length === 1 ? '' : 's') + ' converted to ' + esc(c0.to) + '</div><div>' + (c0.lossy ? 'Lossy conversion: pixel values changed (see each file).' : (allId ? 'Every pixel value checked after conversion: identical.' : '')) + '</div></div>'; }
    const flagged = R.files.filter(f => f.error || f.convError || (f.leaks && f.leaks.length) || (f.warnings && f.warnings.length) || (f.conv && f.conv.lossy));
    if (flagged.length) h += '<div class="hint">' + flagged.length + ' file' + (flagged.length === 1 ? ' needs' : 's need') + ' a look:</div>';
    for (const f of flagged.slice(0, 100)) {
      h += '<div class="rep"><div class="mono" style="color:var(--ink)">' + esc(f.inPath) + ' → ' + esc(f.outPath || '') + '</div>';
      if (f.error) h += '<div class="bad">' + esc(f.error) + '</div>';
      if (f.convError) h += '<div class="bad">' + esc(f.convError) + '</div>';
      if (f.conv && f.conv.lossy) h += convHTML(f.conv);
      for (const l of f.leaks || []) h += '<div class="wn">"' + esc(l.token) + '" from the original patient details still appears in ' + esc(l.where) + '. Check whether it identifies the patient; if so, set that tag to Remove and run again.</div>';
      for (const w of f.warnings || []) h += '<div class="wn">' + esc(w) + '</div>';
      h += '</div>';
    }
    return h + '</div></div>';
  }
  async function runAnon() {
    if (S.busy) return;
    const sel = selectedDicom(); if (!sel.length) return;
    if (S.anon.lastKey && !S.anon.keySaved) {
      const go = await dialog('<h2>Save the last key first?</h2><p>The re-identification key from your previous run has not been saved. Running again replaces it, and those files can then never be re-identified.</p>', [{ label: 'Cancel', value: 'cancel' }, { label: 'Discard it and continue', value: 'go' }, { label: 'Download key', value: 'save', primary: true }]);
      if (go === 'cancel' || go == null) return;
      if (go === 'save' && !(await downloadKeyJson())) return;
    }
    const hasDD = S.entries.some(x => x.kind === 'dicomdir');
    const many = sel.length > 1 || hasDD;
    if (!S.anon.rename && many) {
      const ok = await dialog('<h2>Keep original folder names?</h2><p>Folder and file names are copied as they are. On many systems they contain the patient’s name or ID, which would undo the anonymisation.</p>', [{ label: 'Cancel', value: false }, { label: 'Keep names', value: true, primary: true }]);
      if (!ok) return;
    }
    let folder = null;
    if (many && S.out.mode === 'folder' && canFolder()) { folder = await pickFolder('anonymised_' + new Date().toISOString().slice(0, 10)); if (folder === 'cancel') return; }
    if (!(await prepareConversion(sel))) return;
    S.busy = true; renderAnonMain();
    busyStart('Anonymising', 'files');
    const sess = makeSession(); S.lastSession = sess;
    const collector = REID.createCollector(REID.FIELDS.filter(fd => S.anon.reidFields.has(fd.id)).map(fd => fd.id));
    const order = treeOrder(); sel.sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id));
    const outs = [], files = [], byPath = new Map(), bySop = new Map();
    const root = commonRoot(S.entries.map(e => e.path)), rel = (p) => root && p.startsWith(root) ? p.slice(root.length) : p;
    const ddEntry = S.entries.find(x => x.kind === 'dicomdir');
    const ddRel = ddEntry ? rel(ddEntry.path) : '', ddDir = ddRel.includes('/') ? ddRel.slice(0, ddRel.lastIndexOf('/') + 1) : '';
    const naming = new Map(); // patient newId -> {studies: Map}
    let ok = 0, failed = 0, i = 0;
    for (const e of sel) {
      if (await busyStep(i++, sel.length, 0, 0.9, 'File ' + i + ' of ' + sel.length + ' · patient ' + Math.max(1, sess.patients.size) + (failed ? ' · ' + failed + ' failed' : ''))) break;
      const r = { inPath: e.path };
      try {
        const bytes = await getBytes(e);
        const p = D.parseFile(bytes);
        const origPx = D.getNode(p.root, 0x7FE00010), origPxBytes = origPx ? bytes.subarray(origPx.start, origPx.end) : null;
        D.applyOps(p, opsFor(e));
        r.warnings = A.warnings(p);
        collector.capture(p, sess.patientFor(D.getStr(p, p.root, 0x00100020), D.getStr(p, p.root, 0x00100010), D.getStr(p, p.root, 0x00100030)), sess);
        const res = A.apply(p, sess);
        const out = D.concat(D.serialize(p));
        const q = D.parseFile(out);
        const px = D.getNode(q.root, 0x7FE00010);
        if (origPxBytes) {
          const b2 = out.subarray(px.start, px.end);
          let same = b2.length === origPxBytes.length; if (same) for (let k = 0; k < b2.length; k++) if (b2[k] !== origPxBytes[k]) { same = false; break; }
          if (!same) throw new Error('Pixel data would change. This file was not saved.');
        }
        if (q.tsUID !== p.tsUID) throw new Error('Transfer syntax would change. This file was not saved.');
        let finalBytes = out, finalFile = q;
        if (S.out.ts !== 'keep') {
          try { const c = convertOne(q); if (c) { finalBytes = c.bytes; finalFile = c.file; r.conv = c.conv; } }
          catch (err) { r.convError = err.message; }
        }
        r.leaks = A.leakCheck(finalBytes, res.tokens);
        // output path
        let outPath;
        if (S.anon.rename) {
          const pid = res.patient.newId, safe = /^[A-Z0-9_]{1,8}$/.test(pid) ? pid : 'P' + String(naming.size + 1).padStart(5, '0');
          if (!naming.has(pid)) naming.set(pid, { safe, studies: new Map() });
          const P = naming.get(pid), stU = e.sum.studyUID || 'x', seU = e.sum.seriesUID || 'x';
          if (!P.studies.has(stU)) P.studies.set(stU, { idx: P.studies.size + 1, series: new Map() });
          const ST = P.studies.get(stU);
          if (!ST.series.has(seU)) ST.series.set(seU, { idx: ST.series.size + 1, n: 0 });
          const SE = ST.series.get(seU); SE.n++;
          outPath = (hasDD ? ddDir : '') + P.safe + '/ST' + String(ST.idx).padStart(2, '0') + '/SE' + String(SE.idx).padStart(3, '0') + '/IM' + String(SE.n).padStart(5, '0') + (hasDD ? '' : '.dcm');
        } else outPath = rel(e.path);
        r.outPath = outPath; outs.push({ path: outPath, data: finalBytes }); ok++;
        const ent = { outPath, file: finalFile }; byPath.set(e.path.toLowerCase(), ent); if (e.sum.sop) bySop.set(e.sum.sop, ent);
      } catch (err) { r.error = err.message; failed++; }
      files.push(r);
    }
    if (BP.stop) { busyEnd('Stopped after ' + (i - 1) + ' of ' + sel.length + ' files. Nothing was saved.', true); setStatus('Stopped. Nothing was saved and no key was made.'); S.busy = false; renderAnonMain(); return; }
    const summary = [];
    if (ddEntry && ok) {
      busyShow(0.91, 'Rebuilding the DICOMDIR index');
      try {
        const p = D.parseFile(await getBytes(ddEntry));
        const dir = ddEntry.path.includes('/') ? ddEntry.path.slice(0, ddEntry.path.lastIndexOf('/')) : '';
        const o = S.anon.opts;
        const tokensAll = new Set();
        for (const e of sel) {
          [pn(e.sum.patName), e.sum.patId, e.sum.birth, e.sum.accession].forEach(t => { if (t && t.replace(/[^A-Za-z0-9]/g, '').length >= 3) tokensAll.add(t); });
          pn(e.sum.patName).split(' ').forEach(t => { if (t.length >= 3) tokensAll.add(t); });
        }
        const tokList = Array.from(tokensAll).sort((x, y) => y.length - x.length);
        const anon = {
          fileSetId: 'ANON',
          scrub() { },
          scrubOne(file, item, n) {
            const g = n.tag >>> 16;
            if (g & 1) {
              if (o.priv === 'remove') { D.removeNode(n); return; }
              if (n.value) { const sb = A.scrubBytes(n.value, tokList); if (sb) D.setBytes(n, sb); }
              return;
            }
            const act = A.actionFor(n.tag, n.vr, o, S.anon.overrides).act;
            if (act === 'X' || act === 'Z' || act === 'D' || act === 'NAME' || act === 'PID') { if (n.items) D.clearSequence(n); else D.setBytes(n, new Uint8Array(0)); }
            else if (act === 'U' && n.value) D.setText(file, n, D.decodeText(n.value, 'UI', file.charset).split('\\').map(u => u ? sess.mapUID(u) : u).join('\\'));
            else if (act === 'SHIFT' && n.value && (n.vr === 'DA' || n.vr === 'DT')) D.setBytes(n, new Uint8Array(0));
          }
        };
        const res = DD.rewrite(p, { dirPrefix: dir, anon, resolve: (lp, sop) => { const ent = byPath.get(lp) || (sop ? bySop.get(sop) : null); if (!ent) return null; return { outPath: root + ent.outPath, file: ent.file }; } });
        const outPaths = new Set(outs.map(x => x.path.toLowerCase()));
        const chk = DD.check(res.bytes, (fid) => outPaths.has((ddDir + fid).toLowerCase()));
        const ddBytes = res.bytes, leaks = A.leakCheck(ddBytes, tokList);
        outs.push({ path: ddRel, data: ddBytes });
        summary.push('<div class="' + (chk.ok ? 'good' : 'bad') + '">DICOMDIR rebuilt' + (chk.ok ? ' and verified' : ' with problems') + '</div><div>' + chk.leaves + ' image record' + (chk.leaves === 1 ? '' : 's') + ' with the new names, IDs and UIDs. Records for files you did not select were removed.</div>' + chk.problems.concat(res.report.notes).map(x => '<div class="wn">' + esc(x) + '</div>').join('') + leaks.map(l => '<div class="wn">"' + esc(l.token) + '" still appears in the DICOMDIR (' + esc(l.where) + ').</div>').join(''));
      } catch (err) { summary.push('<div class="bad">The DICOMDIR could not be rebuilt (' + esc(err.message) + '), so it was left out. The anonymised files are complete without it.</div>'); }
    }
    progress(null);
    S.anon.lastKey = collector.build(sess, { uids: S.anon.reidUids, profile: { preset: S.anon.preset, options: S.anon.opts, idPrefix: S.anon.idPrefix } }); S.anon.keySaved = false;
    S.anonResults = { ok, failed, files, summary, patients: sess.patients.size, excluded: S.entries.filter(x => x.kind === 'other').length };
    if (outs.length) {
      if (!many && outs.length === 1) await deliverOne(outs[0].data, outs[0].path.split('/').pop().replace(/\.dcm$/i, '') + '.dcm', 'application/dicom');
      else if (await deliver(outs, 'anonymised_' + new Date().toISOString().slice(0, 10) + '.zip', folder) === 'stopped') { S.anon.lastKey = null; S.anonResults = null; busyEnd('Stopped while packing. Nothing was saved.', true); S.busy = false; renderAnonMain(); return; }
    }
    if (ok && S.anon.lastKey) {
      busyShow(1, 'Saving the re-identification key as a separate file');
      await sleep(400); // let the browser start the first download before the second
      await downloadKeyJson();
    }
    busyEnd(ok + ' file' + (ok === 1 ? '' : 's') + ' anonymised' + (folder ? ' into ' + folder.label : '') + (failed ? ', ' + failed + ' failed' : '') + ' · ' + sess.patients.size + ' patient' + (sess.patients.size === 1 ? '' : 's') + (S.anon.keySaved ? ' · key saved' : (S.anon.lastKey ? ' · key NOT saved yet' : '')));
    S.busy = false; renderAnonMain();
  }
  async function downloadKey() {
    const key = S.anon.lastKey; if (!key) return;
    await deliverOne(new TextEncoder().encode(REID.toCSV(key)), 'reidentification_key_' + new Date().toISOString().slice(0, 10) + '.csv', 'text/csv');
  }
  async function downloadKeyJson() {
    const key = S.anon.lastKey; if (!key) return;
    let obj = key;
    if (S.anon.reidPassword) { try { obj = await REID.encrypt(key, S.anon.reidPassword); } catch (e) { setStatus(e.message); return; } }
    const name = 'reidentification_key_' + new Date().toISOString().slice(0, 10) + '.json';
    const ok = await deliverOne(new TextEncoder().encode(JSON.stringify(obj, null, 1)), name, 'application/json');
    if (ok) { S.anon.keySaved = name + (S.anon.reidPassword ? ' (password-protected)' : ''); if (!S.busy) renderAnonMain(); }
    return ok;
  }

  /* ---------- re-identify mode ---------- */
  function renderReid() {
    const a = S.anon, k = a.loadedKey;
    let h = modeSwitchHTML() + '<div class="card"><h3>Key file</h3>';
    if (!k && !a.pendingKey) h += '<div class="hint">Load the .json re-identification key that was saved when the files were anonymised.</div><div class="btns"><button class="btn primary" id="btnLoadKey">Load key file\u2026</button></div>';
    else if (a.pendingKey) h += '<div class="hint">This key is password-protected.</div><label class="l" for="kPw">Password</label><input type="password" id="kPw" autocomplete="current-password"><div class="msgs" id="kMsg"></div><div class="btns"><button class="btn primary" id="btnUnlock">Unlock</button><button class="btn" id="btnKeyCancel">Cancel</button></div>';
    else {
      const fl = REID.FIELDS.filter(fd => k.fields.includes(fd.id)).map(fd => fd.label);
      h += '<div class="lockbox"><b>Key loaded</b><br>' + k.patients.length + ' patient' + (k.patients.length === 1 ? '' : 's') + ', ' + k.studies.length + ' stud' + (k.studies.length === 1 ? 'y' : 'ies') + '. Created ' + esc((k.created || '').slice(0, 16).replace('T', ' ')) + '.</div>' +
        '<div class="hint">Restores: ' + esc(fl.join(', ') || 'new IDs only') + (k.uidMap ? '; original UIDs' : '') + (k.patients.some(p => p.shiftDays) ? '; shifted dates are moved back' : '') + '.</div>' +
        (k.uidMap ? '' : '<div class="msgs"><div class="w">This key has no UIDs, so study, series and image UIDs stay anonymised.</div></div>') +
        '<div class="hint">Details that were removed but not kept in the key (for example operator names or removed private tags) cannot be restored.</div><div class="btns"><button class="btn sm" id="btnKeyCancel">Use a different key</button></div>';
    }
    h += '</div>';
    $('#anonSet').innerHTML = h; bindModeSwitch();
    const lk = $('#btnLoadKey'); if (lk) lk.onclick = () => $('#inKey').click();
    const kc = $('#btnKeyCancel'); if (kc) kc.onclick = () => { a.loadedKey = null; a.pendingKey = null; a.reidResults = null; renderAnon(); };
    const ul = $('#btnUnlock');
    if (ul) { const go = async () => { try { a.loadedKey = await REID.decrypt(a.pendingKey, $('#kPw').value); a.pendingKey = null; a.reidResults = null; renderAnon(); } catch (e) { $('#kMsg').innerHTML = '<div class="e">' + esc(e.message) + '</div>'; } }; ul.onclick = go; $('#kPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }); $('#kPw').focus(); }
    renderReidMain();
  }
  async function reidMatches() {
    const k = S.anon.loadedKey; if (!k) return null;
    const idx = REID.index(k), sel = selectedDicom(), rows = [];
    for (const e of sel) { const p = idx.patients.get((e.sum.patId || '').trim()); rows.push({ e, p }); }
    return rows;
  }
  async function renderReidMain() {
    const a = S.anon, sel = selectedDicom();
    let m = '';
    if (!a.loadedKey) m += '<div class="card"><div class="hint">Open the anonymised files on the left, then load their key.</div></div>';
    else {
      const rows = await reidMatches(), matched = rows.filter(r => r.p);
      const byPat = new Map(); for (const r of matched) { const k = r.p.newId; if (!byPat.has(k)) byPat.set(k, { p: r.p, n: 0 }); byPat.get(k).n++; }
      m += '<div class="card"><h3>Matched with the key</h3><div class="hint">' + matched.length + ' of ' + rows.length + ' selected file' + (rows.length === 1 ? '' : 's') + ' match a patient in the key.' + (rows.length - matched.length ? ' Unmatched files are left out.' : '') + '</div>';
      if (byPat.size) {
        m += '<div class="tblwrap" style="max-height:300px"><table class="tbl"><thead><tr><th>Anonymised ID</th><th>Files</th><th>Original name</th><th>Original ID</th></tr></thead><tbody>';
        for (const { p, n } of byPat.values()) m += '<tr><td class="m">' + esc(p.newId) + '</td><td>' + n + '</td><td>' + esc(pn(p.orig.name || '') || '(not in key)') + '</td><td class="m">' + esc(p.orig.pid || '(not in key)') + '</td></tr>';
        m += '</tbody></table></div>';
      }
      m += '</div>';
    }
    if (a.reidResults) {
      const R = a.reidResults;
      m += '<div class="card"><h3>Result</h3><div class="report"><div class="rep"><div class="' + (R.failed ? 'bad' : 'good') + '">' + R.ok + ' file' + (R.ok === 1 ? '' : 's') + ' re-identified' + (R.failed ? ', ' + R.failed + ' failed' : '') + '</div><div>Pixel data identical in every saved file.' + (R.uids ? ' ' + R.uids + ' UIDs restored.' : '') + (R.unshifted ? ' ' + R.unshifted + ' dates moved back to their real values.' : '') + '</div></div>' + R.summary.map(x => '<div class="rep">' + x + '</div>').join('') +
        R.files.filter(f => f.error || (f.missing && f.missing.length)).slice(0, 50).map(f => '<div class="rep"><div class="mono" style="color:var(--ink)">' + esc(f.path) + '</div>' + (f.error ? '<div class="bad">' + esc(f.error) + '</div>' : '<div class="wn">Not restored (not in the key): ' + esc(f.missing.join(', ')) + '</div>') + '</div>').join('') + '</div></div>';
    }
    const n = a.loadedKey ? (await reidMatches()).filter(r => r.p).length : 0;
    m += '<div class="savebox"><span class="hint">' + n + ' file' + (n === 1 ? '' : 's') + ' to re-identify</span><span class="grow"></span><span id="status" role="status" aria-live="polite">' + esc(S.statusMsg || '') + '</span>' + formatSelectHTML('outTsReid') + outputChoiceHTML(n > 1 || S.entries.some(x => x.kind === 'dicomdir')) + '<button class="btn primary" id="btnReid"' + (n && !S.busy ? '' : ' disabled') + '>Re-identify ' + (n === 1 ? 'file' : n + ' files') + '</button></div>';
    $('#anonMain').innerHTML = m; bindOutputChoice($('#anonMain')); bindFormatSelect($('#anonMain'), renderReidMain);
    $('#btnReid').onclick = guard(runReid, renderReidMain);
  }
  $('#inKey').addEventListener('change', async (ev) => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    try {
      const r = REID.parseKeyFile(await f.text());
      if (r.needsPassword) { S.anon.pendingKey = r.wrapper; S.anon.loadedKey = null; } else { S.anon.loadedKey = r.key; S.anon.pendingKey = null; }
      S.anon.reidResults = null; renderAnon();
    } catch (e) { await dialog('<h2>Could not read the key</h2><p>' + esc(e.message) + '</p>', [{ label: 'OK', value: 1, primary: true }]); }
  });
  async function runReid() {
    if (S.busy) return;
    const key = S.anon.loadedKey; if (!key) return;
    const rows = (await reidMatches()).filter(r => r.p); if (!rows.length) return;
    const many = rows.length > 1 || S.entries.some(x => x.kind === 'dicomdir');
    let folder = null;
    if (many && S.out.mode === 'folder' && canFolder()) { folder = await pickFolder('reidentified_' + new Date().toISOString().slice(0, 10)); if (folder === 'cancel') return; }
    if (!(await prepareConversion(rows.map(r => r.e)))) return;
    S.busy = true; renderReidMain();
    busyStart('Re-identifying', 'files');
    const idx = REID.index(key), outs = [], files = [], byPath = new Map(), bySop = new Map();
    const root = commonRoot(S.entries.map(e => e.path)), rel = (p) => root && p.startsWith(root) ? p.slice(root.length) : p;
    let ok = 0, failed = 0, uids = 0, unshifted = 0, i = 0;
    for (const { e } of rows) {
      if (await busyStep(i++, rows.length, 0, 0.9, 'File ' + i + ' of ' + rows.length)) break;
      const r = { path: rel(e.path) };
      try {
        const bytes = await getBytes(e), p = D.parseFile(bytes);
        const px = D.getNode(p.root, 0x7FE00010), pxb = px ? bytes.subarray(px.start, px.end) : null;
        const res = REID.restore(p, idx, key); r.missing = res.missing; uids += res.uids; unshifted += res.unshifted;
        let out = D.concat(D.serialize(p)); let q = D.parseFile(out);
        if (pxb) { const p2 = D.getNode(q.root, 0x7FE00010), b2 = out.subarray(p2.start, p2.end); let same = b2.length === pxb.length; for (let k = 0; same && k < b2.length; k++) if (b2[k] !== pxb[k]) same = false; if (!same) throw new Error('Pixel data would change. This file was not saved.'); }
        if (S.out.ts !== 'keep') { try { const c = convertOne(q); if (c) { out = c.bytes; q = c.file; } } catch (err) { r.missing = (r.missing || []).concat(['format conversion: ' + err.message]); } }
        outs.push({ path: rel(e.path), data: out }); ok++;
        const ent = { outPath: rel(e.path), file: q }; byPath.set(e.path.toLowerCase(), ent); if (e.sum.sop) bySop.set(e.sum.sop, ent);
      } catch (err) { r.error = err.message; failed++; }
      files.push(r);
    }
    if (BP.stop) { busyEnd('Stopped after ' + (i - 1) + ' of ' + rows.length + ' files. Nothing was saved.', true); setStatus('Stopped. Nothing was saved.'); S.busy = false; renderReidMain(); return; }
    const summary = [];
    const ddEntry = S.entries.find(x => x.kind === 'dicomdir');
    if (ddEntry && ok) {
      busyShow(0.91, 'Updating the DICOMDIR index');
      try {
        const p = D.parseFile(await getBytes(ddEntry)), dir = ddEntry.path.includes('/') ? ddEntry.path.slice(0, ddEntry.path.lastIndexOf('/')) : '';
        const res = DD.rewrite(p, { dirPrefix: dir, resolve: (lp, sop) => { const ent = byPath.get(lp) || (sop ? bySop.get(sop) : null); if (!ent) return null; return { outPath: root + ent.outPath, file: ent.file }; } });
        const ddRel = rel(ddEntry.path), ddDir = ddRel.includes('/') ? ddRel.slice(0, ddRel.lastIndexOf('/') + 1) : '';
        const outPaths = new Set(outs.map(x => x.path.toLowerCase())), chk = DD.check(res.bytes, (fid) => outPaths.has((ddDir + fid).toLowerCase()));
        const fsid = D.getNode(p.root, 0x00041130);
        outs.push({ path: ddRel, data: res.bytes });
        summary.push('<div class="' + (chk.ok ? 'good' : 'bad') + '">DICOMDIR updated' + (chk.ok ? ' and verified' : '') + '</div><div>Its records now carry the restored names, IDs and UIDs.</div>');
      } catch (err) { summary.push('<div class="bad">The DICOMDIR could not be updated (' + esc(err.message) + '), so it was left out.</div>'); }
    }
    progress(null);
    S.anon.reidResults = { ok, failed, uids, unshifted, files, summary };
    if (outs.length) { if (!many && outs.length === 1) await deliverOne(outs[0].data, outs[0].path.split('/').pop().replace(/\.dcm$/i, '') + '_reidentified.dcm', 'application/dicom'); else if (await deliver(outs, 'reidentified_' + new Date().toISOString().slice(0, 10) + '.zip', folder) === 'stopped') { S.anon.reidResults = null; busyEnd('Stopped while packing. Nothing was saved.', true); S.busy = false; renderReidMain(); return; } }
    busyEnd(ok + ' file' + (ok === 1 ? '' : 's') + ' re-identified' + (folder ? ' into ' + folder.label : '') + (failed ? ', ' + failed + ' failed' : ''));
    S.busy = false; renderReidMain();
  }

  /* ================= export tab ================= */
  function exportJobs() {
    // one job per series; a series of several multi-frame files becomes one job per file
    const sel = selectedDicom().filter(e => e.sum.pixels);
    const bySeries = new Map();
    for (const e of sel) { const k = skeyR(e); if (!bySeries.has(k)) bySeries.set(k, []); bySeries.get(k).push(e); }
    const jobs = [];
    for (const files of bySeries.values()) {
      const multi = files.filter(f => (f.sum.frames || 1) > 1);
      if (multi.length && files.length > 1) for (const f of files) jobs.push([f]);
      else jobs.push(files);
    }
    return jobs;
  }
  function jobName(files, used) {
    const s = files[0].sum;
    let base = ('S' + (s.seriesNum ?? '') + '_' + (s.modality || '') + '_' + (s.seriesDesc || 'series')).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'series';
    let n = base, k = 2; while (used.has(n)) n = base + '_' + (k++); used.add(n);
    return n;
  }
  function renderExport() {
    const x = S.exp;
    let h = '<div class="card"><h3>Format</h3><div class="presets">';
    for (const f of EXP.FORMATS) h += '<button class="preset" data-fmt="' + f.id + '" aria-pressed="' + (x.format === f.id) + '"><b>' + esc(f.name) + '</b><span>' + esc(f.note) + '</span></button>';
    h += '</div></div>';
    h += '<div class="card"><h3>What you get</h3><div class="hint">One volume per selected series: pixel values with Rescale Slope/Intercept applied, voxel size, and patient orientation. NM files holding several detectors or energy windows give one volume per detector or window. Dynamic studies become 4D, with exact frame timing in a .json file next to each volume.</div>' +
      '<label class="opt"><input type="checkbox" id="xIds"' + (x.withIds ? ' checked' : '') + '><span>Include patient name, ID, study date and UIDs</span><small>Off by default, so exported files carry no patient identity. NIfTI, NRRD and MetaImage never store patient details; this option only affects the .json and Interfile headers.</small></label></div>';
    $('#expSet').innerHTML = h;
    $('#expSet').querySelectorAll('[data-fmt]').forEach(b => b.onclick = () => { x.format = b.dataset.fmt; x.results = null; renderExport(); });
    $('#xIds').onchange = (e) => { x.withIds = e.target.checked; x.results = null; };
    const jobs = exportJobs();
    let m = '<div class="card"><h3>Series to export (' + jobs.length + ')</h3>';
    if (!jobs.length) m += '<div class="msgs"><div class="w">No image series selected. Tick series on the left.</div></div>';
    else {
      m += '<div class="tblwrap" style="max-height:340px"><table class="tbl"><thead><tr><th>Series</th><th>Files</th><th>Size</th><th>Frames</th></tr></thead><tbody>';
      for (const files of jobs) { const s = files[0].sum; m += '<tr><td>' + esc((s.modality ? s.modality + ' · ' : '') + (s.seriesDesc || 'Series ' + (s.seriesNum ?? ''))) + '<div class="meta">' + esc(pn(s.patName)) + '</div></td><td>' + files.length + '</td><td class="m">' + (s.cols || '?') + ' × ' + (s.rows || '?') + '</td><td>' + (files.length > 1 ? files.length + ' images' : (s.frames || 1)) + '</td></tr>'; }
      m += '</tbody></table></div>';
    }
    m += '</div>';
    if (x.results) {
      m += '<div class="card"><h3>Result</h3><div class="report">';
      for (const r of x.results) {
        m += '<div class="rep"><div class="mono" style="color:var(--ink)">' + esc(r.name) + (r.label ? ' (' + esc(r.label) + ')' : '') + '</div>';
        if (r.error) m += '<div class="bad">' + esc(r.error) + '</div>';
        else {
          m += '<div class="good">Exported</div><div>' + r.dims.slice(0, r.dims[3] > 1 ? 4 : 3).join(' × ') + ' voxels, ' + r.spacing.slice(0, 3).map(v => +v.toFixed(3)).join(' × ') + ' mm' + (r.dims[3] > 1 ? ', ' + r.dims[3] + ' time frames' : '') + ', ' + r.dtype + '.</div>';
          for (const n of r.notes) m += '<div class="hint">' + esc(n) + '</div>';
        }
        m += '</div>';
      }
      m += '</div></div>';
    }
    const fmtObj = EXP.FORMATS.find(f => f.id === x.format);
    m += '<div class="savebox"><span class="hint">' + jobs.length + ' series · ' + esc(fmtObj.name) + '</span><span class="grow"></span><span id="status" role="status" aria-live="polite">' + esc(S.statusMsg || '') + '</span>' + outputChoiceHTML(true) +
      '<button class="btn primary" id="btnExport"' + (jobs.length && !S.busy ? '' : ' disabled') + '>Export ' + (jobs.length === 1 ? 'series' : jobs.length + ' series') + '</button></div>';
    $('#expMain').innerHTML = m; bindOutputChoice($('#expMain'));
    $('#btnExport').onclick = guard(runExport, renderExport);
  }
  async function runExport() {
    if (S.busy) return;
    const jobs = exportJobs(); if (!jobs.length) return;
    const x = S.exp;
    let folder = null;
    if (S.out.mode === 'folder' && canFolder()) { folder = await pickFolder('dicom_export_' + x.format + '_' + new Date().toISOString().slice(0, 10)); if (folder === 'cancel') return; }
    if (jobs.some(files => files.some(f => TX.DECODER[f.sum.ts])) && !TX.codecsReady()) {
      setStatus('Loading image decoders (first time only)…');
      try { await TX.loadCodecs('vendor/'); } catch (err) { setStatus(err.message); }
    }
    S.busy = true; renderExport();
    busyStart('Exporting to ' + fmtName(x.format), 'series');
    const outs = [], results = [], used = new Set();
    const totalFiles = jobs.reduce((n, f) => n + f.length, 0) || 1;
    let i = 0, filesDone = 0;
    const fr = () => filesDone / totalFiles;
    for (const files of jobs) {
      i++;
      const name = jobName(files, used);
      if (await busyStep(filesDone, totalFiles, 0, 0.9, 'Series ' + i + ' of ' + jobs.length + ' · ' + name)) break;
      try {
        const order = treeOrder(); files.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        const parsed = [];
        for (const f of files) {
          parsed.push(D.parseFile(await getBytes(f))); filesDone += 0.6;
          if (await busyStep(filesDone, totalFiles, 0, 0.9, 'Series ' + i + ' of ' + jobs.length + ' · reading image ' + parsed.length + ' of ' + files.length)) break;
        }
        if (BP.stop) break;
        busyShow(0.9 * fr(), 'Series ' + i + ' of ' + jobs.length + ' · building the volume');
        await sleep(0);
        const vols = EXP.buildVolumes(parsed);
        busyShow(0.9 * fr(), 'Series ' + i + ' of ' + jobs.length + ' · writing ' + fmtName(x.format));
        await sleep(0);
        vols.forEach((vol, k) => {
          const base = name + (vols.length > 1 ? '_' + (vol.label || 'part' + (k + 1)).replace(/[^A-Za-z0-9]+/g, '') : '');
          if (!x.withIds) { delete vol.meta.StudyDate; delete vol.meta.SeriesInstanceUID; delete vol.meta.SeriesTime; delete vol.meta.AcquisitionTime; delete vol.meta.RadiopharmaceuticalStartTime; }
          const opts = x.withIds ? { patientName: pn(files[0].sum.patName), patientId: files[0].sum.patId } : {};
          if (x.withIds) { vol.meta.PatientName = pn(files[0].sum.patName); vol.meta.PatientID = files[0].sum.patId; }
          for (const f of EXP.exportVolume(vol, x.format, base, window.fflate, opts)) outs.push({ path: f.name, data: f.data });
          results.push({ name: base, label: vol.label, dims: [vol.nx, vol.ny, vol.nz, vol.nt], spacing: vol.spacing, dtype: vol.dtype.name, notes: vol.notes });
        });
      } catch (err) { results.push({ name, error: err.message }); }
      filesDone = jobs.slice(0, i).reduce((n, f) => n + f.length, 0);
    }
    if (BP.stop) { busyEnd('Stopped at series ' + i + ' of ' + jobs.length + '. Nothing was saved.', true); setStatus('Stopped. Nothing was saved.'); S.busy = false; renderExport(); return; }
    x.results = results;
    if (outs.length && await deliver(outs, 'dicom_export_' + x.format + '_' + new Date().toISOString().slice(0, 10) + '.zip', folder) === 'stopped') { x.results = null; busyEnd('Stopped while packing. Nothing was saved.', true); S.busy = false; renderExport(); return; }
    const okN = results.filter(r => !r.error).length;
    busyEnd(okN + ' volume' + (okN === 1 ? '' : 's') + ' exported' + (folder ? ' into ' + folder.label : '') + (results.length - okN ? ', ' + (results.length - okN) + ' failed' : ''));
    S.busy = false; renderExport();
  }

  /* ================= viewer ================= */
  const V = { dec: null, frame: 0, wc: 0, ww: 1, lut: 'Grey', zoom: 1, px: 0, py: 0, smooth: false, sum: false, playing: false, timer: null, data: null, ids: [], idx: 0, fit: true, img: null, range: [0, 1], fileWL: null };
  const lutsEl = $('#vLuts');
  lutsEl.innerHTML = Object.keys(PIX.LUTS).map(n => '<button class="lutbtn" data-lut="' + esc(n) + '" aria-pressed="false"><canvas width="128" height="8"></canvas>' + esc(n) + '</button>').join('');
  lutsEl.querySelectorAll('.lutbtn').forEach(b => {
    const c = b.querySelector('canvas'), ctx = c.getContext('2d'), lut = PIX.LUTS[b.dataset.lut], im = ctx.createImageData(128, 8);
    for (let x = 0; x < 128; x++) { const k = Math.round(x / 127 * 255) * 3; for (let y = 0; y < 8; y++) { const o = (y * 128 + x) * 4; im.data[o] = lut[k]; im.data[o + 1] = lut[k + 1]; im.data[o + 2] = lut[k + 2]; im.data[o + 3] = 255; } }
    ctx.putImageData(im, 0, 0);
    b.onclick = () => { V.lut = b.dataset.lut; syncLut(); draw(); };
  });
  function syncLut() { lutsEl.querySelectorAll('.lutbtn').forEach(b => b.setAttribute('aria-pressed', b.dataset.lut === V.lut)); }
  async function openViewer(id) {
    const order = treeOrder(), e = S.entries.find(x => x.id === id); if (!e) return;
    const series = order.filter(x => { const f = S.entries.find(y => y.id === x); return f && skeyR(f) === skeyR(e); });
    V.ids = series.length ? series : [id]; V.idx = Math.max(0, V.ids.indexOf(id));
    $('#viewerOv').hidden = false; document.addEventListener('keydown', vKeys);
    await loadViewerImage();
    $('#vClose').focus();
  }
  async function loadViewerImage() {
    stopPlay();
    const e = S.entries.find(x => x.id === V.ids[V.idx]);
    $('#vTitle').textContent = e.sum.seriesDesc || e.sum.modality || 'Image';
    $('#vMeta').textContent = pn(e.sum.patName) + ' · ' + e.path + (V.ids.length > 1 ? ' · image ' + (V.idx + 1) + ' of ' + V.ids.length + ' in series' : '');
    $('#vPrev').disabled = V.idx <= 0; $('#vNext').disabled = V.idx >= V.ids.length - 1;
    $('#vPrev').hidden = $('#vNext').hidden = V.ids.length < 2;
    $('#vMsg').hidden = true; V.dec = null;
    try {
      const p = D.parseFile(await getBytes(e));
      const ts = p.tsUID || '';
      if (TX.DECODER[ts] && !TX.codecsReady() && !(ts === TX.UID.RLE) && !(ts === TX.UID.JPEG_BASE && e.sum && true)) {
        $('#vMsg').hidden = false; $('#vMsg').textContent = 'Loading image decoders (first time only)\u2026';
        try { await TX.loadCodecs('vendor/'); } catch (x) { /* PIX.open reports it */ }
        $('#vMsg').hidden = true;
      }
      V.dec = await PIX.open(p);
    } catch (err) { $('#vMsg').hidden = false; $('#vMsg').textContent = err.message; $('#vInfo').textContent = ''; $('#vFoot').hidden = true; clearCanvas(); return; }
    const i = V.dec.info;
    V.frame = 0; V.sum = false; $('#vSum').checked = false; $('#vSum').disabled = !(V.dec.mono && i.frames > 1);
    $('#vFoot').hidden = i.frames < 2;
    $('#vFrame').max = i.frames - 1; $('#vFrame').value = 0;
    const fps = i.frameTimeMs ? Math.min(60, Math.max(1, Math.round(1000 / i.frameTimeMs))) : 10; $('#vFps').value = fps;
    $('#vInfo').innerHTML = esc(i.modality || '') + ' · ' + i.cols + ' × ' + i.rows + (i.frames > 1 ? ' · ' + i.frames + ' frames' : '') + '<br>' + esc(i.photo) + ', ' + i.bits + '-bit' + (i.signed ? ' signed' : '') + (i.spacing.length ? '<br>Pixel ' + i.spacing.map(x => +x.toFixed(3)).join(' × ') + ' mm' : '') + '<br>' + esc(TS_NAMES[i.ts] || i.ts);
    V.range = V.dec.mono ? [V.dec.min, V.dec.max] : [0, 255];
    V.fileWL = (i.wc != null && i.ww) ? [i.wc, i.ww] : null;
    $('#vFileWL').disabled = !V.fileWL;
    if (!V.lutSet) V.lut = 'Grey';
    syncLut();
    V.fit = true;
    await setFrame(0);
    if (V.fileWL && i.modality !== 'NM' && i.modality !== 'PT') { V.wc = V.fileWL[0]; V.ww = V.fileWL[1]; } else autoWL();
    syncWL(); draw();
  }
  function clearCanvas() { const c = $('#vCanvas'), ctx = c.getContext('2d'); ctx.clearRect(0, 0, c.width, c.height); }
  async function setFrame(k) {
    V.frame = k; $('#vFrame').value = k; $('#vFr').textContent = (V.sum ? 'sum of ' + V.dec.info.frames : (k + 1) + ' / ' + V.dec.info.frames);
    V.data = V.sum ? await V.dec.sum() : await V.dec.frame(k);
  }
  function autoWL() {
    if (!V.dec || !V.dec.mono) { V.wc = 127.5; V.ww = 255; return; }
    const d = V.data, n = d.length, s = Math.max(1, Math.floor(n / 50000)), vals = [];
    for (let p = 0; p < n; p += s) vals.push(d[p]);
    vals.sort((a, b) => a - b);
    const lo = vals[Math.floor(vals.length * 0.005)], hi = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.995))];
    const mn = vals[0], mx = vals[vals.length - 1];
    const isNM = ['NM', 'PT'].includes(V.dec.info.modality);
    const L = isNM ? Math.min(0, mn) : lo, H = (hi > L ? hi : mx);
    V.ww = Math.max(1e-6, H - L); V.wc = L + V.ww / 2;
  }
  function wlRange() { const mn = V.sum ? Math.min(V.range[0], 0) : V.range[0]; let mx = V.range[1]; if (V.sum && V.data) { mx = 0; for (const v of V.data) if (v > mx) mx = v; } return [mn, mx]; }
  function syncWL() {
    const [mn, mx] = wlRange(), span = Math.max(1, mx - mn), step = span > 50 ? 1 : span / 500;
    const ww = $('#vWW'), wc = $('#vWC');
    ww.min = step; ww.max = span * 2; ww.step = step; ww.value = V.ww;
    wc.min = mn - span / 2; wc.max = mx + span / 2; wc.step = step; wc.value = V.wc;
    $('#vWWn').value = +V.ww.toPrecision(5); $('#vWCn').value = +V.wc.toPrecision(5);
    const mono = !V.dec || V.dec.mono;
    [ww, wc, $('#vWWn'), $('#vWCn'), $('#vAuto'), $('#vFull')].forEach(x => x.disabled = !mono);
  }
  function draw() {
    const box = $('#vCanvasBox'), c = $('#vCanvas'), dpr = window.devicePixelRatio || 1;
    const W = box.clientWidth, H = box.clientHeight; if (!W || !H) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const ctx = c.getContext('2d'); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, c.height);
    if (!V.dec || !V.data) return;
    const i = V.dec.info;
    if (!V.img || V.img.width !== i.cols || V.img.height !== i.rows) { V.img = document.createElement('canvas'); V.img.width = i.cols; V.img.height = i.rows; }
    const ictx = V.img.getContext('2d'), im = ictx.createImageData(i.cols, i.rows);
    if (V.dec.mono) PIX.render(V.data, i.cols, i.rows, V.wc, V.ww, V.lut, im.data); else im.data.set(V.data);
    ictx.putImageData(im, 0, 0);
    const sx = i.spacing.length === 2 && i.spacing[0] && i.spacing[1] ? i.spacing[1] / i.spacing[0] : 1; // column spacing / row spacing
    if (V.fit) { V.zoom = Math.min(W * dpr / (i.cols * sx), H * dpr / i.rows) * 0.96; V.px = 0; V.py = 0; }
    const dw = i.cols * sx * V.zoom, dh = i.rows * V.zoom;
    V.geom = { x: (c.width - dw) / 2 + V.px, y: (c.height - dh) / 2 + V.py, w: dw, h: dh, dpr };
    ctx.imageSmoothingEnabled = V.smooth; ctx.drawImage(V.img, V.geom.x, V.geom.y, dw, dh);
  }
  function stopPlay() { V.playing = false; clearInterval(V.timer); V.timer = null; $('#vPlay').textContent = 'Play'; }
  $('#vPlay').onclick = () => {
    if (!V.dec) return;
    if (V.playing) { stopPlay(); return; }
    if (V.sum) { V.sum = false; $('#vSum').checked = false; }
    V.playing = true; $('#vPlay').textContent = 'Pause';
    const fps = Math.max(1, Math.min(60, +$('#vFps').value || 10));
    V.timer = setInterval(async () => { await setFrame((V.frame + 1) % V.dec.info.frames); draw(); }, 1000 / fps);
  };
  $('#vFps').onchange = () => { if (V.playing) { stopPlay(); $('#vPlay').click(); } };
  $('#vFrame').oninput = async (e) => { if (V.sum) { V.sum = false; $('#vSum').checked = false; } await setFrame(+e.target.value); draw(); };
  $('#vSum').onchange = async (e) => { stopPlay(); V.sum = e.target.checked; await setFrame(V.frame); autoWL(); syncWL(); draw(); };
  $('#vSmooth').onchange = (e) => { V.smooth = e.target.checked; draw(); };
  $('#vWW').oninput = (e) => { V.ww = +e.target.value; syncWL(); draw(); };
  $('#vWC').oninput = (e) => { V.wc = +e.target.value; syncWL(); draw(); };
  $('#vWWn').onchange = (e) => { V.ww = Math.max(1e-6, +e.target.value || 1); syncWL(); draw(); };
  $('#vWCn').onchange = (e) => { V.wc = +e.target.value || 0; syncWL(); draw(); };
  $('#vAuto').onclick = () => { autoWL(); syncWL(); draw(); };
  $('#vFull').onclick = () => { const [mn, mx] = wlRange(); V.ww = Math.max(1e-6, mx - mn); V.wc = mn + V.ww / 2; syncWL(); draw(); };
  $('#vFileWL').onclick = () => { if (V.fileWL) { V.wc = V.fileWL[0]; V.ww = V.fileWL[1]; syncWL(); draw(); } };
  $('#vFit').onclick = () => { V.fit = true; draw(); };
  $('#v11').onclick = () => { V.fit = false; V.zoom = window.devicePixelRatio || 1; V.px = V.py = 0; draw(); };
  $('#vPrev').onclick = async () => { if (V.idx > 0) { V.idx--; V.lutSet = true; await loadViewerImage(); } };
  $('#vNext').onclick = async () => { if (V.idx < V.ids.length - 1) { V.idx++; V.lutSet = true; await loadViewerImage(); } };
  function closeViewer() { stopPlay(); $('#viewerOv').hidden = true; document.removeEventListener('keydown', vKeys); V.lutSet = false; }
  $('#vClose').onclick = closeViewer;
  $('#viewerOv').addEventListener('mousedown', (e) => { if (e.target === $('#viewerOv')) closeViewer(); });
  function vKeys(e) {
    if (e.key === 'Escape') closeViewer();
    else if (e.key === 'PageDown') $('#vNext').click();
    else if (e.key === 'PageUp') $('#vPrev').click();
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && V.dec && V.dec.info.frames > 1 && e.target.tagName !== 'INPUT') { e.preventDefault(); const n = V.dec.info.frames; setFrame((V.frame + (e.key === 'ArrowRight' ? 1 : n - 1)) % n).then(draw); }
    else if (e.key === ' ' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON') { e.preventDefault(); $('#vPlay').click(); }
  }
  (function pointer() {
    const box = $('#vCanvasBox'); let drag = null;
    box.addEventListener('pointerdown', (e) => { if (!V.dec) return; box.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, ww: V.ww, wc: V.wc, px: V.px, py: V.py, pan: e.shiftKey || e.button === 1 }; });
    box.addEventListener('pointermove', (e) => {
      if (V.dec && V.geom && V.data) {
        const r = box.getBoundingClientRect(), dpr = V.geom.dpr, x = ((e.clientX - r.left) * dpr - V.geom.x) / V.geom.w * V.dec.info.cols, y = ((e.clientY - r.top) * dpr - V.geom.y) / V.geom.h * V.dec.info.rows;
        const xi = Math.floor(x), yi = Math.floor(y);
        if (xi >= 0 && yi >= 0 && xi < V.dec.info.cols && yi < V.dec.info.rows) {
          const k = yi * V.dec.info.cols + xi;
          $('#vProbe').textContent = 'x ' + xi + '  y ' + yi + '  ' + (V.dec.mono ? 'value ' + (+V.data[k].toPrecision(6)) : 'rgb ' + V.data[k * 4] + ',' + V.data[k * 4 + 1] + ',' + V.data[k * 4 + 2]) + '   W ' + (+V.ww.toPrecision(4)) + ' L ' + (+V.wc.toPrecision(4));
        } else $('#vProbe').textContent = 'W ' + (+V.ww.toPrecision(4)) + ' L ' + (+V.wc.toPrecision(4));
      }
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (drag.pan) { V.fit = false; V.px = drag.px + dx * (window.devicePixelRatio || 1); V.py = drag.py + dy * (window.devicePixelRatio || 1); }
      else if (V.dec.mono) { const [mn, mx] = wlRange(), span = Math.max(1e-6, mx - mn); V.ww = Math.max(span / 1000, drag.ww + dx * span / 300); V.wc = drag.wc - dy * span / 300; syncWL(); }
      draw();
    });
    const end = () => { drag = null; };
    box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
    box.addEventListener('wheel', (e) => { if (!V.dec) return; e.preventDefault(); V.fit = false; V.zoom *= e.deltaY < 0 ? 1.12 : 1 / 1.12; draw(); }, { passive: false });
    window.addEventListener('resize', () => { if (!$('#viewerOv').hidden) draw(); });
  })();

  /* ================= sample study: Tc-99m thyroid scan with full and empty syringe images ================= */
  function buildSample() {
    const le = D.EXPL_LE, enc = new TextEncoder();
    const txt = (s, uid) => { const b = enc.encode(s); if (b.length % 2) { const o = new Uint8Array(b.length + 1); o.set(b); o[b.length] = uid ? 0 : 0x20; return o; } return b; };
    const el = (tag, vr, val) => { const v = typeof val === 'string' ? txt(val, vr === 'UI') : val; return [D.writeHeader(tag, vr, v.length, le), v]; };
    const us = (...n) => { const b = new Uint8Array(2 * n.length); const dv = new DataView(b.buffer); n.forEach((x, k) => dv.setUint16(k * 2, x, true)); return b; };
    const ul = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
    const cat = (arr) => D.concat(arr.flat());
    const seq = (tag, items) => { const body = []; for (const it of items) { const c = cat(it); body.push(D.itemHeader(0xFFFEE000, c.length, true), c); } const b = D.concat(body); return [D.writeHeader(tag, 'SQ', b.length, le), b]; };
    const root = '1.2.826.0.1.3680043.8.498.' + (Date.now() % 1e9) + '.';
    // deterministic Poisson noise
    let seed = 20261127; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const poisson = (l) => { if (l <= 0) return 0; if (l < 30) { const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= rnd(); } while (p > L); return k - 1; } const u = Math.max(1e-12, rnd()), v = rnd(); return Math.max(0, Math.round(l + Math.sqrt(l) * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v))); };
    const N = 128;
    const blur = (a, sigma) => {
      const r = Math.ceil(sigma * 3), k = []; let s2 = 0; for (let i = -r; i <= r; i++) { const w = Math.exp(-i * i / (2 * sigma * sigma)); k.push(w); s2 += w; }
      const kn = k.map(w => w / s2), t = new Float64Array(a.length), o = new Float64Array(a.length);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let v = 0; for (let i = -r; i <= r; i++) { const xx = Math.min(N - 1, Math.max(0, x + i)); v += a[y * N + xx] * kn[i + r]; } t[y * N + x] = v; }
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let v = 0; for (let i = -r; i <= r; i++) { const yy = Math.min(N - 1, Math.max(0, y + i)); v += t[yy * N + x] * kn[i + r]; } o[y * N + x] = v; }
      return o;
    };
    const ell = (x, y, cx, cy, ax, ay, rot) => { const c = Math.cos(rot), s = Math.sin(rot), dx = x - cx, dy = y - cy, u = (dx * c + dy * s) / ax, v = (-dx * s + dy * c) / ay; return u * u + v * v; };
    const dome = (q, p) => q < 1 ? Math.pow(1 - q, p) : 0;
    const toPixels = (expected) => { const px = new Uint8Array(N * N * 2), dv = new DataView(px.buffer); let total = 0, max = 0; for (let k = 0; k < N * N; k++) { const c = poisson(expected[k]); dv.setUint16(k * 2, c, true); total += c; if (c > max) max = c; } return { px, total, max }; };

    // 1. thyroid, anterior view (patient's right lobe on image left)
    const lobe = (x, y, cx, cy, h, w, tilt, gain) => {
      // pear-shaped lobe: narrow upper pole, fuller lower pole, tilted so upper poles diverge
      const yy = (y - cy) / h; if (yy < -1 || yy > 1) return 0;
      const xc = cx + tilt * (-yy) * h;                       // axis leans outward towards the top
      const halfw = w * (0.55 + 0.45 * Math.sqrt(Math.max(0, (yy + 1) / 2))) * Math.sqrt(Math.max(0, 1 - yy * yy));
      const xx = (x - xc) / Math.max(0.6, halfw); if (xx < -1 || xx > 1) return 0;
      return gain * Math.pow(1 - xx * xx, 0.6) * Math.pow(Math.max(0, 1 - yy * yy), 0.45);
    };
    const tissue = new Float64Array(N * N), th = new Float64Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const neckHalf = 24 + Math.max(0, (y - 88) * 0.35), head = ell(x, y, 64, 14, 36, 34, 0) < 1;
      tissue[y * N + x] = (Math.abs(x - 64) < neckHalf || head) ? 1 : 0;
    }
    const tissueB = blur(tissue, 5);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let v = 0.03 * tissueB[y * N + x];
      v += lobe(x, y, 56, 70, 15, 6.6, 0.16, 1.0);              // right lobe
      v += lobe(x, y, 72.5, 71, 14, 6.2, -0.16, 0.86);          // left lobe
      v += 0.45 * dome(ell(x, y, 64.2, 75.5, 7.5, 3.6, 0), 0.8);   // isthmus across the lower thirds
      v += 0.26 * (dome(ell(x, y, 37, 27, 7, 10, -0.2), 0.8) + dome(ell(x, y, 91, 27, 7, 10, 0.2), 0.8));   // parotids
      v += 0.20 * (dome(ell(x, y, 47, 44, 5, 4.5, 0), 0.8) + dome(ell(x, y, 81, 44, 5, 4.5, 0), 0.8));     // submandibular glands
      th[y * N + x] = v;
    }
    const thE = blur(th, 1.5).map(v => v * 240);
    // 2. full syringe (~3 ml in a 5 ml syringe), 3. empty syringe (residual in hub, needle dead space and barrel)
    const syr = (full) => {
      const a = new Float64Array(N * N);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        let v = 0;
        const dy = Math.abs(y - 64);
        const liquid = x >= 54 && x <= 84 && dy <= 3.6, hub = x >= 85 && x <= 88 && dy <= 1.6, needle = x >= 89 && x <= 104 && dy <= 0.5, tip = x >= 52 && x <= 54 && dy <= 3.6;
        if (full) { if (liquid) v += 1; if (hub) v += 0.85; if (needle) v += 0.15; }
        else { if (liquid) v += 0.008; if (liquid && dy > 2.8) v += 0.02; if (hub) v += 0.25; if (needle) v += 0.07; if (tip) v += 0.06; }
        a[y * N + x] = v;
      }
      return blur(a, 1.2).map(v => v * 950 + 0.45);          // + room background, about 0.5 counts per pixel in 60 s
    };
    const imgs = [
      { name: 'THYROID_ANT', desc: 'THYROID ANT', num: 1, time: '102000', ms: 300000, exp: thE, coll: 'PINHOLE', ctype: 'PINH', zoom: '1\\1', spacing: '2.2\\2.2', itype: 'ORIGINAL\\PRIMARY\\STATIC\\EMISSION' },
      { name: 'FULL_SYRINGE', desc: 'FULL SYRINGE', num: 2, time: '095800', ms: 60000, exp: syr(true), coll: 'LEHR', ctype: 'PARA', zoom: '2\\2', spacing: '2.2\\2.2', itype: 'ORIGINAL\\PRIMARY\\STATIC\\EMISSION' },
      { name: 'EMPTY_SYRINGE', desc: 'EMPTY SYRINGE', num: 3, time: '100300', ms: 60000, exp: syr(false), coll: 'LEHR', ctype: 'PARA', zoom: '2\\2', spacing: '2.2\\2.2', itype: 'ORIGINAL\\PRIMARY\\STATIC\\EMISSION' }
    ];
    const cls = '1.2.840.10008.5.1.4.1.1.20', study = root + '10';
    return imgs.map((im, k) => {
      const { px, total } = toPixels(im.exp);
      const sop = root + (2001 + k), series = root + (20 + k);
      const meta = [...el(0x00020001, 'OB', Uint8Array.of(0, 1)), ...el(0x00020002, 'UI', cls), ...el(0x00020003, 'UI', sop), ...el(0x00020010, 'UI', '1.2.840.10008.1.2.1'), ...el(0x00020012, 'UI', root + '1'), ...el(0x00020013, 'SH', 'NMCALC_SAMPLE')];
      const mb = D.concat(meta), pre = new Uint8Array(132); pre.set([0x44, 0x49, 0x43, 0x4D], 128);
      const ds = [
        ...el(0x00080005, 'CS', 'ISO_IR 100'), ...el(0x00080008, 'CS', im.itype), ...el(0x00080016, 'UI', cls), ...el(0x00080018, 'UI', sop),
        ...el(0x00080020, 'DA', '20260105'), ...el(0x00080021, 'DA', '20260105'), ...el(0x00080022, 'DA', '20260105'), ...el(0x00080030, 'TM', '095500'), ...el(0x00080031, 'TM', im.time), ...el(0x00080032, 'TM', im.time),
        ...el(0x00080050, 'SH', 'ACC2026-0042'), ...el(0x00080060, 'CS', 'NM'), ...el(0x00080070, 'LO', 'NMCalc Sample Camera'), ...el(0x00080080, 'LO', 'Sample General Hospital'), ...el(0x00080090, 'PN', 'SMITH^ROBERT^^DR'),
        ...el(0x00081010, 'SH', 'NM-STATION-1'), ...el(0x00081030, 'LO', 'Thyroid scan Tc99m pertechnetate'), ...el(0x0008103E, 'LO', im.desc), ...el(0x00081090, 'LO', 'Sample dual-head'),
        ...el(0x00100010, 'PN', 'DOE^JANE'), ...el(0x00100020, 'LO', 'SAMPLE-0001'), ...el(0x00100030, 'DA', '19800312'), ...el(0x00100040, 'CS', 'F'), ...el(0x00101010, 'AS', '045Y'), ...el(0x00101030, 'DS', '62'),
        ...el(0x00180070, 'IS', String(total)), ...el(0x00181242, 'IS', String(im.ms)),
        ...el(0x0020000D, 'UI', study), ...el(0x0020000E, 'UI', series), ...el(0x00200010, 'SH', 'THY1'), ...el(0x00200011, 'IS', String(im.num)), ...el(0x00200013, 'IS', '1'), ...el(0x00200020, 'CS', 'L\\F'),
        ...el(0x00280002, 'US', us(1)), ...el(0x00280004, 'CS', 'MONOCHROME2'), ...el(0x00280008, 'IS', '1'), ...el(0x00280009, 'AT', Uint8Array.of(0x54, 0x00, 0x10, 0x00, 0x54, 0x00, 0x20, 0x00)),
        ...el(0x00280010, 'US', us(N)), ...el(0x00280011, 'US', us(N)), ...el(0x00280030, 'DS', im.spacing), ...el(0x00280031, 'DS', im.zoom), ...el(0x00280100, 'US', us(16)), ...el(0x00280101, 'US', us(16)), ...el(0x00280102, 'US', us(15)), ...el(0x00280103, 'US', us(0)),
        ...el(0x00540010, 'US', us(1)), ...el(0x00540011, 'US', us(1)),
        ...seq(0x00540012, [[...seq(0x00540013, [[...el(0x00540014, 'DS', '126'), ...el(0x00540015, 'DS', '154')]]), ...el(0x00540018, 'SH', 'Tc99m')]]),
        ...seq(0x00540016, [[...el(0x00180031, 'LO', 'Tc99m pertechnetate'), ...el(0x00181072, 'TM', '100000'), ...el(0x00181074, 'DS', '185000000'), ...el(0x00181075, 'DS', '21624'),
          ...seq(0x00540300, [[...el(0x00080100, 'SH', 'C-163A8'), ...el(0x00080102, 'SH', 'SRT'), ...el(0x00080104, 'LO', '^99m^Technetium')]])]]),
        ...el(0x00540020, 'US', us(1)), ...el(0x00540021, 'US', us(1)),
        ...seq(0x00540022, [[...el(0x00181149, 'IS', '563\\422'), ...el(0x00181180, 'SH', im.coll), ...el(0x00181181, 'CS', im.ctype)]]),
        ...el(0x00540400, 'SH', im.desc.replace(/ /g, '_').slice(0, 16)),
        ...el(0x7FE00010, 'OW', px)
      ];
      const gl = ul(mb.length);
      return { path: 'SAMPLE_THYROID_STUDY/' + im.name, bytes: D.concat([pre, ...el(0x00020000, 'UL', gl), mb, ...ds]) };
    });
  }

  /* ================= wiring ================= */
  $('#btnOpenFile').onclick = () => $('#inFiles').click();
  $('#btnOpenFolder').onclick = () => $('#inFolder').click();
  $('#btnOpenZip').onclick = () => $('#inZip').click();
  $('#btnSample').onclick = () => openInputs(buildSample().map(s => ({ bytes: s.bytes, path: s.path })), 'Sample study (fictional patient)');
  const fromInput = (el, label) => el.addEventListener('change', async () => { const fs = Array.from(el.files); el.value = ''; if (fs.length) await openInputs(fs.map(f => ({ file: f, path: f.webkitRelativePath || f.name })), label(fs)); });
  fromInput($('#inFiles'), (fs) => fs.length === 1 ? fs[0].name : fs.length + ' files');
  fromInput($('#inFolder'), (fs) => 'Folder ' + ((fs[0].webkitRelativePath || '').split('/')[0] || ''));
  fromInput($('#inZip'), (fs) => fs[0].name);
  document.addEventListener('dragover', (e) => { e.preventDefault(); const d = $('#drop'); if (d) d.classList.add('over'); });
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) { const d = $('#drop'); if (d) d.classList.remove('over'); } });
  document.addEventListener('drop', async (e) => {
    e.preventDefault(); const d = $('#drop'); if (d) d.classList.remove('over');
    if (S.busy) return;
    if (S.entries.length) { const go = await dialog('<h2>Replace the open files?</h2><p>The files you dropped will replace the ones open now. Staged changes that you have not saved will be lost.</p>', [{ label: 'Cancel', value: false }, { label: 'Open dropped files', value: true, primary: true }]); if (!go) return; }
    const list = await entriesFromDrop(e.dataTransfer);
    await openInputs(list, list.length === 1 ? list[0].path : 'Dropped ' + list.length + ' files');
  });
  $('#btnCloseAll').onclick = async () => {
    if (S.ops.length) { const go = await dialog('<h2>Close these files?</h2><p>You have ' + S.ops.length + ' staged change' + (S.ops.length > 1 ? 's' : '') + ' that you have not saved.</p>', [{ label: 'Cancel', value: false }, { label: 'Close without saving', value: true, primary: true }]); if (!go) return; }
    S.entries = []; S.ops = []; S.cur = null; S.curBytes = null; S.parsed = null; render();
  };
  window.addEventListener('beforeunload', (e) => { if (S.ops.length || S.busy || (S.anon.lastKey && !S.anon.keySaved)) { e.preventDefault(); e.returnValue = ''; } });
  /* first-run welcome */
  function showWelcome() { $('#welcomeOv').hidden = false; setTimeout(() => $('#wStart').focus(), 0); }
  function closeWelcome() { $('#welcomeOv').hidden = true; try { localStorage.setItem('dicomstudio-welcomed', '1'); } catch (e) { /* storage unavailable */ } }
  $('#btnHelp').onclick = showWelcome;
  $('#wStart').onclick = closeWelcome;
  $('#wSample').onclick = () => { closeWelcome(); openInputs(buildSample().map(x => ({ bytes: x.bytes, path: x.path })), 'Sample study (fictional patient)'); };
  $('#welcomeOv').addEventListener('mousedown', (e) => { if (e.target === $('#welcomeOv')) closeWelcome(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#welcomeOv').hidden) closeWelcome(); });
  let seen = null; try { seen = localStorage.getItem('dicomstudio-welcomed'); } catch (e) { seen = '1'; }
  if (!seen && !window.__noWelcome) showWelcome();
  function guard(fn, rerender) {
    return async function () {
      try { return await fn.apply(this, arguments); }
      catch (err) {
        console.error(err);
        const msg = (err && err.message) || String(err);
        if (BP.on) busyEnd('Stopped by an error: ' + msg, true);
        S.busy = false; try { rerender(); } catch (e) { /* ignore */ }
        await dialog('<h2>Something went wrong</h2><p>' + esc(msg) + '</p><p>Nothing more was saved. If it happens again, please send this message to the developer.</p>', [{ label: 'OK', value: 1, primary: true }]);
      }
    };
  }
  window.__studio = { S, openInputs, buildSample, runAnon, saveEdits, openViewer };
  render();
})();
