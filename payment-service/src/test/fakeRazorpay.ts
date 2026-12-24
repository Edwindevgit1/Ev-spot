/*
 * A stand-in for Razorpay in tests, with the parts of its API that this service uses, and its rules: the key is checked, an
 * order is paid at most once, only an authorized payment can be captured, and only for its own amount. Imports nothing of this
 * project, so the browser tests (e2e/) can run it too.
 */
import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export interface FakePayment {
  id: string;
  entity: "payment";
  order_id: string;
  amount: number;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
}
interface FakeOrder {
  id: string;
  entity: "order";
  amount: number;
  currency: string;
  receipt: string;
  status: "created" | "attempted" | "paid";
}

const id = (prefix: string) => `${prefix}_${randomBytes(7).toString("hex")}`;
const hmac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex");

export class FakeRazorpay {
  readonly orders = new Map<string, FakeOrder>();
  readonly payments = new Map<string, FakePayment>();
  /** Every call that was let in, e.g. "POST /v1/orders". */
  readonly calls: string[] = [];
  /** Answers with this status, and nothing useful, instead of doing anything. */
  broken: number | undefined;
  private _server: Server;
  private _keyId: string;
  private _keySecret: string;
  private _webhookSecret: string;

  // Fields written out: Node runs this file as it is for the browser tests, and cannot do so with parameter properties.
  constructor(keyId: string, keySecret: string, webhookSecret: string) {
    this._keyId = keyId;
    this._keySecret = keySecret;
    this._webhookSecret = webhookSecret;
    this._server = createServer((req, res) => void this.answer(req, res));
  }

  async listen(port = 0): Promise<string> {
    await new Promise<void>((done) => this._server.listen(port, "127.0.0.1", done));
    return `http://127.0.0.1:${(this._server.address() as { port: number }).port}`;
  }

  close(): void {
    this._server.closeAllConnections();
    this._server.close();
  }

  /** Somebody pays the order in Razorpay's window: what the browser is given. */
  pay(orderId: string, over: Partial<FakePayment> = {}): { paymentId: string; signature: string } {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`no order ${orderId}`);
    const payment: FakePayment = { id: id("pay"), entity: "payment", order_id: orderId, amount: order.amount, currency: order.currency, status: "captured", ...over };
    this.payments.set(payment.id, payment);
    order.status = payment.status === "captured" ? "paid" : "attempted";
    return { paymentId: payment.id, signature: hmac(this._keySecret, `${orderId}|${payment.id}`) };
  }

  /** Razorpay's report of a payment: the exact body, and its signature. */
  webhook(paymentId: string, event = "payment.captured"): { body: string; signature: string } {
    const body = JSON.stringify({ entity: "event", account_id: "acc_test", event, contains: ["payment"], payload: { payment: { entity: this.payments.get(paymentId) } }, created_at: 1 });
    return { body, signature: hmac(this._webhookSecret, body) };
  }

  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const refuse = (description: string, status = 400) => send(status, { error: { code: "BAD_REQUEST_ERROR", description } });
    // For a test in another process: what pay() and webhook() do here.
    if (req.url === "/__test/pay") return send(200, this.pay((JSON.parse(Buffer.concat(chunks).toString()) as { orderId: string }).orderId));
    if (req.url === "/__test/webhook") return send(200, this.webhook((JSON.parse(Buffer.concat(chunks).toString()) as { paymentId: string }).paymentId));
    if (this.broken) return send(this.broken, {});
    if (req.headers.authorization !== `Basic ${Buffer.from(`${this._keyId}:${this._keySecret}`).toString("base64")}`) return refuse("Authentication failed", 401);
    const url = req.url ?? "";
    this.calls.push(`${req.method} ${url}`);
    const body = (chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}) as { amount?: number; currency?: string; receipt?: string };

    if (req.method === "POST" && url === "/v1/orders") {
      if (!Number.isInteger(body.amount) || body.amount! < 100 || body.currency !== "INR" || (body.receipt ?? "").length > 40) return refuse("The order is not valid");
      const order: FakeOrder = { id: id("order"), entity: "order", amount: body.amount!, currency: body.currency, receipt: body.receipt ?? "", status: "created" };
      this.orders.set(order.id, order);
      return send(200, order);
    }
    const [, kind, key, action] = /^\/v1\/(orders|payments)\/(\w+)(?:\/(\w+))?$/.exec(url) ?? [];
    if (req.method === "GET" && kind === "orders" && action === "payments") {
      if (!this.orders.has(key!)) return refuse("The id provided does not exist");
      const items = [...this.payments.values()].filter((p) => p.order_id === key);
      return send(200, { entity: "collection", count: items.length, items });
    }
    const payment = kind === "payments" ? this.payments.get(key!) : undefined;
    if (!payment) return kind ? refuse("The id provided does not exist") : send(404, { message: "no Route matched with those values" });
    if (req.method === "GET" && !action) return send(200, payment);
    if (req.method === "POST" && action === "capture") {
      const order = this.orders.get(payment.order_id)!;
      if (payment.status !== "authorized") return refuse("This payment has already been captured");
      if (order.status === "paid") return refuse("Payment already done for this order.");
      if (body.amount !== payment.amount || body.currency !== payment.currency) return refuse("Capture amount must be equal to the amount authorized");
      payment.status = "captured";
      order.status = "paid";
      return send(200, payment);
    }
    send(404, { message: "no Route matched with those values" });
  }
}
