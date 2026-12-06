-- Staff accounts: self-registration with owner approval.
-- New registrations land here as 'pending' and cannot sign in until Admin2026
-- approves them. Passwords are stored as scrypt hashes, never in plain text.
-- This statement only creates a new table; it does not touch existing data.

CREATE TABLE IF NOT EXISTS staff_accounts (
    id            BIGSERIAL PRIMARY KEY,
    username      TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    name          TEXT NOT NULL,
    phone         TEXT,
    status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'active', 'rejected')),
    role          TEXT,
    requested_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_at   TIMESTAMPTZ,
    reviewed_by   TEXT,
    last_login_at TIMESTAMPTZ
);

-- One account per username, compared without case.
CREATE UNIQUE INDEX IF NOT EXISTS staff_accounts_username_key
    ON staff_accounts (lower(username));

CREATE INDEX IF NOT EXISTS staff_accounts_status_idx
    ON staff_accounts (status, requested_at DESC);
