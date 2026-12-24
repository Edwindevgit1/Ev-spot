import type { Page } from "@playwright/test";
import { expect, logIn, SEED, test } from "../support/fixtures";
import { RAZORPAY_TEST_KEYS } from "../support/razorpayKeys";

/*
 * Adding money through Razorpay. Real: the client, the gateway, the payment, wallet and notification services and their
 * databases. Replaced: Razorpay itself, on both sides. Its API is e2e/support/razorpayServer.ts; its payment window, which
 * would be loaded from checkout.razorpay.com, is the few lines below, and the test decides what the person does in it.
 */
test.describe.configure({ mode: "serial", timeout: 120_000 });

const D = SEED.emptyWalletDriver;
const RAZORPAY = "http://localhost:4117";
type Opened = { key: string; order_id: string; amount: number; currency: string };
type Paid = { paymentId: string; signature: string };

const ask = async <T>(path: string, body: object): Promise<T> => (await (await fetch(RAZORPAY + path, { method: "POST", body: JSON.stringify(body) })).json()) as T;

/** Opens the wallet. `inWindow` is what happens in Razorpay's window: a payment, or null when it is closed. */
async function openWallet(page: Page, inWindow: (order: Opened) => Promise<Paid | null>): Promise<Opened[]> {
  const opened: Opened[] = [];
  await page.exposeFunction("inRazorpayWindow", async (order: Opened) => {
    opened.push(order);
    return await inWindow(order);
  });
  await page.route("https://checkout.razorpay.com/v1/checkout.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.Razorpay = class {
        constructor(options) { this.options = options; }
        async open() {
          const { key, order_id, amount, currency, handler, modal } = this.options;
          const paid = await window.inRazorpayWindow({ key, order_id, amount, currency });
          if (paid) handler({ razorpay_payment_id: paid.paymentId, razorpay_order_id: order_id, razorpay_signature: paid.signature });
          else modal.ondismiss();
        }
      };`,
    }),
  );
  await logIn(page, D);
  await page.goto("/profile/wallet");
  await expect(page.getByText("Test mode: use one of Razorpay's test cards")).toBeVisible();
  return opened;
}
const balance = (page: Page) => page.getByText("Wallet balance").locator("xpath=following-sibling::p[1]");

test("a driver pays in Razorpay's window, and the money is in the wallet", async ({ page }) => {
  const opened = await openWallet(page, (order) => ask<Paid>("/__test/pay", { orderId: order.order_id }));
  await expect(balance(page)).toHaveText("₹0.00");
  await page.locator("#topup-amount").fill("300");
  await page.getByRole("button", { name: "Add money" }).last().click();
  await expect(page.getByText("₹300.00 added to your wallet.")).toBeVisible();
  await expect(balance(page)).toHaveText("₹300.00");
  await expect(page.getByRole("region", { name: "Transaction history" }).getByRole("listitem")).toHaveCount(1);
  expect(opened).toEqual([{ key: RAZORPAY_TEST_KEYS.RAZORPAY_KEY_ID, order_id: expect.stringMatching(/^order_/), amount: 30_000, currency: "INR" }]);
});

test("closing the window without paying adds nothing, and another try works", async ({ page }) => {
  let closes = 1;
  await openWallet(page, async (order) => (closes-- > 0 ? null : await ask<Paid>("/__test/pay", { orderId: order.order_id })));
  await page.getByRole("button", { name: "+ ₹200" }).click();
  await expect(page.getByRole("button", { name: "+ ₹200" })).toBeEnabled();
  await expect(balance(page)).toHaveText("₹300.00");
  await page.getByRole("button", { name: "+ ₹200" }).click();
  await expect(balance(page)).toHaveText("₹500.00");
});

test("money paid just before the tab was closed arrives through Razorpay's own report, once, with a notice", async ({ page }) => {
  let paid: Paid | undefined;
  await openWallet(page, async (order) => {
    paid = await ask<Paid>("/__test/pay", { orderId: order.order_id });
    // The browser never hears of it.
    return await new Promise(() => undefined);
  });
  await page.getByRole("button", { name: "+ ₹100" }).click();
  await expect.poll(() => paid).toBeTruthy();
  const { body, signature } = await ask<{ body: string; signature: string }>("/__test/webhook", { paymentId: paid!.paymentId });
  const report = (s: string) => page.request.post("/api/webhooks/topups", { data: Buffer.from(body), headers: { "content-type": "application/json", "x-razorpay-signature": s } });
  expect((await report("0".repeat(64))).status()).toBe(401);
  for (let i = 0; i < 2; i++) expect((await report(signature)).status()).toBe(200);
  await page.reload();
  await expect(balance(page)).toHaveText("₹600.00");
  await expect.poll(async () => JSON.stringify(await (await page.request.get("/api/user/notifications")).json()), { timeout: 20_000 }).toContain("₹100 was added to your wallet.");
});
