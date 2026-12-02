import { pool, newId } from "../db/pool.js";
import { getResumenClubSemanal } from "./clubResumen.js";

// Super agencias (01/12/2026, pedido de Leo): dato SOLO informativo del agente. Catálogo de nombres
// para elegir al crear/editar un agente en Administración (web/src/components/SelectorSuperAgencia.tsx).
// No interviene en saldos ni deals. Desde el 02/12/2026 puede tener un proveedor y liquidarse como línea "Super agencia"
// dentro del cierre de ese proveedor (ver calcularLineaSuperAgenciaPreview en repo/proveedores.ts). El nombre es único sin distinguir
// mayúsculas, así "norte poker" y "Norte Poker" no quedan como dos super agencias distintas.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS super_agencias (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_super_agencias_name ON super_agencias (lower(name));
ALTER TABLE agents ADD COLUMN IF NOT EXISTS super_agencia_id TEXT REFERENCES super_agencias(id) ON DELETE SET NULL;
-- Proveedor de la super agencia (02/12/2026, pedido de Leo): opcional. Se liquida dentro del cierre de ese proveedor.
ALTER TABLE super_agencias ADD COLUMN IF NOT EXISTS proveedor_id TEXT REFERENCES proveedores(id) ON DELETE SET NULL;`;

let schema: Promise<void> | null = null;
export function asegurarSchemaSuperAgencias(): Promise<void> {
  schema ??= pool.query(SCHEMA).then(() => undefined).catch((e) => { schema = null; throw e; });
  return schema;
}

export async function listSuperAgencias(): Promise<{ id: string; name: string; proveedor_id: string | null; proveedor_name: string | null }[]> {
  await asegurarSchemaSuperAgencias();
  const r = await pool.query(
    `SELECT sa.id, sa.name, sa.proveedor_id, p.name AS proveedor_name
     FROM super_agencias sa LEFT JOIN proveedores p ON p.id = sa.proveedor_id
     ORDER BY lower(sa.name)`
  );
  return r.rows;
}

/** Asigna (o saca, con null) el proveedor de una super agencia. */
export async function asignarProveedorSuperAgencia(id: string, proveedorId: string | null) {
  await asegurarSchemaSuperAgencias();
  try {
    const r = await pool.query(`UPDATE super_agencias SET proveedor_id = $2 WHERE id = $1 RETURNING id, name, proveedor_id`, [id, proveedorId || null]);
    if (!r.rows[0]) throw new Error("Esa super agencia ya no existe.");
    return r.rows[0];
  } catch (e: any) {
    if (e?.code === "23503") throw new Error("Ese proveedor no existe.");
    throw e;
  }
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

// "Cómo quedan las super agencias" (02/12/2026, pedido de Leo). SOLO LECTURA: junta, por super agencia, los números de la
// semana de sus agentes tal como salen de "Resumen por club" (getResumenClubSemanal, filtrado a sus agentes, así nunca hay
// una segunda fórmula) y el saldo actual de esos agentes (mismo criterio que /dashboard/agentes). El "estimado con el
// proveedor" es una cuenta provisoria mientras Leo define el cierre por super agencia: la fórmula de la línea "Club total"
// (resultado + rake × %, invertido) pero solo con sus agentes, con el % de la última línea de club aplicada a ese club.
// No incluye rodeo con memoria ni rebate del club (se calculan sobre el club entero). No guarda ni mueve nada.
function r2(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export async function resumenSuperAgencias(weekStartIn?: string) {
  await asegurarSchemaSuperAgencias();

  const semanasR = await pool.query(
    `SELECT DISTINCT wc.week_start::date::text AS ws FROM weekly_closings wc
     JOIN agents a ON a.id = wc.agent_id
     WHERE a.super_agencia_id IS NOT NULL AND wc.status <> 'REVERTIDO' ORDER BY 1 DESC`
  );
  const semanas: string[] = semanasR.rows.map((x: any) => x.ws);
  const weekStart = weekStartIn && semanas.includes(weekStartIn) ? weekStartIn : semanas[0] ?? null;

  const [sasR, agentesR] = await Promise.all([
    pool.query(`SELECT sa.id, sa.name, sa.proveedor_id, p.name AS proveedor_name FROM super_agencias sa LEFT JOIN proveedores p ON p.id = sa.proveedor_id ORDER BY lower(sa.name)`),
    pool.query(
      `SELECT a.id, a.name, a.super_agencia_id, a.active,
              COALESCE(bal.saldo_balance,0) + COALESCE(mesas.total_mesas,0) AS saldo_total
       FROM agents a
       LEFT JOIN (SELECT agent_id, SUM(amount) AS saldo_balance FROM balances GROUP BY agent_id) bal ON bal.agent_id = a.id
       LEFT JOIN (SELECT agent_id, SUM(result) AS total_mesas FROM weekly_closings
                  WHERE system = 'PREPAGO' AND status <> 'REVERTIDO' GROUP BY agent_id) mesas ON mesas.agent_id = a.id
       WHERE a.super_agencia_id IS NOT NULL
       ORDER BY a.name`
    ),
  ]);
  const saDeAgente = new Map<string, string>(agentesR.rows.map((a: any) => [a.id, a.super_agencia_id]));

  // Clubes donde algún agente de super agencia tiene cierre esa semana.
  const clubesR = weekStart
    ? await pool.query(
        `SELECT DISTINCT wc.club_id FROM weekly_closings wc JOIN agents a ON a.id = wc.agent_id
         WHERE a.super_agencia_id IS NOT NULL AND wc.week_start = $1 AND wc.status <> 'REVERTIDO'`,
        [weekStart]
      )
    : { rows: [] as any[] };
  const clubIds: string[] = clubesR.rows.map((x: any) => x.club_id);

  const [resumenes, pctR] = await Promise.all([
    Promise.all(clubIds.map((id) => getResumenClubSemanal(id, weekStart as string))),
    clubIds.length
      ? pool.query(
          `SELECT DISTINCT ON (l.club_id) l.club_id, l.rakeback_pct, p.name AS proveedor
           FROM proveedor_cierre_lineas l
           JOIN proveedor_cierres pc ON pc.id = l.cierre_id
           JOIN proveedores p ON p.id = pc.proveedor_id
           WHERE l.tipo = 'CLUB' AND pc.status <> 'REVERTIDO' AND l.club_id = ANY($1::text[])
           ORDER BY l.club_id, pc.week_start DESC, l.created_at DESC`,
          [clubIds]
        )
      : Promise.resolve({ rows: [] as any[] }),
  ]);
  const pctPorClub = new Map<string, { pct: number; proveedor: string }>(
    pctR.rows.map((x: any) => [x.club_id, { pct: Number(x.rakeback_pct), proveedor: x.proveedor }])
  );

  const filasPorSa = new Map<string, any[]>();
  for (const res of resumenes) {
    if (!res) continue;
    const ref = pctPorClub.get(res.clubId) ?? null;
    for (const f of res.filas) {
      const saId = saDeAgente.get(f.agentId);
      if (!saId) continue;
      const estimado = ref ? r2(-(f.resultado + f.rakeTotal * ref.pct)) : null;
      const arr = filasPorSa.get(saId) ?? [];
      arr.push({
        agentId: f.agentId,
        agentName: f.agentName,
        clubId: res.clubId,
        clubName: res.clubName,
        system: f.system,
        jugadores: f.jugadores,
        resultado: r2(f.resultado),
        rake: r2(f.rakeTotal),
        rakebackAgente: r2(f.rakebackAgente),
        cierreAgente: r2(f.cierreFinalAgente),
        gananciaPorRake: r2(f.gananciaPorRake),
        pctProveedor: ref?.pct ?? null,
        proveedor: ref?.proveedor ?? null,
        estimadoProveedor: estimado,
      });
      filasPorSa.set(saId, arr);
    }
  }

  const superAgencias = sasR.rows.map((sa: any) => {
    const agentes = agentesR.rows.filter((a: any) => a.super_agencia_id === sa.id);
    const filas = (filasPorSa.get(sa.id) ?? []).sort((a, b) => a.clubName.localeCompare(b.clubName) || a.agentName.localeCompare(b.agentName));
    const sum = (k: string) => r2(filas.reduce((t, f) => t + (Number(f[k]) || 0), 0));
    const sinPct = filas.some((f) => f.estimadoProveedor === null);
    return {
      id: sa.id,
      name: sa.name,
      proveedorId: sa.proveedor_id ?? null,
      proveedorName: sa.proveedor_name ?? null,
      agentes: agentes.map((a: any) => ({ id: a.id, name: a.name, active: a.active, saldo: r2(Number(a.saldo_total)) })),
      saldoAgentes: r2(agentes.reduce((t: number, a: any) => t + Number(a.saldo_total), 0)),
      semana: {
        agentesConCierre: new Set(filas.map((f) => f.agentId)).size,
        jugadores: filas.some((f) => f.jugadores != null) ? filas.reduce((t, f) => t + (Number(f.jugadores) || 0), 0) : null,
        resultado: sum("resultado"),
        rake: sum("rake"),
        rakebackAgentes: sum("rakebackAgente"),
        cierreAgentes: sum("cierreAgente"),
        gananciaPorRake: sum("gananciaPorRake"),
        estimadoProveedor: filas.length && !sinPct ? sum("estimadoProveedor") : null,
        filas,
      },
    };
  });

  return { semanas, weekStart, superAgencias };
}
