// Personas a cargo de un ajuste extraordinario (18/12/2026, pedido de Leo: "cuando nos retiene fichas, quiero poder
// agregar a un supervisor/agente y que eso impacte de forma negativa ... y si se cobra en cuotas que todos los meses
// que vayan pasando se vaya descontando").
//
// Antes "Absorbe agente / Absorbe supervisor" eran solo informativos. Ahora cada ajuste puede tener una o varias
// cuentas (supervisores o agentes con cuenta, las mismas de Supervisores/Agentes) con el monto que pone cada una. Ese
// monto se descuenta en las MISMAS cuotas que la parte de DigiPlayers: una por cada período de Ganancias que se cierra
// (Leo eligió "al cerrar cada período", no por calendario). Cada cuota es un AJUSTE negativo de cuenta corriente en la
// cuenta de esa persona; reabrir el período lo revierte.
import type { PoolClient } from "pg";
import { pool, newId } from "../db/pool.js";
import { registrarCargoRetencionEnCuenta, revertirCargoRetencionEnCuenta } from "./supervisores.js";

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export interface CargoInput {
  cuentaAgentId: string;
  monto: number;
}

let tablasListas: Promise<void> | null = null;
export function asegurarTablasCargos(): Promise<void> {
  tablasListas ??= pool
    .query(
      `CREATE TABLE IF NOT EXISTS extraordinary_adjustment_cargos (
        id              TEXT PRIMARY KEY,
        adjustment_id   TEXT NOT NULL REFERENCES extraordinary_adjustments(id) ON DELETE CASCADE,
        cuenta_agent_id TEXT NOT NULL REFERENCES agents(id),
        monto           NUMERIC(18,4) NOT NULL CHECK (monto > 0),
        created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE(adjustment_id, cuenta_agent_id)
      );
      CREATE INDEX IF NOT EXISTS extraordinary_adjustment_cargos_adj_idx ON extraordinary_adjustment_cargos(adjustment_id);
      CREATE TABLE IF NOT EXISTS extraordinary_adjustment_cargo_aplicaciones (
        id            TEXT PRIMARY KEY,
        cargo_id      TEXT NOT NULL REFERENCES extraordinary_adjustment_cargos(id) ON DELETE CASCADE,
        period_id     TEXT NOT NULL REFERENCES profit_periods(id) ON DELETE CASCADE,
        amount        NUMERIC(18,4) NOT NULL,
        movimiento_id TEXT REFERENCES supervisor_movimientos(id),
        applied_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE(cargo_id, period_id)
      );
      CREATE INDEX IF NOT EXISTS extraordinary_adjustment_cargo_apl_period_idx ON extraordinary_adjustment_cargo_aplicaciones(period_id);`
    )
    .then(() => undefined)
    .catch((err) => {
      tablasListas = null;
      throw err;
    });
  return tablasListas;
}

/** Cuota que le toca a un cargo en el próximo cierre: monto / cuotas, y la última cobra el resto exacto (mismo criterio
 * que calcularCuota de DigiPlayers en profitPeriods.ts) para no dejar centavos colgados. */
export function cuotaDeCargo(monto: number, periodosTotales: number, periodosAplicados: number, yaAplicado: number): number {
  const esUltima = periodosAplicados + 1 >= periodosTotales;
  if (esUltima) return round2(monto - yaAplicado);
  return round2(monto / periodosTotales);
}

/** Cargos de varios ajustes, con nombre de la cuenta y lo ya descontado. */
export async function listCargosDeAjustes(adjustmentIds: string[], client?: PoolClient) {
  await asegurarTablasCargos();
  if (!adjustmentIds.length) return [] as any[];
  const db = client ?? pool;
  const r = await db.query(
    `SELECT c.id, c.adjustment_id, c.cuenta_agent_id, c.monto::float AS monto, a.name AS cuenta_nombre,
            (a.account_type = 'SUPERVISOR' OR EXISTS (SELECT 1 FROM agents s WHERE s.supervisor = a.name)) AS es_supervisor,
            COALESCE((SELECT SUM(x.amount) FROM extraordinary_adjustment_cargo_aplicaciones x WHERE x.cargo_id = c.id), 0)::float AS descontado
     FROM extraordinary_adjustment_cargos c JOIN agents a ON a.id = c.cuenta_agent_id
     WHERE c.adjustment_id = ANY($1::text[])
     ORDER BY a.name`,
    [adjustmentIds]
  );
  return r.rows;
}

/** Valida y normaliza la lista que manda el formulario. Devuelve además cuánto es de supervisores y cuánto de agentes,
 * para mantener al día las columnas absorbe_supervisor / absorbe_agente que ya muestra la tabla. */
export async function normalizarCargos(cargos: CargoInput[]) {
  const vistos = new Set<string>();
  const limpios: CargoInput[] = [];
  for (const c of cargos) {
    if (!c.cuentaAgentId) throw new Error("Elegí a qué supervisor o agente se le descuenta.");
    if (vistos.has(c.cuentaAgentId)) throw new Error("La misma persona está cargada dos veces.");
    const monto = round2(Number(c.monto));
    if (!(monto > 0)) throw new Error("El monto a cargo de cada persona tiene que ser mayor a 0.");
    vistos.add(c.cuentaAgentId);
    limpios.push({ cuentaAgentId: c.cuentaAgentId, monto });
  }
  let supervisor = 0;
  let agente = 0;
  if (limpios.length) {
    const r = await pool.query(
      `SELECT a.id, a.usa_cuenta_consolidada,
              (a.account_type = 'SUPERVISOR' OR EXISTS (SELECT 1 FROM agents s WHERE s.supervisor = a.name)) AS es_supervisor
       FROM agents a WHERE a.id = ANY($1::text[])`,
      [limpios.map((c) => c.cuentaAgentId)]
    );
    const porId = new Map(r.rows.map((x) => [x.id as string, x]));
    for (const c of limpios) {
      const a = porId.get(c.cuentaAgentId);
      if (!a) throw new Error("Uno de los supervisores/agentes elegidos no existe.");
      if (!a.usa_cuenta_consolidada) throw new Error("Solo se puede descontar a supervisores o agentes que tengan cuenta.");
      if (a.es_supervisor) supervisor += c.monto;
      else agente += c.monto;
    }
  }
  return { cargos: limpios, supervisor: round2(supervisor), agente: round2(agente), total: round2(supervisor + agente) };
}

/** Reemplaza los cargos de un ajuste (solo mientras no se descontó ninguna cuota: lo controla quien llama). */
export async function reemplazarCargos(client: PoolClient, adjustmentId: string, cargos: CargoInput[]) {
  await client.query(`DELETE FROM extraordinary_adjustment_cargos WHERE adjustment_id = $1`, [adjustmentId]);
  for (const c of cargos) {
    await client.query(
      `INSERT INTO extraordinary_adjustment_cargos (id, adjustment_id, cuenta_agent_id, monto) VALUES ($1,$2,$3,$4)`,
      [newId("eac"), adjustmentId, c.cuentaAgentId, c.monto]
    );
  }
}

/** Vista previa: qué se le descontaría a cada persona si se cerrara un período ahora. */
export async function cuotasPendientesDeCargos(ajustes: { id: string; descripcion: string; periodos_totales: number; periodos_aplicados: number }[], client?: PoolClient) {
  const cargos = await listCargosDeAjustes(ajustes.map((a) => a.id), client);
  const porId = new Map(ajustes.map((a) => [a.id, a]));
  return cargos
    .map((c) => {
      const adj = porId.get(c.adjustment_id)!;
      return {
        adjustmentId: c.adjustment_id,
        descripcion: adj.descripcion,
        cuentaAgentId: c.cuenta_agent_id,
        nombre: c.cuenta_nombre as string,
        cuota: cuotaDeCargo(Number(c.monto), adj.periodos_totales, adj.periodos_aplicados, Number(c.descontado)),
        nroCuota: adj.periodos_aplicados + 1,
        totalCuotas: adj.periodos_totales,
      };
    })
    .filter((c) => c.cuota > 0);
}

/** Al cerrar un período: descuenta la cuota de cada persona a cargo de este ajuste (antes de sumarle 1 a
 * periodos_aplicados). Corre dentro de la transacción del cierre. */
export async function aplicarCargosEnCierre(
  client: PoolClient,
  adj: { id: string; descripcion: string; periodos_totales: number; periodos_aplicados: number },
  periodo: { id: string; name: string }
) {
  const pendientes = await cuotasPendientesDeCargos([adj], client);
  const cargos = await listCargosDeAjustes([adj.id], client);
  const cargoPorCuenta = new Map(cargos.map((c) => [c.cuenta_agent_id as string, c.id as string]));
  for (const p of pendientes) {
    const cuotaTxt = p.totalCuotas > 1 ? ` — cuota ${p.nroCuota}/${p.totalCuotas}` : "";
    const movimientoId = await registrarCargoRetencionEnCuenta(client, {
      cuentaAgentId: p.cuentaAgentId,
      monto: p.cuota,
      notes: `Retención: ${adj.descripcion}${cuotaTxt} (período ${periodo.name})`,
      createdBy: "Ganancias por período",
    });
    await client.query(
      `INSERT INTO extraordinary_adjustment_cargo_aplicaciones (id, cargo_id, period_id, amount, movimiento_id) VALUES ($1,$2,$3,$4,$5)`,
      [newId("eaca"), cargoPorCuenta.get(p.cuentaAgentId), periodo.id, p.cuota, movimientoId]
    );
  }
}

/** Al reabrir un período: devuelve a cada cuenta la cuota que se le descontó en ese cierre. */
export async function revertirCargosDePeriodo(client: PoolClient, periodId: string) {
  const r = await client.query(`SELECT * FROM extraordinary_adjustment_cargo_aplicaciones WHERE period_id = $1`, [periodId]);
  for (const apl of r.rows) {
    if (apl.movimiento_id) await revertirCargoRetencionEnCuenta(client, apl.movimiento_id);
    await client.query(`DELETE FROM extraordinary_adjustment_cargo_aplicaciones WHERE id = $1`, [apl.id]);
  }
}

/** Cuánto ya se descontó a personas por este ajuste (para no dejar borrarlo con cuotas ya cobradas). */
export async function totalDescontadoDeAjuste(adjustmentId: string): Promise<number> {
  await asegurarTablasCargos();
  const r = await pool.query(
    `SELECT COALESCE(SUM(x.amount), 0)::float AS total
     FROM extraordinary_adjustment_cargo_aplicaciones x JOIN extraordinary_adjustment_cargos c ON c.id = x.cargo_id
     WHERE c.adjustment_id = $1`,
    [adjustmentId]
  );
  return Number(r.rows[0].total);
}
