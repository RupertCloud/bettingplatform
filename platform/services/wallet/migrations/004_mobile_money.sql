-- Mobile Money through PaymentAgent. The reference is saved before PaymentAgent is called and is the
-- idempotency key there: a retry after a timeout sends the same reference, a new attempt gets a new row.
CREATE TABLE deposits (
  id              uuid PRIMARY KEY,
  player_id       uuid NOT NULL,
  request_id      uuid NOT NULL,
  reference       text NOT NULL UNIQUE,
  currency        text NOT NULL,
  amount          bigint NOT NULL CHECK (amount > 0),
  phone_last4     text NOT NULL,
  phone           text,          -- full number, kept only while PENDING so a retry can resend the same reference
  status          text NOT NULL CHECK (status IN ('PENDING', 'PAID', 'FAILED')),
  provider_id     text,
  failure_code    text,
  amount_charged  bigint,
  created_at      timestamptz NOT NULL,
  updated_at      timestamptz NOT NULL,
  checked_at      timestamptz,
  rg_passed_at    timestamptz,   -- set once responsible gambling allowed it; never sent to PaymentAgent before
  phone_hash      text NOT NULL, -- sha256(player_id:phone): a PAID deposit proves the number, so payouts may go to it
  UNIQUE (player_id, request_id)
);
CREATE INDEX deposits_player_idx ON deposits (player_id, created_at DESC);
CREATE INDEX deposits_paid_phone_idx ON deposits (player_id, phone_hash) WHERE status = 'PAID';
CREATE INDEX deposits_pending_idx ON deposits (created_at) WHERE status = 'PENDING';

-- A withdrawal paid by Mobile Money: PROCESSING while PaymentAgent sends it.
ALTER TABLE withdrawals DROP CONSTRAINT withdrawals_status_check;
ALTER TABLE withdrawals ADD CONSTRAINT withdrawals_status_check
  CHECK (status IN ('REQUESTED', 'PROCESSING', 'PAID', 'CANCELLED', 'REJECTED'));
ALTER TABLE withdrawals ADD COLUMN phone text;               -- +2567XXXXXXXX, needed to send the payout; cleared on close
ALTER TABLE withdrawals ADD COLUMN phone_last4 text;
ALTER TABLE withdrawals ADD COLUMN first_approved_by text;   -- large payouts: the first of two finance approvals
ALTER TABLE withdrawals ADD COLUMN payout_reference text UNIQUE;
ALTER TABLE withdrawals ADD COLUMN provider_id text;
ALTER TABLE withdrawals ADD COLUMN checked_at timestamptz;
CREATE INDEX withdrawals_processing_idx ON withdrawals (created_at) WHERE status = 'PROCESSING';
