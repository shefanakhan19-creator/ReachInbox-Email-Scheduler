-- ReachInbox Email Scheduler - MySQL 8 schema (idempotent: safe to run on every boot).
-- All DATETIME values are stored in UTC.

CREATE TABLE IF NOT EXISTS users (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  google_id    VARCHAR(64)  NOT NULL,
  email        VARCHAR(255) NOT NULL,
  name         VARCHAR(255) NOT NULL,
  picture      VARCHAR(1024) NULL,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_users_google_id (google_id),
  KEY idx_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- SMTP senders owned by a user. The SMTP password is AES-256-GCM encrypted by the app.
CREATE TABLE IF NOT EXISTS senders (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id       BIGINT UNSIGNED NOT NULL,
  name          VARCHAR(255) NOT NULL,
  from_email    VARCHAR(255) NOT NULL,
  smtp_host     VARCHAR(255) NOT NULL,
  smtp_port     INT UNSIGNED NOT NULL,
  smtp_secure   TINYINT(1)   NOT NULL DEFAULT 0,
  smtp_user     VARCHAR(255) NULL,
  smtp_pass_enc TEXT NULL,
  is_ethereal   TINYINT(1)   NOT NULL DEFAULT 0,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_senders_user_email (user_id, from_email),
  CONSTRAINT fk_senders_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One Slack incoming-webhook connection per user. The webhook URL is encrypted by the app.
CREATE TABLE IF NOT EXISTS slack_connections (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id          BIGINT UNSIGNED NOT NULL,
  team_id          VARCHAR(64)  NULL,
  team_name        VARCHAR(255) NULL,
  channel          VARCHAR(255) NULL,
  channel_id       VARCHAR(64)  NULL,
  webhook_url_enc  TEXT NOT NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_slack_user (user_id),
  CONSTRAINT fk_slack_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per "Schedule" click. idempotency_key makes retried submissions safe.
CREATE TABLE IF NOT EXISTS batches (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id          BIGINT UNSIGNED NOT NULL,
  sender_id        BIGINT UNSIGNED NOT NULL,
  subject          VARCHAR(998) NOT NULL,
  body             MEDIUMTEXT NOT NULL,
  start_at         DATETIME(3) NOT NULL,
  delay_ms         INT UNSIGNED NOT NULL,
  hourly_limit     INT UNSIGNED NOT NULL,
  total_count      INT UNSIGNED NOT NULL,
  idempotency_key  VARCHAR(64) NULL,
  created_at       DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_batches_idempotency (user_id, idempotency_key),
  KEY idx_batches_user_created (user_id, created_at),
  CONSTRAINT fk_batches_user   FOREIGN KEY (user_id)   REFERENCES users(id)   ON DELETE CASCADE,
  CONSTRAINT fk_batches_sender FOREIGN KEY (sender_id) REFERENCES senders(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per recipient. This is the source of truth; Redis only holds the delayed jobs.
CREATE TABLE IF NOT EXISTS emails (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  batch_id      BIGINT UNSIGNED NOT NULL,
  user_id       BIGINT UNSIGNED NOT NULL,
  sender_id     BIGINT UNSIGNED NOT NULL,
  seq           INT UNSIGNED NOT NULL,
  recipient     VARCHAR(320) NOT NULL,
  subject       VARCHAR(998) NOT NULL,
  status        ENUM('scheduled','sending','sent','failed','unknown') NOT NULL DEFAULT 'scheduled',
  scheduled_at  DATETIME(3) NOT NULL,
  sending_at    DATETIME(3) NULL,
  processed_at  DATETIME(3) NULL,
  attempts      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  error         VARCHAR(1000) NULL,
  message_id    VARCHAR(255) NULL,
  preview_url   VARCHAR(1024) NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  -- Duplicate-prevention: a recipient can appear only once per batch.
  UNIQUE KEY uq_emails_batch_recipient (batch_id, recipient),
  KEY idx_emails_user_status_sched (user_id, status, scheduled_at),
  KEY idx_emails_user_status_processed (user_id, status, processed_at),
  KEY idx_emails_status_sending (status, sending_at),
  KEY idx_emails_batch_seq (batch_id, seq),
  KEY idx_emails_sender (sender_id),
  CONSTRAINT fk_emails_batch  FOREIGN KEY (batch_id)  REFERENCES batches(id) ON DELETE CASCADE,
  CONSTRAINT fk_emails_user   FOREIGN KEY (user_id)   REFERENCES users(id)   ON DELETE CASCADE,
  CONSTRAINT fk_emails_sender FOREIGN KEY (sender_id) REFERENCES senders(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Durable de-duplication of "hourly limit reached" Slack alerts (one per sender per hour window).
CREATE TABLE IF NOT EXISTS rate_limit_alerts (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sender_id     BIGINT UNSIGNED NOT NULL,
  window_start  DATETIME(3) NOT NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_alert_sender_window (sender_id, window_start),
  CONSTRAINT fk_alert_sender FOREIGN KEY (sender_id) REFERENCES senders(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
