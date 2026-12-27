-- The state an account had before a time-out or self-exclusion, restored when the restriction ends.
-- NULL means ACTIVE (rows restricted before this column existed).
ALTER TABLE players ADD COLUMN IF NOT EXISTS state_before text;
