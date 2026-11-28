/* DICOMx Studio: pixel decoding for the simple viewer (read-only; never alters file bytes). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.PIX = factory(root.DCM);
})(this, function (D) {
  const TX = (typeof window !== 'undefined' && window.TX) || (typeof globalThis !== 'undefined' && globalThis.TX) || undefined;
  'use strict';
  const UNCOMPRESSED = new Set(['1.2.840.10008.1.2', '1.2.840.10008.1.2.1', '1.2.840.10008.1.2.2', '1.2.840.10008.1.2.1.98']);
  const JPEG_BASELINE = new Set(['1.2.840.10008.1.2.4.50']);
  const RLE = '1.2.840.10008.1.2.5';
  const TS_LABEL = { '1.2.840.10008.1.2.4.51': 'JPEG Extended', '1.2.840.10008.1.2.4.57': 'JPEG Lossless', '1.2.840.10008.1.2.4.70': 'JPEG Lossless', '1.2.840.10008.1.2.4.80': 'JPEG-LS', '1.2.840.10008.1.2.4.81': 'JPEG-LS', '1.2.840.10008.1.2.4.90': 'JPEG 2000', '1.2.840.10008.1.2.4.91': 'JPEG 2000' };

  function info(f) {
    const r = f.root, n = (t, d) => { const v = D.getNums(f, r, t); return v.length ? v[0] : d; };
    const s = (t) => D.getStr(f, r, t).trim();
    const px = D.getNode(r, 0x7FE00010);
    const i = {
      rows: n(0x00280010, 0), cols: n(0x00280011, 0), frames: Math.max(1, Math.round(n(0x00280008, 1)) || 1),
      spp: n(0x00280002, 1), bits: n(0x00280100, 16), stored: n(0x00280101, 0), signed: n(0x00280103, 0) === 1,
      planar: n(0x00280006, 0), photo: s(0x00280004).toUpperCase() || 'MONOCHROME2',
      slope: n(0x00281053, 1) || 1, intercept: n(0x00281052, 0),
      wc: D.getNums(f, r, 0x00281050)[0], ww: D.getNums(f, r, 0x00281051)[0],
      ts: f.tsUID || '1.2.840.10008.1.2', px, le: f.mode.le,
      spacing: D.getNums(f, r, 0x00280030), frameTimeMs: n(0x00181063, 0) || n(0x00181242, 0) || 0,
      modality: s(0x00080060)
    };
    if (!i.stored) i.stored = i.bits;
    return i;
  }

  function fragments(f, node) {
    // encapsulated: item list after the element header
    const u8 = f.u8, dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), le = f.mode.le;
    let p = node.start + node.hdr; const out = [];
    while (p + 8 <= node.end) {
      const g = dv.getUint16(p, le), e = dv.getUint16(p + 2, le), len = dv.getUint32(p + 4, le);
      if (g === 0xFFFE && e === 0xE0DD) break;
      out.push(u8.subarray(p + 8, p + 8 + len)); p += 8 + len;
    }
    return out; // [0] is the basic offset table
  }
  function framesFromFragments(f, i) {
    const frs = fragments(f, i.px); const bot = frs.shift() || new Uint8Array(0);
    if (frs.length === i.frames) return frs;
    if (bot.length >= 4 * i.frames && i.frames > 1) {
      // use offset table to group fragments
      const dv = new DataView(bot.buffer, bot.byteOffset, bot.byteLength);
      const offs = []; for (let k = 0; k < i.frames; k++) offs.push(dv.getUint32(k * 4, true));
      const out = []; let pos = 0, cur = [], idx = 0; const starts = [];
      for (const fr of frs) { starts.push(pos); pos += 8 + fr.length; }
      for (let k = 0; k < i.frames; k++) {
        const a = offs[k], b = k + 1 < i.frames ? offs[k + 1] : Infinity;
        out.push(D.concat(frs.filter((fr, j) => starts[j] >= a && starts[j] < b)));
      }
      return out;
    }
    if (i.frames === 1) return [D.concat(frs)];
    return frs.slice(0, i.frames);
  }

  function rleDecode(buf, i) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const nseg = dv.getUint32(0, true), offs = []; for (let k = 0; k < nseg; k++) offs.push(dv.getUint32(4 + k * 4, true));
    const npx = i.rows * i.cols, bytesPer = i.bits / 8;
    const out = new Uint8Array(npx * i.spp * bytesPer);
    for (let s = 0; s < nseg; s++) {
      const start = offs[s], end = s + 1 < nseg ? offs[s + 1] : buf.length;
      const seg = new Uint8Array(npx); let p = start, o = 0;
      while (p < end && o < npx) {
        const n = (buf[p++] << 24) >> 24;
        if (n >= 0) { for (let k = 0; k <= n && o < npx; k++) seg[o++] = buf[p++]; }
        else if (n !== -128) { const v = buf[p++]; for (let k = 0; k < 1 - n && o < npx; k++) seg[o++] = v; }
      }
      const sample = Math.floor(s / bytesPer), byteIdx = bytesPer - 1 - (s % bytesPer);
      for (let k = 0; k < npx; k++) out[(k * i.spp + sample) * bytesPer + byteIdx] = seg[k];
    }
    return out; // little-endian interleaved
  }

  /* Returns a decoder: { info, mono:bool, frame(k) -> Promise<{data:Float32Array|Uint8ClampedArray}> , min, max } */
  async function open(f) {
    const i = info(f);
    if (!i.px) throw new Error('This file has no image (no Pixel Data element).');
    if (!i.rows || !i.cols) throw new Error('Image size (Rows/Columns) is missing.');
    const mono = i.spp === 1;
    let getRaw, le = i.le;
    if (UNCOMPRESSED.has(i.ts) && !i.px.encapsulated) {
      const v = i.px.value, fsz = i.rows * i.cols * i.spp * (i.bits / 8);
      if (i.bits === 1) throw new Error('1-bit images are not supported by the viewer.');
      if (/^YBR_(FULL_422|PARTIAL)/.test(i.photo)) throw new Error('Uncompressed ' + i.photo + ' colour images cannot be previewed. Metadata editing and anonymisation still work normally.');
      let src = v;
      if (!le && i.bits === 8 && i.px.vr === 'OW') { src = new Uint8Array(v.length); for (let q = 0; q + 1 < v.length; q += 2) { src[q] = v[q + 1]; src[q + 1] = v[q]; } }
      getRaw = (k) => src.subarray(k * fsz, (k + 1) * fsz);
      if (v.length < fsz * i.frames) i.frames = Math.max(1, Math.floor(v.length / fsz));
    } else if (i.ts === RLE) {
      const frs = framesFromFragments(f, i); le = true;
      getRaw = (k) => rleDecode(frs[k], i);
      i.planar = 0;
    } else if (JPEG_BASELINE.has(i.ts) && i.bits === 8 && !(typeof TX !== 'undefined' && TX.codecsReady())) {
      const frs = framesFromFragments(f, i);
      return jpegDecoder(i, frs);
    } else if (typeof TX !== 'undefined' && TX.DECODER[i.ts] && TX.codecsReady()) {
      const d = TX.decodeFrames(f); le = true;
      i.photo = d.info.photo; i.planar = d.info.planar;
      getRaw = (k) => d.frames[k];
      if (d.frames.length < i.frames) i.frames = d.frames.length;
    } else {
      throw new Error((TS_LABEL[i.ts] || 'This compressed format') + ' images cannot be previewed here because the image codecs could not be loaded. Metadata editing and anonymisation still work normally.');
    }
    const npx = i.rows * i.cols;
    const conv = (raw) => {
      const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      if (mono) {
        const out = new Float32Array(npx);
        const mask = i.stored < i.bits ? (2 ** i.stored) - 1 : null;
        for (let p = 0; p < npx; p++) {
          let v;
          if (i.bits === 8) v = i.signed ? (raw[p] << 24) >> 24 : raw[p];
          else if (i.bits === 16) v = i.signed ? dv.getInt16(p * 2, le) : dv.getUint16(p * 2, le);
          else if (i.bits === 32) v = i.signed ? dv.getInt32(p * 4, le) : dv.getUint32(p * 4, le);
          else v = 0;
          if (mask != null && i.bits !== 32) { v = (i.signed ? (v << (32 - i.stored)) >> (32 - i.stored) : v & mask); }
          out[p] = v * i.slope + i.intercept;
        }
        return out;
      }
      const out = new Uint8ClampedArray(npx * 4);
      const b = i.bits / 8;
      const get = (idx) => b === 1 ? raw[idx] : dv.getUint16(idx * 2, le) >> (i.bits - 8);
      for (let p = 0; p < npx; p++) {
        let r, g, bl;
        if (i.planar === 1) { r = get(p); g = get(p + npx); bl = get(p + 2 * npx); }
        else { r = get(p * 3); g = get(p * 3 + 1); bl = get(p * 3 + 2); }
        if (i.photo.startsWith('YBR_FULL')) { const y = r, cb = g - 128, cr = bl - 128; r = y + 1.402 * cr; g = y - 0.344136 * cb - 0.714136 * cr; bl = y + 1.772 * cb; }
        out[p * 4] = r; out[p * 4 + 1] = g; out[p * 4 + 2] = bl; out[p * 4 + 3] = 255;
      }
      return out;
    };
    const cache = new Map();
    const frame = async (k) => { if (!cache.has(k)) { if (cache.size > 64) cache.clear(); cache.set(k, conv(getRaw(k))); } return cache.get(k); };
    const dec = { info: i, mono, frame };
    if (mono) {
      // global range sampled over frames
      let mn = Infinity, mx = -Infinity; const step = Math.max(1, Math.floor(i.frames / 16));
      for (let k = 0; k < i.frames; k += step) { const d = await frame(k); for (let p = 0; p < d.length; p++) { const v = d[p]; if (v < mn) mn = v; if (v > mx) mx = v; } }
      dec.min = mn; dec.max = mx;
      dec.sum = async () => { const s = new Float32Array(npx); for (let k = 0; k < i.frames; k++) { const d = await frame(k); for (let p = 0; p < npx; p++) s[p] += d[p]; } return s; };
    }
    return dec;
  }

  function jpegDecoder(i, frs) {
    const npx = i.rows * i.cols;
    const decodeOne = async (k) => {
      const bmp = await createImageBitmap(new Blob([frs[k]], { type: 'image/jpeg' }));
      const c = (typeof OffscreenCanvas !== 'undefined') ? new OffscreenCanvas(i.cols, i.rows) : Object.assign(document.createElement('canvas'), { width: i.cols, height: i.rows });
      const ctx = c.getContext('2d'); ctx.drawImage(bmp, 0, 0);
      const rgba = ctx.getImageData(0, 0, i.cols, i.rows).data;
      if (i.spp !== 1) return new Uint8ClampedArray(rgba);
      const out = new Float32Array(npx); for (let p = 0; p < npx; p++) out[p] = rgba[p * 4];
      return out;
    };
    const cache = new Map();
    const frame = async (k) => { if (!cache.has(k)) cache.set(k, await decodeOne(k)); return cache.get(k); };
    const dec = { info: i, mono: i.spp === 1, frame, min: 0, max: 255 };
    if (dec.mono) dec.sum = async () => { const s = new Float32Array(npx); for (let k = 0; k < i.frames; k++) { const d = await frame(k); for (let p = 0; p < npx; p++) s[p] += d[p]; } return s; };
    return dec;
  }

  /* ---------- colour maps ---------- */
  function ramp(stops) {
    const lut = new Uint8Array(256 * 3);
    for (let x = 0; x < 256; x++) {
      const t = x / 255; let k = 0; while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
      const [t0, r0, g0, b0] = stops[k], [t1, r1, g1, b1] = stops[k + 1], u = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
      lut[x * 3] = r0 + (r1 - r0) * u; lut[x * 3 + 1] = g0 + (g1 - g0) * u; lut[x * 3 + 2] = b0 + (b1 - b0) * u;
    }
    return lut;
  }
  const LUTS = {
    'Grey': ramp([[0, 0, 0, 0], [1, 255, 255, 255]]),
    'Inverted grey': ramp([[0, 255, 255, 255], [1, 0, 0, 0]]),
    'Hot iron': ramp([[0, 0, 0, 0], [0.33, 170, 0, 0], [0.66, 255, 140, 0], [1, 255, 255, 255]]),
    'Hot metal': ramp([[0, 0, 0, 0], [0.4, 180, 30, 0], [0.7, 255, 170, 30], [0.9, 255, 240, 160], [1, 255, 255, 255]]),
    'Rainbow': ramp([[0, 0, 0, 0], [0.15, 80, 0, 160], [0.3, 0, 0, 255], [0.45, 0, 200, 255], [0.6, 0, 220, 0], [0.75, 255, 255, 0], [0.9, 255, 80, 0], [1, 255, 255, 255]]),
    'Spectrum': ramp([[0, 0, 0, 128], [0.125, 0, 0, 255], [0.375, 0, 255, 255], [0.625, 255, 255, 0], [0.875, 255, 0, 0], [1, 128, 0, 0]]),
    'Cool': ramp([[0, 0, 0, 0], [0.5, 0, 120, 255], [1, 220, 255, 255]]),
    'Green fire': ramp([[0, 0, 0, 0], [0.4, 0, 120, 30], [0.75, 140, 255, 60], [1, 255, 255, 220]])
  };

  /* Render mono data with window/level + LUT into RGBA */
  function render(data, w, h, wc, ww, lutName, out) {
    const lut = LUTS[lutName] || LUTS.Grey;
    const lo = wc - ww / 2, sc = 255 / Math.max(ww, 1e-9);
    const o = out || new Uint8ClampedArray(w * h * 4);
    for (let p = 0, n = w * h; p < n; p++) {
      let x = (data[p] - lo) * sc; x = x < 0 ? 0 : x > 255 ? 255 : x | 0;
      o[p * 4] = lut[x * 3]; o[p * 4 + 1] = lut[x * 3 + 1]; o[p * 4 + 2] = lut[x * 3 + 2]; o[p * 4 + 3] = 255;
    }
    return o;
  }
  return { open, info, render, LUTS };
});
