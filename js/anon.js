/* DICOMx Studio: de-identification following DICOM PS3.15 Annex E (Basic Application Level Confidentiality Profile + Options). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'), require('./anon-table.js'));
  else root.ANON = factory(root.DCM, root.ANON_TABLE);
})(this, function (D, TABLE) {
  'use strict';

  /* ---------- table lookup ---------- */
  const EXACT = new Map(), MASKS = [];
  for (const r of TABLE) {
    if (r.t.indexOf('x') >= 0) MASKS.push({ re: new RegExp('^' + r.t.replace(/x/g, '[0-9A-F]') + '$'), r });
    else EXACT.set(parseInt(r.t, 16) >>> 0, r);
  }
  function rowFor(tag) {
    const r = EXACT.get(tag >>> 0); if (r) return r;
    const h = D.hex8(tag);
    for (const m of MASKS) if (m.re.test(h)) return m.r;
    return null;
  }

  /* ---------- presets ---------- */
  const PRESETS = {
    clinical: {
      label: 'Clinical / teaching', short: 'Clinical',
      blurb: 'New patient name, ID and UIDs. Real dates and times kept, so studies still load and calculate normally on a workstation. Private tags kept, with patient identifiers scrubbed out of them.',
      opts: { dates: 'keep', pc: true, dv: true, inst: false, uids: false, desc: true, graphics: false, priv: 'keep' }
    },
    tcia: {
      label: 'TCIA research', short: 'TCIA',
      blurb: 'As used by The Cancer Imaging Archive: Basic Profile plus Retain Longitudinal with Modified Dates (dates shifted consistently per patient), Retain Patient Characteristics, Retain Device Identity and Clean Descriptors. Private tags removed.',
      opts: { dates: 'shift', pc: true, dv: true, inst: false, uids: false, desc: true, graphics: false, priv: 'remove' }
    },
    basic: {
      label: 'DICOM Basic (strictest)', short: 'Basic',
      blurb: 'The DICOM Basic Application Level Confidentiality Profile with no options. Dates, demographics, device and institution details, descriptions and private tags are removed.',
      opts: { dates: 'remove', pc: false, dv: false, inst: false, uids: false, desc: false, graphics: false, priv: 'remove' }
    }
  };
  const CODES = {
    basic: ['113100', 'Basic Application Confidentiality Profile'],
    desc: ['113105', 'Clean Descriptors Option'],
    fullDates: ['113106', 'Retain Longitudinal Temporal Information Full Dates Option'],
    modDates: ['113107', 'Retain Longitudinal Temporal Information Modified Dates Option'],
    pc: ['113108', 'Retain Patient Characteristics Option'],
    dv: ['113109', 'Retain Device Identity Option'],
    uids: ['113110', 'Retain UIDs Option'],
    inst: ['113112', 'Retain Institution Identity Option'],
    graphics: ['113103', 'Clean Graphics Option']
  };

  /* ---------- action resolution ---------- */
  // Returns one of K (keep), X (remove), Z (empty), D (dummy), U (new UID), SHIFT (shift date), CLEAN (scrub identifiers)
  function baseAction(row, o) {
    if (row.fd && o.dates === 'keep') return 'K';
    if (row.md && o.dates === 'shift') return 'SHIFT';
    if (row.ui && o.uids) return 'K';
    if (row.pc && o.pc) return row.pc === 'K' ? 'K' : 'CLEAN';
    if (row.dv && o.dv) return row.dv === 'K' ? 'K' : 'CLEAN';
    if (row.in && o.inst) return 'K';
    if (row.cd && o.desc) return 'CLEAN';
    if (row.cg && o.graphics) return 'CLEAN';
    if (row.cs && o.desc) return 'CLEAN';
    switch (row.b) {
      case 'X': return 'X';
      case 'Z': return 'Z';
      case 'D': return 'D';
      case 'U': return 'U';
      case 'X/Z': return 'Z';
      case 'X/D': return 'D';
      case 'X/Z/D': return 'Z';
      case 'Z/D': return 'D';
      case 'X/Z/U*': return 'U';
      default: return 'X';
    }
  }
  const SPECIAL = { 0x00100010: 'NAME', 0x00100020: 'PID' };
  function actionFor(tag, vr, o, overrides) {
    tag = tag >>> 0;
    if (overrides && overrides.has(tag)) return { act: overrides.get(tag), why: 'Your choice' };
    if (SPECIAL[tag]) return { act: SPECIAL[tag], why: 'Replaced with the new patient ' + (tag === 0x00100010 ? 'name' : 'ID') };
    const g = tag >>> 16;
    if (g & 1) {
      if (g <= 0x0007) return { act: 'X', why: 'Invalid private group' };
      return o.priv === 'keep' ? { act: 'PRIV', why: 'Private tag kept, identifiers scrubbed' } : { act: 'X', why: 'Private tags removed' };
    }
    const row = rowFor(tag);
    if (!row) {
      return { act: 'K', why: 'Not identifying (not in PS3.15 Table E.1-1)' };
    }
    let a = baseAction(row, o);
    if (a === 'SHIFT' && vr === 'TM') a = 'K';
    if (a === 'U' && vr !== 'UI') a = vr === 'SQ' ? 'K' : 'U';
    return { act: a, why: describeRule(row, a, o), name: row.n };
  }
  function describeRule(row, a, o) {
    const m = { K: 'Kept', X: 'Removed', Z: 'Emptied', D: 'Replaced with a dummy value', U: 'Replaced with a new UID', SHIFT: 'Date shifted', CLEAN: 'Kept, identifiers scrubbed' }[a] || a;
    let why = 'Basic Profile';
    if (a === 'K' || a === 'CLEAN' || a === 'SHIFT') {
      if (row.fd && o.dates === 'keep') why = 'Retain Full Dates';
      else if (row.md && o.dates === 'shift') why = 'Retain Modified Dates';
      else if (row.ui && o.uids) why = 'Retain UIDs';
      else if (row.pc && o.pc) why = 'Retain Patient Characteristics';
      else if (row.dv && o.dv) why = 'Retain Device Identity';
      else if (row.in && o.inst) why = 'Retain Institution Identity';
      else if (row.cd && o.desc) why = 'Clean Descriptors';
    }
    return m + ' (' + why + ')';
  }

  /* ---------- session: consistent mapping across a batch ---------- */
  function rnd(n) { const a = new Uint32Array(1); (globalThis.crypto || require('crypto').webcrypto).getRandomValues(a); return a[0] % n; }
  function newUID() {
    const b = new Uint8Array(16); (globalThis.crypto || require('crypto').webcrypto).getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;   // RFC 4122 v4 layout
    let n = 0n; for (const x of b) n = (n << 8n) | BigInt(x);
    return '2.25.' + n.toString();
  }
  function createSession(settings) {
    return {
      settings, uidMap: new Map(), patients: new Map(), counter: settings.startNumber || 1,
      mapUID(u) { u = u.replace(/[\0 ]+$/, ''); if (!u) return u; let v = this.uidMap.get(u); if (!v) { v = newUID(); this.uidMap.set(u, v); } return v; },
      patientFor(id, name, birth) {
        const key = (id || '') + '|' + (name || '');
        let p = this.patients.get(key);
        if (!p) {
          const s = this.settings, num = String(this.counter++).padStart(s.digits || 4, '0');
          let off = 0;
          if (s.opts.dates === 'shift') off = s.shiftMode === 'fixed' ? -Math.abs(parseInt(s.shiftDays, 10) || 0) : -(30 + rnd(Math.max(1, (parseInt(s.shiftMax, 10) || 365) - 29)));
          p = { origId: id, origName: name, origBirth: birth, newId: (s.idPrefix || 'ANON') + num, newName: (s.namePrefix || s.idPrefix || 'ANON') + num, shiftDays: off };
          this.patients.set(key, p);
        }
        return p;
      }
    };
  }

  /* ---------- identifier scrubbing ---------- */
  function phiTokens(file, sess) {
    const r = file.root, t = new Set();
    const add = (s) => { s = (s || '').trim(); if ((s.match(/[A-Za-z0-9]/g) || []).length >= 3) t.add(s); };
    const name = D.getStr(file, r, 0x00100010);
    add(name.replace(/\^+/g, ' ').trim());
    for (const part of name.split(/[\^= ]+/)) if (part.length >= 3) add(part);
    add(D.getStr(file, r, 0x00100020));
    for (const x of D.getStr(file, r, 0x00101000).split('\\')) add(x);
    add(D.getStr(file, r, 0x00080050));
    const bd = D.getStr(file, r, 0x00100030);
    if (/^\d{8}$/.test(bd)) { add(bd); add(bd.slice(0, 4) + '.' + bd.slice(4, 6) + '.' + bd.slice(6)); add(bd.slice(6) + '/' + bd.slice(4, 6) + '/' + bd.slice(0, 4)); add(bd.slice(6) + '-' + bd.slice(4, 6) + '-' + bd.slice(0, 4)); }
    if (!sess.settings.opts.inst) add(D.getStr(file, r, 0x00080080));
    for (const tg of [0x00080090, 0x00081050, 0x00081060, 0x00081070]) {
      const v = D.getStr(file, r, tg);
      for (const part of v.split(/[\^= \\]+/)) if (part.length >= 3) add(part);
    }
    add(D.getStr(file, r, 0x00101040));   // address
    add(D.getStr(file, r, 0x00102154));   // phone
    return Array.from(t).sort((a, b) => b.length - a.length);
  }
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function scrubText(s, tokens) {
    let out = s;
    for (const t of tokens) out = out.replace(new RegExp(escRe(t), 'gi'), '');
    return out.replace(/\s{2,}/g, ' ').replace(/^[\s\^,;:-]+|[\s\^,;:-]+$/g, '');
  }
  /* Same-length byte scrub, used for private and unknown-VR values so structure never changes. */
  function scrubBytes(bytes, tokens) {
    let changed = false; const out = bytes.slice();
    const up = (c) => (c >= 0x61 && c <= 0x7A) ? c - 32 : c;
    for (const t of tokens) {
      const tb = Array.from(new TextEncoder().encode(t.toUpperCase()));
      if (!tb.length || tb.length > out.length) continue;
      outer: for (let i = 0; i + tb.length <= out.length; i++) {
        for (let j = 0; j < tb.length; j++) if (up(out[i + j]) !== tb[j]) continue outer;
        for (let j = 0; j < tb.length; j++) out[i + j] = 0x20;
        changed = true; i += tb.length - 1;
      }
    }
    return changed ? out : null;
  }

  /* ---------- dummy values ---------- */
  function dummyFor(vr) {
    switch (vr) {
      case 'DA': return '19000101'; case 'TM': return '000000'; case 'DT': return '19000101000000';
      case 'AS': return '000Y'; case 'DS': case 'IS': return '0'; case 'UI': return null;
      case 'PN': return 'ANONYMOUS'; case 'CS': return 'ANONYMIZED';
      case 'US': case 'SS': case 'UL': case 'SL': case 'FL': case 'FD': return '0';
      default: return 'ANONYMIZED';
    }
  }
  function shiftDate(s, days) {
    return s.split('\\').map(v => {
      const m = v.trim().match(/^(\d{4})(\d{2})(\d{2})(.*)$/);
      if (!m) return v;
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      if (isNaN(d)) return v;
      d.setUTCDate(d.getUTCDate() + days);
      return String(d.getUTCFullYear()).padStart(4, '0') + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCDate()).padStart(2, '0') + m[4];
    }).join('\\');
  }

  /* ---------- planning (dry run) and applying ---------- */
  function effVR(n) {
    if (n.vr !== 'UN') return n.vr;
    const i = D.tagInfo(n.tag);
    return i && i.vr && i.vr !== 'UN' ? i.vr : 'UN';
  }
  function decodeEff(file, n, ev) { return D.decodeText(n.value || new Uint8Array(0), D.TEXT_VRS.has(ev) ? ev : 'UN', file.charset); }
  function putText(file, n, text, ev) {
    if (n.vr !== 'UN') { D.setText(file, n, text); return; }
    const r = D.prepareValue(ev, text, file, false, n.tag);
    D.setBytes(n, r.bytes && !r.errors.length ? r.bytes : D.pad(new TextEncoder().encode(text.replace(/[^\x20-\x7E]/g, '')), ev === 'UI' ? 'UI' : 'LO'));
  }
  const TEXTISH = D.TEXT_VRS;
  function plan(file, sess) {
    // Returns an array of planned changes for preview: {path, tag, vr, act, why, before, after}
    const o = sess.settings.opts, ov = sess.settings.overrides || new Map();
    const pat = sess.patientFor(D.getStr(file, file.root, 0x00100020), D.getStr(file, file.root, 0x00100010), D.getStr(file, file.root, 0x00100030));
    const tokens = phiTokens(file, sess);
    const out = [];
    const visit = (cont, path, inPriv) => {
      for (const n of cont.children) {
        if (n.deleted) continue;
        const ev = effVR(n);
        const { act, why } = inPriv ? { act: 'PRIV', why: 'Inside a kept private sequence' } : actionFor(n.tag, ev, o, ov);
        const before = n.items ? n.items.length + ' item(s)' : (n.encapsulated ? '(encapsulated)' : (n.vr === 'UN' && D.TEXT_VRS.has(ev) ? decodeEff(file, n, ev) : D.describe(n, file).display));
        let after = before;
        const p = (path ? path + '/' : '');
        switch (act) {
          case 'K':
            if (n.items) n.items.forEach((it, i) => visit(it, p + D.hex8(n.tag) + '/' + i, false));
            continue;
          case 'X': after = '(removed)'; break;
          case 'Z': after = n.items ? '(empty sequence)' : '(empty)'; break;
          case 'D': if (n.items) { after = '(empty sequence)'; } else { const v = dummyFor(ev); after = v == null ? '(new UID)' : v; } break;
          case 'U': after = '(new UID)'; break;
          case 'NAME': after = pat.newName; break;
          case 'PID': after = pat.newId; break;
          case 'SHIFT': {
            if (ev !== 'DA' && ev !== 'DT') { if (n.items) n.items.forEach((it, i) => visit(it, p + D.hex8(n.tag) + '/' + i, false)); continue; }
            after = shiftDate(decodeEff(file, n, ev), pat.shiftDays); break;
          }
          case 'CLEAN': {
            if (n.items) { n.items.forEach((it, i) => visit(it, p + D.hex8(n.tag) + '/' + i, false)); continue; }
            if (!n.value || !TEXTISH.has(ev)) continue;
            const s = decodeEff(file, n, ev), c = scrubText(s, tokens);
            if (c === s.trim()) continue;
            after = c || '(empty)'; break;
          }
          case 'PRIV': {
            if (n.items) { n.items.forEach((it, i) => visit(it, p + D.hex8(n.tag) + '/' + i, true)); continue; }
            if (!n.value) continue;
            const s = new TextDecoder('latin1').decode(n.value).replace(/[\0 ]+$/, '');
            const uidLike = !o.uids && s.split('\\').every(x => /^[0-9]+(\.[0-9]+){3,}$/.test(x.replace(/[\0 ]+$/, '').trim()));
            if (uidLike) { after = '(new UID)'; break; }
            const sb = scrubBytes(n.value, tokens);
            if (!sb) continue;
            after = '(identifiers scrubbed)'; break;
          }
          default: continue;
        }
        out.push({ path, tag: n.tag, vr: ev, act, why, before, after });
      }
    };
    visit(file.root, '', false);
    return { changes: out, patient: pat, tokens };
  }

  function apply(file, sess) {
    const o = sess.settings.opts, ov = sess.settings.overrides || new Map();
    const pat = sess.patientFor(D.getStr(file, file.root, 0x00100020), D.getStr(file, file.root, 0x00100010), D.getStr(file, file.root, 0x00100030));
    const tokens = phiTokens(file, sess);
    const origSOP = D.getStr(file, file.root, 0x00080018);
    const counts = { removed: 0, emptied: 0, replaced: 0, uids: 0, shifted: 0, scrubbed: 0, kept: 0 };
    const uidText = (n) => decodeEff(file, n, 'UI').split('\\').map(u => u ? sess.mapUID(u) : u).join('\\');
    const visit = (cont, inPriv) => {
      for (const n of cont.children.slice()) {
        if (n.deleted) continue;
        const ev = effVR(n);
        let { act } = inPriv ? { act: 'PRIV' } : actionFor(n.tag, ev, o, ov);
        if (ev === 'SQ' && !n.items && n.value) {   // sequence stored as opaque UN bytes: cannot look inside
          if (act === 'K' || act === 'CLEAN' || act === 'SHIFT' || act === 'U') { const sb = scrubBytes(n.value, tokens); if (sb) { D.setBytes(n, sb); counts.scrubbed++; } continue; }
          D.removeNode(n); counts.removed++; continue;
        }
        switch (act) {
          case 'K': counts.kept++; if (n.items) n.items.forEach(it => visit(it, false)); break;
          case 'X': D.removeNode(n); counts.removed++; break;
          case 'Z': if (n.items) D.clearSequence(n); else if (n.encapsulated) D.removeNode(n); else D.setBytes(n, new Uint8Array(0)); counts.emptied++; break;
          case 'D':
            if (n.items) { D.clearSequence(n); counts.emptied++; }
            else if (n.encapsulated) { D.removeNode(n); counts.removed++; }
            else if (ev === 'UI') { putText(file, n, uidText(n), ev); counts.uids++; }
            else if (D.TEXT_VRS.has(ev) || D.NUM_VRS[ev]) { if (n.vr === 'UN' && D.NUM_VRS[ev]) D.setBytes(n, new Uint8Array(D.NUM_VRS[ev] === 8 ? 8 : D.NUM_VRS[ev])); else putText(file, n, dummyFor(ev), ev); counts.replaced++; }
            else { D.setBytes(n, new Uint8Array(0)); counts.emptied++; }
            break;
          case 'U':
            if (n.items) { n.items.forEach(it => visit(it, false)); break; }
            if (n.value && ev === 'UI') { putText(file, n, uidText(n), ev); counts.uids++; }
            break;
          case 'NAME': putText(file, n, pat.newName, 'PN'); counts.replaced++; break;
          case 'PID': putText(file, n, pat.newId, 'LO'); counts.replaced++; break;
          case 'SHIFT':
            if (n.items) { n.items.forEach(it => visit(it, false)); break; }
            if (n.value && (ev === 'DA' || ev === 'DT')) { putText(file, n, shiftDate(decodeEff(file, n, ev), pat.shiftDays), ev); counts.shifted++; }
            break;
          case 'CLEAN':
            if (n.items) { n.items.forEach(it => visit(it, false)); break; }
            if (n.value && D.TEXT_VRS.has(ev)) {
              const s = decodeEff(file, n, ev), c = scrubText(s, tokens);
              if (c !== s.trim()) { putText(file, n, c, ev); counts.scrubbed++; }
            } else if (n.value && n.vr === 'UN') { const sb = scrubBytes(n.value, tokens); if (sb) { D.setBytes(n, sb); counts.scrubbed++; } }
            break;
          case 'PRIV':
            if (n.items) { n.items.forEach(it => visit(it, true)); break; }
            if (n.value) {
              const s = new TextDecoder('latin1').decode(n.value).replace(/[\0 ]+$/, '');
              const parts = s.split('\\').map(x => x.replace(/[\0 ]+$/, '').trim());
              if (!o.uids && parts.length && parts.every(x => /^[0-9]+(\.[0-9]+){3,}$/.test(x)) && (n.vr === 'UI' || n.vr === 'LO' || n.vr === 'SH' || n.vr === 'UN' || n.vr === 'CS' || n.vr === 'LT' || n.vr === 'ST')) {
                const nv = D.pad(new TextEncoder().encode(parts.map(x => sess.mapUID(x)).join('\\')), n.vr === 'UI' || n.vr === 'UN' ? 'UI' : 'LO');
                if (n.vr === 'SH' && nv.length > 16) { D.setBytes(n, new Uint8Array(0)); } else D.setBytes(n, nv);
                counts.uids++;
              } else {
                const sb = scrubBytes(n.value, tokens);
                if (sb) { D.setBytes(n, sb); counts.scrubbed++; }
              }
            }
            break;
        }
      }
    };
    visit(file.root, false);

    // file meta: keep in step with the data set
    if (file.hasPreamble) {
      const m = file.metaCont;
      const sop = D.getNode(m, 0x00020003);
      if (sop && !o.uids && origSOP) D.setText(file, sop, sess.mapUID(origSOP));
      for (const t of [0x00020016, 0x00020017, 0x00020018]) { const n = D.getNode(m, t); if (n) D.removeNode(n); }
    }

    // record what was done (PS3.15 E.1.1)
    const r = file.root;
    if (!D.getNode(r, 0x00100010)) D.upsertText(file, r, 0x00100010, 'PN', pat.newName);
    if (!D.getNode(r, 0x00100020)) D.upsertText(file, r, 0x00100020, 'LO', pat.newId);
    D.upsertText(file, r, 0x00120062, 'CS', 'YES');
    const used = ['basic'];
    if (o.desc) used.push('desc');
    if (o.dates === 'keep') used.push('fullDates'); else if (o.dates === 'shift') used.push('modDates');
    if (o.pc) used.push('pc'); if (o.dv) used.push('dv'); if (o.uids) used.push('uids'); if (o.inst) used.push('inst');
    const method = ['DICOMx Studio (NMCalc)', 'PS3.15 E Basic Profile'];
    if (o.priv === 'keep') method.push('Private attributes kept (scrubbed)');
    if (ov.size) method.push('User overrides: ' + ov.size);
    D.upsertText(file, r, 0x00120063, 'LO', method.join('\\'));
    D.upsertSequence(file, r, 0x00120064, used.map(k => [
      { tag: 0x00080100, vr: 'SH', text: CODES[k][0] }, { tag: 0x00080102, vr: 'SH', text: 'DCM' }, { tag: 0x00080104, vr: 'LO', text: CODES[k][1] }
    ]));
    D.upsertText(file, r, 0x00280303, 'CS', o.dates === 'keep' ? 'UNMODIFIED' : o.dates === 'shift' ? 'MODIFIED' : 'REMOVED');
    return { counts, patient: pat, tokens };
  }

  /* After anonymising: look for any original identifier still present anywhere in the output bytes. */
  function leakCheck(bytes, tokens) {
    // Returns [{token, where}] for original identifiers still present in the output.
    const found = [];
    let f = null; try { f = D.parseFile(bytes); } catch (e) { f = null; }
    const toks = tokens.filter(t => (t.match(/[A-Za-z0-9]/g) || []).length >= 3);
    const seen = new Set();
    if (f) {
      const scan = (cont) => D.walk(cont, (n) => {
        if (n.items || !n.value) return;
        const s = new TextDecoder('latin1').decode(n.value).toUpperCase();
        for (const t of toks) if (s.indexOf(t.toUpperCase()) >= 0) {
          const info = D.tagInfo(n.tag);
          found.push({ token: t, tag: n.tag, where: (info.kw ? D.humanName(info.kw) : 'Private element') + ' (' + D.tagStr(n.tag) + ')' });
          seen.add(t);
        }
      });
      scan(f.metaCont); scan(f.root);
    }
    const hay = new TextDecoder('latin1').decode(bytes).toUpperCase();
    for (const t of toks) if (!seen.has(t) && hay.indexOf(t.toUpperCase()) >= 0) found.push({ token: t, tag: null, where: 'raw bytes' });
    return found;
  }
  function warnings(file) {
    const w = [], r = file.root;
    if (D.getStr(file, r, 0x00280301).toUpperCase() === 'YES') w.push('Burned In Annotation is YES: text may be drawn into the image itself. The pixels are not changed by this tool, so check the image before sharing.');
    const mod = D.getStr(file, r, 0x00080060).toUpperCase();
    if (['SC', 'OT', 'DOC'].includes(mod) || D.getStr(file, r, 0x00080016) === '1.2.840.10008.5.1.4.1.1.7') w.push('Secondary capture / screenshot image: these often contain patient details drawn into the pixels. Check the image before sharing.');
    if (D.getNode(r, 0xFFFAFFFA)) w.push('Digital signatures will be invalid after anonymisation.');
    return w;
  }

  return { PRESETS, CODES, rowFor, actionFor, createSession, plan, apply, leakCheck, warnings, phiTokens, scrubText, scrubBytes, shiftDate, newUID };
});
