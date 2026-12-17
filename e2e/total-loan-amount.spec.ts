/**
 * Total loan amount walk-through (specs/total-loan-amount.md) on Priya Raman's FHA sample loan (SBX-260138, $356,000).
 */
import { expect, test } from "@playwright/test";

test("the pricing tab shows Encompass's total loan amount and where it came from", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Search by loan number").fill("SBX-260138");
  await page.getByRole("row", { name: /SBX-260138/ }).first().click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("navigation", { name: "Loan sections" }).getByRole("button", { name: /^Pricing/ }).click();

  const total = drawer.getByLabel("Total loan amount", { exact: true });
  await expect(total).toHaveValue("$362,230");                        // 356,000 + 1.75% FHA upfront MIP
  await expect(total).toHaveAttribute("data-source", "encompass");
  await expect(drawer.getByText(/From Encompass · includes \$6,230 financed upfront MIP/)).toBeVisible();


  // This sample loan is rate-locked, so the base amount is read-only here (changes go to the lock desk).
  // The "estimate until Encompass recalculates" behavior after a change is proven in checks/total-loan-amount.test.ts.
  await expect(drawer.locator("input[inputmode=decimal]").first()).toHaveAttribute("readonly", "");
});
