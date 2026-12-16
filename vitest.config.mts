import { defineConfig, configDefaults } from "vitest/config";

// Unit tests and product-rule checks. The browser walk-throughs in e2e/ run with Playwright instead (npm run test:e2e).
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, "e2e/**"] },
});
