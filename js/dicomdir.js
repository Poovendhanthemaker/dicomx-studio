/* DICOMx Studio: keep a DICOMDIR (DICOM media index) consistent with edited / anonymised / removed files. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.DDIR = factory(root.DCM);
})(this, function (D) {
  'use strict';
  const T = { FIRST: 0x00041200, LAST: 0x00041202, SEQ: 0x00041220, NEXT: 0x00041400, INUSE: 0x00041410, LOWER: 0x00041420, TYPE: 0x00041430, FILEID: 0x00041500, RCLASS: 0x00041510, RINST: 0x00041511, RTS: 0x00041512, FSID: 0x00041130, DESC: 0x00041141 };

  function ul(n) { return n && n.value && n.value.length >= 4 ? new DataView(n.value.buffer, n.value.byteOffset, 4).getUint32(0, true) : 0; }
  function isDicomdir(file) {
    const sop = D.getNode(file.metaCont, 0x00020002);
    if (sop && D.decodeText(sop.value, 'UI', file.charset) === '1.2.840.10008.1.3.10') return true;
    return !!D.getNode(file.root, T.SEQ);
  }

  /* Read the record tree. Returns {seq, records:[{item, type, fileId, children, parent}], roots} */
  function readTree(file) {
    const seq = D.getNode(file.root, T.SEQ);
    if (!seq || !seq.items) throw new Error('This DICOMDIR has no Directory Record Sequence.');
    const byOff = new Map();
    const recs = seq.items.map(it => {
      const r = { item: it, type: D.getStr(file, it, T.TYPE).trim(), fileId: D.getStr(file, it, T.FILEID).split('\\').map(s => s.trim()).filter(Boolean), children: [], parent: null, removed: false, off: it.start };
      byOff.set(it.start, r); return r;
    });
    const chain = (off, parent, guard) => {
      const out = [];
      while (off && guard.n++ < 1e6) {
        const r = byOff.get(off);
        if (!r || r.visited) break;
        r.visited = true; r.parent = parent; out.push(r);
        r.children = chain(ul(D.getNode(r.item, T.LOWER)), r, guard);
        off = ul(D.getNode(r.item, T.NEXT));
      }
      return out;
    };
    const guard = { n: 0 };
    const roots = chain(ul(D.getNode(file.root, T.FIRST)), null, guard);
    const orphans = recs.filter(r => !r.visited);
    return { seq, records: recs, roots, orphans };
  }

  /* Summary for display */
  function summarize(file) {
    const t = readTree(file);
    const count = {}; for (const r of t.records) count[r.type] = (count[r.type] || 0) + 1;
    return { count, orphans: t.orphans.length, fileSetId: D.getStr(file, file.root, T.FSID) };
  }

  const CS_OK = /^[A-Z0-9_]{1,8}$/;
  /*
   * Rewrite a DICOMDIR.
   * opts.dirPrefix   folder (relative, '/'-separated, may be '') that contains the DICOMDIR
   * opts.resolve(pathLower, sopUID) -> output entry or null. Entry: {outPath, file (parsed output), removed}
   * opts.anon        if set: {scrub(file, item), fileSetId}
   * Returns {bytes, report}
   */
  function rewrite(file, opts) {
    const report = { kept: 0, removed: 0, repaired: 0, updatedFields: 0, notes: [] };
    const tree = readTree(file);
    if (tree.orphans.length) report.notes.push(tree.orphans.length + ' unlinked record(s) in the original DICOMDIR were dropped.');
    for (const o of tree.orphans) { o.removed = true; o.item.deleted = true; }
    const enc = (s) => s;
    const prefix = opts.dirPrefix ? opts.dirPrefix.replace(/\/+$/, '') + '/' : '';

    // 1. resolve file-referencing records
    const leafInfo = new Map();
    for (const r of tree.records) {
      if (r.removed || !r.fileId.length) continue;
      const rel = (prefix + r.fileId.join('/')).toLowerCase();
      const sop = D.getStr(file, r.item, T.RINST).trim();
      const ent = opts.resolve(rel, sop);
      if (!ent || ent.removed) { r.removed = true; report.removed++; continue; }
      leafInfo.set(r, ent);
      // path repair / rename
      let outRel = ent.outPath;
      if (prefix && outRel.toLowerCase().startsWith(prefix.toLowerCase())) outRel = outRel.slice(prefix.length);
      else if (prefix) outRel = null;
      if (outRel != null) {
        const parts = outRel.split('/');
        const want = parts.map(p => p.toUpperCase());
        if (want.join('/') !== r.fileId.join('/').toUpperCase() || parts.join('/') !== r.fileId.join('/')) {
          if (parts.every(p => CS_OK.test(p)) && parts.length <= 8) {
            D.setText(file, D.getNode(r.item, T.FILEID), parts.join('\\'));
            report.repaired++;
          } else report.notes.push('Could not point a record at ' + outRel + ': DICOMDIR file names must be 8 characters or fewer, using A-Z, 0-9 and _.');
        }
      }
    }
    // 2. prune empty parents (only standard hierarchy levels)
    const PRUNE = new Set(['PATIENT', 'STUDY', 'SERIES']);
    const prune = (list) => {
      for (const r of list) {
        if (r.removed) continue;
        prune(r.children);
        if (PRUNE.has(r.type) && r.children.length && r.children.every(c => c.removed)) { r.removed = true; }
      }
    };
    prune(tree.roots);
    for (const r of tree.records) if (r.removed) r.item.deleted = true;

    // 3. mirror values from the output file into each record (and parent records)
    const firstLeaf = (r) => { if (leafInfo.has(r)) return leafInfo.get(r); for (const c of r.children) { if (c.removed) continue; const x = firstLeaf(c); if (x) return x; } return null; };
    for (const r of tree.records) {
      if (r.removed) continue;
      report.kept++;
      const ent = firstLeaf(r);
      if (!ent || !ent.file) { if (opts.anon) opts.anon.scrub(file, r.item, null); continue; }
      const f = ent.file;
      const textOk = (f.mode.le);
      for (const n of r.item.children.slice()) {
        if (n.deleted || (n.tag >>> 16) === 0x0004) continue;
        const src = D.getNode(f.root, n.tag);
        const wanted = opts.anon || !ent.changed || ent.changed.has(n.tag >>> 0);
        if (!wanted) continue;
        if (src && src.value && !src.items && D.TEXT_VRS.has(n.vr) && D.TEXT_VRS.has(src.vr === 'UN' ? n.vr : src.vr) && textOk) {
          if (!eq(src.value, n.value)) { D.setBytes(n, src.value.slice()); report.updatedFields++; }
        } else if (opts.anon) {
          opts.anon.scrubOne(file, r.item, n, !!src);
        }
      }
      if (opts.anon) opts.anon.scrub(file, r.item, f);
      if (leafInfo.has(r)) {
        const map = [[T.RINST, 0x00080018], [T.RCLASS, 0x00080016]];
        for (const [rt, ft] of map) {
          const rn = D.getNode(r.item, rt), s = D.getStr(f, f.root, ft);
          if (rn && s && D.getStr(file, r.item, rt).trim() !== s.trim()) { D.setText(file, rn, s); report.updatedFields++; }
        }
        const rts = D.getNode(r.item, T.RTS), ts = f.tsUID;
        if (rts && ts && D.getStr(file, r.item, T.RTS).trim() !== ts) { D.setText(file, rts, ts); report.updatedFields++; }
      }
    }
    if (opts.anon) {
      const fs = D.getNode(file.root, T.FSID); if (fs) D.setText(file, fs, opts.anon.fileSetId || '');
      const ds = D.getNode(file.root, T.DESC); if (ds) D.removeNode(ds);
      for (const t of [0x00041142]) { const n = D.getNode(file.root, t); if (n) D.removeNode(n); }
    }
    D.setBytes(tree.seq, null); tree.seq.value = null; // ensure seq is dirty (value unused for SQ)

    // 4. compute links between remaining records (by original identity)
    const alive = (list) => list.filter(r => !r.removed);
    const link = new Map(); // record -> {next, lower}
    const relink = (list) => {
      const a = alive(list);
      a.forEach((r, i) => { link.set(r, { next: a[i + 1] || null, lower: alive(r.children)[0] || null }); relink(r.children); });
      return a;
    };
    const rootsAlive = relink(tree.roots);

    // 5. serialize, then patch offsets in place (UL values have fixed size, so lengths do not move)
    const out = D.concat(D.serialize(file));
    const p2 = D.parseFile(out);
    const seq2 = D.getNode(p2.root, T.SEQ);
    const remaining = tree.seq.items.filter(it => !it.deleted);
    if (seq2.items.length !== remaining.length) throw new Error('DICOMDIR rebuild failed: record count mismatch.');
    const newStart = new Map();
    remaining.forEach((it, i) => newStart.set(it, seq2.items[i].start));
    const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
    const put = (node, val) => { if (!node || !node.value || node.value.length < 4) return false; dv.setUint32(node.start + node.hdr, val >>> 0, true); return true; };
    const recOf = new Map(tree.records.map(r => [r.item, r]));
    remaining.forEach((it, i) => {
      const r = recOf.get(it), l = link.get(r) || { next: null, lower: null };
      const it2 = seq2.items[i];
      put(D.getNode(it2, T.NEXT), l.next ? newStart.get(l.next.item) : 0);
      put(D.getNode(it2, T.LOWER), l.lower ? newStart.get(l.lower.item) : 0);
    });
    put(D.getNode(p2.root, T.FIRST), rootsAlive[0] ? newStart.get(rootsAlive[0].item) : 0);
    put(D.getNode(p2.root, T.LAST), rootsAlive.length ? newStart.get(rootsAlive[rootsAlive.length - 1].item) : 0);
    return { bytes: out, report };
  }
  function eq(a, b) { if (!a || !b || a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }

  /* Independent check: walk the rewritten DICOMDIR like a reader would. */
  function check(bytes, exists) {
    const f = D.parseFile(bytes), t = readTree(f), problems = [];
    const visit = (list) => { for (const r of list) { if (r.fileId.length && !exists(r.fileId.join('/'))) problems.push('Record points to a missing file: ' + r.fileId.join('\\')); visit(r.children); } };
    visit(t.roots);
    if (t.orphans.length) problems.push(t.orphans.length + ' record(s) are not linked into the hierarchy.');
    const leaves = t.records.filter(r => r.fileId.length).length;
    return { ok: !problems.length, problems, leaves, records: t.records.length };
  }

  return { isDicomdir, readTree, summarize, rewrite, check, T };
});
