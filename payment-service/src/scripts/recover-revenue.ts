/*
 * Lists paid plan payments that have no platform revenue line, and with --apply adds the line for those whose plan shows the
 * payment activated it. Without --apply it only reads. Record ids and amounts only.
 *
 *   npm run revenue:recover                 (add -- --apply to write)
 *
 * The plans are the subscription service's, so it must be running: SUBSCRIPTION_SERVICE_URL and INTERNAL_SERVICE_KEY.
 */
import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import mongoose from "mongoose";
import clientsConfig from "../clients/config/clients.config";
import { HttpSubscriptionClient } from "../clients/subscription/http-subscription.client";
import type { AllConfigType } from "../config/config.type";
import type { AppConfig } from "../config/app-config.type";
import appConfig from "../config/app.config";
import databaseConfig from "../database/config/database.config";
import type { DatabaseConfig } from "../database/config/database-config.type";
import { AppLogger } from "../logger/app-logger";
import { RevenueEntrySchema, RevenueEntrySchemaClass } from "../payments/infrastructure/persistence/document/entities/revenue-entry.schema";
import { SubscriptionPaymentSchema, SubscriptionPaymentSchemaClass } from "../payments/infrastructure/persistence/document/entities/subscription-payment.schema";
import { recoverRevenue } from "../payments/recover-revenue";

async function main(): Promise<void> {
  // What the clients log, as the service itself logs it.
  Logger.overrideLogger(new AppLogger(appConfig() as AppConfig));
  const args = process.argv.slice(2);
  // A misspelt option must not quietly do something else.
  const unknown = args.find((a) => a !== "--apply");
  if (unknown) {
    console.error(`Unknown option: ${unknown}`);
    process.exit(1);
  }
  const apply = args.includes("--apply");

  try {
    await mongoose.connect((databaseConfig() as DatabaseConfig).url, { autoIndex: false, autoCreate: false });
    const { proven, unproven, added } = await recoverRevenue({
      apply,
      plans: new HttpSubscriptionClient(new ConfigService<AllConfigType>({ clients: clientsConfig() })),
      payments: mongoose.model(SubscriptionPaymentSchemaClass.name, SubscriptionPaymentSchema),
      revenue: mongoose.model(RevenueEntrySchemaClass.name, RevenueEntrySchema),
    });
    const show = (label: string, l: (typeof unproven)[number], note = "") =>
      console.log(`${label.padEnd(9)} paymentId=${l.paymentId} ownerId=${l.ownerId} amount=₹${(l.amountPaise / 100).toFixed(2)} mode=${l.mode ?? "unclassified"}${note}`);
    for (const l of proven) show("PROVEN", l, ` evidence=${l.evidence}`);
    for (const l of unproven) show("UNPROVEN", l);
    console.log(
      `${proven.length} can be recovered, ${unproven.length} have no proof of activation and are left alone. ` +
        (apply ? `${added} revenue lines added.` : "Nothing was written; run again with --apply to add them.") +
        ` (database: ${mongoose.connection.name})`,
    );
  } catch (e) {
    // Only the error's kind is printed for database errors: their messages can name the server or the user.
    console.error(e instanceof Error && e.name === "Error" ? e.message : `Recovery could not run: ${e instanceof Error ? e.name : "unknown error"}.`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

void main();
