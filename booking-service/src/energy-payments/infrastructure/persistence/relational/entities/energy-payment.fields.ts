/** Where dates and ids are in the two sub-documents. Both tables carry the same ones. */
export const ENERGY_PAYMENT_DATES = [
  "payment.audit.at",
  "payment.claimedAt",
  "payment.nextRecoveryAt",
  "payment.recoverySince",
  "payment.lastRecoveryAt",
  "payout.nextAttemptAt",
  "payout.lastAttemptAt",
];
export const ENERGY_PAYMENT_IDS = ["payment.audit.actorId", "payout.commissionRecordId"];

/** The partial indexes the sweep relies on, for a table. */
export const energyPaymentIndexes = (table: string) => [
  { name: `${table}_payment_processing`, sql: `((doc #>> '{payment,claimedAt}')) WHERE doc #> '{payment,state}' = '"processing"'` },
  { name: `${table}_payout_due`, sql: `((doc #>> '{payout,nextAttemptAt}'), id) WHERE doc #> '{payout,state}' = '"pending"'` },
  { name: `${table}_payout_markers`, sql: `(id) WHERE doc #> '{payout,settleMarkers}' = 'true'` },
];
