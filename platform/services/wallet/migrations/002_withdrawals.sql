-- Player withdrawals (FR-WAL-005, FR-RG-014). REQUESTED holds the money in PENDING_WITHDRAWAL until finance
-- pays it out (PAID), or the player cancels or finance rejects it (both return it to CASH).
CREATE TABLE withdrawals (
  id           uuid PRIMARY KEY,
  player_id    uuid NOT NULL,
  request_id   uuid NOT NULL,
  currency     text NOT NULL,
  amount       bigint NOT NULL CHECK (amount > 0),
  status       text NOT NULL CHECK (status IN ('REQUESTED', 'PAID', 'CANCELLED', 'REJECTED')),
  created_at   timestamptz NOT NULL,
  closed_at    timestamptz,
  closed_by    text,
  close_reason text,
  payout_ref   text,
  UNIQUE (player_id, request_id)
);
CREATE INDEX withdrawals_player_idx ON withdrawals (player_id, created_at DESC);
CREATE INDEX withdrawals_open_idx ON withdrawals (created_at) WHERE status = 'REQUESTED';
