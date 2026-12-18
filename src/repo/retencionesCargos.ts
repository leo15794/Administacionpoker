// Personas a cargo de un ajuste extraordinario (18/12/2026, pedido de Leo: "cuando nos retiene fichas, quiero poder
// agregar a un supervisor/agente y que eso impacte de forma negativa ... y si se cobra en cuotas que todos los meses
// que vayan pasando se vaya descontando").
//
// Antes "Absorbe agente / Absorbe supervisor" eran solo informativos. Ahora cada ajuste puede tener una o varias
// cuentas (supervisores o agentes con cuenta, las mismas de Supervisores/Agentes) con el monto que pone cada una y en
// cuántas cuotas. Cada cuota se descuenta EN CADA CIERRE SEMANAL que se aplica a la cuenta de esa persona (Leo,
// 18/12/2026: "tiene que ser por cierre semanal para el agente y supervisor"), como un AJUSTE negativo de cuenta
// corriente atado a ese cierre; revertir el cierre devuelve la cuota. La parte de DigiPlayers sigue aparte, por
// período de Ganancias (profitPeriods.ts).
import type { PoolClient } from "pg";
import { pool, newId } from "../db/pool.js";
import { registrarCargoRetencionEnCuenta, revertirCargoRetencionEnCuenta } from "./supervisores.js";

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export interface CargoInput {
  cuentaAgentId: string;
  monto: number;
  cuotas?: number; // cantidad de cierres semanales en que se descuenta (1 = todo en el próximo cierre)
}

let tablasListas: Promise<void> | null = null;
export function asegurarTablasCargos(): Promise<void> {
  tablasListas ??= pool
    .query(
      `CREATE TABLE IF NOT EXISTS extraordinary_adjustment_cargos (
        id               TEXT PRIMARY KEY,
        adjustment_id    TEXT NOT NULL REFERENCES extraordinary_adjustments(id) ON DELETE CASCADE,
        cuenta_agent_id  TEXT NOT NULL REFERENCES agents(id),
        monto            NUMERIC(18,4) NOT NULL CHECK (monto > 0),
        cuotas           INTEGER NOT NULL DEFAULT 1 CHECK (cuotas >= 1),
        cuotas_aplicadas INTEGER NOT NULL DEFAULT 0,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE(adjustment_id, cuenta_agent_id)
      );
      -- Por si la tabla quedó creada con la primera versión (PR #46, cuotas por período): agrega las columnas nuevas y a
      -- lo ya cargado le deja la misma cantidad de cuotas que tenía (las del ajuste), ahora contadas en cierres semanales.
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_name = 'extraordinary_adjustment_cargos' AND column_name = 'cuotas') THEN
          ALTER TABLE extraordinary_adjustment_cargos ADD COLUMN cuotas INTEGER NOT NULL DEFAULT 1;
          UPDATE extraordinary_adjustment_cargos c SET cuotas = e.periodos_totales
            FROM extraordinary_adjustments e WHERE e.id = c.adjustment_id;
        END IF;
      END $$;
      ALTER TABLE extraordinary_adjustment_cargos ADD COLUMN IF NOT EXISTS cuotas_aplicadas INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX IF NOT EXISTS extraordinary_adjustment_cargos_adj_idx ON extraordinary_adjustment_cargos(adjustment_id);
      CREATE INDEX IF NOT EXISTS extraordinary_adjustment_cargos_cuenta_idx ON extraordinary_adjustment_cargos(cuenta_agent_id);
      CREATE TABLE IF NOT EXISTS extraordinary_adjustment_cargo_cuotas (
        id                   TEXT PRIMARY KEY,
        cargo_id             TEXT NOT NULL REFERENCES extraordinary_adjustment_cargos(id) ON DELETE CASCADE,
        supervisor_cierre_id TEXT NOT NULL REFERENCES supervisor_cierres(id),
        nro_cuota            INTEGER NOT NULL,
        amount               NUMERIC(18,4) NOT NULL,
        movimiento_id        TEXT NOT NULL REFERENCES supervisor_movimientos(id),
        status               TEXT NOT NULL DEFAULT 'APLICADA' CHECK (status IN ('APLICADA','REVERTIDA')),
        applied_at           TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS extraordinary_adjustment_cargo_cuotas_cierre_idx ON extraordinary_adjustment_cargo_cuotas(supervisor_cierre_id);
      CREATE INDEX IF NOT EXISTS extraordinary_adjustment_cargo_cuotas_cargo_idx ON extraordinary_adjustment_cargo_cuotas(cargo_id);`
    )
    .then(() => undefined)
    .catch((err) => {
      tablasListas = null;
      throw err;
    });
  return tablasListas;
}

/** Cuota que le toca a un cargo en el próximo cierre semanal: monto / cuotas, y la última cobra el resto exacto (mismo
 * criterio que calcularCuota de DigiPlayers) para no dejar centavos colgados. */
export function cuotaDeCargo(monto: number, cuotas: number, aplicadas: number, yaAplicado: number): number {
  if (aplicadas >= cuotas) return 0;
  if (aplicadas + 1 >= cuotas) return round2(monto - yaAplicado);
  return round2(monto / cuotas);
}

const SELECT_CARGOS = `
  SELECT c.id, c.adjustment_id, c.cuenta_agent_id, c.monto::float AS monto, c.cuotas, c.cuotas_aplicadas,
         a.name AS cuenta_nombre, e.descripcion,
         (a.account_type = 'SUPERVISOR' OR EXISTS (SELECT 1 FROM agents s WHERE s.supervisor = a.name)) AS es_supervisor,
         COALESCE((SELECT SUM(x.amount) FROM extraordinary_adjustment_cargo_cuotas x WHERE x.cargo_id = c.id AND x.status = 'APLICADA'), 0)::float AS descontado
  FROM extraordinary_adjustment_cargos c
  JOIN agents a ON a.id = c.cuenta_agent_id
  JOIN extraordinary_adjustments e ON e.id = c.adjustment_id`;

/** Cargos de varios ajustes, con nombre de la cuenta y lo ya descontado. */
export async function listCargosDeAjustes(adjustmentIds: string[]) {
  await asegurarTablasCargos();
  if (!adjustmentIds.length) return [] as any[];
  const r = await pool.query(`${SELECT_CARGOS} WHERE c.adjustment_id = ANY($1::text[]) ORDER BY a.name`, [adjustmentIds]);
  return r.rows.map((c) => ({ ...c, proximaCuota: cuotaDeCargo(c.monto, c.cuotas, c.cuotas_aplicadas, c.descontado) }));
}

/** Valida y normaliza la lista que manda el formulario. Devuelve además cuánto es de supervisores y cuánto de agentes,
 * para mantener al día las columnas absorbe_supervisor / absorbe_agente que ya muestra la tabla. */
export async function normalizarCargos(cargos: CargoInput[]) {
  const vistos = new Set<string>();
  const limpios: Required<CargoInput>[] = [];
  for (const c of cargos) {
    if (!c.cuentaAgentId) throw new Error("Elegí a qué supervisor o agente se le descuenta.");
    if (vistos.has(c.cuentaAgentId)) throw new Error("La misma persona está cargada dos veces.");
    const monto = round2(Number(c.monto));
    if (!(monto > 0)) throw new Error("El monto a cargo de cada persona tiene que ser mayor a 0.");
    const cuotas = Math.max(1, Math.floor(Number(c.cuotas ?? 1)) || 1);
    vistos.add(c.cuentaAgentId);
    limpios.push({ cuentaAgentId: c.cuentaAgentId, monto, cuotas });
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

/** Cuántas cuotas ya se descontaron a personas por este ajuste (bloquea editarlas o borrar el ajuste). */
export async function cuotasDescontadasDeAjuste(adjustmentId: string): Promise<number> {
  await asegurarTablasCargos();
  const r = await pool.query(`SELECT COALESCE(SUM(cuotas_aplicadas), 0)::int AS n FROM extraordinary_adjustment_cargos WHERE adjustment_id = $1`, [adjustmentId]);
  return Number(r.rows[0].n);
}

/** Reemplaza los cargos de un ajuste (solo mientras no se descontó ninguna cuota: lo controla quien llama). */
export async function reemplazarCargos(client: PoolClient, adjustmentId: string, cargos: Required<CargoInput>[]) {
  await client.query(`DELETE FROM extraordinary_adjustment_cargos WHERE adjustment_id = $1`, [adjustmentId]);
  for (const c of cargos) {
    await client.query(
      `INSERT INTO extraordinary_adjustment_cargos (id, adjustment_id, cuenta_agent_id, monto, cuotas) VALUES ($1,$2,$3,$4,$5)`,
      [newId("eac"), adjustmentId, c.cuentaAgentId, c.monto, c.cuotas]
    );
  }
}

/** Lo que se le descontaría a esta cuenta en su próximo cierre semanal (para mostrarlo antes de aplicar). */
export async function retencionesPendientesDeCuenta(cuentaAgentId: string) {
  await asegurarTablasCargos();
  const r = await pool.query(`${SELECT_CARGOS} WHERE c.cuenta_agent_id = $1 AND c.cuotas_aplicadas < c.cuotas ORDER BY c.created_at`, [cuentaAgentId]);
  return r.rows
    .map((c) => ({
      cargoId: c.id as string,
      descripcion: c.descripcion as string,
      cuota: cuotaDeCargo(c.monto, c.cuotas, c.cuotas_aplicadas, c.descontado),
      nroCuota: c.cuotas_aplicadas + 1,
      totalCuotas: c.cuotas as number,
      monto: c.monto as number,
    }))
    .filter((c) => c.cuota > 0);
}

/** Al aplicar un cierre semanal a una cuenta: descuenta la próxima cuota de cada retención a su cargo. Corre dentro de
 * la transacción del cierre (asegurarTablasCargos tiene que haberse llamado antes, fuera de la transacción). */
export async function aplicarRetencionesEnCierreSemanal(
  client: PoolClient,
  cierre: { id: string; cuentaAgentId: string; weekStart: string; weekEnd: string },
  createdBy?: string | null
) {
  const r = await client.query(`${SELECT_CARGOS} WHERE c.cuenta_agent_id = $1 AND c.cuotas_aplicadas < c.cuotas ORDER BY c.created_at FOR UPDATE OF c`, [cierre.cuentaAgentId]);
  const aplicadas: { descripcion: string; cuota: number; nroCuota: number; totalCuotas: number }[] = [];
  const semana = `${fechaCorta(cierre.weekStart)} al ${fechaCorta(cierre.weekEnd)}`;
  for (const c of r.rows) {
    const cuota = cuotaDeCargo(c.monto, c.cuotas, c.cuotas_aplicadas, c.descontado);
    if (!(cuota > 0)) continue;
    const nro = c.cuotas_aplicadas + 1;
    const movimientoId = await registrarCargoRetencionEnCuenta(client, {
      cuentaAgentId: cierre.cuentaAgentId,
      monto: cuota,
      notes: `Retención: ${c.descripcion}${c.cuotas > 1 ? ` — cuota ${nro}/${c.cuotas}` : ""} (cierre semana ${semana})`,
      createdBy: createdBy ?? null,
    });
    await client.query(
      `INSERT INTO extraordinary_adjustment_cargo_cuotas (id, cargo_id, supervisor_cierre_id, nro_cuota, amount, movimiento_id) VALUES ($1,$2,$3,$4,$5,$6)`,
      [newId("eacq"), c.id, cierre.id, nro, cuota, movimientoId]
    );
    await client.query(`UPDATE extraordinary_adjustment_cargos SET cuotas_aplicadas = cuotas_aplicadas + 1 WHERE id = $1`, [c.id]);
    aplicadas.push({ descripcion: c.descripcion, cuota, nroCuota: nro, totalCuotas: c.cuotas });
  }
  return aplicadas;
}

/** Al revertir un cierre semanal: devuelve a la cuenta las cuotas de retención que se le descontaron en ese cierre. */
export async function revertirRetencionesDeCierreSemanal(client: PoolClient, cierreId: string) {
  const r = await client.query(
    `SELECT * FROM extraordinary_adjustment_cargo_cuotas WHERE supervisor_cierre_id = $1 AND status = 'APLICADA' FOR UPDATE`,
    [cierreId]
  );
  for (const q of r.rows) {
    await revertirCargoRetencionEnCuenta(client, q.movimiento_id);
    await client.query(`UPDATE extraordinary_adjustment_cargo_cuotas SET status = 'REVERTIDA' WHERE id = $1`, [q.id]);
    await client.query(`UPDATE extraordinary_adjustment_cargos SET cuotas_aplicadas = GREATEST(0, cuotas_aplicadas - 1) WHERE id = $1`, [q.cargo_id]);
  }
}

function fechaCorta(d: string | Date): string {
  const iso = typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10);
  const [, m, dd] = iso.split("-");
  return `${dd}/${m}`;
}
