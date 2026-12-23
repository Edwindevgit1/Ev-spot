/*
 * People, stations and sessions made only through the app, for the reconciliation tests. The report is the payment
 * service's; it reads bookings, wallets and plans through each service's own API, as it does when it runs for real.
 */
import type { AddressInfo } from "node:net";
import { setupIntegration, type Agent } from "../integration";

const report = await import("../../../../payment-service/src/services/reconciliation/report");
const { usePaymentDatabase, useRecordSources } = await import("../../../../payment-service/src/services/reconciliation/records");
const { serviceRecords } = await import("../../../../payment-service/src/services/reconciliation/sources");

/** Where the payment service's command is run from. */
export const PAYMENT_DIR = new URL("../../../../payment-service", import.meta.url).pathname.replace(/%20/g, " ");

let listening: Promise<string> | undefined;
/** The booking service's own routes on a port, for the report to ask. */
const bookingUrl = (): Promise<string> =>
  (listening ??= (async () => {
    const server = (await import("../app")).createApp();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    server.unref();
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  })());

async function serviceUrls() {
  const { wallet, payment } = await import("../core.setup");
  return { wallet: wallet.url, booking: await bookingUrl(), subscription: payment.subscriptions.url };
}

export const reconcile: typeof report.reconcile = async (...args) => {
  const { getEnv } = await import("../../config/env");
  const { payment } = await import("../core.setup");
  useRecordSources(serviceRecords(await serviceUrls(), getEnv().INTERNAL_SERVICE_KEY));
  usePaymentDatabase(payment.connection.db!);
  return await report.reconcile(...args);
};

/** The environment of the command: the payment service's own database, and where the others are. */
export async function commandEnv(database: string): Promise<NodeJS.ProcessEnv> {
  const urls = await serviceUrls();
  return { ...process.env, APP_ENV: "test", MONGODB_URI: database, WALLET_SERVICE_URL: urls.wallet, BOOKING_SERVICE_URL: urls.booking, SUBSCRIPTION_SERVICE_URL: urls.subscription };
}

export const PRICE = 50_000;
export const DAY = 86_400_000;
export const FEE = 3000;
const SOC = { socCurrent: 20, socTarget: 80 };

/** The app over a throwaway database, with both plans offered and an admin once `start` has run. */
export async function appWorld(database: string) {
  const { signedIn, createAccount, signIn } = await setupIntegration(database);
  const mongoose = (await import("mongoose")).default;
  const { Station } = await import("../../../../station-service/src/models/station/station.model");
  const { Booking } = await import("../../modules/booking/models/booking.model");
  const { WalkIn } = await import("../../modules/walkin/models/walkIn.model");
  const { Wallet, WalletTransaction } = await import("../../../../wallet-service/src/test/walletModels");
  const { SubscriptionPlan, OwnerSubscription, SubscriptionPayment, RevenueEntry, CommissionTransaction } = (await import("../core.setup")).payment.models;
  let counter = 0;
  const admin = { agent: undefined as unknown as Agent };

  const start = async () => {
    await SubscriptionPlan.create([
      { planType: "fixed", enabled: true, monthlyAmountPaise: PRICE, version: 1 },
      { planType: "commission", enabled: true, commissionPercent: 10, version: 1 },
    ]);
    admin.agent = await signIn(await createAccount({ role: "admin" }));
  };

  /* ------------------------------------------------------------------ people, made only through the app */

  async function ownerAccount(rupees = 2000) {
    const o = await signedIn({ role: "owner", subscribed: false });
    await o.agent.post("/owner/wallet/topup").send({ amountRupees: rupees }).expect(200);
    return { id: o.account.id, agent: o.agent };
  }
  async function selection(agent: Agent, model: "fixed" | "commission") {
    return (await agent.post("/owner/subscription/select").send({ model }).expect(201)).body.data.subscription.id as string;
  }
  async function owner(model: "fixed" | "commission" = "fixed") {
    const o = await ownerAccount();
    const subscriptionId = await selection(o.agent, model);
    if (model === "fixed") await o.agent.post("/owner/subscription/fixed/pay/wallet").send({ subscriptionId }).expect(201);
    else await o.agent.post("/owner/subscription/commission/accept").send({ subscriptionId, accept: true }).expect(200);
    const station = await Station.create({
      code: `EVS-${3000 + ++counter}`,
      ownerId: o.id,
      name: `Ledger Hub ${counter}`,
      address: "Marine Drive, Kochi",
      latitude: 9.98,
      longitude: 76.28,
      connectors: [{ type: "CCS2", powerKw: 60 }],
      providerType: "station_owner",
      reviewStatus: "approved",
      tariffPaisePerKwh: 1200,
    });
    return { ...o, subscriptionId, stationId: station.id as string };
  }
  type Owner = Awaited<ReturnType<typeof owner>>;
  async function driver() {
    const { account, agent } = await signedIn();
    const car = await agent.post("/cars").send({ nickname: "Kona", registrationNumber: `KL-07-LG-${1000 + ++counter}`, batteryKwh: 40, connectorType: "CCS2" });
    await agent.post("/wallet/topup").send({ amountRupees: 1000 }).expect(200);
    return { id: account.id, email: account.email, agent, carId: car.body.data.car.id as string };
  }
  type Driver = Awaited<ReturnType<typeof driver>>;

  let slot = 0;
  function nextSlot() {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + 2 + Math.floor(slot / 8));
    d.setUTCHours(3 + (slot++ % 8), 30, 0, 0);
    return d.toISOString();
  }
  const book = async (d: Driver, o: Owner, extra: object = {}) => d.agent.post("/bookings").send({ ...SOC, stationId: o.stationId, carId: d.carId, startsAt: nextSlot(), chargerIndex: 0, ...extra });
  const bookedId = async (d: Driver, o: Owner, extra: object = {}) => (await book(d, o, extra)).body.data.booking.id as string;
  async function charged(d: Driver, o: Owner, extra: object = {}) {
    const id = await bookedId(d, o, extra);
    await o.agent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    await o.agent.patch(`/owner/bookings/${id}/start`).expect(200);
    await o.agent.patch(`/owner/bookings/${id}/complete`).send({ consumedKwh: 10 }).expect(200);
    return id;
  }
  async function paidBooking(d: Driver, o: Owner) {
    const id = await charged(d, o);
    await d.agent.patch(`/bookings/${id}/pay`).expect(200);
    return id;
  }
  async function walkInSession(d: Driver, o: Owner) {
    const id = (await d.agent.post("/walk-ins").send({ stationId: o.stationId, carId: d.carId })).body.data.walkIn.id as string;
    await o.agent.patch(`/owner/walk-ins/${id}/accept`).send({ chargerIndex: 0 }).expect(200);
    await o.agent.patch(`/owner/walk-ins/${id}/start`).send(SOC).expect(200);
    await o.agent.patch(`/owner/walk-ins/${id}/finish`).send({ consumedKwh: 10 }).expect(200);
    return id;
  }
  async function lateCancellation(d: Driver, o: Owner, decision: "approve" | "reject") {
    const id = await bookedId(d, o);
    await o.agent.patch(`/owner/bookings/${id}/confirm`).expect(200);
    await Booking.updateOne({ _id: id }, { startsAt: new Date(Date.now() + 3_600_000), endsAt: new Date(Date.now() + 7_200_000) });
    await d.agent.patch(`/bookings/${id}/cancel`).send({ reason: "Plans changed" }).expect(200);
    await o.agent.patch(`/owner/bookings/${id}/cancellation/${decision}`).send({}).expect(200);
    return id;
  }

  /**
   * Rewrites an owner's wallet payments as the code before keyed charges left them: a reference that names only the payment,
   * a charge line that names nothing, and no marker. Databases written then are still reported on.
   */
  async function beforeKeyedCharges(ownerId: string) {
    for (const p of await SubscriptionPayment.find({ ownerId, provider: "wallet" })) {
      const reference = `wallet_${p._id.toString()}`;
      await SubscriptionPayment.collection.updateOne({ _id: p._id }, { $set: { providerOrderId: reference, ...(p.providerPaymentId ? { providerPaymentId: reference } : {}) } });
    }
    await WalletTransaction.collection.updateMany({ userId: new mongoose.Types.ObjectId(ownerId), type: "subscription" }, { $unset: { requestKey: 1 } });
    await Wallet.collection.updateOne({ userId: new mongoose.Types.ObjectId(ownerId) }, { $unset: { energyMarkers: 1 } });
    await OwnerSubscription.collection.updateMany({ ownerId: new mongoose.Types.ObjectId(ownerId) }, { $unset: { appliedPayments: 1 } });
  }

  return {
    beforeKeyedCharges,
    mongoose,
    // For forging damaged and old records.
    models: {
      Station,
      Booking,
      WalkIn,
      Wallet,
      WalletTransaction,
      SubscriptionPlan,
      OwnerSubscription,
      SubscriptionPayment,
      RevenueEntry,
      CommissionTransaction,
    },
    start,
    admin,
    signedIn,
    ownerAccount,
    selection,
    owner,
    driver,
    book,
    bookedId,
    charged,
    paidBooking,
    walkInSession,
    lateCancellation,
  };
}
