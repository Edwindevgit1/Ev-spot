/*
 * Ids are the 24-character hex ids the other services use. A wallet is one row, so whatever must happen together with a
 * balance change (a fee's state, a payment's marker) is in that row and changes while it is locked.
 */

/** Copies of the service that start at once take turns on this lock. */
export const SCHEMA_LOCK = "evspot-wallet-schema";

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS wallets (
  id              text COLLATE "C" PRIMARY KEY,
  user_id         text NOT NULL CONSTRAINT wallets_user_id_key UNIQUE,
  balance_paise   bigint NOT NULL DEFAULT 0,
  request_holds   jsonb NOT NULL DEFAULT '[]',
  energy_markers  jsonb NOT NULL DEFAULT '[]',
  energy_fences   jsonb NOT NULL DEFAULT '[]',
  marker_seq      integer NOT NULL DEFAULT 0,
  marker_floor    integer NOT NULL DEFAULT 0,
  created_at      timestamptz(3) NOT NULL DEFAULT now(),
  updated_at      timestamptz(3) NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS wallet_transactions (
  id                   text COLLATE "C" PRIMARY KEY,
  user_id              text NOT NULL,
  type                 text NOT NULL CHECK (type IN ('topup','booking','refund','earning','subscription')),
  direction            text NOT NULL CHECK (direction IN ('credit','debit')),
  amount_paise         bigint NOT NULL CHECK (amount_paise > 0),
  balance_after_paise  bigint NOT NULL,
  note                 text NOT NULL CHECK (char_length(note) <= 120),
  booking_id           text,
  request_key          text COLLATE "C" CHECK (char_length(request_key) <= 80),
  created_at           timestamptz(3) NOT NULL DEFAULT now(),
  updated_at           timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_transactions_user_time ON wallet_transactions (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wallet_transactions_time ON wallet_transactions (created_at DESC, id DESC);
-- One debit line and one refund line per driver and booking request. Lines without a key are left out.
CREATE UNIQUE INDEX IF NOT EXISTS wallet_transactions_request_key
  ON wallet_transactions (user_id, type, request_key) WHERE request_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS wallet_meta (
  id      text PRIMARY KEY,
  source  text NOT NULL CHECK (source IN ('import','fresh')),
  at      timestamptz(3) NOT NULL
);
`;
