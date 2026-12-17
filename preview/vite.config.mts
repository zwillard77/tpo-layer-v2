/**
 * Builds the clickable preview (preview/main.tsx) into preview/dist: plain files any static host,
 * including a claude.ai artifact, can serve. Uses relative paths throughout.
 */
import { defineConfig, type Plugin } from "vite";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

/** The app fetches its helper files from the site root ("/vendor/…"); in the preview they sit next to the page. */
const relativeAssets: Plugin = {
  name: "relative-assets",
  transform(code, id) {
    if (!/lib[\\/]income/.test(id)) return null;
    return code
      .replace(/(["'`])\/vendor\/pdf\.worker\.min\.js\1/g, `$1${PDF_WORKER_CDN}$1`)
      .replace(/(["'`])\/(vendor|templates)/g, "$1./$2");
  },
  // public/vendor and public/templates are deliberately NOT copied: the preview leaves out the income tools' engines.
  // The one exception is the PDF reader, which the preview loads from a public copy (PDF_WORKER_CDN) so the
  // Income Calculator can read uploaded PDFs. Scanned-image reading (OCR) and the MGIC export stay off in the preview.
};

/** Same version as the pdfjs-dist package the app uses (package.json). Change both together. */
const PDF_WORKER_CDN = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

export default defineConfig({
  root: `${root}preview`,
  base: "./",
  plugins: [relativeAssets],
  resolve: { alias: [{ find: /^next\/link$/, replacement: `${root}preview/shims/next-link.tsx` }, { find: /^@\//, replacement: root }] },
  define: { "process.env": "{}" },
  build: { outDir: `${root}preview/dist`, emptyOutDir: true, chunkSizeWarningLimit: 5000, assetsInlineLimit: 0 },
});
