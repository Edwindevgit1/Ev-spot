/*
 * Test accounts for the end-to-end tests, which run every service. An account lives in three places, under one id:
 * the person in the user service's database, the password in the auth service's, and this server's copy. The e2e seed
 * writes all three directly (they are throwaway test databases); in the app only the user service changes an account.
 */
import bcrypt from "bcryptjs";
import mongoose, { type Connection } from "mongoose";
import { assertTestDatabase } from "./testDatabase.js";

export interface SeedAccount {
  name: string;
  email: string;
  password: string;
  role: "user" | "owner" | "admin";
  phone?: string;
  ownerStatus?: "approved";
}

export class E2EAccounts {
  private _user!: Connection;
  private _auth!: Connection;
  private _notification!: Connection;
  private _station!: Connection;
  private _booking!: Connection;
  private _charging!: Connection;
  private _wallet!: Connection;
  private _payment!: Connection;
  private _subscription!: Connection;
  private _chat!: Connection;

  constructor(
    private _userUri: string,
    private _authUri: string,
    private _notificationUri: string,
    private _stationUri: string,
    private _bookingUri: string,
    private _chargingUri: string,
    private _walletUri: string,
    private _paymentUri: string,
    private _subscriptionUri: string,
    private _chatUri: string,
    private _saltRounds: number,
  ) {
    for (const uri of [_userUri, _authUri, _notificationUri, _stationUri, _bookingUri, _chargingUri, _walletUri, _paymentUri, _subscriptionUri, _chatUri]) assertTestDatabase(uri);
  }

  async connect(): Promise<void> {
    this._user = await mongoose.createConnection(this._userUri).asPromise();
    this._auth = await mongoose.createConnection(this._authUri).asPromise();
    this._notification = await mongoose.createConnection(this._notificationUri).asPromise();
    this._station = await mongoose.createConnection(this._stationUri).asPromise();
    this._booking = await mongoose.createConnection(this._bookingUri).asPromise();
    this._charging = await mongoose.createConnection(this._chargingUri).asPromise();
    this._wallet = await mongoose.createConnection(this._walletUri).asPromise();
    this._payment = await mongoose.createConnection(this._paymentUri).asPromise();
    this._subscription = await mongoose.createConnection(this._subscriptionUri).asPromise();
    this._chat = await mongoose.createConnection(this._chatUri).asPromise();
  }

  async close(): Promise<void> {
    await Promise.all([
      this._user.close(),
      this._auth.close(),
      this._notification.close(),
      this._station.close(),
      this._booking.close(),
      this._charging.close(),
      this._wallet.close(),
      this._payment.close(),
      this._subscription.close(),
      this._chat.close(),
    ]);
  }

  /** Empties the other services' databases (and the notification service's notices), keeping their collections and indexes (each service built them at startup). */
  async reset(): Promise<void> {
    for (const db of [this._user, this._auth, this._notification, this._station, this._booking, this._charging, this._wallet, this._payment, this._subscription, this._chat])
      for (const c of await db.db!.collections()) await c.deleteMany({});
  }

  /** Money in this account's wallet, as a top-up in the wallet service would have left it. */
  async createWallet(userId: mongoose.Types.ObjectId, rupees: number): Promise<void> {
    const now = new Date();
    const amountPaise = rupees * 100;
    await this._wallet.collection("wallets").insertOne({ userId, balancePaise: amountPaise, createdAt: now, updatedAt: now });
    await this._wallet.collection("wallet_transactions").insertOne({ userId, type: "topup", direction: "credit", amountPaise, balanceAfterPaise: amountPaise, note: "Money added", createdAt: now });
  }

  /** A live fixed plan in the subscription service, so the owner's stations are on the map and bookable, as for a paying owner. */
  async createPlan(ownerId: mongoose.Types.ObjectId): Promise<void> {
    const DAY = 24 * 60 * 60 * 1000;
    const now = new Date();
    await this._subscription.collection("owner_subscriptions").insertOne({
      ownerId,
      planType: "fixed",
      status: "active",
      pricing: { planVersion: 1, monthlyAmountPaise: 50_000 },
      paymentStatus: "paid",
      renewalStatus: "scheduled",
      startDate: new Date(now.getTime() - DAY),
      expiryDate: new Date(now.getTime() + 365 * DAY),
      createdAt: now,
      updatedAt: now,
    });
  }

  /** The station as the station service holds it: the same station, under the same id, as this server's copy. */
  async createStation(station: Record<string, unknown>): Promise<void> {
    const now = new Date();
    await this._station.collection("stations").insertOne({
      blocked: false,
      blockReason: "",
      reviewNote: "",
      status: "available",
      reviewHistory: [],
      ...station,
      // Already in this server's copy, so nothing is left to send.
      syncVersion: 1,
      syncedVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
  }

  /** The account in the user service and its credentials in the auth service. Returns the id for this server's copy. */
  async create(a: SeedAccount): Promise<mongoose.Types.ObjectId> {
    const _id = new mongoose.Types.ObjectId();
    const now = new Date();
    await this._user.collection("users").insertOne({
      _id,
      name: a.name,
      email: a.email,
      ...(a.phone ? { phone: a.phone } : {}),
      role: a.role,
      ...(a.ownerStatus ? { ownerStatus: a.ownerStatus } : {}),
      blocked: false,
      superAdmin: false,
      emailVerified: true,
      // Already in this server's copy, so nothing is left to send.
      syncVersion: 1,
      syncedVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    await this._auth
      .collection("auth_credentials")
      .insertOne({ _id, email: a.email, passwordHash: await bcrypt.hash(a.password, this._saltRounds), emailVerified: true, createdAt: now, updatedAt: now });
    return _id;
  }
}
