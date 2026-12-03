/* DICOM metadata core: parse, stage edits, re-serialize with untouched bytes copied verbatim. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DCM = factory();
})(this, function () {
  'use strict';

  const EXPL_LE = { explicit: true, le: true };
  const IMPL_LE = { explicit: false, le: true };
  const EXPL_BE = { explicit: true, le: false };

  const LONG_VRS = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);
  const VR_SET = new Set(['AE', 'AS', 'AT', 'CS', 'DA', 'DS', 'DT', 'FD', 'FL', 'IS', 'LO', 'LT', 'OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'PN', 'SH', 'SL', 'SQ', 'SS', 'ST', 'SV', 'TM', 'UC', 'UI', 'UL', 'UN', 'UR', 'US', 'UT', 'UV']);
  const CHARSET_VRS = new Set(['SH', 'LO', 'ST', 'LT', 'UT', 'PN', 'UC']);
  const TEXT_VRS = new Set(['AE', 'AS', 'CS', 'DA', 'DS', 'DT', 'IS', 'LO', 'LT', 'PN', 'SH', 'ST', 'TM', 'UC', 'UI', 'UR', 'UT']);
  const NUM_VRS = { US: 2, SS: 2, UL: 4, SL: 4, FL: 4, FD: 8, AT: 4 };
  const HEX_VRS = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SV', 'UV', 'UN']);
  const MULTI_VRS = new Set(['AE', 'AS', 'CS', 'DA', 'DS', 'DT', 'IS', 'LO', 'PN', 'SH', 'TM', 'UI', 'UC']);
  const MAX_HEX = 2048;

  const T_ITEM = 0xFFFEE000, T_ITEM_END = 0xFFFEE00D, T_SEQ_END = 0xFFFEE0DD;
  const T_PIXEL = 0x7FE00010;

  class DicomError extends Error {}

  /* ---------------- dictionary ---------------- */
  let DICT = new Map(), REPS = [];
  function loadDict(d) {
    DICT = new Map();
    for (const row of d.main.split(';')) {
      const a = row.split(' ');
      DICT.set(parseInt(a[0], 16), { vr: a[1], kw: a[2], ret: a[3] === 'R' });
    }
    REPS = d.rep ? d.rep.split(';').map(row => {
      const a = row.split(' ');
      return { re: new RegExp('^' + a[0].replace(/X/g, '[0-9A-F]') + '$'), vr: a[1], kw: a[2], ret: a[3] === 'R' };
    }) : [];
  }
  function hex8(tag) { return (tag >>> 0).toString(16).toUpperCase().padStart(8, '0'); }
  function tagStr(tag) { const h = hex8(tag); return h.slice(0, 4) + ',' + h.slice(4); }
  function tagInfo(tag) {
    let e = DICT.get(tag >>> 0);
    if (e) return { vr: e.vr.split('/')[0], vrs: e.vr.split('/'), kw: e.kw, retired: !!e.ret };
    const h = hex8(tag);
    for (const r of REPS) if (r.re.test(h)) return { vr: r.vr.split('/')[0], vrs: r.vr.split('/'), kw: r.kw, retired: !!r.ret };
    const g = tag >>> 16, el = tag & 0xFFFF;
    if (el === 0) return { vr: 'UL', vrs: ['UL'], kw: 'GroupLength' };
    if (g & 1) {
      if (el >= 0x10 && el <= 0xFF) return { vr: 'LO', vrs: ['LO'], kw: 'PrivateCreator', priv: true };
      return { vr: 'UN', vrs: ['UN'], kw: null, priv: true };
    }
    return { vr: 'UN', vrs: ['UN'], kw: null };
  }
  function humanName(kw) {
    if (!kw) return '';
    return kw.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/\bI Ds\b/g, 'IDs').replace(/\bUI Ds\b/g, 'UIDs');
  }
  function lookupKeyword(s) {
    for (const [t, e] of DICT) if (e.kw === s) return t;
    return null;
  }
  function searchDict(q, limit) {
    q = q.toLowerCase(); const out = [];
    for (const [t, e] of DICT) {
      if ((t >>> 16) === 0x7FE0 || (t >>> 16) === 0xFFFE) continue;
      if (e.kw.toLowerCase().includes(q) || hex8(t).toLowerCase().includes(q.replace(/[(),\s]/g, ''))) {
        out.push(t); if (out.length >= limit) break;
      }
    }
    return out;
  }

  /* ---------------- locks ---------------- */
  const LOCKED = new Map();
  (function () {
    const px = 'Part of the image data / its layout. Changing it would alter the image or make it unreadable.';
    const fmt = 'Describes how pixel bytes are laid out. Changing it would change the image format.';
    LOCKED.set(0x7FE00010, px); LOCKED.set(0x7FE00008, px); LOCKED.set(0x7FE00009, px);
    LOCKED.set(0x7FE00001, px); LOCKED.set(0x7FE00002, px);
    for (const t of [0x00280002, 0x00280004, 0x00280006, 0x00280008, 0x00280010, 0x00280011, 0x00280100, 0x00280101, 0x00280102, 0x00280103]) LOCKED.set(t, fmt);
    LOCKED.set(0x00020010, 'Transfer Syntax defines the encoding of the whole file. Changing it would change the DICOM format.');
    LOCKED.set(0x00020000, 'File Meta group length is recalculated automatically.');
    LOCKED.set(0xFFFCFFFC, 'Trailing padding is preserved as is.');
  })();
  function lockReason(tag) { return LOCKED.get(tag >>> 0) || null; }

  /* ---------------- headers ---------------- */
  function writeHeader(tag, vr, len, mode) {
    const le = mode.le;
    let b, dv;
    if (mode.explicit) {
      const long = LONG_VRS.has(vr);
      b = new Uint8Array(long ? 12 : 8); dv = new DataView(b.buffer);
      dv.setUint16(0, tag >>> 16, le); dv.setUint16(2, tag & 0xFFFF, le);
      b[4] = vr.charCodeAt(0); b[5] = vr.charCodeAt(1);
      if (long) dv.setUint32(8, len, le);
      else { if (len > 0xFFFF) throw new DicomError('Value too long for ' + vr + ' (max 65534 bytes)'); dv.setUint16(6, len, le); }
    } else {
      b = new Uint8Array(8); dv = new DataView(b.buffer);
      dv.setUint16(0, tag >>> 16, le); dv.setUint16(2, tag & 0xFFFF, le); dv.setUint32(4, len, le);
    }
    return b;
  }
  function itemHeader(tag, len, le) {
    const b = new Uint8Array(8), dv = new DataView(b.buffer);
    dv.setUint16(0, tag >>> 16, le); dv.setUint16(2, tag & 0xFFFF, le); dv.setUint32(4, len, le);
    return b;
  }

  /* ---------------- parser ---------------- */
  // opts.headerOnly: stop at the pixel data (group 7FE0 and after) and accept that u8 may be only the
  // first part of a file of opts.fullSize bytes. Throws NeedMore when the part given was too short.
  class NeedMore extends Error { constructor() { super('need more bytes'); this.needMore = true; } }
  function parseFile(input, opts) {
    const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    const headerOnly = !!(opts && opts.headerOnly), partial = headerOnly && opts.fullSize > u8.length;
    if (partial) {
      let f;
      try { f = parseFile(u8, { headerOnly: true, fullSize: u8.length }); }
      catch (e) { if (e instanceof DicomError || e.needMore) throw new NeedMore(); throw e; }
      if (!f.pixelAt) throw new NeedMore(); // ended inside the part we have: can't be sure nothing follows
      return f;
    }
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const file = { u8, dv, hasPreamble: false, meta: [], root: null, tail: null, notes: [], readOnlyReason: null };
    let pos = 0;
    if (u8.length >= 132 && u8[128] === 0x44 && u8[129] === 0x49 && u8[130] === 0x43 && u8[131] === 0x4D) { file.hasPreamble = true; pos = 132; }
    if (u8.length < 16) throw new DicomError('File is too small to be a DICOM file.');

    const metaCont = { kind: 'meta', children: [], dirty: false, parentNode: null };
    file.metaCont = metaCont;
    const ctx = { u8, dv, file };
    if (file.hasPreamble) {
      while (pos + 8 <= u8.length && dv.getUint16(pos, true) === 0x0002) {
        const n = readElement(ctx, pos, u8.length, EXPL_LE, metaCont);
        metaCont.children.push(n); pos = n.end;
      }
    }
    file.dsStart = pos;
    file.meta = metaCont.children;
    const tsNode = metaCont.children.find(n => n.tag === 0x00020010);
    let ts = tsNode && tsNode.value ? bytesToAscii(tsNode.value).replace(/[\0 ]+$/, '') : null;
    file.tsUID = ts;
    let mode;
    if (ts === '1.2.840.10008.1.2') mode = IMPL_LE;
    else if (ts === '1.2.840.10008.1.2.2') mode = EXPL_BE;
    else if (ts === '1.2.840.10008.1.2.1.99') throw new DicomError('Deflated Transfer Syntax files are not supported (editing would require re-compressing the data set).');
    else if (ts) mode = EXPL_LE;
    else {
      mode = guessMode(u8, pos);
      file.notes.push('No Transfer Syntax UID found; encoding was detected from the data.');
    }
    file.mode = mode;

    const rootCont = { kind: 'root', children: [], dirty: false, parentNode: null };
    file.root = rootCont;
    // top-level loop with tolerance for trailing padding
    let p = pos;
    while (p < u8.length) {
      if (p + 8 > u8.length || allZero(u8, p)) { file.tail = [p, u8.length]; break; }
      if (headerOnly && (mode.le ? dv.getUint16(p, true) : dv.getUint16(p, false)) >= 0x7FE0) {
        file.pixelAt = p; file.headerOnly = true;
        try { const h = readHeader(ctx, p, mode, u8.length); file.pixelHeader = { tag: h.tag, len: h.len, hdr: h.hdr }; } catch (e) { /* header itself cut off: caller reads more */ }
        break;
      }
      const n = readElement(ctx, p, u8.length, mode, rootCont);
      rootCont.children.push(n); p = n.end;
    }
    // charset
    const cs = rootCont.children.find(n => n.tag === 0x00080005);
    file.charsetRaw = cs && cs.value ? bytesToAscii(cs.value).replace(/[\0 ]+$/, '') : '';
    file.charset = charsetInfo(file.charsetRaw);
    // safety flags
    const sop = metaCont.children.find(n => n.tag === 0x00020002);
    if (sop && sop.value && bytesToAscii(sop.value).replace(/[\0 ]+$/, '') === '1.2.840.10008.1.3.10')
      file.readOnlyReason = 'This is a DICOMDIR. It stores byte offsets to other files, so changing any length would corrupt it. Opened read-only.';
    if (headerOnly && !file.pixelAt) file.headerOnly = true;
    if (rootCont.children.some(n => n.tag === 0xFFFAFFFA))
      file.notes.push('This file contains a Digital Signatures Sequence. Any edit will invalidate the signature.');
    return file;
  }
  function allZero(u8, p) { for (let i = p; i < u8.length; i++) if (u8[i] !== 0) return false; return true; }
  function bytesToAscii(b) { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s; }
  function guessMode(u8, pos) {
    const upper = (c) => c >= 0x41 && c <= 0x5A;
    const gLE = u8[pos] | (u8[pos + 1] << 8), gBE = (u8[pos] << 8) | u8[pos + 1];
    const expl = upper(u8[pos + 4]) && upper(u8[pos + 5]) && VR_SET.has(String.fromCharCode(u8[pos + 4], u8[pos + 5]));
    if (!expl) return IMPL_LE;
    return gBE < gLE ? EXPL_BE : EXPL_LE;
  }

  function readHeader(ctx, pos, mode, limit) {
    const { u8, dv } = ctx, le = mode.le;
    if (pos + 8 > limit) throw new DicomError('Unexpected end of file at byte ' + pos + '. The file may be truncated.');
    const g = dv.getUint16(pos, le), e = dv.getUint16(pos + 2, le);
    const tag = ((g << 16) | e) >>> 0;
    if (g === 0xFFFE) return { tag, vr: null, len: dv.getUint32(pos + 4, le), hdr: 8, group: g };
    let vr, len, hdr;
    if (mode.explicit) {
      vr = String.fromCharCode(u8[pos + 4], u8[pos + 5]);
      if (!VR_SET.has(vr)) throw new DicomError('Invalid VR "' + vr.replace(/[^\x20-\x7E]/g, '?') + '" for tag ' + tagStr(tag) + ' at byte ' + pos + '.');
      if (LONG_VRS.has(vr)) {
        if (pos + 12 > limit) throw new DicomError('Unexpected end of file.');
        len = dv.getUint32(pos + 8, le); hdr = 12;
      } else { len = dv.getUint16(pos + 6, le); hdr = 8; }
    } else {
      len = dv.getUint32(pos + 4, le); hdr = 8;
      vr = tagInfo(tag).vr;
      if (vr.indexOf('/') >= 0) vr = vr.split('/')[0];
    }
    return { tag, vr, len, hdr, group: g };
  }

  function readSequence(ctx, node, h, vpos, limit, mode) {
    const { u8, dv } = ctx;
    let imode = mode;
    if (node.undef && h.vr === 'UN' && mode.explicit) { imode = IMPL_LE; node.itemMode = IMPL_LE; }
    if (!mode.explicit && h.vr !== 'SQ') node.vr = 'SQ';
    node.items = [];
    let p = vpos;
    const end = node.undef ? limit : vpos + h.len;
    if (end > limit) throw new DicomError('Sequence ' + tagStr(h.tag) + ' extends beyond the end of the file.');
    for (;;) {
      if (!node.undef && p >= end) break;
      if (p + 8 > limit) throw new DicomError('Unexpected end of file inside sequence ' + tagStr(h.tag) + '.');
      const ih = readHeader(ctx, p, imode, limit);
      if (ih.tag === T_SEQ_END) { p += 8; if (!node.undef) { /* stray delimiter in defined-length seq */ } break; }
      if (ih.tag !== T_ITEM) throw new DicomError('Expected item tag in sequence ' + tagStr(h.tag) + ' at byte ' + p + '.');
      const item = { kind: 'item', start: p, end: 0, undef: ih.len === 0xFFFFFFFF, children: [], dirty: false, parentNode: node, deleted: false };
      const cstart = p + 8;
      if (item.undef) {
        let q = cstart;
        for (;;) {
          if (q + 8 > limit) throw new DicomError('Unexpected end of file inside sequence item.');
          const nh = readHeader(ctx, q, imode, limit);
          if (nh.tag === T_ITEM_END) { q += 8; break; }
          const c = readElement(ctx, q, limit, imode, item);
          item.children.push(c); q = c.end;
        }
        item.end = q;
      } else {
        const iend = cstart + ih.len;
        if (iend > limit) throw new DicomError('Sequence item extends beyond the end of the file.');
        let q = cstart;
        while (q < iend) { const c = readElement(ctx, q, iend, imode, item); item.children.push(c); q = c.end; }
        if (q !== iend) throw new DicomError('Sequence item length mismatch.');
        item.end = iend;
      }
      node.items.push(item); p = item.end;
    }
    if (!node.undef && p !== end) throw new DicomError('Sequence ' + tagStr(h.tag) + ' length does not match its items.');
    node.end = p;
    return node;
  }

  function readElement(ctx, pos, limit, mode, parent) {
    const { u8, dv } = ctx;
    const h = readHeader(ctx, pos, mode, limit);
    if (h.group === 0xFFFE) throw new DicomError('Unexpected item/delimiter tag ' + tagStr(h.tag) + ' at byte ' + pos + '.');
    const node = { kind: 'el', tag: h.tag, vr: h.vr, start: pos, end: 0, hdr: h.hdr, undef: h.len === 0xFFFFFFFF, value: null, items: null, dirty: false, deleted: false, status: null, isNew: false, parent };
    const vpos = pos + h.hdr;
    const isPixel = h.tag === T_PIXEL;
    const soft = !isPixel && !mode.explicit && h.vr === 'UN' && !node.undef && h.len >= 8 && vpos + 4 <= limit &&
      dv.getUint16(vpos, mode.le) === 0xFFFE && (dv.getUint16(vpos + 2, mode.le) === 0xE000 || dv.getUint16(vpos + 2, mode.le) === 0xE0DD);
    const asSeq = !isPixel && (h.vr === 'SQ' || (node.undef && (h.vr === 'UN' || !mode.explicit)) || soft);
    if (asSeq && soft) {
      try { return readSequence(ctx, node, h, vpos, limit, mode); }
      catch (e) { node.items = null; node.vr = 'UN'; }
    } else if (asSeq) return readSequence(ctx, node, h, vpos, limit, mode);
    if (node.undef) {
      // encapsulated (fragmented) data: items until sequence delimiter
      let p = vpos;
      for (;;) {
        if (p + 8 > limit) throw new DicomError('Unexpected end of file inside encapsulated data.');
        const ih = readHeader(ctx, p, mode, limit);
        if (ih.tag === T_SEQ_END) { p += 8; break; }
        if (ih.tag !== T_ITEM) throw new DicomError('Bad fragment tag in encapsulated data at byte ' + p + '.');
        p += 8 + ih.len;
        if (p > limit) throw new DicomError('Encapsulated fragment extends beyond end of file.');
      }
      node.encapsulated = true; node.end = p;
      return node;
    }
    node.end = vpos + h.len;
    if (node.end > limit) throw new DicomError('Element ' + tagStr(h.tag) + ' extends beyond the end of the file. The file may be truncated.');
    node.value = u8.subarray(vpos, node.end);
    return node;
  }

  /* ---------------- charset ---------------- */
  const SB_LABELS = { 'ISO_IR 101': 'iso-8859-2', 'ISO_IR 109': 'iso-8859-3', 'ISO_IR 110': 'iso-8859-4', 'ISO_IR 144': 'iso-8859-5', 'ISO_IR 127': 'iso-8859-6', 'ISO_IR 126': 'iso-8859-7', 'ISO_IR 138': 'iso-8859-8', 'ISO_IR 148': 'iso-8859-9', 'ISO_IR 166': 'windows-874' };
  function charsetInfo(raw) {
    const parts = (raw || '').split('\\').map(s => s.trim());
    const first = parts[0];
    const info = { raw, name: first || 'ISO_IR 6', kind: 'ascii', label: null, rev: null };
    if (parts.length > 1 || /^ISO 2022/.test(first)) { info.kind = 'multi'; return info; }
    if (first === '' || first === 'ISO_IR 6') return info;
    if (first === 'ISO_IR 100') { info.kind = 'latin1'; return info; }
    if (first === 'ISO_IR 192') { info.kind = 'utf8'; return info; }
    if (SB_LABELS[first]) {
      try {
        const d = new TextDecoder(SB_LABELS[first]);
        const rev = new Map(); const table = [];
        for (let b = 0; b < 256; b++) { const ch = d.decode(Uint8Array.of(b)); table.push(ch); if (b >= 0x80 && !rev.has(ch)) rev.set(ch, b); }
        info.kind = 'single'; info.table = table; info.rev = rev; return info;
      } catch (e) { /* fall through */ }
    }
    info.kind = 'multi';
    return info;
  }
  function trimPad(b) { let e = b.length; while (e > 0 && (b[e - 1] === 0x20 || b[e - 1] === 0x00)) e--; return b.subarray(0, e); }
  function decodeText(bytes, vr, cs) {
    bytes = trimPad(bytes);
    if (!CHARSET_VRS.has(vr)) return bytesToAscii(bytes);
    switch (cs.kind) {
      case 'utf8': return new TextDecoder('utf-8').decode(bytes);
      case 'single': { let s = ''; for (const b of bytes) s += b < 0x80 ? String.fromCharCode(b) : cs.table[b]; return s; }
      default: return bytesToAscii(bytes);
    }
  }
  function encodeText(str, vr, cs) {
    if (CHARSET_VRS.has(vr) && cs.kind === 'utf8') return new TextEncoder().encode(str);
    const out = new Uint8Array(str.length); let n = 0;
    const chars = Array.from(str);
    const arr = [];
    for (const ch of chars) {
      const c = ch.codePointAt(0);
      if (c < 0x80) { arr.push(c); continue; }
      if (CHARSET_VRS.has(vr)) {
        if (cs.kind === 'latin1' && c >= 0xA0 && c <= 0xFF) { arr.push(c); continue; }
        if (cs.kind === 'single' && cs.rev.has(ch)) { arr.push(cs.rev.get(ch)); continue; }
      }
      const why = !CHARSET_VRS.has(vr) ? 'the ' + vr + ' VR only allows ASCII' : 'the file\'s Specific Character Set (' + (cs.raw || 'ISO_IR 6, default') + ') cannot represent it';
      throw new DicomError('Character "' + ch + '" cannot be stored: ' + why + '.');
    }
    return Uint8Array.from(arr);
  }
  function textRoundTrips(bytes, vr, cs) {
    const t = trimPad(bytes);
    for (const b of t) if (b === 0x1B) return false;
    try {
      const s = decodeText(t, vr, cs);
      const e = encodeText(s, vr, cs);
      if (e.length !== t.length) return false;
      for (let i = 0; i < e.length; i++) if (e[i] !== t[i]) return false;
      return true;
    } catch (e) { return false; }
  }

  /* ---------------- value formatting / description ---------------- */
  function hexOf(b, max) {
    const n = max ? Math.min(b.length, max) : b.length;
    let s = '';
    for (let i = 0; i < n; i++) s += (i ? ' ' : '') + b[i].toString(16).toUpperCase().padStart(2, '0');
    return s;
  }
  function readNumbers(value, vr, le) {
    const sz = NUM_VRS[vr];
    const dv = new DataView(value.buffer, value.byteOffset, value.byteLength);
    const out = [];
    for (let i = 0; i + sz <= value.length; i += sz) {
      switch (vr) {
        case 'US': out.push(dv.getUint16(i, le)); break;
        case 'SS': out.push(dv.getInt16(i, le)); break;
        case 'UL': out.push(dv.getUint32(i, le)); break;
        case 'SL': out.push(dv.getInt32(i, le)); break;
        case 'FL': out.push(String(Number(dv.getFloat32(i, le).toPrecision(9)))); break;
        case 'FD': out.push(String(dv.getFloat64(i, le))); break;
        case 'AT': { const g = dv.getUint16(i, le), e = dv.getUint16(i + 2, le); out.push(hex8(((g << 16) | e) >>> 0).replace(/^(....)(....)$/, '$1,$2')); break; }
      }
    }
    return out.map(String).join('\\');
  }

  /* Describe a leaf/sequence node for display and edit */
  function describe(node, file) {
    const r = { display: '', editKind: null, editText: '', note: null, length: 0 };
    if (node.items) { r.display = 'Sequence, ' + node.items.length + ' item' + (node.items.length === 1 ? '' : 's'); r.kind = 'seq'; return r; }
    if (node.encapsulated) { r.display = 'Encapsulated data (compressed fragments)'; r.kind = 'binary'; return r; }
    const v = node.value || new Uint8Array(0); r.length = v.length;
    const vr = node.vr;
    const mode = node.tag >>> 16 === 2 ? EXPL_LE : file.mode;
    if (TEXT_VRS.has(vr)) {
      const ok = textRoundTrips(v, vr, file.charset);
      const s = decodeText(v, vr, file.charset);
      r.display = s.replace(/[\x00-\x08\x0B\x0E-\x1F]/g, '\uFFFD');
      if (ok) { r.editKind = 'text'; r.editText = s; }
      else if (v.length <= MAX_HEX) { r.editKind = 'hex'; r.editText = hexOf(v); r.note = 'Contains characters this editor cannot safely round-trip (multi-byte or ISO 2022 character set). Edit as raw bytes.'; }
      r.kind = 'text';
    } else if (NUM_VRS[vr]) {
      if (v.length % NUM_VRS[vr] === 0) { r.display = r.editText = readNumbers(v, vr, mode.le); r.editKind = 'numeric'; }
      else { r.display = hexOf(v, 32); if (v.length <= MAX_HEX) { r.editKind = 'hex'; r.editText = hexOf(v); r.note = 'Length is not a multiple of the VR size. Edit as raw bytes.'; } }
      r.kind = 'num';
    } else {
      r.kind = 'binary';
      const pv = v.subarray(0, 32);
      let printable = pv.length > 0; for (const b of trimPad(pv)) if (b < 0x20 || b > 0x7E) { printable = false; break; }
      r.display = (printable && pv.length ? '"' + bytesToAscii(trimPad(pv)) + '" ' : '') + hexOf(v, 24) + (v.length > 24 ? ' …' : '') + ' (' + v.length + ' bytes)';
      if (v.length <= MAX_HEX) { r.editKind = 'hex'; r.editText = hexOf(v); }
      else r.note = 'Binary value larger than ' + MAX_HEX + ' bytes is shown read-only.';
    }
    return r;
  }

  /* ---------------- validation / encoding ---------------- */
  function pad(bytes, vr) {
    if (bytes.length % 2 === 0) return bytes;
    const o = new Uint8Array(bytes.length + 1); o.set(bytes);
    o[bytes.length] = (vr === 'UI' || HEX_VRS.has(vr)) ? 0x00 : 0x20;
    return o;
  }
  function validateOne(vr, s, errors, warnings) {
    const L = s.length;
    const need = (re, msg) => { if (!re.test(s)) errors.push(msg); };
    switch (vr) {
      case 'DA': if (s !== '') { need(/^\d{8}$/, '"' + s + '" is not a date. Use YYYYMMDD, e.g. 20260131.'); if (/^\d{8}$/.test(s)) { const m = +s.slice(4, 6), d = +s.slice(6, 8); if (m < 1 || m > 12 || d < 1 || d > 31) errors.push('"' + s + '" is not a valid calendar date.'); } } break;
      case 'TM': if (s !== '') need(/^([01]\d|2[0-3])(([0-5]\d)(([0-5]\d|60)(\.\d{1,6})?)?)?$/, '"' + s + '" is not a valid time. Use HHMMSS or HHMMSS.FFFFFF.'); break;
      case 'DT': if (s !== '') need(/^\d{4}(\d{2}(\d{2}(\d{2}(\d{2}(\d{2}(\.\d{1,6})?)?)?)?)?)?([+-]\d{4})?$/, '"' + s + '" is not a valid date-time (YYYYMMDDHHMMSS.FFFFFF&ZZXX).'); break;
      case 'AS': if (s !== '') need(/^\d{3}[DWMY]$/, '"' + s + '" is not a valid age. Use nnnD, nnnW, nnnM or nnnY, e.g. 045Y.'); break;
      case 'IS': if (s !== '') { need(/^[+-]?\d+$/, '"' + s + '" is not an integer.'); if (L > 12) warnings.push('IS values are limited to 12 characters.'); } break;
      case 'DS': if (s !== '') { need(/^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/, '"' + s + '" is not a decimal number.'); if (L > 16) warnings.push('DS values are limited to 16 characters.'); } break;
      case 'UI': if (s !== '') { need(/^[0-9.]+$/, 'UIDs may only contain digits and dots.'); if (L > 64) warnings.push('UIDs are limited to 64 characters.'); if (/(^|\.)0\d/.test(s)) warnings.push('UID components should not have leading zeros.'); if (/\.\.|^\.|\.$/.test(s)) errors.push('UID has an empty component.'); } break;
      case 'CS': if (L > 16) warnings.push('CS values are limited to 16 characters.'); if (!/^[A-Z0-9 _]*$/.test(s)) warnings.push('CS values should use uppercase letters, digits, space and underscore only.'); break;
      case 'AE': if (L > 16) warnings.push('AE values are limited to 16 characters.'); break;
      case 'SH': if (L > 16) warnings.push('SH values are limited to 16 characters.'); break;
      case 'LO': if (L > 64) warnings.push('LO values are limited to 64 characters.'); break;
      case 'PN': { const groups = s.split('='); if (groups.length > 3) warnings.push('PN allows at most 3 component groups (separated by "=").'); if (groups.some(g => g.length > 64)) warnings.push('Each PN component group is limited to 64 characters.'); break; }
    }
  }
  function prepareValue(vr, text, file, hex, tag) {
    const errors = [], warnings = []; let bytes = null;
    const mode = (tag != null && (tag >>> 16) === 2) ? EXPL_LE : file.mode;
    try {
      if (hex || HEX_VRS.has(vr)) {
        const clean = text.replace(/[\s,]|0x/gi, '');
        if (clean.length % 2) errors.push('Hex needs an even number of digits (two per byte).');
        else if (!/^[0-9a-fA-F]*$/.test(clean)) errors.push('Hex may only contain 0-9 and A-F.');
        else {
          bytes = new Uint8Array(clean.length / 2);
          for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.substr(i * 2, 2), 16);
          if (bytes.length > MAX_HEX) errors.push('Raw value is limited to ' + MAX_HEX + ' bytes.');
          if (bytes.length % 2 && ['OW', 'OL', 'OF', 'OD', 'OV', 'SV', 'UV'].includes(vr)) errors.push(vr + ' values need an even number of bytes.');
          else bytes = pad(bytes, vr);
        }
      } else if (TEXT_VRS.has(vr)) {
        if (vr === 'DA' || vr === 'TM' || vr === 'DT') {
          const norm = normalizeDateTime(vr, text);
          if (norm !== text) { warnings.push('Will be stored in DICOM format as ' + norm); text = norm; }
        }
        {
          const multi = MULTI_VRS.has(vr);
          const parts = multi ? text.split('\\') : [text];
          const single = !(vr === 'LT' || vr === 'ST' || vr === 'UT');
          for (const p of parts) {
            if (single ? /[\x00-\x1F\x7F]/.test(p) : /[\x00-\x08\x0B\x0E-\x1F\x7F]/.test(p)) { errors.push('Control characters are not allowed in ' + vr + ' values' + (single ? ' (use a single line)' : '') + '.'); break; }
            validateOne(vr, p, errors, warnings);
          }
          if (vr === 'ST' && text.length > 1024) warnings.push('ST values are limited to 1024 characters.');
          if (vr === 'LT' && text.length > 10240) warnings.push('LT values are limited to 10240 characters.');
        }
        if (!errors.length) {
          let b = encodeText(text, vr, file.charset);
          b = pad(b, vr);
          if (b.length > 0xFFFE && !LONG_VRS.has(vr)) errors.push('Value too long for ' + vr + '.');
          bytes = b;
        }
      } else if (NUM_VRS[vr]) {
        const sz = NUM_VRS[vr];
        const items = text.trim() === '' ? [] : text.split('\\').map(s => s.trim());
        const out = new Uint8Array(items.length * sz), dv = new DataView(out.buffer);
        items.forEach((s, i) => {
          const o = i * sz;
          if (vr === 'AT') {
            const m = s.replace(/[()\s]/g, '').match(/^([0-9a-fA-F]{4}),?([0-9a-fA-F]{4})$/);
            if (!m) { errors.push('"' + s + '" is not a tag. Use gggg,eeee in hex.'); return; }
            dv.setUint16(o, parseInt(m[1], 16), mode.le); dv.setUint16(o + 2, parseInt(m[2], 16), mode.le); return;
          }
          if (s === '' || isNaN(Number(s))) { errors.push('"' + s + '" is not a number.'); return; }
          const n = Number(s);
          if (vr === 'FL') { if (!isFinite(n)) { errors.push('"' + s + '" is not a finite number.'); return; } dv.setFloat32(o, n, mode.le); return; }
          if (vr === 'FD') { dv.setFloat64(o, n, mode.le); return; }
          if (!Number.isInteger(n)) { errors.push('"' + s + '" must be a whole number for ' + vr + '.'); return; }
          const lim = { US: [0, 65535], SS: [-32768, 32767], UL: [0, 4294967295], SL: [-2147483648, 2147483647] }[vr];
          if (n < lim[0] || n > lim[1]) { errors.push(n + ' is out of range for ' + vr + ' (' + lim[0] + ' to ' + lim[1] + ').'); return; }
          if (vr === 'US') dv.setUint16(o, n, mode.le); else if (vr === 'SS') dv.setInt16(o, n, mode.le);
          else if (vr === 'UL') dv.setUint32(o, n, mode.le); else dv.setInt32(o, n, mode.le);
        });
        if (!errors.length) bytes = out;
      } else errors.push('VR ' + vr + ' cannot be edited here.');
    } catch (e) { errors.push(e.message); }
    return { bytes, errors, warnings };
  }

  /* Accept common human formats and convert them to DICOM DA/TM/DT. */
  function normalizeDateTime(vr, text) {
    return text.split('\\').map(v => {
      let s = v.trim();
      if (vr === 'DA') {
        let m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
        if (m) return m[1] + m[2].padStart(2, '0') + m[3].padStart(2, '0');
        m = s.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/);   // DD-MM-YYYY (day first)
        if (m) return m[3] + m[2].padStart(2, '0') + m[1].padStart(2, '0');
        return s;
      }
      if (vr === 'TM') {
        const m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?$/);
        if (m) return m[1].padStart(2, '0') + m[2] + (m[3] || '') + (m[4] || '');
        return s;
      }
      // DT: "2026-01-05 10:15:00" or "2026-01-05T10:15"
      const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?)?$/);
      if (m) return m[1] + m[2] + m[3] + (m[4] ? m[4] + m[5] + (m[6] || '') + (m[7] || '') : '');
      return s;
    }).join('\\');
  }

  /* ---------------- ops ---------------- */
  function markDirty(x) {
    // x: node or container
    let c;
    if (x.kind === 'el') { x.dirty = true; c = x.parent; } else c = x;
    while (c) {
      c.dirty = true;
      if (c.parentNode) { c.parentNode.dirty = true; c = c.parentNode.parent; } else c = null;
    }
  }
  function findContainer(file, path) {
    if (!path) return file.root;
    const segs = path.split('/');
    let cont = file.root;
    for (let i = 0; i < segs.length; i += 2) {
      const tag = parseInt(segs[i], 16), idx = parseInt(segs[i + 1], 10);
      const n = cont.children.find(c => c.tag === tag && !c.deleted);
      if (!n || !n.items || !n.items[idx]) return null;
      cont = n.items[idx];
    }
    return cont;
  }
  function containerFor(file, path, tag) {
    if (!path && (tag >>> 16) === 2) {
      if (!file.hasPreamble) throw new DicomError('This file has no File Meta header, so group 0002 elements cannot be added.');
      return file.metaCont;
    }
    return findContainer(file, path);
  }
  function opKey(op) { return (op.path || '') + '#' + hex8(op.tag); }

  function applyOps(file, ops) {
    const report = [];
    if (file.readOnlyReason && ops.length) return ops.map(op => ({ op, ok: false, msg: file.readOnlyReason }));
    for (const op of ops) {
      try { applyOne(file, op); report.push({ op, ok: true }); }
      catch (e) { report.push({ op, ok: false, msg: e.message }); }
    }
    return report;
  }
  function applyOne(file, op) {
    const lock = lockReason(op.tag);
    if (lock) throw new DicomError(tagStr(op.tag) + ' is locked. ' + lock);
    const cont = containerFor(file, op.path, op.tag);
    if (!cont) throw new DicomError('Parent sequence item does not exist in this file.');
    const existing = cont.children.find(c => c.tag === op.tag && !c.deleted);
    if (op.type === 'delete') {
      if (!existing) throw new DicomError(tagStr(op.tag) + ' is not present in this file.');
      existing.deleted = true; existing.status = 'deleted'; markDirty(existing); markDirty(cont);
      return;
    }
    let vr;
    if (existing) {
      if (existing.items || existing.encapsulated) throw new DicomError(tagStr(op.tag) + ' is a sequence or encapsulated; only deleting it is supported.');
      vr = existing.vr;
    } else {
      vr = op.vr;
      if (!VR_SET.has(vr) || vr === 'SQ') throw new DicomError('Invalid VR for new element.');
    }
    const hex = !!op.hex;
    const pv = prepareValue(vr, op.text, file, hex, op.tag);
    if (pv.errors.length) throw new DicomError(pv.errors[0]);
    if (existing) {
      existing.value = pv.bytes; existing.status = existing.isNew ? 'added' : 'modified';
      markDirty(existing);
    } else {
      const node = { kind: 'el', tag: op.tag, vr, start: -1, end: -1, value: pv.bytes, items: null, dirty: true, deleted: false, isNew: true, status: 'added', parent: cont };
      let i = cont.children.findIndex(c => c.tag > op.tag);
      if (i < 0) i = cont.children.length;
      cont.children.splice(i, 0, node);
      markDirty(node);
    }
  }


  /* ---------------- direct node helpers (used by anonymiser, DICOMDIR, editor) ---------------- */
  function walk(cont, cb, path) {
    path = path || '';
    for (const n of cont.children) {
      if (n.deleted) continue;
      if (cb(n, cont, path) === false) continue;
      if (n.items) n.items.forEach((it, i) => { if (!it.deleted) walk(it, cb, (path ? path + '/' : '') + hex8(n.tag) + '/' + i); });
    }
  }
  function getNode(cont, tag) { return cont.children.find(c => c.tag === (tag >>> 0) && !c.deleted) || null; }
  function getStr(file, cont, tag) {
    const n = getNode(cont, tag); if (!n || !n.value) return '';
    return decodeText(n.value, n.vr, file.charset);
  }
  function getNums(file, cont, tag) {
    const n = getNode(cont, tag); if (!n || !n.value) return [];
    const mode = (tag >>> 16) === 2 ? EXPL_LE : file.mode;
    if (NUM_VRS[n.vr] && n.vr !== 'AT') return readNumbers(n.value, n.vr, mode.le).split('\\').filter(x => x !== '').map(Number);
    const s = decodeText(n.value, n.vr, file.charset).trim();
    return s === '' ? [] : s.split('\\').map(Number);
  }
  function setBytes(node, bytes) {
    node.value = bytes; node.status = node.isNew ? 'added' : 'modified'; markDirty(node);
  }
  function setText(file, node, text) {
    const r = prepareValue(node.vr, text, file, false, node.tag);
    if (r.errors.length) {
      // fall back to an ASCII-safe encoding without validation for replacement values
      setBytes(node, pad(new TextEncoder().encode(text.replace(/[^\x20-\x7E]/g, '')), node.vr));
    } else setBytes(node, r.bytes);
  }
  function removeNode(node) {
    if (node.isNew) { const c = node.parent; c.children.splice(c.children.indexOf(node), 1); markDirty(c); return; }
    node.deleted = true; node.status = 'deleted'; markDirty(node); markDirty(node.parent);
  }
  function clearSequence(node) { node.items = []; node.status = 'modified'; markDirty(node); }
  function insertNode(cont, node) {
    node.parent = cont;
    let i = cont.children.findIndex(c => c.tag > node.tag);
    if (i < 0) i = cont.children.length;
    cont.children.splice(i, 0, node); markDirty(node);
    return node;
  }
  function upsertText(file, cont, tag, vr, text) {
    let n = getNode(cont, tag);
    if (n && !n.items) { setText(file, n, text); return n; }
    if (n) removeNode(n);
    n = { kind: 'el', tag: tag >>> 0, vr, start: -1, end: -1, value: new Uint8Array(0), items: null, dirty: true, deleted: false, isNew: true, status: 'added', parent: cont };
    insertNode(cont, n); setText(file, n, text); return n;
  }
  /* items: array of arrays of {tag, vr, text} */
  function upsertSequence(file, cont, tag, items) {
    const old = getNode(cont, tag); if (old) removeNode(old);
    const node = { kind: 'el', tag: tag >>> 0, vr: 'SQ', start: -1, end: -1, value: null, items: [], undef: false, dirty: true, deleted: false, isNew: true, status: 'added', parent: cont };
    for (const els of items) {
      const it = { kind: 'item', start: -1, end: -1, undef: false, children: [], dirty: true, parentNode: node, deleted: false };
      for (const e of els) {
        const n = { kind: 'el', tag: e.tag >>> 0, vr: e.vr, start: -1, end: -1, value: new Uint8Array(0), items: null, dirty: true, deleted: false, isNew: true, status: 'added', parent: it };
        it.children.push(n); setText(file, n, e.text);
      }
      it.children.sort((a, b) => a.tag - b.tag);
      node.items.push(it);
    }
    insertNode(cont, node); return node;
  }

  /* ---------------- serializer ---------------- */
  function serializeNode(file, node, mode, out) {
    if (node.deleted) return;
    if (!node.dirty) { out.push(file.u8.subarray(node.start, node.end)); return; }
    if (node.items) {
      const imode = node.itemMode || mode;
      const body = [];
      for (const it of node.items) serializeItem(file, it, imode, body);
      let total = 0; for (const b of body) total += b.length;
      if (node.undef) { out.push(writeHeader(node.tag, node.vr, 0xFFFFFFFF, mode)); for (const b of body) out.push(b); out.push(itemHeader(T_SEQ_END, 0, imode.le)); }
      else { out.push(writeHeader(node.tag, node.vr, total, mode)); for (const b of body) out.push(b); }
      return;
    }
    out.push(writeHeader(node.tag, node.vr, node.value.length, mode));
    out.push(node.value);
  }
  function serializeItem(file, item, mode, out) {
    if (item.deleted) return;
    if (!item.dirty) { out.push(file.u8.subarray(item.start, item.end)); return; }
    const body = [];
    for (const c of item.children) serializeNode(file, c, mode, body);
    let total = 0; for (const b of body) total += b.length;
    if (item.undef) { out.push(itemHeader(T_ITEM, 0xFFFFFFFF, mode.le)); for (const b of body) out.push(b); out.push(itemHeader(T_ITEM_END, 0, mode.le)); }
    else { out.push(itemHeader(T_ITEM, total, mode.le)); for (const b of body) out.push(b); }
  }
  function sizeOfNode(file, node, mode) {
    const tmp = []; serializeNode(file, node, mode, tmp);
    let n = 0; for (const b of tmp) n += b.length; return n;
  }
  function setGroupLength(file, node, total, mode) {
    const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, total, mode.le);
    node.value = b; node.dirty = true; node.vr = node.vr || 'UL';
  }
  function serialize(file) {
    const out = [];
    if (file.hasPreamble) out.push(file.u8.subarray(0, 132));
    // meta
    const metaDirty = file.metaCont.dirty || file.metaCont.children.some(c => c.dirty || c.deleted);
    if (!metaDirty) { if (file.dsStart > 132) out.push(file.u8.subarray(132, file.dsStart)); }
    else {
      const gl = file.metaCont.children.find(c => c.tag === 0x00020000 && !c.deleted);
      let total = 0;
      for (const c of file.metaCont.children) if (c !== gl) total += sizeOfNode(file, c, EXPL_LE);
      if (gl) setGroupLength(file, gl, total, EXPL_LE);
      for (const c of file.metaCont.children) serializeNode(file, c, EXPL_LE, out);
    }
    // legacy group length elements of the data set
    const groups = new Map();
    for (const c of file.root.children) {
      const g = c.tag >>> 16; if (!groups.has(g)) groups.set(g, { gl: null, dirty: false, others: [] });
      const e = groups.get(g);
      if ((c.tag & 0xFFFF) === 0 && !c.deleted) e.gl = c; else { e.others.push(c); if (c.dirty || c.deleted) e.dirty = true; }
    }
    for (const [g, e] of groups) if (e.gl && e.dirty && g !== 0xFFFE) {
      let t = 0; for (const c of e.others) t += sizeOfNode(file, c, file.mode);
      setGroupLength(file, e.gl, t, file.mode);
    }
    for (const c of file.root.children) serializeNode(file, c, file.mode, out);
    if (file.tail) out.push(file.u8.subarray(file.tail[0], file.tail[1]));
    return out;
  }
  function concat(chunks) {
    let n = 0; for (const c of chunks) n += c.length;
    const o = new Uint8Array(n); let p = 0;
    for (const c of chunks) { o.set(c, p); p += c.length; }
    return o;
  }

  /* ---------------- verification ---------------- */
  function eqBytes(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  async function sha256(b) {
    try {
      const s = (globalThis.crypto && globalThis.crypto.subtle);
      if (!s) return null;
      const h = new Uint8Array(await s.digest('SHA-256', b));
      return hexOf(h).replace(/ /g, '').toLowerCase();
    } catch (e) { return null; }
  }
  /* file: parsed+edited original structure; outBytes: serialized result */
  async function verify(file, outBytes) {
    const problems = []; let checked = 0, edited = 0;
    let out;
    try { out = parseFile(outBytes); } catch (e) { return { ok: false, problems: ['Output could not be re-parsed: ' + e.message], checked: 0, edited: 0 }; }
    if (out.tsUID !== file.tsUID) problems.push('Transfer Syntax changed.');
    if (out.mode.explicit !== file.mode.explicit || out.mode.le !== file.mode.le) problems.push('Encoding mode changed.');
    if (file.hasPreamble && !eqBytes(file.u8.subarray(0, 132), outBytes.subarray(0, 132))) problems.push('Preamble changed.');
    if (file.tail && !eqBytes(file.u8.subarray(file.tail[0], file.tail[1]), outBytes.subarray(out.tail ? out.tail[0] : outBytes.length, out.tail ? out.tail[1] : outBytes.length))) problems.push('Trailing bytes changed.');
    const outBy = new Map();
    for (const n of out.meta.concat(out.root.children)) outBy.set(n.tag, n);
    const expected = [];
    for (const n of file.metaCont.children.concat(file.root.children)) {
      if (n.deleted) { if (outBy.has(n.tag) && !n.isNew) problems.push(tagStr(n.tag) + ' should have been removed.'); edited++; continue; }
      expected.push(n.tag);
      const o = outBy.get(n.tag);
      if (!o) { problems.push(tagStr(n.tag) + ' is missing from the output.'); continue; }
      if (!n.dirty && !n.isNew) {
        checked++;
        if (!eqBytes(file.u8.subarray(n.start, n.end), out.u8.subarray(o.start, o.end))) problems.push(tagStr(n.tag) + ' bytes differ from the original.');
      } else {
        edited++;
        if (n.value && o.value && (n.tag & 0xFFFF) !== 0 && !eqBytes(n.value, o.value)) problems.push(tagStr(n.tag) + ' value in output differs from the staged value.');
      }
    }
    if (out.meta.length + out.root.children.length !== expected.length) problems.push('Element count differs from expectation.');
    let pixel = null;
    for (const t of [0x7FE00010, 0x7FE00008, 0x7FE00009]) {
      const n = file.root.children.find(c => c.tag === t && !c.deleted), o = out.root.children.find(c => c.tag === t);
      if (n && o) {
        const a = file.u8.subarray(n.start, n.end), b = out.u8.subarray(o.start, o.end);
        const [ha, hb] = [await sha256(a), await sha256(b)];
        const same = eqBytes(a, b);
        if (!same) problems.push('Pixel data differs.');
        pixel = { tag: t, bytes: a.length, same, hash: ha, hashOut: hb };
      }
    }
    return { ok: problems.length === 0, problems, checked, edited, pixel };
  }

  /* ---------------- zip (store) ---------------- */
  let CRC = null;
  function crc32(b) {
    if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
    let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function makeZip(entries) {
    const z = zipWriter(entries.length);
    for (const e of entries) z.add(e.name, e.data);
    return z.finish();
  }
  // Same output as makeZip, but yields to the page between files and reports progress (bytes done, total bytes)
  async function makeZipAsync(entries, onProgress, shouldStop) {
    const z = zipWriter(entries.length);
    let total = 0, done = 0, last = performance.now();
    for (const e of entries) total += e.data.length;
    for (const e of entries) {
      if (shouldStop && shouldStop()) return null;
      z.add(e.name, e.data); done += e.data.length;
      if (performance.now() - last > 40) { if (onProgress) onProgress(done, total); await new Promise(r => setTimeout(r, 0)); last = performance.now(); }
    }
    if (onProgress) onProgress(total, total);
    return z.finish();
  }
  function zipWriter(count) {
    const parts = [], central = []; let offset = 0;
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return {
      add(nameStr, data) {
        const name = new TextEncoder().encode(nameStr), crc = crc32(data), size = data.length;
        const lh = new Uint8Array(30 + name.length), dv = new DataView(lh.buffer);
        dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, 0, true);
        dv.setUint16(10, dosTime, true); dv.setUint16(12, dosDate, true); dv.setUint32(14, crc, true);
        dv.setUint32(18, size, true); dv.setUint32(22, size, true); dv.setUint16(26, name.length, true); dv.setUint16(28, 0, true);
        lh.set(name, 30);
        const ch = new Uint8Array(46 + name.length), cv = new DataView(ch.buffer);
        cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true);
        cv.setUint16(12, dosTime, true); cv.setUint16(14, dosDate, true); cv.setUint32(16, crc, true);
        cv.setUint32(20, size, true); cv.setUint32(24, size, true); cv.setUint16(28, name.length, true);
        cv.setUint32(42, offset, true); ch.set(name, 46);
        parts.push(lh, data); central.push(ch); offset += lh.length + size;
      },
      finish() {
        let csize = 0; for (const c of central) { parts.push(c); csize += c.length; }
        const eo = new Uint8Array(22), ev = new DataView(eo.buffer);
        ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, count, true); ev.setUint16(10, count, true);
        ev.setUint32(12, csize, true); ev.setUint32(16, offset, true);
        parts.push(eo);
        return parts;
      }
    };
  }

  return {
    loadDict, walk, getNode, getStr, getNums, setBytes, setText, removeNode, clearSequence, insertNode, upsertText, upsertSequence, readNumbers, trimPad, pad, CHARSET_VRS, LONG_VRS, normalizeDateTime, writeHeader, itemHeader, parseFile, applyOps, serialize, concat, verify, describe, prepareValue, tagInfo, tagStr, hex8, humanName,
    lookupKeyword, searchDict, lockReason, opKey, findContainer, containerFor, makeZip, makeZipAsync, crc32,
    EXPL_LE, IMPL_LE, EXPL_BE, VR_SET, HEX_VRS, NUM_VRS, TEXT_VRS, DicomError, MAX_HEX, hexOf, decodeText
  };
});
