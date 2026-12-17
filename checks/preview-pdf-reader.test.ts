/**
 * The clickable preview loads the Income Calculator's PDF reader from a public copy (cdnjs) because the preview
 * leaves out the app's own helper files. The public copy must be the same version the app uses, or the reader
 * refuses to start ("API version does not match Worker version").
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const config = readFileSync("preview/vite.config.mts", "utf8");
const installed = JSON.parse(readFileSync("node_modules/pdfjs-dist/package.json", "utf8")).version as string;

describe("preview: Income Calculator PDF reader", () => {
  it("loads the PDF reader from a public copy of the same version the app uses", () => {
    const m = config.match(/cdnjs\.cloudflare\.com\/ajax\/libs\/pdf\.js\/([\d.]+)\/pdf\.worker\.min\.js/);
    expect(m, "preview/vite.config.mts should point the PDF reader at cdnjs").not.toBeNull();
    expect(m![1]).toBe(installed);
  });
});
