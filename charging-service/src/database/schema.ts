/* Ids are the 24-character hex ids the other services use. */
/** Copies of the service that start at once take turns on this lock. */
export const SCHEMA_LOCK = "evspot-charging-schema";

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS chargers (
  id             text COLLATE "C" PRIMARY KEY,
  station_id     text COLLATE "C" NOT NULL,
  charger_index  integer NOT NULL CHECK (charger_index BETWEEN 0 AND 99),
  key_hash       text NOT NULL CONSTRAINT chargers_key_hash_key UNIQUE,
  created_at     timestamptz(3) NOT NULL DEFAULT now(),
  updated_at     timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT chargers_place_key UNIQUE (station_id, charger_index)
);
CREATE TABLE IF NOT EXISTS charging_records (
  id               text COLLATE "C" PRIMARY KEY,
  charger_id       text NOT NULL,
  station_id       text NOT NULL,
  charger_index    integer NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('booking','walk_in')),
  session_id       text NOT NULL,
  user_id          text NOT NULL,
  owner_id         text NOT NULL,
  station_name     text NOT NULL,
  charger_label    text NOT NULL,
  battery_kwh      double precision,
  expected_kwh     double precision,
  status           text NOT NULL CHECK (status IN ('charging','stopped')),
  meter_start_wh   double precision NOT NULL CHECK (meter_start_wh >= 0),
  last_meter_wh    double precision NOT NULL CHECK (last_meter_wh >= 0),
  meter_stop_wh    double precision,
  power_kw         double precision,
  soc_percent      double precision,
  readings         jsonb NOT NULL DEFAULT '[]',
  started_at       timestamptz(3) NOT NULL,
  last_reading_at  timestamptz(3) NOT NULL,
  stopped_at       timestamptz(3),
  consumed_kwh     double precision,
  report_state     text NOT NULL CHECK (report_state IN ('none','pending','recorded','already_finished','refused','abandoned')),
  report_attempts  integer NOT NULL DEFAULT 0,
  report_next_attempt_at timestamptz(3),
  report_booked_kwh      double precision,
  report_reason          text,
  created_at       timestamptz(3) NOT NULL DEFAULT now(),
  updated_at       timestamptz(3) NOT NULL DEFAULT now()
);
-- One session at a time on a charger, whatever two requests do at once.
CREATE UNIQUE INDEX IF NOT EXISTS charging_records_one_active ON charging_records (charger_id) WHERE status = 'charging';
CREATE INDEX IF NOT EXISTS charging_records_charger ON charging_records (charger_id, started_at DESC);
CREATE INDEX IF NOT EXISTS charging_records_session ON charging_records (kind, session_id, started_at DESC);
CREATE INDEX IF NOT EXISTS charging_records_owner ON charging_records (owner_id, started_at DESC);
CREATE INDEX IF NOT EXISTS charging_records_report ON charging_records (report_state, report_next_attempt_at);
`;
