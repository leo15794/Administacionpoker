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
ALTER TABLE super_agencias ADD COLUMN IF NOT EXISTS proveedor_id TEXT REFERENCES proveedores(id) ON DELETE SET NULL;
-- Super agencia por club (02/12/2026, pedido de Leo: "legolaaz12 en Fénix GG es de una super agencia y en TeamBack GG de otra").
-- Sin fila = vale la general del agente (agents.super_agencia_id). Con fila y super_agencia_id NULL = en ese club no es de ninguna.
CREATE TABLE IF NOT EXISTS agent_club_super_agencia (
  agent_id          TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  club_id           TEXT NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  super_agencia_id  TEXT REFERENCES super_agencias(id) ON DELETE SET NULL,
  PRIMARY KEY (agent_id, club_id)
);`;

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

/** Super agencia que vale para un agente en un club: la del club si tiene una propia (aunque sea "ninguna"), si no la general.
 *  Expresión SQL para usar con `agents a` y un club (columna o parámetro); necesita el LEFT JOIN de joinSaClub. */
export const SA_EFECTIVA = `(CASE WHEN sac.agent_id IS NOT NULL THEN sac.super_agencia_id ELSE a.super_agencia_id END)`;
export const joinSaClub = (clubExpr: string) => `LEFT JOIN agent_club_super_agencia sac ON sac.agent_id = a.id AND sac.club_id = ${clubExpr}`;

/** Fija la super agencia de un agente en un club. modo "general" = sacar la excepción (vuelve a la general del agente). */
export async function asignarSuperAgenciaClub(agentId: string, clubId: string, valor: { general: true } | { superAgenciaId: string | null }) {
  await asegurarSchemaSuperAgencias();
  if ("general" in valor) {
    await pool.query(`DELETE FROM agent_club_super_agencia WHERE agent_id = $1 AND club_id = $2`, [agentId, clubId]);
    return;
  }
  try {
    await pool.query(
      `INSERT INTO agent_club_super_agencia (agent_id, club_id, super_agencia_id) VALUES ($1,$2,$3)
       ON CONFLICT (agent_id, club_id) DO UPDATE SET super_agencia_id = EXCLUDED.super_agencia_id`,
      [agentId, clubId, valor.superAgenciaId]
    );
  } catch (e: any) {
    if (e?.code === "23503") throw new Error("Esa super agencia, agente o club ya no existe.");
    throw e;
  }
}

/** Pares (agente, club) con cierre esa semana y la super agencia que vale para cada uno (solo los que tienen alguna). */
export async function paresSuperAgenciaSemana(weekStart: string): Promise<{ agentId: string; clubId: string; superAgenciaId: string }[]> {
  await asegurarSchemaSuperAgencias();
  const r = await pool.query(
    `SELECT DISTINCT wc.agent_id, wc.club_id, ${SA_EFECTIVA} AS sa_id
     FROM weekly_closings wc JOIN agents a ON a.id = wc.agent_id ${joinSaClub("wc.club_id")}
     WHERE wc.week_start = $1 AND wc.status <> 'REVERTIDO' AND ${SA_EFECTIVA} IS NOT NULL`,
    [weekStart]
  );
  return r.rows.map((x: any) => ({ agentId: x.agent_id, clubId: x.club_id, superAgenciaId: x.sa_id }));
}

/** Agentes que en ese club son de alguna de esas super agencias. */
export async function agentesDeSuperAgenciasEnClub(saIds: string[], clubId: string): Promise<string[]> {
  if (!saIds.length) return [];
  await asegurarSchemaSuperAgencias();
  const r = await pool.query(`SELECT a.id FROM agents a ${joinSaClub("$2")} WHERE ${SA_EFECTIVA} = ANY($1::text[])`, [saIds, clubId]);
  return r.rows.map((x: any) => x.id);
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
// una segunda fórmula) y el saldo actual de esos agentes (mismo criterio que /dashboard/agentes). Lo del proveedor
// ((resultado + rake × %) invertido) y la ganancia por rake (rake × % - rakeback del agente) usan el % con el que se cerró la super
// agencia esa semana (22/12/2026, pedido de Leo: antes iba siempre el del club, 75%, aunque se cerrara al 60%). Si todavía no se cerró
// es un estimado: último % con el que se cerró esa super agencia, o el de la última línea de club si nunca se cerró. No incluye rodeo con memoria ni rebate del club (se calculan sobre el club entero). No guarda ni mueve nada.
function r2(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export async function resumenSuperAgencias(weekStartIn?: string) {
  await asegurarSchemaSuperAgencias();

  // Desde el 02/12/2026 la super agencia es por (agente, club): ver SA_EFECTIVA.
  const semanasR = await pool.query(
    `SELECT DISTINCT wc.week_start::date::text AS ws FROM weekly_closings wc
     JOIN agents a ON a.id = wc.agent_id ${joinSaClub("wc.club_id")}
     WHERE ${SA_EFECTIVA} IS NOT NULL AND wc.status <> 'REVERTIDO' ORDER BY 1 DESC`
  );
  const semanas: string[] = semanasR.rows.map((x: any) => x.ws);
  const weekStart = weekStartIn && semanas.includes(weekStartIn) ? weekStartIn : semanas[0] ?? null;

  // Saldo actual por (agente, club) con la super agencia que vale en ese club. Los clubes de un agente son los de sus deals,
  // sus saldos y sus cierres. Un agente con super agencia general y sin ningún club igual aparece (saldo 0).
  const [sasR, paresR, sueltosR] = await Promise.all([
    pool.query(`SELECT sa.id, sa.name, sa.proveedor_id, p.name AS proveedor_name FROM super_agencias sa LEFT JOIN proveedores p ON p.id = sa.proveedor_id ORDER BY lower(sa.name)`),
    pool.query(
      `WITH pares AS (
         SELECT agent_id, club_id FROM agent_club_deals
         UNION SELECT agent_id, club_id FROM balances
         UNION SELECT agent_id, club_id FROM weekly_closings WHERE status <> 'REVERTIDO'
       )
       SELECT p.agent_id, p.club_id, c.name AS club_name, a.name, a.active, ${SA_EFECTIVA} AS sa_id,
              COALESCE(b.amount,0) + COALESCE(m.total_mesas,0) AS saldo
       FROM pares p
       JOIN agents a ON a.id = p.agent_id
       JOIN clubs c ON c.id = p.club_id
       ${joinSaClub("p.club_id")}
       LEFT JOIN balances b ON b.agent_id = p.agent_id AND b.club_id = p.club_id
       LEFT JOIN (SELECT agent_id, club_id, SUM(result) AS total_mesas FROM weekly_closings
                  WHERE system = 'PREPAGO' AND status <> 'REVERTIDO' GROUP BY agent_id, club_id) m
              ON m.agent_id = p.agent_id AND m.club_id = p.club_id
       WHERE ${SA_EFECTIVA} IS NOT NULL OR a.super_agencia_id IS NOT NULL
             OR EXISTS (SELECT 1 FROM agent_club_super_agencia x WHERE x.agent_id = a.id AND x.super_agencia_id IS NOT NULL)`
    ),
    pool.query(
      `SELECT a.id, a.name, a.active, a.super_agencia_id FROM agents a
       WHERE a.super_agencia_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM agent_club_deals d WHERE d.agent_id = a.id)
         AND NOT EXISTS (SELECT 1 FROM balances b WHERE b.agent_id = a.id)
         AND NOT EXISTS (SELECT 1 FROM weekly_closings w WHERE w.agent_id = a.id AND w.status <> 'REVERTIDO')`
    ),
  ]);
  // Clubes de cada agente (para saber si está repartido entre super agencias).
  const clubesDeAgente = new Map<string, number>();
  for (const x of paresR.rows) clubesDeAgente.set(x.agent_id, (clubesDeAgente.get(x.agent_id) ?? 0) + 1);

  const pares = weekStart ? await paresSuperAgenciaSemana(weekStart) : [];
  const saDePar = new Map<string, string>(pares.map((x) => [`${x.agentId}|${x.clubId}`, x.superAgenciaId]));
  const clubIds: string[] = [...new Set(pares.map((x) => x.clubId))];

  const [resumenes, pctR, pctSaR] = await Promise.all([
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
    // Último cierre aplicado de cada (super agencia, club) hasta esa semana: si es de esa misma semana, es el % real.
    clubIds.length
      ? pool.query(
          `SELECT DISTINCT ON (l.super_agencia_id, l.club_id) l.super_agencia_id, l.club_id, l.rakeback_pct, p.name AS proveedor,
                  pc.week_start = $2::date AS aplicado
           FROM proveedor_cierre_lineas l
           JOIN proveedor_cierres pc ON pc.id = l.cierre_id
           JOIN proveedores p ON p.id = pc.proveedor_id
           WHERE l.tipo = 'SUPER_AGENCIA' AND l.super_agencia_id IS NOT NULL AND l.rakeback_pct IS NOT NULL
             AND pc.status <> 'REVERTIDO' AND l.club_id = ANY($1::text[]) AND pc.week_start <= $2::date
           ORDER BY l.super_agencia_id, l.club_id, pc.week_start DESC, l.created_at DESC`,
          [clubIds, weekStart]
        )
      : Promise.resolve({ rows: [] as any[] }),
  ]);
  const pctPorSaClub = new Map<string, { pct: number; proveedor: string; aplicado: boolean }>(
    pctSaR.rows.map((x: any) => [`${x.super_agencia_id}|${x.club_id}`, { pct: Number(x.rakeback_pct), proveedor: x.proveedor, aplicado: x.aplicado === true }])
  );
  const pctPorClub = new Map<string, { pct: number; proveedor: string }>(
    pctR.rows.map((x: any) => [x.club_id, { pct: Number(x.rakeback_pct), proveedor: x.proveedor }])
  );

  const filasPorSa = new Map<string, any[]>();
  for (const res of resumenes) {
    if (!res) continue;
    for (const f of res.filas) {
      const saId = saDePar.get(`${f.agentId}|${res.clubId}`);
      if (!saId) continue;
      const refSa = pctPorSaClub.get(`${saId}|${res.clubId}`);
      const ref = refSa ?? pctPorClub.get(res.clubId) ?? null;
      const montoProveedor = ref ? r2(-(f.resultado + f.rakeTotal * ref.pct)) : null;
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
        // Con % del proveedor: lo que reconoce sobre el rake menos el rakeback del agente. Sin ninguno, la del resumen del club.
        gananciaPorRake: r2(ref ? f.rakeTotal * ref.pct - f.rakebackAgente : f.gananciaPorRake),
        pctProveedor: ref?.pct ?? null,
        proveedor: ref?.proveedor ?? null,
        cerrado: refSa?.aplicado === true,
        montoProveedor,
      });
      filasPorSa.set(saId, arr);
    }
  }

  const superAgencias = sasR.rows.map((sa: any) => {
    const porAgente = new Map<string, { id: string; name: string; active: boolean; saldo: number; clubes: string[]; parcial: boolean }>();
    for (const x of paresR.rows) {
      if (x.sa_id !== sa.id) continue;
      const ag = porAgente.get(x.agent_id) ?? { id: x.agent_id, name: x.name, active: x.active, saldo: 0, clubes: [] as string[], parcial: false };
      ag.saldo += Number(x.saldo);
      ag.clubes.push(x.club_name);
      porAgente.set(x.agent_id, ag);
    }
    for (const x of sueltosR.rows) {
      if (x.super_agencia_id === sa.id) porAgente.set(x.id, { id: x.id, name: x.name, active: x.active, saldo: 0, clubes: [], parcial: false });
    }
    for (const ag of porAgente.values()) {
      ag.parcial = ag.clubes.length > 0 && ag.clubes.length < (clubesDeAgente.get(ag.id) ?? 0);
      ag.clubes.sort((p, q) => p.localeCompare(q));
    }
    const agentes = [...porAgente.values()].sort((p, q) => p.name.localeCompare(q.name));
    const filas = (filasPorSa.get(sa.id) ?? []).sort((a, b) => a.clubName.localeCompare(b.clubName) || a.agentName.localeCompare(b.agentName));
    const sum = (k: string) => r2(filas.reduce((t, f) => t + (Number(f[k]) || 0), 0));
    const sinPct = filas.some((f) => f.montoProveedor === null);
    return {
      id: sa.id,
      name: sa.name,
      proveedorId: sa.proveedor_id ?? null,
      proveedorName: sa.proveedor_name ?? null,
      // parcial = el agente tiene otros clubes en otra super agencia (o en ninguna): se muestran sus clubes de esta.
      agentes: agentes.map((a) => ({ id: a.id, name: a.name, active: a.active, saldo: r2(a.saldo), clubes: a.clubes, parcial: a.parcial })),
      saldoAgentes: r2(agentes.reduce((t, a) => t + a.saldo, 0)),
      semana: {
        agentesConCierre: new Set(filas.map((f) => f.agentId)).size,
        jugadores: filas.some((f) => f.jugadores != null) ? filas.reduce((t, f) => t + (Number(f.jugadores) || 0), 0) : null,
        resultado: sum("resultado"),
        rake: sum("rake"),
        rakebackAgentes: sum("rakebackAgente"),
        cierreAgentes: sum("cierreAgente"),
        gananciaPorRake: sum("gananciaPorRake"),
        // true = todas sus filas ya se cerraron con el proveedor esa semana; false = hay al menos una estimada.
        cerrado: filas.length > 0 && filas.every((f) => f.cerrado),
        montoProveedor: filas.length && !sinPct ? sum("montoProveedor") : null,
        filas,
      },
    };
  });

  return { semanas, weekStart, superAgencias };
}
