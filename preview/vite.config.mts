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
    return code.replace(/(["'`])\/(vendor|templates)/g, "$1./$2");
  },
  // public/vendor and public/templates are deliberately NOT copied: the preview leaves out the income tools' engines.
};

export default defineConfig({
  root: `${root}preview`,
  base: "./",
  plugins: [relativeAssets],
  resolve: { alias: [{ find: /^next\/link$/, replacement: `${root}preview/shims/next-link.tsx` }, { find: /^@\//, replacement: root }] },
  define: { "process.env": "{}" },
  build: { outDir: `${root}preview/dist`, emptyOutDir: true, chunkSizeWarningLimit: 5000, assetsInlineLimit: 0 },
});
