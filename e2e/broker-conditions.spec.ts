/**
 * Broker walk-through: conditions on Priya Raman's sample loan (SBX-260138, Approved with Conditions).
 * Proves PRODUCT RULE 1 on screen: upload never submits; Submit sends; partial submit and resubmit work.
 * Synthetic data only. Each test starts with a fresh browser, so no saved changes carry over.
 */
import { expect, test, type Page } from "@playwright/test";

const LOAN = "SBX-260138";
const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% synthetic test file\n") });

async function openLoan(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();
  await page.getByLabel("Search by loan number").fill(LOAN);
  await page.getByRole("row", { name: new RegExp(LOAN) }).first().click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("navigation", { name: "Loan sections" }).getByRole("button", { name: /^Conditions/ }).click();
  return drawer;
}
const stageOf = (page: Page) => page.getByRole("row", { name: new RegExp(LOAN) }).first().getByLabel(/^Stage \d+ of \d+:/);

test("the pipeline loads with synthetic SBX- loans only", async ({ page }) => {
  await page.goto("/");
  const rows = page.getByRole("row").filter({ hasText: /SBX-\d+/ });
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeGreaterThan(10);
  await expect(page.getByRole("row").filter({ hasNotText: /SBX-|Loan|Borrower/ }).filter({ hasText: /\d{6,}/ })).toHaveCount(0);
});

test("uploading a condition does not submit it; Submit does (partial submit)", async ({ page }) => {
  const drawer = await openLoan(page);
  await expect(stageOf(page)).toHaveAttribute("aria-label", /Approved with Conditions/);

  await drawer.getByLabel(/^Upload: Most recent month's bank statement/).setInputFiles(pdf("bank-statement.pdf"));
  await expect(drawer.getByText("Uploaded, not sent: press Submit conditions")).toBeVisible();
  await expect(stageOf(page)).toHaveAttribute("aria-label", /Approved with Conditions/); // still not submitted

  // other conditions are untouched: the rejected letter of explanation is still on the broker
  await expect(drawer.getByText("Waiting on you").first()).toBeVisible();

  await drawer.getByRole("button", { name: /^Submit conditions \(1\)/ }).first().click();
  await expect(stageOf(page)).toHaveAttribute("aria-label", /Conditions Submitted/);
  await expect(drawer.getByText("Uploaded, not sent: press Submit conditions")).toHaveCount(0);
});

test("a rejected condition can be re-uploaded and resubmitted", async ({ page }) => {
  const drawer = await openLoan(page);
  await drawer.getByLabel(/^Upload: Most recent month's bank statement/).setInputFiles(pdf("bank-statement.pdf"));
  await drawer.getByRole("button", { name: /^Submit conditions \(1\)/ }).first().click();
  await expect(stageOf(page)).toHaveAttribute("aria-label", /Conditions Submitted/);

  await drawer.getByLabel(/^Upload: Letter of explanation/).setInputFiles(pdf("loe-signed.pdf"));
  await expect(drawer.getByText("Uploaded, not sent: press Submit conditions")).toBeVisible();
  await drawer.getByRole("button", { name: /^Submit conditions \(1\)/ }).first().click();

  await drawer.getByRole("navigation", { name: "Loan sections" }).getByRole("button", { name: /^Activity/ }).click();
  await expect(drawer.getByText(/Resubmitted 1 condition/)).toBeVisible();
});
