// Cargas y descargas de fichas de Suprema (23/12/2026, pedido de Leo). Guarda lo que trae el reporte del club para consultarlo en su
// propia sección ("Fichas Suprema"). SOLO CONSULTA: tablas propias, sin relación con saldos, balances, supervisor_movimientos ni
// cierres; importar o quitar un archivo acá no cambia ningún número del resto del panel. Lectura del Excel: engine/importFichasSuprema.ts.
import { pool, newId } from "../db/pool.js";
import { parseFichasSuprema } from "../engine/importFichasSuprema.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS fichas_suprema_imports (
  id          TEXT PRIMARY KEY,
  club_id     TEXT NOT NULL,
  club_nombre TEXT NOT NULL,
  archivo     TEXT,
  desde       DATE NOT NULL,
  hasta       DATE NOT NULL,
  exportado   TIMESTAMPTZ NOT NULL,
  nuevos      INTEGER NOT NULL DEFAULT 0,
  repetidos   INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS fichas_suprema_movs (
  id          BIGSERIAL PRIMARY KEY,
  import_id   TEXT NOT NULL REFERENCES fichas_suprema_imports(id) ON DELETE CASCADE,
  club_id     TEXT NOT NULL,
  hoja        TEXT NOT NULL CHECK (hoja IN ('TRADE','CREDIT')),
  fecha       TIMESTAMPTZ NOT NULL,
  tipo        TEXT NOT NULL CHECK (tipo IN ('CARGA','DESCARGA')),
  monto       NUMERIC(18,4) NOT NULL CHECK (monto >= 0),
  op_rol      TEXT NOT NULL CHECK (op_rol IN ('MANAGER','AGENTE','SUBAGENTE')),
  op_id       TEXT NOT NULL,
  op_nombre   TEXT NOT NULL,
  dest_id     TEXT NOT NULL,
  dest_nombre TEXT NOT NULL,
  n           INTEGER NOT NULL DEFAULT 1,
  UNIQUE (club_id, hoja, fecha, tipo, monto, op_id, dest_id, n)
);
`;

let schema: Promise<void> | null = null;
function asegurarSchema(): Promise<void> {
  schema ??= pool.query(SCHEMA).then(() => undefined).catch((e) => { schema = null; throw e; });
  return schema;
}

// Las fechas se filtran y se muestran en hora argentina, que es la del reporte.
const FECHA_AR = `(m.fecha AT TIME ZONE 'America/Argentina/Buenos_Aires')`;

export async function importarFichasSuprema(buffer: Buffer, archivo: string | null, createdBy: string | null) {
  const rep = await parseFichasSuprema(buffer);
  await asegurarSchema();
  const id = newId("fsimp");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO fichas_suprema_imports (id, club_id, club_nombre, archivo, desde, hasta, exportado, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, rep.clubId, rep.clubNombre, archivo, rep.desde, rep.hasta, rep.exportado, createdBy]
    );
    const ins = await client.query(
      `INSERT INTO fichas_suprema_movs (import_id, club_id, hoja, fecha, tipo, monto, op_rol, op_id, op_nombre, dest_id, dest_nombre, n)
       SELECT $1, $2, x.hoja, x.fecha, x.tipo, x.monto, x."opRol", x."opId", x."opNombre", x."destId", x."destNombre", x.n
       FROM jsonb_to_recordset($3::jsonb) AS x(hoja text, fecha timestamptz, tipo text, monto numeric, "opRol" text, "opId" text, "opNombre" text, "destId" text, "destNombre" text, n int)
       ON CONFLICT (club_id, hoja, fecha, tipo, monto, op_id, dest_id, n) DO NOTHING`,
      [id, rep.clubId, JSON.stringify(rep.movimientos)]
    );
    const nuevos = ins.rowCount ?? 0;
    const repetidos = rep.movimientos.length - nuevos;
    if (nuevos === 0) {
      // Archivo ya importado (o sin movimientos): no deja una importación vacía en la lista.
      await client.query("ROLLBACK");
    } else {
      await client.query(`UPDATE fichas_suprema_imports SET nuevos = $2, repetidos = $3 WHERE id = $1`, [id, nuevos, repetidos]);
      await client.query("COMMIT");
    }
    return { clubId: rep.clubId, clubNombre: rep.clubNombre, desde: rep.desde, hasta: rep.hasta, nuevos, repetidos, avisos: rep.avisos };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Importaciones hechas y movimientos del club entre dos días (inclusive). Sin filtros: el rango del último archivo subido. */
export async function getFichasSuprema(f: { clubId?: string; desde?: string; hasta?: string }) {
  await asegurarSchema();
  const imports = (
    await pool.query(
      `SELECT id, club_id, club_nombre, archivo, desde, hasta, exportado, nuevos, repetidos, created_by, created_at
       FROM fichas_suprema_imports ORDER BY created_at DESC`
    )
  ).rows;
  const clubId = imports.some((i) => i.club_id === f.clubId) ? f.clubId : imports[0]?.club_id;
  const ultimo = imports.find((i) => i.club_id === clubId);
  if (!ultimo) return { imports, clubId: null, desde: null, hasta: null, movimientos: [] };
  const desde = f.desde || ultimo.desde;
  const hasta = f.hasta || ultimo.hasta;
  const movimientos = (
    await pool.query(
      `SELECT m.id, m.hoja, to_char(${FECHA_AR}, 'YYYY-MM-DD HH24:MI:SS') AS fecha, m.tipo, m.monto::float8 AS monto,
              m.op_rol, m.op_id, m.op_nombre, m.dest_id, m.dest_nombre
       FROM fichas_suprema_movs m
       WHERE m.club_id = $1 AND ${FECHA_AR} >= $2::date AND ${FECHA_AR} < $3::date + 1
       ORDER BY m.fecha DESC, m.id DESC`,
      [clubId, desde, hasta]
    )
  ).rows;
  return { imports, clubId, desde, hasta, movimientos };
}

/** Quita un archivo importado y los movimientos que entraron con él. */
export async function quitarImportFichasSuprema(id: string) {
  await asegurarSchema();
  const r = await pool.query(`DELETE FROM fichas_suprema_imports WHERE id = $1`, [id]);
  if (!r.rowCount) throw new Error("Ese archivo ya no está importado.");
  return { ok: true };
}
