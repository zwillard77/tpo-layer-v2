/**
 * Loan chat walk-through (specs/loan-chat.md): a broker asks, the lender side sees it as new and replies
 * as the lock desk, and the broker sees the reply. Sample loan SBX-260138 (synthetic).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

const LOAN = "SBX-260138";
const row = (page: Page) => page.getByRole("row", { name: new RegExp(LOAN) }).first();

async function openChat(page: Page) {
  await page.getByLabel("Search by loan number").fill(LOAN);
  await row(page).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("navigation", { name: "Loan sections" }).getByRole("button", { name: /^Chat/ }).click();
  return drawer;
}
/** Choose the dropdown option whose text matches. */
async function pick(select: Locator, text: RegExp) {
  const opts = await select.locator("option").evaluateAll((os) => os.map((o) => ({ v: (o as HTMLOptionElement).value, t: o.textContent ?? "" })));
  const hit = opts.find((o) => text.test(o.t));
  if (!hit) throw new Error(`No option matching ${text}`);
  await select.selectOption(hit.v);
}
async function closeDrawer(page: Page) { await page.getByRole("button", { name: "Close loan" }).click(); }

test("broker asks, lender replies, both see it like a text conversation", async ({ page }) => {
  await page.goto("/");
  let chat = await openChat(page);
  const thread = chat.getByRole("list", { name: "Loan chat" });

  // The existing underwriter note on a rejected condition shows in the chat, tagged with its condition, on the left.
  await expect(thread.locator(".bubble.theirs").filter({ hasText: "Statement is missing page 3" }).first()).toBeVisible();
  await expect(thread.locator(".ctag").first()).toContainText("Re:");

  // Broker asks about the whole loan, then about a condition.
  await chat.getByLabel("Message").fill("Can we close by the 30th if CTC comes this week?");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(thread.locator(".bubble.mine").last()).toContainText("Can we close by the 30th");
  await pick(chat.getByLabel("About"), /Condition: Letter of explanation/);
  await chat.getByLabel("Message").fill("Signed LOE uploading this afternoon.");
  await chat.getByLabel("Message").press("Enter");
  await expect(thread.locator(".bubble.mine").last()).toContainText("Re: Letter of explanation");

  // Refuses a full SSN.
  await chat.getByLabel("Message").fill(`SSN ${["212", "34", "5678"].join("-")}`);
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("status")).toContainText("last 4");
  await chat.getByLabel("Message").fill("");
  await closeDrawer(page);

  // Switch to the lender side: the broker's two messages are new.
  await page.getByLabel("Viewing as").selectOption("uw");
  await expect(row(page).locator(".chatnew")).toHaveText("2 new messages");
  chat = await openChat(page);
  await pick(chat.getByLabel("Posting as"), /Lock desk/);
  await chat.getByLabel("Message").fill("Your lock runs through the 28th; extend if closing slips.");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(thread.locator(".bubble.mine").last()).toContainText("Lock desk");
  await closeDrawer(page);
  await expect(row(page).locator(".chatnew")).toHaveCount(0);

  // Back to the broker: the reply is new, on the left, from the lock desk.
  await page.getByLabel("Viewing as").selectOption("broker");
  await expect(row(page).locator(".chatnew")).toContainText("new message");
  chat = await openChat(page);
  await expect(thread.locator(".bubble.theirs").last()).toContainText("Your lock runs through the 28th");
  await expect(thread.locator(".bubble.theirs").last()).toContainText("Lock desk");
});

test("a denied loan's chat stays open for 30 days: the broker can ask why", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Search by borrower name").fill("Victor");
  await page.getByRole("row", { name: /Victor Alvarez/ }).first().click();
  const chat = page.getByRole("dialog");
  await chat.getByRole("navigation", { name: "Loan sections" }).getByRole("button", { name: /^Chat/ }).click();
  await expect(chat.getByText(/This loan was denied on .+\. The chat stays open through .+, then becomes read-only\./)).toBeVisible();
  await chat.getByLabel("Message").fill("Can you share what DTI the program allows?");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.locator(".bubble.mine").last()).toContainText("what DTI the program allows");
});
