import { pool, newId } from "../db/pool.js";

// Super agencias (01/12/2026, pedido de Leo): dato SOLO informativo del agente. Catálogo de nombres
// para elegir al crear/editar un agente en Administración (web/src/components/SelectorSuperAgencia.tsx).
// No interviene en saldos, cierres, deals ni liquidaciones. El nombre es único sin distinguir
// mayúsculas, así "norte poker" y "Norte Poker" no quedan como dos super agencias distintas.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS super_agencias (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_super_agencias_name ON super_agencias (lower(name));
ALTER TABLE agents ADD COLUMN IF NOT EXISTS super_agencia_id TEXT REFERENCES super_agencias(id) ON DELETE SET NULL;`;

let schema: Promise<void> | null = null;
export function asegurarSchemaSuperAgencias(): Promise<void> {
  schema ??= pool.query(SCHEMA).then(() => undefined).catch((e) => { schema = null; throw e; });
  return schema;
}

export async function listSuperAgencias(): Promise<{ id: string; name: string }[]> {
  await asegurarSchemaSuperAgencias();
  const r = await pool.query(`SELECT id, name FROM super_agencias ORDER BY lower(name)`);
  return r.rows;
}

/** Crea la super agencia, o devuelve la existente si ya hay una con ese nombre (sin distinguir mayúsculas). */
export async function crearSuperAgencia(nombre: string): Promise<{ id: string; name: string }> {
  await asegurarSchemaSuperAgencias();
  const name = nombre.trim().replace(/\s+/g, " ");
  if (!name) throw new Error("El nombre de la super agencia es obligatorio.");
  const ins = await pool.query(
    `INSERT INTO super_agencias (id, name) VALUES ($1, $2) ON CONFLICT (lower(name)) DO NOTHING RETURNING id, name`,
    [newId("sag"), name]
  );
  if (ins.rows[0]) return ins.rows[0];
  const ex = await pool.query(`SELECT id, name FROM super_agencias WHERE lower(name) = lower($1)`, [name]);
  return ex.rows[0];
}
