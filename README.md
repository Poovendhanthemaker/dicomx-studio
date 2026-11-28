# DICOMx Studio

**Explore, edit and anonymise DICOM metadata in the browser.** Part of [NMCalc](https://nmcalc.com).
Live at **https://dicom.nmcalc.com**

DICOMx Studio is a static web app. Files are read and written entirely inside your browser: nothing is uploaded, and there is no server.

## Features

- **Open anything:** single files, several files, a folder, a patient CD/DVD (DICOMDIR layouts, files without extensions, vendor extras), or a .zip archive. Files are recognised by their content, not their names.
- **Explore:** every element, including sequences and private tags, with search, a changed-only filter and CSV export.
- **Edit:** set, add or delete elements in one file or in all selected files.
  - Only the changed elements are rewritten. Everything else, including the pixel data and the transfer syntax, is copied byte for byte.
  - Tags that define the image (rows, columns, bit depth, photometric interpretation, transfer syntax, pixel data) are locked.
  - Every saved file is re-read and compared with the original before it is offered to you.
- **Anonymise** following DICOM PS3.15 Annex E (Basic Application Level Confidentiality Profile and its options).
  - *Clinical / teaching* (default): new patient name, ID and UIDs. Real dates are kept, and private tags are kept but scrubbed of patient identifiers.
  - *TCIA research*: the profile and options used by The Cancer Imaging Archive. Dates are shifted per patient, patient characteristics are kept and private tags are removed.
  - *DICOM Basic*: the strictest profile, with no options.
  - Every option and every individual tag can be overridden.
  - UIDs are replaced consistently across the whole batch. `PatientIdentityRemoved` and the de-identification method codes are recorded.
  - Each output is checked for leftover identifiers, and the pixel data is verified as unchanged.
  - An optional ID key (CSV) maps new IDs back to originals. Keep it secure.
- **Reversible anonymisation (pseudonymisation):** you can save a re-identification key along with the anonymised data.
  - *What it holds:* the original fields you choose (name, hospital number, birth date, sex, age, study date and time, accession number, description, referring physician, institution), each patient's new ID, the date shift, and optionally every original UID.
  - *Formats:* it comes as a readable CSV and a JSON key file. The JSON key can be password-protected with AES-256-GCM, using a key derived by PBKDF2-SHA256 over 310,000 iterations.
  - *Re-identify mode:* loads anonymised files and the key, then restores the stored fields, moves shifted dates back and restores the original UIDs (including in the DICOMDIR). Values removed but not kept in the key cannot be restored.
- **CDs:** the DICOMDIR is rewritten to match every change. Edited values are mirrored, removed files are pruned, broken file references are repaired, and anonymised files are re-indexed under new names.
- **Save format (transfer syntax):** by default every file keeps its original format. You can also convert the selected files to:
  - *Uncompressed:* Explicit VR Little Endian, Implicit VR Little Endian, or Explicit VR Big Endian (retired).
  - *Lossless compression:* RLE, JPEG Lossless (Process 14 SV1), JPEG-LS Lossless or JPEG 2000 Lossless.
  - *Lossy compression:* JPEG Baseline (8-bit images only) or JPEG 2000. These change pixel values and ask for confirmation first. Converted images get the lossy-compression flags and a new SOP Instance UID, as the standard requires.

  Every converted file is decoded again and compared with the source: every header value, and every pixel value (exact for lossless, largest change and PSNR for lossy). A file that fails the check is saved in its original format instead. Files without a DICOM file header get a standard Part 10 header (preamble and File Meta Information) when converted. The codecs (about 5 MB) are loaded only when a conversion or a compressed preview needs them.
- **Export** selected series to **NIfTI-1** (.nii / .nii.gz), **NRRD**, **MetaImage** (.mha) or **Interfile 3.3** (.hdr + .img, the classic nuclear medicine format).
  - Each export carries voxel size and patient orientation. Single-frame series are sorted along the slice direction.
  - NM multi-frame files are split by detector and energy window, using the DICOM frame vectors.
  - Dynamic studies become 4D, with exact per-phase frame timing in a JSON file next to each volume. Interfile writes true frame groups.
  - Patient identity is left out unless you tick the option.
  - Verified with nibabel, pynrrd and SimpleITK, including oblique, sagittal, coronal and rotated orientations.
- **Standards helpers:** retired attributes are labelled in the tag list. Files without a DICOM file header (ACR-NEMA style) are flagged, with one click to add the standard header.
- **First-run guide:** a short tutorial window opens on the first visit. The ? button reopens it.
- **Viewer:** double-click an image. It offers colour maps, window/level, frame slider, cine playback, a sum-of-frames view, zoom/pan and a pixel probe.
  - Supported formats: uncompressed images, RLE, JPEG (baseline, extended, lossless), JPEG-LS, JPEG 2000, HT-JPEG 2000 and JPEG XL, using the bundled codecs.
- **Light/dark theme**, remembered per browser.

## Limits to be aware of

- **Burned-in text:** the anonymiser does not alter pixels. Text burned into an image (common in secondary captures and screenshots) is not removed, and the app warns when a file is flagged with burned-in annotation or is a secondary capture.
- **Free text:** scrubbing removes the patient's own name, ID, birth date, accession number and staff names from text fields. It cannot recognise every possible identifier, so review the preview before sharing data.
- **Not handled:** deflated transfer syntax files are not supported. Compression supports up to 16 bits per sample; 32-bit and 1-bit images can only be converted between uncompressed formats. DICOMDIR files can't be edited directly; they are rebuilt automatically.
- **No DICOM networking:** browsers cannot open DICOM (DIMSE) network connections, so there is no C-STORE/C-FIND. Export files and import them on the workstation.

## Deploying (GitHub Pages)

1. Push this folder to a repository, for example `Poovendhanthemaker/dicomx-studio`.
2. In the repository, go to **Settings → Pages**. Set Source to *Deploy from a branch*, Branch to `main` and folder to `/ (root)`, then save.
3. In Cloudflare DNS for `nmcalc.com`, add a **CNAME** record with name `dicom` and target `poovendhanthemaker.github.io`. Set Proxy status to **DNS only** (grey cloud) until GitHub has issued the certificate.
4. Back in **Settings → Pages**, check that the custom domain shows `dicom.nmcalc.com` (from the `CNAME` file). Tick **Enforce HTTPS** once it becomes available.

No build step is needed. `index.html` loads the files in `css/`, `js/` and `vendor/`.

## Project layout

```
index.html          page structure
css/style.css       NMCalc look, light and dark themes
js/core.js          DICOM parser, byte-preserving writer, edit operations, verification, zip writer
js/anon.js          PS3.15 de-identification engine and presets
js/anon-table.js    PS3.15 Table E.1-1 (generated)
js/reid.js          re-identification key (with optional encryption) and restore
js/dicomdir.js      DICOMDIR reader and rewriter
js/transcode.js     transfer syntax conversion and its verification
js/export.js        NIfTI / NRRD / MetaImage / Interfile export
js/pixels.js        pixel decoding and colour maps for the viewer
js/app.js           user interface
js/dictdata.js      tag dictionary (generated)
vendor/fflate.min.js  zip reading and gzip
fonts/              wordmark fonts (Fredoka, Pacifico)
vendor/dcmjs*.js, vendor/dcmjs-native-codecs.wasm  image codecs (loaded on demand)
```

## Disclaimer

DICOMx Studio is provided as-is for research, teaching and workflow support. It is not a medical device. Always check anonymised data before sharing it, and follow your institution's data-protection rules.

## Licence

DICOMx Studio is released under the MIT License (see `LICENSE`). Included third-party components keep their own licences; see `THIRD_PARTY_NOTICES.md`.
