/* DICOMx Studio: export image series to NIfTI-1, NRRD, MetaImage and Interfile 3.3. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'), require('./transcode.js'));
  else root.EXP = factory(root.DCM, root.TX);
})(this, function (D, TX) {
  'use strict';

  const FORMATS = [
    { id: 'nii', name: 'NIfTI-1 (.nii)', ext: 'nii', note: 'Neuroimaging and research tools: FSL, SPM, ITK-SNAP, 3D Slicer, MATLAB, Python (nibabel).' },
    { id: 'niigz', name: 'NIfTI-1 compressed (.nii.gz)', ext: 'nii.gz', note: 'Same as NIfTI, gzip-compressed.' },
    { id: 'nrrd', name: 'NRRD (.nrrd)', ext: 'nrrd', note: '3D Slicer, ITK, Python (pynrrd). Keeps DICOM patient (LPS) orientation exactly.' },
    { id: 'mha', name: 'MetaImage (.mha)', ext: 'mha', note: 'ITK, SimpleITK, 3D Slicer, elastix.' },
    { id: 'interfile', name: 'Interfile 3.3 (.hdr + .img)', ext: 'hdr', note: 'Classic nuclear medicine format: many NM workstations, STIR, ImageJ.' }
  ];

  /* ---------- helpers ---------- */
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function nums(f, cont, tag) { return D.getNums(f, cont, tag); }
  function str(f, cont, tag) { return D.getStr(f, cont, tag).trim(); }
  function geomOf(f) {
    // NM keeps orientation/position inside the Detector Information Sequence
    let iop = nums(f, f.root, 0x00200037), ipp = nums(f, f.root, 0x00200032);
    if (iop.length !== 6 || ipp.length !== 3) {
      const det = D.getNode(f.root, 0x00540022);
      if (det && det.items && det.items[0]) {
        const it = det.items[0];
        if (iop.length !== 6) iop = nums(f, it, 0x00200037);
        if (ipp.length !== 3) ipp = nums(f, it, 0x00200032);
      }
    }
    return { iop: iop.length === 6 ? iop : null, ipp: ipp.length === 3 ? ipp : null };
  }
  const FRAME_KIND = {
    0x00181063: 'time', 0x00181065: 'time', 0x00540080: 'slice', 0x00540090: 'angle', 0x00540020: 'detector', 0x00540010: 'energy',
    0x00540070: 'timeslot', 0x00540050: 'rotation', 0x00540060: 'rrinterval', 0x00540100: 'timeslice', 0x00540030: 'phase'
  };

  /* NM multi-frame: split frames by energy window / detector / rotation / R-R interval, and find what the remaining frames index */
  const VEC = { 0x00540010: 'energy', 0x00540020: 'detector', 0x00540030: 'phase', 0x00540050: 'rotation', 0x00540060: 'rrinterval', 0x00540070: 'timeslot', 0x00540080: 'slice', 0x00540090: 'angle', 0x00540100: 'timeslice' };
  const SPLIT = ['energy', 'detector', 'rotation', 'rrinterval'];
  const LABEL = { energy: 'energy window', detector: 'detector', rotation: 'rotation', rrinterval: 'R-R interval' };
  function frameVectors(f, n) {
    const fip = D.getNode(f.root, 0x00280009), ptrs = [];
    if (fip && fip.value) { const dv = new DataView(fip.value.buffer, fip.value.byteOffset, fip.value.byteLength); for (let k = 0; k + 4 <= fip.value.length; k += 4) ptrs.push(((dv.getUint16(k, f.mode.le) << 16) | dv.getUint16(k + 2, f.mode.le)) >>> 0); }
    const vecs = {};
    for (const p of ptrs) {
      if (VEC[p]) { const v = nums(f, f.root, p); if (v.length === n) vecs[VEC[p]] = v; }
      else if (p === 0x3004000C) { const v = nums(f, f.root, p); if (v.length === n) vecs.offset = v; }
    }
    return { ptrs, vecs };
  }
  function frameGroups(f, n) {
    const { ptrs, vecs } = frameVectors(f, n);
    const split = SPLIT.filter(k => vecs[k] && new Set(vecs[k]).size > 1);
    const groups = new Map();
    for (let i = 0; i < n; i++) {
      const key = split.map(k => vecs[k][i]).join('|');
      if (!groups.has(key)) groups.set(key, { label: split.map(k => LABEL[k] + ' ' + vecs[k][i]).join(', '), idx: [] });
      groups.get(key).idx.push(i);
    }
    let inner = 'stack';
    if (vecs.slice) inner = 'slice'; else if (vecs.offset) inner = 'offset'; else if (vecs.phase || vecs.timeslice) inner = 'time';
    else if (vecs.timeslot) inner = 'gated'; else if (vecs.angle) inner = 'angle';
    else if (ptrs.includes(0x00181063) || ptrs.includes(0x00181065)) inner = 'time';
    else if (ptrs.length === 0 && n > 1 && D.getNode(f.root, 0x52009230)) inner = 'slice';
    // per-frame durations for dynamic studies (Phase Information Sequence)
    let durs = null;
    const phases = D.getNode(f.root, 0x00540032);
    if (inner === 'time' && phases && phases.items && phases.items.length && vecs.phase) {
      const pd = phases.items.map(it => nums(f, it, 0x00181242)[0] || 0);
      durs = vecs.phase.map(p => pd[p - 1] || 0);
    } else if (inner === 'time') {
      const ft = nums(f, f.root, 0x00181063)[0] || nums(f, f.root, 0x00181242)[0];
      if (ft) durs = new Array(n).fill(ft);
    }
    // order frames inside each group by their index vector (slices / time slices / angles / slots), stable
    const orderKey = inner === 'slice' ? vecs.slice : inner === 'gated' ? vecs.timeslot : inner === 'angle' ? vecs.angle : (vecs.timeslice && !vecs.phase) ? vecs.timeslice : null;
    for (const g of groups.values()) {
      if (orderKey) g.idx.sort((a, b) => orderKey[a] - orderKey[b] || a - b);
      g.durationsMs = durs ? g.idx.map(i => durs[i]) : null;
    }
    return { groups: Array.from(groups.values()), inner, vecs, split };
  }

  /* Read frames of one file as Float32/typed values with rescale applied */
  function framesOf(f) {
    const d = TX.decodeFrames(f), i = d.info;
    if (i.spp !== 1) throw new Error('Colour images cannot be exported to these formats.');
    if (i.bits === 1) throw new Error('1-bit images cannot be exported.');
    let slope = nums(f, f.root, 0x00281053)[0] || 1, icpt = nums(f, f.root, 0x00281052)[0] || 0;
    const dgs = nums(f, f.root, 0x3004000E)[0];
    if (dgs && str(f, f.root, 0x00080060) === 'RTDOSE') { slope = dgs; icpt = 0; }
    const n = i.rows * i.cols, mask = i.stored < i.bits ? (2 ** i.stored) - 1 : null, sh = 32 - i.stored;
    const out = d.frames.map(fr => {
      const v = new Float64Array(n), dv = new DataView(fr.buffer, fr.byteOffset, fr.byteLength);
      for (let p = 0; p < n; p++) {
        let x;
        if (i.bits === 8) x = fr[p]; else if (i.bits === 16) x = dv.getUint16(p * 2, true); else x = dv.getUint32(p * 4, true);
        if (mask != null) x &= mask;
        if (i.signed) x = i.stored < 32 ? (x << sh) >> sh : x | 0;
        v[p] = x;
      }
      return v;
    });
    return { frames: out, rows: i.rows, cols: i.cols, slope, icpt, signed: i.signed, bits: i.bits, stored: i.stored };
  }

  /*
   * Build a volume from a group of parsed files belonging to one series.
   * Returns { nx, ny, nz, nt, data(Float64Array, x fastest), spacing[4], origin[3], dirs[3][3] (LPS unit vectors), kind, frameTimesMs, notes, meta }
   */
  function buildVolumes(files) {
    const notes = [];
    if (!files.length) throw new Error('No files.');
    const f0 = files[0];
    const modality = str(f0, f0.root, 0x00080060);
    const ps = nums(f0, f0.root, 0x00280030); // [row spacing, column spacing]
    const dr = ps[0] || 1, dc = ps[1] || ps[0] || 1;
    if (ps.length < 2) notes.push('No Pixel Spacing in the file: 1 mm pixels assumed.');
    let vol;
    if (files.length === 1) {
      const f = f0, fr = framesOf(f), g = geomOf(f);
      const fg = frameGroups(f, fr.frames.length);
      const r = g.iop ? norm(g.iop.slice(0, 3)) : [1, 0, 0], c = g.iop ? norm(g.iop.slice(3, 6)) : [0, 1, 0], nrm = norm(cross(r, c));
      if (!g.iop) notes.push('No image orientation in the file: identity orientation used.');
      const out = [];
      for (const grp of (fr.frames.length === 1 ? [{ label: '', idx: [0], durationsMs: null }] : fg.groups)) {
        const kind = fr.frames.length === 1 ? 'single' : fg.inner;
        const frames = grp.idx.map(i => fr.frames[i]);
        let dz = 0;
        if (kind === 'offset') { const off = grp.idx.map(i => fg.vecs.offset[i]); if (off.length > 1) dz = Math.abs(off[1] - off[0]); }
        if (kind === 'slice' || kind === 'stack' || kind === 'angle' || kind === 'gated' || kind === 'single') dz = nums(f, f.root, 0x00180088)[0] || nums(f, f.root, 0x00180050)[0] || 0;
        if (kind === 'slice' && !dz) {
          const pf = D.getNode(f.root, 0x52009230);
          if (pf && pf.items && pf.items.length > 1) {
            const pos = (it) => { const pp = D.getNode(it, 0x00209113); return pp && pp.items && pp.items[0] ? nums(f, pp.items[0], 0x00200032) : []; };
            const a2 = pos(pf.items[0]), b2 = pos(pf.items[1]);
            if (a2.length === 3 && b2.length === 3) dz = Math.abs(dot([b2[0] - a2[0], b2[1] - a2[1], b2[2] - a2[2]], nrm));
          }
        }
        if (kind === 'slice' && !dz) { dz = dr; notes.push('Slice spacing not found: pixel spacing used for slices.'); }
        const timeLike = kind === 'time' || kind === 'gated';
        const nt = timeLike ? frames.length : 1, nz = timeLike ? 1 : frames.length;
        const ft = summarizeTimes(grp.durationsMs);
        const v = {
          nx: fr.cols, ny: fr.rows, nz, nt, kind, label: grp.label,
          spacing: [dc, dr, dz || 1, nt > 1 ? ((ft.uniformMs || ft.meanMs || 1000) / 1000) : 1],
          origin: g.ipp || [0, 0, 0], dirs: [r, c, nrm], frameTimes: ft, rescale: [fr.slope, fr.icpt], src: fr, data: concatFrames(frames), notes: notes.slice()
        };
        if (nt > 1 && ft.durationsMs && !ft.uniformMs) v.notes.push('Frames have different durations (' + ft.summary + '). The volume stores the mean frame time; exact timing is in the .json file.');
        if (kind === 'angle') v.notes.push('SPECT projections: the third axis is the projection angle, not a spatial direction.');
        if (kind === 'stack' && frames.length > 1) v.notes.push('Frames are stacked along the third axis in file order.');
        if (fg.split.length) v.notes.push('This file holds several ' + fg.split.map(k => LABEL[k] + 's').join(' and ') + '; each is exported as its own volume.');
        out.push(v);
      }
      return finish(out, files, f0, modality);
    } else {
      // series of single-frame files: sort along the slice normal
      const items = files.map(f => {
        const g = geomOf(f), fr = framesOf(f);
        if (fr.frames.length !== 1) throw new Error('This series mixes multi-frame files; export each file separately.');
        return { f, g, fr, inst: nums(f, f.root, 0x00200013)[0] };
      });
      const R = items[0].fr.rows, C = items[0].fr.cols;
      if (items.some(x => x.fr.rows !== R || x.fr.cols !== C)) throw new Error('Images in this series have different sizes.');
      const g0 = items[0].g, hasGeom = items.every(x => x.g.iop && x.g.ipp);
      const r = hasGeom ? norm(g0.iop.slice(0, 3)) : [1, 0, 0], c = hasGeom ? norm(g0.iop.slice(3, 6)) : [0, 1, 0], nrm = norm(cross(r, c));
      if (hasGeom) items.sort((a, b) => dot(a.g.ipp, nrm) - dot(b.g.ipp, nrm));
      else { items.sort((a, b) => (a.inst ?? 0) - (b.inst ?? 0)); notes.push('No position information: images stacked by instance number.'); }
      let dz = 0;
      if (hasGeom && items.length > 1) {
        const gaps = []; for (let k = 1; k < items.length; k++) gaps.push(dot(items[k].g.ipp, nrm) - dot(items[k - 1].g.ipp, nrm));
        dz = gaps.reduce((s, x) => s + x, 0) / gaps.length;
        const spread = Math.max(...gaps) - Math.min(...gaps);
        if (spread > Math.max(0.01, Math.abs(dz) * 0.01)) notes.push('Slice gaps are not uniform (' + Math.min(...gaps).toFixed(2) + ' to ' + Math.max(...gaps).toFixed(2) + ' mm); the mean is used.');
        if (gaps.some(x => Math.abs(x) < 1e-6)) notes.push('Some images share the same position (possibly several time points or echoes).');
      }
      if (!dz) dz = nums(items[0].f, items[0].f.root, 0x00180088)[0] || nums(items[0].f, items[0].f.root, 0x00180050)[0] || 1;
      const slopes = new Set(items.map(x => x.fr.slope + '/' + x.fr.icpt));
      if (slopes.size > 1) notes.push('Rescale slope/intercept differ between images; each image was rescaled individually and stored as 32-bit float.');
      vol = {
        nx: C, ny: R, nz: items.length, nt: 1, kind: 'series',
        spacing: [dc, dr, Math.abs(dz) || 1, 1], origin: hasGeom ? items[0].g.ipp : [0, 0, 0], dirs: [r, c, nrm],
        frameTimes: {}, rescale: slopes.size === 1 ? [items[0].fr.slope, items[0].fr.icpt] : null
      };
      vol.data = concatFrames(items.map(x => x.fr.frames[0]));
      vol.perSlice = items.map(x => x.fr);
      vol.notes = notes; vol.label = '';
      return finish([vol], files, f0, modality);
    }
  }
  function finish(vols, files, f0, modality) {
    for (const v of vols) { v.dtype = chooseType(v, files); v.meta = technicalMeta(f0, v); v.modality = modality; }
    return vols;
  }
  function summarizeTimes(durs) {
    const out = {};
    if (!durs || !durs.length || durs.some(x => !x)) return out;
    out.durationsMs = durs;
    if (new Set(durs).size === 1) out.uniformMs = durs[0];
    out.meanMs = durs.reduce((a, b) => a + b, 0) / durs.length;
    const groups = []; for (const d of durs) { if (groups.length && groups[groups.length - 1][1] === d) groups[groups.length - 1][0]++; else groups.push([1, d]); }
    out.summary = groups.map(([c2, d]) => c2 + ' \u00D7 ' + (d / 1000) + ' s').join(', ');
    let t = 0; out.startsMs = durs.map(d => { const s0 = t; t += d; return s0; });
    return out;
  }
  function concatFrames(frames) {
    const n = frames[0].length, out = new Float64Array(n * frames.length);
    frames.forEach((fr, k) => out.set(fr, k * n));
    return out;
  }
  function chooseType(vol, files) {
    // stored raw values; decide whether rescaled values are integers within a 16-bit range
    const slope = vol.rescale ? vol.rescale[0] : null, icpt = vol.rescale ? vol.rescale[1] : null;
    let mn = Infinity, mx = -Infinity;
    const d = vol.data;
    if (vol.perSlice && !vol.rescale) {
      let k = 0; const n = vol.nx * vol.ny;
      for (const fr of vol.perSlice) { for (let p = 0; p < n; p++) d[k * n + p] = d[k * n + p] * fr.slope + fr.icpt; k++; }
      for (let p = 0; p < d.length; p++) { const v = d[p]; if (v < mn) mn = v; if (v > mx) mx = v; }
      return { name: 'float32', min: mn, max: mx };
    }
    const intSlope = Number.isInteger(slope) && Number.isInteger(icpt);
    for (let p = 0; p < d.length; p++) { const v = d[p] * slope + icpt; d[p] = v; if (v < mn) mn = v; if (v > mx) mx = v; }
    if (intSlope) {
      if (mn >= 0 && mx <= 255 && files[0] && vol.src && vol.src.bits === 8) return { name: 'uint8', min: mn, max: mx };
      if (mn >= -32768 && mx <= 32767) return { name: 'int16', min: mn, max: mx };
      if (mn >= 0 && mx <= 65535) return { name: 'uint16', min: mn, max: mx };
      if (mn >= -2147483648 && mx <= 2147483647) return { name: 'int32', min: mn, max: mx };
    }
    return { name: 'float32', min: mn, max: mx };
  }
  function technicalMeta(f, vol) {
    const r = f.root, s = (t) => str(f, r, t) || undefined, n = (t) => nums(f, r, t)[0];
    const m = {
      Modality: s(0x00080060), Manufacturer: s(0x00080070), ManufacturerModelName: s(0x00081090), SeriesDescription: s(0x0008103E),
      SOPClassUID: s(0x00080016), SeriesInstanceUID: s(0x0020000E), StudyDate: s(0x00080020), SeriesTime: s(0x00080031), AcquisitionTime: s(0x00080032),
      Units: s(0x00541001), CorrectedImage: s(0x00280051) || s(0x00280051), DecayCorrection: s(0x00541102)
    };
    const rp = D.getNode(r, 0x00540016);
    if (rp && rp.items && rp.items[0]) {
      const it = rp.items[0];
      m.Radiopharmaceutical = str(f, it, 0x00180031) || undefined;
      m.RadionuclideTotalDose_Bq = nums(f, it, 0x00181074)[0];
      m.RadiopharmaceuticalStartTime = str(f, it, 0x00181072) || undefined;
      m.RadionuclideHalfLife_s = nums(f, it, 0x00181075)[0];
      const code = D.getNode(it, 0x00540300);
      if (code && code.items && code.items[0]) m.Radionuclide = str(f, code.items[0], 0x00080104) || undefined;
    }
    m.Dimensions = [vol.nx, vol.ny, vol.nz, vol.nt];
    m.VoxelSpacing_mm = vol.spacing.slice(0, 3);
    m.Frames = vol.kind;
    if (vol.label) m.Subset = vol.label;
    if (vol.frameTimes && vol.frameTimes.durationsMs) { m.FrameDurations_ms = vol.frameTimes.durationsMs; m.FrameStarts_ms = vol.frameTimes.startsMs; }
    m.RescaleApplied = vol.rescale ? { slope: vol.rescale[0], intercept: vol.rescale[1] } : 'per image';
    if (m.Modality === 'RTDOSE') m.Units = (str(f, r, 0x30040002) || 'GY');
    for (const k of Object.keys(m)) if (m[k] === undefined || Number.isNaN(m[k])) delete m[k];
    m.ExportedBy = 'DICOMx Studio (NMCalc)';
    return m;
  }

  /* ---------- typed output ---------- */
  const DT = {
    uint8: { nifti: 2, bytes: 1, nrrd: 'uint8', met: 'MET_UCHAR', inter: ['unsigned integer', 1], arr: Uint8Array },
    int16: { nifti: 4, bytes: 2, nrrd: 'int16', met: 'MET_SHORT', inter: ['signed integer', 2], arr: Int16Array },
    uint16: { nifti: 512, bytes: 2, nrrd: 'uint16', met: 'MET_USHORT', inter: ['unsigned integer', 2], arr: Uint16Array },
    int32: { nifti: 8, bytes: 4, nrrd: 'int32', met: 'MET_INT', inter: ['signed integer', 4], arr: Int32Array },
    float32: { nifti: 16, bytes: 4, nrrd: 'float', met: 'MET_FLOAT', inter: ['short float', 4], arr: Float32Array }
  };
  function typed(vol) {
    const t = DT[vol.dtype.name], a = new t.arr(vol.data.length);
    if (vol.dtype.name === 'float32') a.set(vol.data); else for (let p = 0; p < vol.data.length; p++) a[p] = Math.round(vol.data[p]);
    return new Uint8Array(a.buffer);   // little-endian on all supported browsers
  }

  /* ---------- NIfTI-1 ---------- */
  function quatern(R) {
    // R: 3x3 rotation (columns = axis directions), returns [b,c,d,qfac] per nifti1_io mat44_to_quatern
    let r = R.map(row => row.slice());
    let det = r[0][0] * (r[1][1] * r[2][2] - r[1][2] * r[2][1]) - r[0][1] * (r[1][0] * r[2][2] - r[1][2] * r[2][0]) + r[0][2] * (r[1][0] * r[2][1] - r[1][1] * r[2][0]);
    let qfac = 1;
    if (det < 0) { qfac = -1; for (let i = 0; i < 3; i++) r[i][2] = -r[i][2]; }
    const [xd, xe, xf, yd, ye, yf, zd, ze, zf] = [r[0][0], r[0][1], r[0][2], r[1][0], r[1][1], r[1][2], r[2][0], r[2][1], r[2][2]];
    // names follow nifti1_io.c: r11=xd r12=xe r13=xf / r21=yd r22=ye r23=yf / r31=zd r32=ze r33=zf
    let a = xd + ye + zf + 1, b, c, d;
    if (a > 0.5) { a = 0.5 * Math.sqrt(a); b = 0.25 * (ze - yf) / a; c = 0.25 * (xf - zd) / a; d = 0.25 * (yd - xe) / a; }
    else {
      const xx = 1 + xd - ye - zf, yy = 1 + ye - xd - zf, zz = 1 + zf - xd - ye;
      if (xx > 1) { b = 0.5 * Math.sqrt(xx); a = 0.25 * (ze - yf) / b; c = 0.25 * (xe + yd) / b; d = 0.25 * (xf + zd) / b; }
      else if (yy > 1) { c = 0.5 * Math.sqrt(yy); a = 0.25 * (xf - zd) / c; b = 0.25 * (xe + yd) / c; d = 0.25 * (yf + ze) / c; }
      else { d = 0.5 * Math.sqrt(zz); a = 0.25 * (yd - xe) / d; b = 0.25 * (xf + zd) / d; c = 0.25 * (yf + ze) / d; }
      if (a < 0) { b = -b; c = -c; d = -d; }
    }
    return [b, c, d, qfac];
  }
  function writeNifti(vol, gz, fflate) {
    const h = new ArrayBuffer(352), dv = new DataView(h), u8 = new Uint8Array(h), t = DT[vol.dtype.name];
    dv.setInt32(0, 348, true);
    const dims = vol.nt > 1 ? [4, vol.nx, vol.ny, vol.nz, vol.nt, 1, 1, 1] : [3, vol.nx, vol.ny, vol.nz, 1, 1, 1, 1];   // single images stay 3D so their position is kept
    dims.forEach((v, k) => dv.setInt16(40 + k * 2, v, true));
    dv.setInt16(70, t.nifti, true); dv.setInt16(72, t.bytes * 8, true);
    // LPS -> RAS: negate x and y
    const toRAS = (v) => [-v[0], -v[1], v[2]];
    const [r, c, n] = vol.dirs.map(toRAS), o = toRAS(vol.origin), [sx, sy, sz] = vol.spacing;
    const R = [[r[0], c[0], n[0]], [r[1], c[1], n[1]], [r[2], c[2], n[2]]];
    const [qb, qc, qd, qfac] = quatern(R);
    [qfac, sx, sy, sz, vol.spacing[3] || 1, 1, 1, 1].forEach((v, k) => dv.setFloat32(76 + k * 4, v, true));
    dv.setFloat32(108, 352, true);           // vox_offset
    dv.setFloat32(112, 1, true); dv.setFloat32(116, 0, true);   // scl_slope / inter (values already rescaled)
    u8[123] = 2 | (vol.nt > 1 ? 8 : 0);     // xyzt_units: mm, s
    dv.setFloat32(124, vol.dtype.max, true); dv.setFloat32(128, vol.dtype.min, true);   // cal_max / cal_min
    const desc = 'DICOMx Studio export ' + (vol.modality || ''); for (let k = 0; k < Math.min(79, desc.length); k++) u8[148 + k] = desc.charCodeAt(k);
    dv.setInt16(252, 1, true); dv.setInt16(254, 1, true);       // qform_code, sform_code = scanner
    [qb, qc, qd, o[0], o[1], o[2]].forEach((v, k) => dv.setFloat32(256 + k * 4, v, true));
    const rows = [[r[0] * sx, c[0] * sy, n[0] * sz, o[0]], [r[1] * sx, c[1] * sy, n[1] * sz, o[1]], [r[2] * sx, c[2] * sy, n[2] * sz, o[2]]];
    rows.forEach((row, i) => row.forEach((v, k) => dv.setFloat32(280 + i * 16 + k * 4, v, true)));
    u8.set([0x6E, 0x2B, 0x31, 0x00], 344);   // "n+1\0"
    const out = D.concat([u8, typed(vol)]);
    return gz ? fflate.gzipSync(out, { level: 6 }) : out;
  }

  /* ---------- NRRD (keeps LPS) ---------- */
  function fmt(x) { return Number.isInteger(x) ? String(x) : (+x.toPrecision(10)).toString(); }
  function vec(v) { return '(' + v.map(fmt).join(',') + ')'; }
  function writeNrrd(vol, gz, fflate) {
    const t = DT[vol.dtype.name], [r, c, n] = vol.dirs, [sx, sy, sz, st] = vol.spacing;
    const four = vol.nt > 1;
    const lines = ['NRRD0005', '# DICOMx Studio (NMCalc) export', 'type: ' + t.nrrd, 'dimension: ' + (four ? 4 : 3), 'space: left-posterior-superior',
      'sizes: ' + [vol.nx, vol.ny, four ? 1 : vol.nz].concat(four ? [vol.nt] : []).join(' '),
      'space directions: ' + [vec(r.map(x => x * sx)), vec(c.map(x => x * sy)), vec(n.map(x => x * sz))].concat(four ? ['none'] : []).join(' '),
      'kinds: domain domain domain' + (four ? ' list' : ''),
      'endian: little', 'encoding: ' + (gz ? 'gzip' : 'raw'), 'space origin: ' + vec(vol.origin)];
    if (four) lines.push('# frame duration (s): ' + fmt(st));
    const hdr = new TextEncoder().encode(lines.join('\n') + '\n\n');
    const data = typed(vol);
    return D.concat([hdr, gz ? fflate.gzipSync(data, { level: 6 }) : data]);
  }

  /* ---------- MetaImage (.mha) ---------- */
  function writeMha(vol) {
    const t = DT[vol.dtype.name], [r, c, n] = vol.dirs, four = vol.nt > 1;
    const dims = four ? 4 : 3;
    const tm = four ? [r[0], r[1], r[2], 0, c[0], c[1], c[2], 0, n[0], n[1], n[2], 0, 0, 0, 0, 1] : [r[0], r[1], r[2], c[0], c[1], c[2], n[0], n[1], n[2]];
    const lines = ['ObjectType = Image', 'NDims = ' + dims, 'BinaryData = True', 'BinaryDataByteOrderMSB = False', 'CompressedData = False',
      'TransformMatrix = ' + tm.map(fmt).join(' '), 'Offset = ' + vol.origin.concat(four ? [0] : []).map(fmt).join(' '), 'CenterOfRotation = ' + (four ? '0 0 0 0' : '0 0 0'),
      'AnatomicalOrientation = RAI', 'ElementSpacing = ' + vol.spacing.slice(0, 3).concat(four ? [vol.spacing[3]] : []).map(fmt).join(' '),
      'DimSize = ' + [vol.nx, vol.ny, four ? 1 : vol.nz].concat(four ? [vol.nt] : []).join(' '), 'ElementType = ' + t.met, 'ElementDataFile = LOCAL'];
    return D.concat([new TextEncoder().encode(lines.join('\n') + '\n'), typed(vol)]);
  }

  /* ---------- Interfile 3.3 (nuclear medicine) ---------- */
  function writeInterfile(vol, base, opts) {
    const t = DT[vol.dtype.name], [fmtName, nb] = t.inter;
    const L = [];
    const kv = (k, v) => L.push(k + ' := ' + (v == null ? '' : v));
    kv('!INTERFILE', ''); kv('!imaging modality', vol.modality === 'NM' || vol.modality === 'PT' ? 'nucmed' : (vol.modality || 'unknown').toLowerCase());
    kv('!originating system', 'DICOMx Studio (NMCalc)'); kv('!version of keys', '3.3'); kv('date of keys', '1992:01:01'); kv('conversion program', 'DICOMx Studio');
    kv('!GENERAL DATA', ''); kv('!data offset in bytes', 0); kv('!name of data file', base + '.img');
    if (opts && opts.patientName) kv('patient name', opts.patientName);
    if (opts && opts.patientId) kv('!patient ID', opts.patientId);
    kv('!study ID', (vol.meta.SeriesDescription || 'study').replace(/[^\w .-]/g, ''));
    kv('data compression', 'none'); kv('data encode', 'none');
    kv('!GENERAL IMAGE DATA', '');
    const nimg = vol.nz * vol.nt;
    const type = vol.kind === 'gated' ? 'GATED' : vol.nt > 1 ? 'Dynamic' : (vol.kind === 'slice' || vol.kind === 'series' || vol.kind === 'offset') && vol.nz > 1 ? 'Tomographic' : 'Static';
    kv('!type of data', type); kv('!total number of images', nimg); kv('imagedata byte order', 'LITTLEENDIAN');
    if (vol.meta.StudyDate) kv('study date', vol.meta.StudyDate.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1:$2:$3'));
    if (vol.meta.SeriesTime) kv('study time', vol.meta.SeriesTime.slice(0, 6).replace(/^(\d{2})(\d{2})(\d{2})$/, '$1:$2:$3'));
    if (vol.meta.Radiopharmaceutical) kv('radiopharmaceutical', vol.meta.Radiopharmaceutical);
    if (vol.meta.Radionuclide) kv('isotope name', vol.meta.Radionuclide);
    const common = () => { kv('!matrix size [1]', vol.nx); kv('!matrix size [2]', vol.ny); kv('!number format', fmtName); kv('!number of bytes per pixel', nb); kv('scaling factor (mm/pixel) [1]', fmt(vol.spacing[0])); kv('scaling factor (mm/pixel) [2]', fmt(vol.spacing[1])); };
    if (type === 'Dynamic') {
      kv('!DYNAMIC STUDY (general)', ''); kv('!number of frame groups', groupsOf(vol).length);
      groupsOf(vol).forEach((g, k) => {
        kv('!Dynamic Study (each frame group)', ''); kv('!frame group number', k + 1); common();
        kv('!number of images this frame group', g.count); kv('!image duration (sec)', fmt(g.ms / 1000)); kv('pause between images (sec)', 0); kv('!maximum pixel count', Math.round(vol.dtype.max));
      });
    } else if (type === 'Tomographic') {
      kv('!SPECT STUDY (general)', ''); common();
      kv('!SPECT STUDY (reconstructed data)', ''); kv('!number of slices', vol.nz); kv('slice thickness (pixels)', fmt(vol.spacing[2] / vol.spacing[0])); kv('centre-centre slice separation (pixels)', fmt(vol.spacing[2] / vol.spacing[0]));
      kv('!maximum pixel count', Math.round(vol.dtype.max));
    } else if (type === 'GATED') {
      kv('!GATED STUDY (general)', ''); common(); kv('!number of images in R-R interval', vol.nt);
      if (vol.frameTimes && vol.frameTimes.uniformMs) kv('!image duration (sec)', fmt(vol.frameTimes.uniformMs / 1000));
      kv('!maximum pixel count', Math.round(vol.dtype.max));
    } else {
      kv('!STATIC STUDY (General)', ''); kv('number of images/energy window', nimg);
      kv('!Static Study (each frame)', ''); kv('!image number', 1); common(); kv('!maximum pixel count', Math.round(vol.dtype.max));
      if (vol.meta.FrameDurations_ms) kv('!image duration (sec)', fmt(vol.meta.FrameDurations_ms[0] / 1000));
    }
    kv('!END OF INTERFILE', '');
    return { hdr: new TextEncoder().encode(L.join('\r\n') + '\r\n'), img: typed(vol) };
  }
  function groupsOf(vol) {
    const d = vol.frameTimes && vol.frameTimes.durationsMs;
    if (!d) return [{ count: vol.nt, ms: (vol.spacing[3] || 1) * 1000 }];
    const g = []; for (const x of d) { if (g.length && g[g.length - 1].ms === x) g[g.length - 1].count++; else g.push({ count: 1, ms: x }); }
    return g;
  }

  /* ---------- public: export one volume to files ---------- */
  function exportVolume(vol, formatId, base, fflate, opts) {
    const files = [];
    if (formatId === 'nii') files.push({ name: base + '.nii', data: writeNifti(vol, false) });
    else if (formatId === 'niigz') files.push({ name: base + '.nii.gz', data: writeNifti(vol, true, fflate) });
    else if (formatId === 'nrrd') files.push({ name: base + '.nrrd', data: writeNrrd(vol, false, fflate) });
    else if (formatId === 'mha') files.push({ name: base + '.mha', data: writeMha(vol) });
    else if (formatId === 'interfile') { const r = writeInterfile(vol, base, opts); files.push({ name: base + '.hdr', data: r.hdr }, { name: base + '.img', data: r.img }); }
    else throw new Error('Unknown export format.');
    files.push({ name: base + '.json', data: new TextEncoder().encode(JSON.stringify(Object.assign({ Format: formatId }, vol.meta), null, 2)) });
    return files;
  }
  return { FORMATS, buildVolumes, exportVolume };
});
