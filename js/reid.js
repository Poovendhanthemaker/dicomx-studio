/* DICOMx Studio: reversible anonymisation (pseudonymisation) — re-identification key and restore. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'), require('./anon.js'));
  else root.REID = factory(root.DCM, root.ANON);
})(this, function (D, A) {
  'use strict';

  /* Fields the user can choose to keep in the key */
  const FIELDS = [
    { id: 'name', tag: 0x00100010, vr: 'PN', level: 'patient', label: 'Patient name', def: true },
    { id: 'pid', tag: 0x00100020, vr: 'LO', level: 'patient', label: 'Patient ID (hospital number)', def: true },
    { id: 'birth', tag: 0x00100030, vr: 'DA', level: 'patient', label: 'Birth date', def: true },
    { id: 'sex', tag: 0x00100040, vr: 'CS', level: 'patient', label: 'Sex', def: false },
    { id: 'age', tag: 0x00101010, vr: 'AS', level: 'patient', label: 'Age', def: false },
    { id: 'otherids', tag: 0x00101000, vr: 'LO', level: 'patient', label: 'Other patient IDs', def: false },
    { id: 'sdate', tag: 0x00080020, vr: 'DA', level: 'study', label: 'Study date', def: true },
    { id: 'stime', tag: 0x00080030, vr: 'TM', level: 'study', label: 'Study time', def: false },
    { id: 'acc', tag: 0x00080050, vr: 'SH', level: 'study', label: 'Accession number', def: true },
    { id: 'sdesc', tag: 0x00081030, vr: 'LO', level: 'study', label: 'Study description', def: false },
    { id: 'ref', tag: 0x00080090, vr: 'PN', level: 'study', label: 'Referring physician', def: false },
    { id: 'inst', tag: 0x00080080, vr: 'LO', level: 'study', label: 'Institution name', def: false }
  ];

  /* Collector used while anonymising: call capture(parsedOriginal, patient, sess) before ANON.apply */
  function createCollector(fieldIds) {
    const set = new Set(fieldIds);
    const pats = new Map(), studies = new Map();
    return {
      fieldIds: fieldIds.slice(),
      capture(f, patient, sess) {
        const r = f.root, val = (fd) => D.getStr(f, r, fd.tag).trim();
        if (!pats.has(patient.newId)) {
          const orig = {}; for (const fd of FIELDS) if (fd.level === 'patient' && set.has(fd.id)) orig[fd.id] = val(fd);
          pats.set(patient.newId, { newId: patient.newId, newName: patient.newName, shiftDays: patient.shiftDays || 0, orig });
        }
        const suid = D.getStr(f, r, 0x0020000D).trim();
        const key = patient.newId + '|' + suid;
        if (!studies.has(key)) {
          const orig = {}; for (const fd of FIELDS) if (fd.level === 'study' && set.has(fd.id)) orig[fd.id] = val(fd);
          studies.set(key, { newId: patient.newId, origStudyUID: suid, orig });
        }
      },
      build(sess, opts) {
        opts = opts || {};
        for (const s of studies.values()) s.newStudyUID = s.origStudyUID ? sess.uidMap.get(s.origStudyUID) || null : null;
        const key = {
          format: 'dicomstudio-reid', version: 1, created: new Date().toISOString(),
          note: 'Re-identification key from DICOMx Studio (NMCalc). It contains patient identity. Store it securely and never share it with the anonymised data.',
          profile: opts.profile || null, fields: fieldIds.slice(),
          patients: Array.from(pats.values()),
          studies: Array.from(studies.values()).map(s => opts.uids ? s : Object.assign({}, s, { origStudyUID: undefined, newStudyUID: s.newStudyUID })),
          uidMap: null
        };
        if (opts.uids) { key.uidMap = {}; for (const [o, n] of sess.uidMap) key.uidMap[n] = o; }
        return key;
      }
    };
  }

  /* Human-readable CSV: one row per study */
  function toCSV(key) {
    const q = (s) => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    const pf = FIELDS.filter(f => f.level === 'patient' && key.fields.includes(f.id));
    const sf = FIELDS.filter(f => f.level === 'study' && key.fields.includes(f.id));
    const head = ['anonymised_patient_id'].concat(pf.map(f => 'original_' + f.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/_$/, '')), sf.map(f => 'original_' + f.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/_$/, '')), ['date_shift_days', 'anonymised_study_uid']);
    const pmap = new Map(key.patients.map(p => [p.newId, p]));
    const lines = [head.join(',')];
    const rows = key.studies.length ? key.studies : key.patients.map(p => ({ newId: p.newId, orig: {} }));
    for (const s of rows) {
      const p = pmap.get(s.newId) || { orig: {}, shiftDays: 0 };
      lines.push([q(s.newId)].concat(pf.map(f => q((p.orig[f.id] || '').replace(/\^+$/, '').replace(/\^/g, ' '))), sf.map(f => q(s.orig[f.id] || '')), [p.shiftDays || 0, q(s.newStudyUID || '')]).join(','));
    }
    return '﻿' + lines.join('\r\n');
  }

  /* ---------- password protection: AES-256-GCM, key from PBKDF2-SHA256 ---------- */
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return (typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64')); };
  const unb64 = (s) => { const bin = typeof atob === 'function' ? atob(s) : Buffer.from(s, 'base64').toString('binary'); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  const subtle = () => (globalThis.crypto && globalThis.crypto.subtle) || null;
  const ITER = 310000;
  async function deriveKey(password, salt, iter) {
    const s = subtle(); if (!s) throw new Error('Password protection needs a secure (https) page.');
    const base = await s.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return s.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encrypt(key, password) {
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16)), iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const k = await deriveKey(password, salt, ITER);
    const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(key))));
    return { format: 'dicomstudio-reid-encrypted', version: 1, note: 'Password-protected DICOMx Studio re-identification key.', kdf: 'PBKDF2-SHA256', iterations: ITER, cipher: 'AES-256-GCM', salt: b64(salt), iv: b64(iv), data: b64(ct) };
  }
  async function decrypt(wrapper, password) {
    const k = await deriveKey(password, unb64(wrapper.salt), wrapper.iterations || ITER);
    try { return JSON.parse(new TextDecoder().decode(await subtle().decrypt({ name: 'AES-GCM', iv: unb64(wrapper.iv) }, k, unb64(wrapper.data)))); }
    catch (e) { throw new Error('Wrong password, or the key file is damaged.'); }
  }
  /* Read a key file: returns {key} or {needsPassword:true, wrapper} */
  function parseKeyFile(text) {
    let j; try { j = JSON.parse(text.replace(/^﻿/, '')); } catch (e) { throw new Error('This is not a DICOMx Studio key file (it is not valid JSON). Use the .json key, not the .csv.'); }
    if (j.format === 'dicomstudio-reid-encrypted') return { needsPassword: true, wrapper: j };
    if (j.format === 'dicomstudio-reid') return { key: j };
    throw new Error('This JSON file is not a DICOMx Studio re-identification key.');
  }

  /* ---------- restore ---------- */
  function effVR(n) { if (n.vr !== 'UN') return n.vr; const v = D.tagInfo(n.tag).vr; return v && v !== 'UN' ? v : 'UN'; }
  function putAscii(n, text, vr) { D.setBytes(n, D.pad(Uint8Array.from(Array.from(text, ch => { const c = ch.charCodeAt(0); return c < 256 ? c : 0x3F; })), vr)); }
  function index(key) {
    return {
      patients: new Map(key.patients.map(p => [p.newId, p])),
      studies: new Map(key.studies.filter(s => s.newStudyUID).map(s => [s.newStudyUID, s])),
      studiesByPatient: (() => { const m = new Map(); for (const s of key.studies) { if (!m.has(s.newId)) m.set(s.newId, []); m.get(s.newId).push(s); } return m; })(),
      uid: key.uidMap ? new Map(Object.entries(key.uidMap)) : null
    };
  }
  /* Match a parsed (anonymised) file to the key without changing it */
  function match(f, idx) {
    const pid = D.getStr(f, f.root, 0x00100020).trim();
    const p = idx.patients.get(pid);
    if (!p) return null;
    const suid = D.getStr(f, f.root, 0x0020000D).trim();
    let s = idx.studies.get(suid) || null;
    if (!s) { const list = idx.studiesByPatient.get(pid) || []; if (list.length === 1) s = list[0]; }
    return { patient: p, study: s };
  }
  /* Apply to a parsed file. Returns {restored:[labels], uids, unshifted, missing:[labels]} */
  function restore(f, idx, key) {
    const m = match(f, idx);
    if (!m) throw new Error('No matching patient in the key for Patient ID "' + D.getStr(f, f.root, 0x00100020).trim() + '".');
    const out = { restored: [], uids: 0, unshifted: 0, missing: [] };
    const r = f.root;
    // 1. undo date shift on every date (except those restored exactly below)
    const shift = m.patient.shiftDays || 0;
    const exact = new Set();
    for (const fd of FIELDS) {
      const src = fd.level === 'patient' ? m.patient.orig : (m.study ? m.study.orig : null);
      if (src && fd.id in src) exact.add(fd.tag);
    }
    if (shift) {
      D.walk(r, (n, cont) => {
        if (n.items || !n.value) return;
        if (cont === r && exact.has(n.tag >>> 0)) return;
        const ev = effVR(n);
        if (ev === 'DA' || ev === 'DT') {
          const s = D.decodeText(n.value, ev, f.charset);
          const back = A.shiftDate(s, -shift);
          if (back !== s) { putAscii(n, back, ev); out.unshifted++; }
        }
      });
    }
    // 2. restore stored patient and study fields
    for (const fd of FIELDS) {
      const src = fd.level === 'patient' ? m.patient.orig : (m.study ? m.study.orig : null);
      if (!src || !(fd.id in src)) continue;
      const v = src[fd.id];
      let node = D.getNode(r, fd.tag);
      if (v === '' && !node) continue;
      if (!node) node = D.upsertText(f, r, fd.tag, fd.vr, '');
      // write the exact original text (no reformatting of old-style dates and the like)
      const bytes = D.CHARSET_VRS.has(node.vr) && f.charset.kind === 'utf8' ? new TextEncoder().encode(v) : Uint8Array.from(Array.from(v, ch => { const c = ch.charCodeAt(0); return c < 256 ? c : 0x3F; }));
      D.setBytes(node, D.pad(bytes, fd.vr));
      out.restored.push(fd.label);
    }
    if (!('name' in m.patient.orig)) out.missing.push('Patient name');
    if (!('pid' in m.patient.orig)) out.missing.push('Patient ID');
    // 3. original UIDs everywhere (including inside sequences and the file meta)
    if (idx.uid) {
      const fix = (cont) => D.walk(cont, (n) => {
        if (n.items || !n.value || effVR(n) !== 'UI') return;
        const s = D.decodeText(n.value, 'UI', f.charset).replace(/[\0 ]+$/, '');
        const parts = s.split('\\'), mapped = parts.map(u => idx.uid.get(u.trim()) || u);
        if (mapped.join('\\') !== s) { putAscii(n, mapped.join('\\'), 'UI'); out.uids++; }
      });
      fix(r); if (f.hasPreamble) fix(f.metaCont);
      // private elements holding UIDs as text
      D.walk(r, (n) => {
        if (n.items || !n.value || !((n.tag >>> 16) & 1)) return;
        const s = new TextDecoder('latin1').decode(n.value).replace(/[\0 ]+$/, '');
        const parts = s.split('\\'); if (!parts.every(x => idx.uid.has(x.trim()))) return;
        D.setBytes(n, D.pad(new TextEncoder().encode(parts.map(x => idx.uid.get(x.trim())).join('\\')), n.vr === 'UI' || n.vr === 'UN' ? 'UI' : 'LO'));
        out.uids++;
      });
    } else out.missing.push('Original UIDs (the key was saved without them)');
    // 4. remove de-identification markers
    for (const t of [0x00120062, 0x00120063, 0x00120064, 0x00280303]) { const n = D.getNode(r, t); if (n) D.removeNode(n); }
    out.patientName = m.patient.orig.name; out.newId = m.patient.newId;
    return out;
  }

  return { FIELDS, createCollector, toCSV, encrypt, decrypt, parseKeyFile, index, match, restore };
});
