// Copies browser-side files for the income tools (PDF reader worker, OCR engine and its English model)
// from node_modules into public/vendor, so they're served by this app and nothing is fetched from a CDN.
import { copyFileSync, mkdirSync } from "node:fs";
const out = "public/vendor";
mkdirSync(out, { recursive: true });
const files = [
  ["node_modules/pdfjs-dist/build/pdf.worker.min.js", "pdf.worker.min.js"],
  ["node_modules/tesseract.js/dist/worker.min.js", "tesseract-worker.min.js"],
  ["node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js"],
  ["node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js", "tesseract-core-lstm.wasm.js"],
  ["node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", "eng.traineddata.gz"],
];
for (const [from, to] of files) copyFileSync(from, `${out}/${to}`);
console.log(`copied ${files.length} files to ${out}`);
