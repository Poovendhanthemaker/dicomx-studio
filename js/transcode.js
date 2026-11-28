/* DICOMx Studio: transfer syntax conversion (uncompressed re-encoding + compressed via dcmjs-codecs WebAssembly). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.TX = factory(root.DCM);
})(this, function (D) {
  'use strict';
  const PIXEL = 0x7FE00010;
  const UID = {
    ILE: '1.2.840.10008.1.2', ELE: '1.2.840.10008.1.2.1', EBE: '1.2.840.10008.1.2.2', DEFL: '1.2.840.10008.1.2.1.99',
    RLE: '1.2.840.10008.1.2.5', JPEG_BASE: '1.2.840.10008.1.2.4.50', JPEG_EXT: '1.2.840.10008.1.2.4.51', JPEG_LL: '1.2.840.10008.1.2.4.57', JPEG_LL1: '1.2.840.10008.1.2.4.70',
    JLS: '1.2.840.10008.1.2.4.80', JLS_NL: '1.2.840.10008.1.2.4.81', J2K_LL: '1.2.840.10008.1.2.4.90', J2K: '1.2.840.10008.1.2.4.91',
    JXL_LL: '1.2.840.10008.1.2.4.110', JXL: '1.2.840.10008.1.2.4.112', HTJ2K_LL: '1.2.840.10008.1.2.4.201', HTJ2K_RPCL: '1.2.840.10008.1.2.4.202', HTJ2K: '1.2.840.10008.1.2.4.203'
  };
  const NATIVE = { [UID.ILE]: D.IMPL_LE, [UID.ELE]: D.EXPL_LE, [UID.EBE]: D.EXPL_BE, '1.2.840.10008.1.2.1.98': D.EXPL_LE };
  /* Conversion targets offered to the user */
  const TARGETS = [
    { uid: UID.ELE, name: 'Explicit VR Little Endian', group: 'Uncompressed', note: 'The most widely supported format. Recommended when converting.' },
    { uid: UID.ILE, name: 'Implicit VR Little Endian', group: 'Uncompressed', note: 'The DICOM default format. Value types are not stored in the file.' },
    { uid: UID.EBE, name: 'Explicit VR Big Endian (retired)', group: 'Uncompressed', note: 'Retired from the standard. Only for old systems that need it.' },
    { uid: UID.RLE, name: 'RLE Lossless', group: 'Lossless compression', codec: 'Rle', params: {}, note: 'Simple lossless compression, widely supported.' },
    { uid: UID.JPEG_LL1, name: 'JPEG Lossless (Process 14, SV1)', group: 'Lossless compression', codec: 'Jpeg', params: { lossy: false, predictor: 1, pointTransform: 0 }, note: 'Lossless JPEG, common on PACS.' },
    { uid: UID.JLS, name: 'JPEG-LS Lossless', group: 'Lossless compression', codec: 'JpegLs', params: { lossy: false }, note: 'Good lossless compression, fast.' },
    { uid: UID.J2K_LL, name: 'JPEG 2000 Lossless', group: 'Lossless compression', codec: 'Jpeg2000', params: { lossy: false }, note: 'Best lossless compression of these, slower.' },
    { uid: UID.JPEG_BASE, name: 'JPEG Baseline (lossy, 8-bit only)', group: 'Lossy compression', codec: 'Jpeg', params: { lossy: true, quality: 90 }, lossy: 'ISO_10918_1', bits8: true, note: 'Pixel values change. Only for 8-bit images. Not suitable for quantitative NM/PET.' },
    { uid: UID.J2K, name: 'JPEG 2000 (lossy)', group: 'Lossy compression', codec: 'Jpeg2000', params: { lossy: true, rate: 10 }, lossy: 'ISO_15444_1', note: 'Pixel values change (about 10:1). Not suitable for quantitative NM/PET.' }
  ];
  const DECODER = {
    [UID.RLE]: 'Rle', [UID.JPEG_BASE]: 'Jpeg', [UID.JPEG_EXT]: 'Jpeg', [UID.JPEG_LL]: 'Jpeg', [UID.JPEG_LL1]: 'Jpeg', [UID.JLS]: 'JpegLs', [UID.JLS_NL]: 'JpegLs',
    [UID.J2K_LL]: 'Jpeg2000', [UID.J2K]: 'Jpeg2000', [UID.JXL_LL]: 'JpegXl', [UID.JXL]: 'JpegXl', [UID.HTJ2K_LL]: 'HtJpeg2000', [UID.HTJ2K_RPCL]: 'HtJpeg2000', [UID.HTJ2K]: 'HtJpeg2000'
  };
  const TS_NAME = {
    [UID.ILE]: 'Implicit VR Little Endian', [UID.ELE]: 'Explicit VR Little Endian', [UID.EBE]: 'Explicit VR Big Endian', [UID.DEFL]: 'Deflated Explicit VR Little Endian',
    [UID.RLE]: 'RLE Lossless', [UID.JPEG_BASE]: 'JPEG Baseline', [UID.JPEG_EXT]: 'JPEG Extended', [UID.JPEG_LL]: 'JPEG Lossless', [UID.JPEG_LL1]: 'JPEG Lossless SV1',
    [UID.JLS]: 'JPEG-LS Lossless', [UID.JLS_NL]: 'JPEG-LS Near-lossless', [UID.J2K_LL]: 'JPEG 2000 Lossless', [UID.J2K]: 'JPEG 2000', [UID.JXL_LL]: 'JPEG XL Lossless', [UID.JXL]: 'JPEG XL',
    [UID.HTJ2K_LL]: 'HT-JPEG 2000 Lossless', [UID.HTJ2K_RPCL]: 'HT-JPEG 2000 Lossless RPCL', [UID.HTJ2K]: 'HT-JPEG 2000'
  };
  const LOSSY_SOURCE = new Set([UID.JPEG_BASE, UID.JPEG_EXT, UID.JLS_NL, UID.J2K, UID.JXL, UID.HTJ2K]);
  const IMPL_CLASS_UID = '2.25.205711949416227046423117187425637290531';
  const IMPL_VERSION = 'DICOMXSTUDIO_1';

  /* ---------- codec loading ---------- */
  let codecs = null, loading = null;
  function setCodecs(c) { codecs = c; }
  function codecsReady() { return !!codecs; }
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });
  }
  async function loadCodecs(base) {
    if (codecs) return codecs;
    if (loading) return loading;
    base = base || 'vendor/';
    loading = (async () => {
      if (!window.dcmjs) await loadScript(base + 'dcmjs.min.js');
      if (!window.dcmjsCodecs) await loadScript(base + 'dcmjs-codecs.min.js');
      await window.dcmjsCodecs.NativeCodecs.initializeAsync({ webAssemblyModulePathOrUrl: base + 'dcmjs-native-codecs.wasm' });
      codecs = window.dcmjsCodecs; return codecs;
    })();
    try { return await loading; } catch (e) { loading = null; throw new Error('The image codecs could not be loaded (' + e.message + '). Uncompressed conversions still work.'); }
  }
  const needsCodecs = (srcTs, dstTs) => !!(DECODER[srcTs] || (TARGETS.find(t => t.uid === dstTs) || {}).codec);

  /* ---------- image description ---------- */
  function imageInfo(f) {
    const r = f.root, n = (t, d) => { const v = D.getNums(f, r, t); return v.length ? v[0] : d; };
    const px = D.getNode(r, PIXEL);
    const i = {
      rows: n(0x00280010, 0), cols: n(0x00280011, 0), frames: Math.max(1, Math.round(n(0x00280008, 1)) || 1), spp: n(0x00280002, 1),
      bits: n(0x00280100, 0), stored: n(0x00280101, 0), signed: n(0x00280103, 0) === 1, planar: n(0x00280006, 0),
      photo: D.getStr(f, r, 0x00280004).trim().toUpperCase() || 'MONOCHROME2', px
    };
    if (!i.stored) i.stored = i.bits;
    return i;
  }
  function frameBytes(i) { return i.bits === 1 ? Math.ceil(i.rows * i.cols * i.spp / 8) : i.rows * i.cols * i.spp * (i.bits / 8); }

  function fragments(f, node) {
    const u8 = f.u8, dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), le = f.mode.le; const out = [];
    let p = node.start + node.hdr;
    while (p + 8 <= node.end) {
      const g = dv.getUint16(p, le), e = dv.getUint16(p + 2, le), len = dv.getUint32(p + 4, le);
      if (g === 0xFFFE && e === 0xE0DD) break;
      out.push({ data: u8.subarray(p + 8, p + 8 + len), off: p - (node.start + node.hdr) }); p += 8 + len;
    }
    return out;
  }
  function encapsulatedFrames(f, i) {
    const frs = fragments(f, i.px); const bot = frs.shift();
    const items = frs;
    if (items.length === i.frames) return items.map(x => x.data);
    if (i.frames === 1) return [D.concat(items.map(x => x.data))];
    if (bot && bot.data.length >= 4 * i.frames) {
      const dv = new DataView(bot.data.buffer, bot.data.byteOffset, bot.data.byteLength);
      const firstOff = items.length ? items[0].off : 0;
      const offs = []; for (let k = 0; k < i.frames; k++) offs.push(dv.getUint32(k * 4, true) + firstOff);
      return offs.map((a, k) => { const b = k + 1 < i.frames ? offs[k + 1] : Infinity; return D.concat(items.filter(x => x.off >= a && x.off < b).map(x => x.data)); });
    }
    // no offset table: split at JPEG/J2K start markers
    const out = []; let cur = [];
    for (const it of items) {
      const d = it.data, start = d.length > 1 && ((d[0] === 0xFF && d[1] === 0xD8) || (d[0] === 0xFF && d[1] === 0x4F));
      if (start && cur.length) { out.push(D.concat(cur)); cur = []; }
      cur.push(d);
    }
    if (cur.length) out.push(D.concat(cur));
    return out.length === i.frames ? out : items.slice(0, i.frames).map(x => x.data);
  }
  function swapBytes(src, size) {
    if (size <= 1) return src;
    const o = new Uint8Array(src.length);
    for (let q = 0; q + size <= src.length; q += size) for (let k = 0; k < size; k++) o[q + k] = src[q + size - 1 - k];
    for (let q = src.length - (src.length % size); q < src.length; q++) o[q] = src[q];
    return o;
  }
  function ctxFor(i, extra) {
    return new codecs.Context(Object.assign({ width: i.cols, height: i.rows, bitsAllocated: i.bits, bitsStored: i.stored, samplesPerPixel: i.spp, pixelRepresentation: i.signed ? 1 : 0, planarConfiguration: i.planar, photometricInterpretation: i.photo }, extra));
  }

  /* Decode all frames to native little-endian bytes. Returns {frames, info} (info reflects the decoded layout). */
  function decodeFrames(f) {
    const i = imageInfo(f);
    if (!i.px) throw new Error('No pixel data.');
    const ts = f.tsUID || (f.mode.explicit ? (f.mode.le ? UID.ELE : UID.EBE) : UID.ILE);
    const out = Object.assign({}, i);
    if (!i.px.encapsulated) {
      const v = i.px.value, fsz = frameBytes(i);
      let src = v;
      if (!f.mode.le) {
        const word = i.px.vr === 'OB' ? 1 : (i.bits === 8 ? 2 : i.bits / 8);   // 8-bit in OW is byte-swapped in pairs
        src = swapBytes(v, Math.max(1, word));
      }
      const frames = [];
      if (i.bits === 1) frames.push(src.subarray(0, Math.ceil(i.rows * i.cols * i.spp * i.frames / 8)));
      else for (let k = 0; k < i.frames; k++) frames.push(src.subarray(k * fsz, (k + 1) * fsz));
      return { frames, info: out };
    }
    const dec = DECODER[ts];
    if (!dec) throw new Error((TS_NAME[ts] || ts) + ' cannot be decoded.');
    if (!codecs) throw new Error('Image codecs are not loaded.');
    const enc = encapsulatedFrames(f, i);
    const frames = enc.map((buf) => {
      const params = dec === 'Jpeg' ? { convertColorspaceToRgb: i.spp === 3 && /^YBR/.test(i.photo) } : {};
      const c = codecs.NativeCodecs['decode' + dec](ctxFor(i, { encodedBuffer: buf, planarConfiguration: dec === 'Rle' ? 0 : i.planar }), params);
      const d = c.getDecodedBuffer();
      out.photo = c.getPhotometricInterpretation() || out.photo;
      return new Uint8Array(d);
    });
    if (i.spp === 3) {
      out.planar = 0;
      if (dec !== 'Rle' && /^YBR_(FULL_422|ICT|RCT|PARTIAL)/.test(i.photo)) out.photo = 'RGB';
      if (dec === 'Jpeg' && i.photo === 'YBR_FULL') out.photo = 'RGB';
      if (dec === 'Jpeg' && i.photo === 'RGB') out.photo = 'RGB';
    }
    return { frames, info: out };
  }
  function interleave(buf, i) {
    if (i.spp !== 3 || i.planar !== 1) return buf;
    const n = i.rows * i.cols, b = i.bits / 8, o = new Uint8Array(buf.length);
    for (let p = 0; p < n; p++) for (let s = 0; s < 3; s++) for (let k = 0; k < b; k++) o[(p * 3 + s) * b + k] = buf[(s * n + p) * b + k];
    return o;
  }

  /* ---------- dataset writer ---------- */
  const SWAP = { US: 2, SS: 2, UL: 4, SL: 4, FL: 4, FD: 8, AT: 2, OW: 2, OF: 4, OL: 4, OD: 8, OV: 8, SV: 8, UV: 8 };
  function header(tag, vr, len, mode) { return D.writeHeader(tag, vr, len, mode); }
  function encodeContainer(file, cont, src, dst, ctx, isRoot) {
    const chunks = [];  // {tag, parts:[Uint8Array], len, gl?:node}
    for (const n of cont.children) {
      if (n.deleted) continue;
      if (isRoot && n.tag === PIXEL && ctx.pixel) { chunks.push({ tag: n.tag, parts: ctx.pixel(dst) }); continue; }
      if (ctx.replace && isRoot && ctx.replace.has(n.tag >>> 0)) { const r = ctx.replace.get(n.tag >>> 0); if (r == null) continue; chunks.push({ tag: n.tag, parts: [header(n.tag, r.vr, r.bytes.length, dst), r.bytes] }); continue; }
      chunks.push({ tag: n.tag, parts: encodeElement(file, n, src, dst, ctx), node: n });
    }
    if (ctx.add && isRoot) for (const [tag, r] of ctx.add) { if (!chunks.some(c => c.tag === tag)) chunks.push({ tag, parts: [header(tag, r.vr, r.bytes.length, dst), r.bytes] }); }
    chunks.sort((a, b) => (a.tag >>> 0) - (b.tag >>> 0));
    // recompute group lengths
    for (const c of chunks) {
      if ((c.tag & 0xFFFF) !== 0 || (c.tag >>> 16) === 0xFFFE) continue;
      const g = c.tag >>> 16; let total = 0;
      for (const o of chunks) if (o !== c && (o.tag >>> 16) === g) for (const p of o.parts) total += p.length;
      const v = new Uint8Array(4); new DataView(v.buffer).setUint32(0, total, dst.le);
      c.parts = [header(c.tag, 'UL', 4, dst), v];
    }
    const out = []; for (const c of chunks) out.push(...c.parts);
    return out;
  }
  function encodeElement(file, n, src, dst, ctx) {
    let vr = n.vr;
    const dict = D.tagInfo(n.tag);
    if (!src.explicit && vr === 'OB' && dict.vrs && dict.vrs.includes('OW')) vr = 'OW';
    if (n.items) {
      const asSQ = true;   // content is parsed, so it can always be written as a proper sequence in the target encoding
      const imode = dst;
      const body = [];
      for (const it of n.items) {
        if (it.deleted) continue;
        const inner = encodeContainer(file, it, n.itemMode || src, imode, ctx, false);
        let len = 0; for (const p of inner) len += p.length;
        if (it.undef) { body.push(D.itemHeader(0xFFFEE000, 0xFFFFFFFF, imode.le), ...inner, D.itemHeader(0xFFFEE00D, 0, imode.le)); }
        else body.push(D.itemHeader(0xFFFEE000, len, imode.le), ...inner);
      }
      let total = 0; for (const p of body) total += p.length;
      const outVR = asSQ ? 'SQ' : 'UN';
      if (n.undef) return [header(n.tag, outVR, 0xFFFFFFFF, dst), ...body, D.itemHeader(0xFFFEE0DD, 0, imode.le)];
      return [header(n.tag, outVR, total, dst), ...body];
    }
    if (n.encapsulated) {
      if (src.le !== dst.le) throw new Error('Encapsulated element ' + D.tagStr(n.tag) + ' cannot change byte order.');
      const raw = file.u8.subarray(n.start + n.hdr, n.end);
      return [header(n.tag, vr === 'OW' ? 'OW' : 'OB', 0xFFFFFFFF, dst), raw];
    }
    let v = n.value || new Uint8Array(0);
    if (vr === 'UN' && !(n.tag >>> 16 & 1) && dict.vr && dict.vr !== 'UN' && dict.vr !== 'SQ' && D.VR_SET.has(dict.vr)) {
      const sz = SWAP[dict.vr];
      if (!sz || v.length % sz === 0) vr = dict.vr;   // standard element stored as UN: write it with its real VR
    }
    if (src.le !== dst.le && SWAP[vr]) v = swapBytes(v, SWAP[vr]);
    if (dst.explicit && !D.LONG_VRS.has(vr) && v.length > 0xFFFE) vr = SWAP[vr] === 2 ? 'OW' : SWAP[vr] === 4 ? (vr === 'FL' ? 'OF' : 'OL') : SWAP[vr] === 8 ? 'OD' : 'UN';
    if (!dst.explicit && vr === 'UN' && dict.vr && dict.vr !== 'UN') { /* implicit: VR not stored */ }
    return [header(n.tag, vr, v.length, dst), v];
  }
  function strBytes(s, uid) { const b = new TextEncoder().encode(s); return D.pad(b, uid ? 'UI' : 'CS'); }

  function buildMeta(file, tsUid, sopOverride) {
    const m = new Map();
    if (file.hasPreamble) for (const n of file.metaCont.children) if (!n.deleted && n.tag !== 0x00020000 && n.value) m.set(n.tag >>> 0, { vr: n.vr, bytes: n.value });
    const r = file.root, s = (t) => D.getStr(file, r, t).trim();
    if (!m.has(0x00020001)) m.set(0x00020001, { vr: 'OB', bytes: Uint8Array.of(0, 1) });
    if (!m.has(0x00020002) && s(0x00080016)) m.set(0x00020002, { vr: 'UI', bytes: strBytes(s(0x00080016), true) });
    if (s(0x00080018) || sopOverride) m.set(0x00020003, { vr: 'UI', bytes: strBytes(sopOverride || s(0x00080018), true) });
    m.set(0x00020010, { vr: 'UI', bytes: strBytes(tsUid, true) });
    if (!m.has(0x00020012)) m.set(0x00020012, { vr: 'UI', bytes: strBytes(IMPL_CLASS_UID, true) });
    if (!m.has(0x00020013)) m.set(0x00020013, { vr: 'SH', bytes: strBytes(IMPL_VERSION) });
    const tags = Array.from(m.keys()).sort((a, b) => a - b);
    const parts = []; for (const t of tags) { const e = m.get(t); parts.push(header(t, e.vr, e.bytes.length, D.EXPL_LE), e.bytes); }
    let len = 0; for (const p of parts) len += p.length;
    const gl = new Uint8Array(4); new DataView(gl.buffer).setUint32(0, len, true);
    return [header(0x00020000, 'UL', 4, D.EXPL_LE), gl, ...parts];
  }

  /* ---------- main entry ---------- */
  /* opts: { newUID: fn } (used for lossy: new SOP Instance UID) */
  function transcode(input, dstUid, opts) {
    opts = opts || {};
    const file = input.u8 ? input : D.parseFile(input);
    const srcUid = file.tsUID || (file.mode.explicit ? (file.mode.le ? UID.ELE : UID.EBE) : UID.ILE);
    if (srcUid === UID.DEFL) throw new Error('Deflated files cannot be converted.');
    const target = TARGETS.find(t => t.uid === dstUid) || (NATIVE[dstUid] ? { uid: dstUid } : null);
    if (!target) throw new Error('Unknown target format ' + dstUid);
    const src = file.mode, dstNative = NATIVE[dstUid];
    const i = imageInfo(file), notes = [];
    const ctx = { replace: new Map(), add: new Map() };
    let decoded = null, newSop = null, outInfo = null;
    if (i.px) {
      const srcNative = !i.px.encapsulated;
      if (dstNative && srcNative) {
        // uncompressed to uncompressed: pixel bytes re-encoded only for byte order
        decoded = decodeFrames(file); outInfo = decoded.info;
        ctx.pixel = (dst) => {
          let data = decoded.frames.length === 1 ? decoded.frames[0] : D.concat(decoded.frames);
          const vr = i.bits > 8 ? 'OW' : (dst.le ? (i.px.vr === 'OW' && dst.explicit ? 'OB' : 'OB') : 'OB');
          let bytes = data;
          if (!dst.le && i.bits > 8) bytes = swapBytes(data, i.bits / 8);
          bytes = D.pad(bytes.slice ? bytes : new Uint8Array(bytes), 'OB');
          return [header(PIXEL, vr, bytes.length, dst), bytes];
        };
      } else {
        if (i.bits === 1) throw new Error('1-bit images can only be converted between uncompressed formats.');
        if (srcNative && /^YBR_(FULL_422|PARTIAL)/.test(i.photo)) throw new Error('Uncompressed ' + i.photo + ' (chroma-subsampled) colour images can only be converted between uncompressed formats.');
        if (!i.rows || !i.cols || !i.bits) throw new Error('Image size or bit depth is missing, so the pixels cannot be re-encoded.');
        if (target.bits8 && i.bits !== 8) throw new Error(target.name + ' needs 8-bit images; this image is ' + i.bits + '-bit.');
        if (target.codec && i.bits > 16) throw new Error(target.name + ' supports up to 16 bits per sample; this image is ' + i.bits + '-bit.');
        if (target.codec === 'Jpeg2000' && i.spp === 3 && i.bits > 8) throw new Error(target.name + ' is not available for 16-bit colour images here. Use RLE, JPEG Lossless or JPEG-LS instead.');
        if (!codecs) throw new Error('Image codecs are not loaded.');
        decoded = decodeFrames(file); outInfo = Object.assign({}, decoded.info);
        if (LOSSY_SOURCE.has(srcUid)) notes.push('The original was already lossy-compressed; converting does not restore lost detail.');
        if (dstNative) {
          ctx.pixel = (dst) => {
            let data = decoded.frames.length === 1 ? decoded.frames[0] : D.concat(decoded.frames);
            if (!dst.le && outInfo.bits > 8) data = swapBytes(data, outInfo.bits / 8);
            data = D.pad(data, 'OB');
            return [header(PIXEL, outInfo.bits > 8 ? 'OW' : 'OB', data.length, dst), data];
          };
        } else {
          const encFrames = [];
          for (const fr of decoded.frames) {
            const inf = Object.assign({}, outInfo);
            const buf = interleave(fr, inf); if (inf.spp === 3) inf.planar = 0;
            const c = codecs.NativeCodecs['encode' + target.codec](ctxFor(inf, { decodedBuffer: buf }), target.params);
            encFrames.push(new Uint8Array(c.getEncodedBuffer()));
            const ph = c.getPhotometricInterpretation(); if (ph) outInfo.photo = ph;
            if (inf.spp === 3) outInfo.planar = 0;
          }
          ctx.pixel = (dst) => {
            const items = []; const offs = new Uint8Array(4 * encFrames.length), odv = new DataView(offs.buffer); let pos = 0;
            encFrames.forEach((e, k) => { const d = D.pad(e, 'OB'); odv.setUint32(k * 4, pos, true); items.push(D.itemHeader(0xFFFEE000, d.length, true), d); pos += 8 + d.length; });
            return [header(PIXEL, 'OB', 0xFFFFFFFF, dst), D.itemHeader(0xFFFEE000, encFrames.length > 1 ? offs.length : 0, true), ...(encFrames.length > 1 ? [offs] : []), ...items, D.itemHeader(0xFFFEE0DD, 0, true)];
          };
          if (target.lossy) {
            let raw = 0, comp = 0; decoded.frames.forEach((f2, k) => { raw += f2.length; comp += encFrames[k].length; });
            ctx.replace.set(0x00282110, { vr: 'CS', bytes: strBytes('01') });
            ctx.replace.set(0x00282112, { vr: 'DS', bytes: strBytes((raw / Math.max(1, comp)).toFixed(2)) });
            ctx.replace.set(0x00282114, { vr: 'CS', bytes: strBytes(target.lossy) });
            for (const t of [0x00282110, 0x00282112, 0x00282114]) ctx.add.set(t, ctx.replace.get(t));
            if (opts.newUID) {
              newSop = opts.newUID();
              ctx.replace.set(0x00080018, { vr: 'UI', bytes: strBytes(newSop, true) });
              notes.push('Lossy compression creates a new image, so it was given a new SOP Instance UID, as the DICOM standard requires.');
            }
          }
        }
        if (outInfo.photo !== i.photo) { ctx.replace.set(0x00280004, { vr: 'CS', bytes: strBytes(outInfo.photo) }); notes.push('Photometric Interpretation changed from ' + i.photo + ' to ' + outInfo.photo + ', as this format requires.'); }
        if (i.spp === 3 && D.getNode(file.root, 0x00280006) && outInfo.planar !== i.planar) ctx.replace.set(0x00280006, { vr: 'US', bytes: (() => { const b = new Uint8Array(2); return b; })() });
        if (i.spp === 3 && !D.getNode(file.root, 0x00280006) && outInfo.planar === 0) { /* absent means 0 */ }
      }
    }
    const dst = dstNative || D.EXPL_LE;
    // US values must follow destination byte order
    for (const [t, r] of ctx.replace) if (r.vr === 'US' && r.bytes.length === 2) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, t === 0x00280006 ? (outInfo ? outInfo.planar : 0) : 0, dst.le); r.bytes = b; }
    const body = encodeContainer(file, file.root, src, dst, ctx, true);
    const pre = file.hasPreamble ? file.u8.subarray(0, 128) : new Uint8Array(128);
    const parts = [pre, Uint8Array.of(0x44, 0x49, 0x43, 0x4D), ...buildMeta(file, dstUid, newSop), ...body];
    if (!file.hasPreamble) notes.push('A standard DICOM file header (Part 10 preamble and File Meta Information) was added.');
    return { bytes: D.concat(parts), notes, decoded, outInfo, lossy: !!target.lossy, newSop };
  }

  /* ---------- verification ---------- */
  function canon(file, n) {
    if (n.items) return 'SQ' + n.items.filter(x => !x.deleted).length;
    if (n.encapsulated) return 'ENC';
    const v = n.value || new Uint8Array(0);
    let vr = n.vr;
    if (vr === 'UN' && !((n.tag >>> 16) & 1)) { const dv = D.tagInfo(n.tag).vr; if (dv && dv !== 'UN' && dv !== 'SQ' && D.VR_SET.has(dv)) vr = dv; }
    const mode = (n.tag >>> 16) === 2 ? D.EXPL_LE : file.mode;
    if (D.NUM_VRS[vr] && v.length % D.NUM_VRS[vr] === 0) return D.readNumbers(v, vr, mode.le);
    if (D.TEXT_VRS.has(vr)) return D.decodeText(v, vr, file.charset).replace(/[\0 ]+$/, '');
    if (SWAP[vr] && !mode.le) return Array.from(swapBytes(v, SWAP[vr])).join(',');
    return Array.from(v).join(',');
  }
  function flatten(file) {
    const m = new Map();
    const walk = (cont, path) => { for (const n of cont.children) { if (n.deleted) continue; const k = path + '#' + D.hex8(n.tag); m.set(k, { n, file }); if (n.items) n.items.forEach((it, idx) => walk(it, (path ? path + '/' : '') + D.hex8(n.tag) + '/' + idx)); } };
    walk(file.root, '');
    return m;
  }
  /* Compare source and converted output. Returns {ok, problems, checked, pixel:{identical, maxDiff, psnr}} */
  function verify(srcFile, outBytes, dstUid, expectLossy) {
    const problems = [];
    let out;
    try { out = D.parseFile(outBytes); } catch (e) { return { ok: false, problems: ['The converted file could not be read back: ' + e.message] }; }
    if ((out.tsUID || '') !== dstUid) problems.push('Transfer syntax in the output is ' + out.tsUID + ', expected ' + dstUid + '.');
    const A = flatten(srcFile), B = flatten(out);
    const SKIP = new Set(['00280004', '00280006', '00282110', '00282112', '00282114', '00080018']);
    let checked = 0;
    // An opaque UN element in the source may become a parsed sequence in the output (e.g. UN to implicit VR): treat as equal and skip its children
    const opaque = [];
    for (const [k, a] of A) { const b = B.get(k); if (b && a.n.vr === 'UN' && !a.n.items && b.n.items) { const i2 = k.lastIndexOf('#'); opaque.push((i2 > 0 ? k.slice(0, i2) + '/' : '') + k.slice(i2 + 1) + '/'); } }
    const under = (k) => opaque.some(pfx => k.startsWith(pfx));
    for (const [k, a] of A) {
      const tag = k.slice(k.lastIndexOf('#') + 1);
      if (tag === '7FE00010' || tag.endsWith('0000') || (SKIP.has(tag) && !k.includes('/'))) continue;
      if (under(k)) continue;
      const b = B.get(k);
      if (!b) { problems.push(D.tagStr(parseInt(tag, 16)) + ' is missing after conversion.'); continue; }
      if (a.n.vr === 'UN' && !a.n.items && b.n.items) { checked++; continue; }
      const ca = canon(srcFile, a.n), cb = canon(out, b.n);
      if (ca !== cb) {
        // implicit sources store unknown VRs as raw bytes; compare raw little-endian bytes in that case
        const rawA = a.n.value ? Array.from(D.trimPad(a.n.value)).join(',') : '', rawB = b.n.value ? Array.from(D.trimPad(b.n.value)).join(',') : '';
        if (!(srcFile.mode.le && out.mode.le && rawA === rawB)) problems.push(D.tagStr(parseInt(tag, 16)) + ' value changed during conversion.');
      }
      checked++;
    }
    for (const k of B.keys()) if (!A.has(k) && !under(k)) { const tag = k.slice(k.lastIndexOf('#') + 1); if (!tag.endsWith('0000') && !SKIP.has(tag)) problems.push(D.tagStr(parseInt(tag, 16)) + ' appeared after conversion.'); }
    let pixel = null;
    const si = imageInfo(srcFile);
    if (si.px) {
      let a, b;
      try { a = decodeFrames(srcFile); } catch (e) { problems.push('Original pixels could not be decoded for checking: ' + e.message); }
      try { b = decodeFrames(out); } catch (e) { problems.push('Converted pixels could not be decoded: ' + e.message); }
      if (a && b) pixel = comparePixels(a, b, si, expectLossy);
      if (pixel && !pixel.identical && !expectLossy) problems.push('Pixel values differ after conversion (max difference ' + pixel.maxDiff + ').');
    }
    return { ok: problems.length === 0, problems, checked, pixel };
  }
  function comparePixels(a, b, i, lossy) {
    if (a.frames.length !== b.frames.length) return { identical: false, maxDiff: Infinity, note: 'frame count differs' };
    const bits = i.bits, stored = i.stored, bytes = bits / 8;
    if (bits === 1) { const x = D.concat(a.frames), y = D.concat(b.frames); let same = x.length === y.length; for (let k = 0; same && k < x.length; k++) if (x[k] !== y[k]) same = false; return { identical: same, maxDiff: same ? 0 : 1 }; }
    const color = i.spp === 3, mask = stored < bits ? (2 ** stored) - 1 : null;
    let maxDiff = 0, se = 0, n = 0, peak = color ? 255 : (2 ** stored) - 1;
    for (let f = 0; f < a.frames.length; f++) {
      const x = interleave(a.frames[f], Object.assign({}, a.info, { bits })), y = interleave(b.frames[f], Object.assign({}, b.info, { bits }));
      const dx = new DataView(x.buffer, x.byteOffset, x.byteLength), dy = new DataView(y.buffer, y.byteOffset, y.byteLength);
      const count = Math.min(x.length, y.length) / bytes;
      if (Math.abs(x.length - y.length) > 1) return { identical: false, maxDiff: Infinity, note: 'frame size differs' };
      for (let p = 0; p < count; p++) {
        let u, v;
        if (bytes === 1) { u = x[p]; v = y[p]; } else if (bytes === 2) { u = dx.getUint16(p * 2, true); v = dy.getUint16(p * 2, true); } else { u = dx.getUint32(p * 4, true); v = dy.getUint32(p * 4, true); }
        if (mask != null) { u &= mask; v &= mask; }
        if (i.signed && stored < 32) { const sh = 32 - stored; u = (u << sh) >> sh; v = (v << sh) >> sh; }
        const d = Math.abs(u - v); if (d > maxDiff) maxDiff = d; se += d * d; n++;
      }
    }
    const mse = se / Math.max(1, n);
    return { identical: maxDiff === 0, maxDiff, psnr: mse === 0 ? Infinity : 10 * Math.log10(peak * peak / mse), withinStored: mask != null };
  }

  return { UID, TARGETS, TS_NAME, NATIVE, DECODER, loadCodecs, setCodecs, codecsReady, needsCodecs, decodeFrames, transcode, verify, imageInfo };
});
