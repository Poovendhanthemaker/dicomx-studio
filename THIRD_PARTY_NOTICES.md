# Third-party notices

DICOMx Studio includes the following third-party material. Full licence texts are in the `licenses/` folder.

| Component | Used for | Licence |
|---|---|---|
| [fflate](https://github.com/101arrowz/fflate) 0.8.2 (`vendor/fflate.min.js`) | Reading .zip archives in the browser | MIT, see `licenses/fflate.txt` |
| [pydicom](https://github.com/pydicom/pydicom) 3.0.2 data dictionary (`js/dictdata.js`, generated) | Tag names and value representations | MIT, see `licenses/pydicom.txt` |
| [dcmjs-codecs](https://github.com/PantelisGeorgiadis/dcmjs-codecs) 0.0.8 (`vendor/dcmjs-codecs.min.js`, `vendor/dcmjs-native-codecs.wasm`) | Image compression and decompression. The WebAssembly module bundles libjpeg (IJG), OpenJPEG (BSD-2-Clause), CharLS (BSD-3-Clause), OpenJPH (BSD-2-Clause) and libjxl (BSD-3-Clause), under their own licences (see the dcmjs-codecs repository) | MIT, see `licenses/dcmjs-codecs.txt` |
| [dcmjs](https://github.com/dcmjs-org/dcmjs) 0.50.3 (`vendor/dcmjs.min.js`), which includes pako (MIT and Zlib) | Required by dcmjs-codecs | MIT, see `licenses/dcmjs.txt` |
| [Fredoka](https://github.com/hafontia-zz/Fredoka) Bold and [Pacifico](https://github.com/googlefonts/Pacifico) (`fonts/`), via Fontsource | Wordmark lettering | SIL Open Font License 1.1, see `licenses/font-fredoka-OFL.txt` and `licenses/font-pacifico-OFL.txt` |
| [innolitics/dicom-standard](https://github.com/innolitics/dicom-standard) (`js/anon-table.js`, generated) | Machine-readable DICOM PS3.15 Table E.1-1 | MIT, see `licenses/innolitics-dicom-standard.txt` |

This software is based in part on the work of the Independent JPEG Group.

The DICOM Standard is published by NEMA. DICOM® is the registered trademark of the National Electrical Manufacturers Association.
