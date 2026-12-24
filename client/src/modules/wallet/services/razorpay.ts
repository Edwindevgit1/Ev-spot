/*
 * Razorpay's payment window. It is Razorpay's own page over ours: card and UPI details are typed there and never reach EV Spot.
 * https://razorpay.com/docs/payments/payment-gateway/web-integration/standard
 */
const SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";

/** What the payment service answers when a payment is started. */
export interface TopUpOrder {
  id: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
}
export interface PaidResult {
  paymentId: string;
  signature: string;
}

interface CheckoutOptions {
  key: string;
  order_id: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  handler: (result: { razorpay_payment_id: string; razorpay_signature: string }) => void;
  modal: { ondismiss: () => void };
}
declare global {
  interface Window {
    Razorpay?: new (options: CheckoutOptions) => { open: () => void };
  }
}

let loading: Promise<void> | undefined;
/** Fetched when somebody first pays, not with every page. A failed attempt can be repeated. */
const load = (): Promise<void> =>
  (loading ??= new Promise<void>((resolve, reject) => {
    if (window.Razorpay) return resolve();
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    const fail = () => {
      loading = undefined;
      script.remove();
      reject(new Error("The payment window could not be opened. Check your connection and try again."));
    };
    script.onload = () => (window.Razorpay ? resolve() : fail());
    script.onerror = fail;
    document.head.append(script);
  }));

/** Opens the window for an order. Null when it was closed without paying; a payment that fails can be tried again inside it. */
export async function payWithRazorpay(order: TopUpOrder): Promise<PaidResult | null> {
  await load();
  return await new Promise((resolve) => {
    new window.Razorpay!({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amountPaise,
      currency: order.currency,
      name: "EV Spot",
      description: "Add money to your wallet",
      handler: (r) => resolve({ paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }),
      modal: { ondismiss: () => resolve(null) },
    }).open();
  });
}
