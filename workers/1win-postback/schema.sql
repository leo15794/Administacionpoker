-- Tabla de auditoria de 1win-postback. Una fila por postback recibido (salvo los 401).
-- Crear con: npx wrangler d1 execute 1win-postbacks --remote --file=schema.sql
CREATE TABLE IF NOT EXISTS postbacks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL,      -- cuando llego (ISO, UTC)
  outcome     TEXT NOT NULL,      -- meta_ok | meta_error | ignored | richads | sin_sub1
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
  detail      TEXT,               -- error de Meta, o query cruda (key oculta) si el evento era desconocido
  has_click   INTEGER             -- 1 si se encontro el clic del bridge (IP/UA/fbp) por sub1
);
CREATE INDEX IF NOT EXISTS idx_postbacks_received ON postbacks (received_at);
CREATE INDEX IF NOT EXISTS idx_postbacks_tx ON postbacks (tx);

-- Clics guardados por 1win-bridge (misma base). Se borran solos a los 30 dias.
CREATE TABLE IF NOT EXISTS clicks (
  sub1       TEXT PRIMARY KEY,    -- el mismo sub1 que el bridge manda a 1win y 1win devuelve en el postback
  created_at TEXT NOT NULL,       -- momento del clic (ISO, UTC)
  fbc        TEXT,                -- cookie _fbc de la landing, o fb.1.<ms>.<fbclid>
  fbp        TEXT,                -- cookie _fbp de la landing (si la landing la pasa)
  ip         TEXT,                -- IP del usuario al hacer clic
  ua         TEXT,                -- navegador (user agent) del usuario
  source_url TEXT                 -- pagina desde la que hizo clic
);
CREATE INDEX IF NOT EXISTS idx_clicks_created ON clicks (created_at);

-- Si la tabla postbacks ya existia (creada antes de has_click), correr una sola vez:
--   ALTER TABLE postbacks ADD COLUMN has_click INTEGER;
