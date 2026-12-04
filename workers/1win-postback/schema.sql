-- Tabla de auditoria de 1win-postback. Una fila por postback recibido (salvo los 401).
-- Crear con: npx wrangler d1 execute 1win-postbacks --remote --file=schema.sql
CREATE TABLE IF NOT EXISTS postbacks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL,      -- cuando llego (ISO, UTC)
  outcome     TEXT NOT NULL,      -- meta_ok | meta_error | ignored | richads
  raw_event   TEXT,               -- {event} tal como lo manda 1win
  event_name  TEXT,               -- evento que se mando (CompleteRegistration, Purchase, ...)
  event_id    TEXT,               -- id de deduplicacion enviado a Meta
  tx          TEXT,               -- {transaction_id}
  sub1        TEXT,
  has_fbc     INTEGER,            -- 1 si se pudo rearmar el fbc
  country     TEXT,
  amount      REAL,
  currency    TEXT,
  user_hash   TEXT,               -- SHA-256 del user_id (no se guarda el id en claro)
  event_time  INTEGER,            -- segundos Unix enviados a Meta
  time_note   TEXT,               -- sin_fecha | fecha_invalida | fecha_fuera_de_rango | NULL
  meta_status INTEGER,            -- codigo HTTP de Meta / RichAds
  detail      TEXT                -- error de Meta, o query cruda (key oculta) si el evento era desconocido
);
CREATE INDEX IF NOT EXISTS idx_postbacks_received ON postbacks (received_at);
CREATE INDEX IF NOT EXISTS idx_postbacks_tx ON postbacks (tx);
