/** Copies of this service that start at once make the tables one after the other. */
export const SCHEMA_LOCK = "evspot-subscription-schema";

/* Ids are the 24-character hex ids the other services use. */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS subscription_plans (
  id                    text COLLATE "C" PRIMARY KEY,
  plan_type             text NOT NULL CONSTRAINT subscription_plans_plan_type_key UNIQUE CHECK (plan_type IN ('fixed','commission')),
  enabled               boolean NOT NULL DEFAULT false,
  monthly_amount_paise  bigint CHECK (monthly_amount_paise >= 1),
  commission_percent    double precision CHECK (commission_percent > 0 AND commission_percent <= 100),
  version               integer NOT NULL DEFAULT 1,
  updated_by            text,
  created_at            timestamptz(3) NOT NULL DEFAULT now(),
  updated_at            timestamptz(3) NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS owner_subscriptions (
  id                     text COLLATE "C" PRIMARY KEY,
  owner_id               text NOT NULL,
  plan_type              text NOT NULL CHECK (plan_type IN ('fixed','commission')),
  status                 text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','expired','ended')),
  pricing                jsonb NOT NULL,
  payment_status         text NOT NULL CHECK (payment_status IN ('not_required','unpaid','paid')),
  renewal_status         text NOT NULL DEFAULT 'not_applicable',
  start_date             timestamptz(3),
  expiry_date            timestamptz(3),
  agreement_accepted_at  timestamptz(3),
  agreement_version      text,
  cancelled_at           timestamptz(3),
  applied_payments       jsonb,
  refused_payments       jsonb,
  ended_at               timestamptz(3),
  ended_reason           text,
  ended_for_payment      text,
  created_at             timestamptz(3) NOT NULL DEFAULT now(),
  updated_at             timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS owner_subscriptions_owner ON owner_subscriptions (owner_id);
-- One active and one pending subscription per owner, enforced by the database, not just by the service.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_per_owner ON owner_subscriptions (owner_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_per_owner ON owner_subscriptions (owner_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS owner_subscriptions_expiry ON owner_subscriptions (status, plan_type, expiry_date);
CREATE TABLE IF NOT EXISTS notification_outbox (
  id               text COLLATE "C" PRIMARY KEY,
  user_id          text NOT NULL,
  title            text NOT NULL CHECK (char_length(title) <= 120),
  body             text NOT NULL CHECK (char_length(body) <= 500),
  created_at       timestamptz(3) NOT NULL DEFAULT now(),
  delivered_at     timestamptz(3),
  attempts         integer NOT NULL DEFAULT 0,
  next_attempt_at  timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notification_outbox_due ON notification_outbox (delivered_at, next_attempt_at);
CREATE TABLE IF NOT EXISTS subscription_meta (
  id      text PRIMARY KEY,
  source  text NOT NULL CHECK (source IN ('import','fresh')),
  at      timestamptz(3) NOT NULL
);
`;
