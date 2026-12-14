CREATE TABLE IF NOT EXISTS staff_bootstrap (
  id TINYINT NOT NULL PRIMARY KEY,
  initialized_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (id=1)
);
CREATE TABLE IF NOT EXISTS staff_revoked (
  session_id CHAR(36) NOT NULL PRIMARY KEY,
  expires_at TIMESTAMP(3) NOT NULL,
  INDEX ix_staff_expiry (expires_at)
);
