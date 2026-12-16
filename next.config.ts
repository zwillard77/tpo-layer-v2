import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // pdfjs-dist (income tools) refers to Node-only packages it never uses in the browser
  turbopack: { resolveAlias: { canvas: "./lib/income/empty-module.js" } },
};

export default nextConfig;
