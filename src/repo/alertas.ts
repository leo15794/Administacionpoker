// Campana de notificaciones del sistema (06/10/2026, pedido de Leo: "una campana de
// notificaciones del sistema? que podria alertar analiza y decime"). NO es una tabla nueva ni
// un proceso en segundo plano -- son unas consultas de SOLO LECTURA sobre lo que ya está en el
// ledger, calculadas en caliente cada vez que se pide /alertas (misma filosofía que el resto
// del sistema: nunca se guarda un número fijo que se pueda desincronizar de la realidad).
//
// Alcance v1 (lo que pidió Leo, en orden de aparición):
//   1) Saldos pendientes grandes o viejos -- ajustes/cobros/pagos marcados con "resto" (la
//      función marcarSaldoPendiente de agentesResumen.ts) que siguen sin resolverse.
//   2) Movimientos nuevos/inusuales -- cargados hace poco, con un importe grande o con la
//      fecha real (occurred_at) bastante anterior a cuando se cargaron (registered_at) --
//      mismo patrón que la CARGA de "El Látigo Loco" que Leo tuvo que investigar a mano.
//   3) Inconsistencias -- agentes activos (Win/Lose o Prepago) sin ningún deal vigente
//      asignado, y reversiones recientes de movimientos viejos (candidatas a dejar residuo en
//      la semana equivocada de "Resumen por agente", ver revertirMovimiento en ledger.ts: la
//      reversa siempre queda fechada "ahora", nunca con la fecha del movimiento original).
//
// Los umbrales de abajo son un punto de partida razonable, no un número mágico — se pueden
// ajustar sin tocar nada más si en la práctica resultan muy sensibles o muy poco sensibles.
import { pool } from "../db/pool.js";

const UMBRAL_SALDO_PENDIENTE_ALTA = 300; // USD
const DIAS_SALDO_PENDIENTE_VIEJO = 14;
const UMBRAL_MOVIMIENTO_GRANDE = 1000; // USD
const DIAS_VENTANA_MOVIMIENTOS_RECIENTES = 3; // "recién cargado" = registrado en estos últimos N días
const DIAS_BACKDATE_SOSPECHOSO = 5; // occurred_at vs registered_at
const DIAS_VENTANA_REVERSIONES_RECIENTES = 3;
const DIAS_REVERSION_TARDIA = 4; // más de esto entre el movimiento original y su reversión

export type SeveridadAlerta = "alta" | "media";
export type TipoAlerta =
  | "SALDO_PENDIENTE"
  | "MOVIMIENTO_INUSUAL"
  | "SIN_DEAL"
  | "REVERSION_TARDIA"
  | "SOLICITUD_RETIRO"
  | "SOLICITUD_RETIRO_PROVEEDOR"
  | "CIERRE_FALTA_CLUB"
  | "CIERRE_FALTA_SUPERVISOR";

export interface Alerta {
  id: string;
  tipo: TipoAlerta;
  severidad: SeveridadAlerta;
  mensaje: string;
  agentId: string | null;
  agentName: string | null;
  clubId: string | null;
  clubName: string | null;
  monto: number | null;
  fecha: string; // ISO -- fecha "de referencia" de la alerta (no siempre occurred_at)
}

function money(n: number): string {
  return n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function diasDesde(fecha: Date): number {
  return Math.floor((Date.now() - fecha.getTime()) / 86400000);
}

async function alertasSaldoPendiente(): Promise<Alerta[]> {
  const res = await pool.query(
    `SELECT m.id, m.agent_id, a.name as agent_name, m.club_id, c.name as club_name,
            m.saldo_pendiente_restante, m.occurred_at, m.type
     FROM ledger_movements m
     JOIN agents a ON a.id = m.agent_id
     JOIN clubs c ON c.id = m.club_id
     WHERE m.saldo_pendiente_restante IS NOT NULL
       AND m.status <> 'REVERTIDO'
       AND (
         ABS(m.saldo_pendiente_restante) >= $1
         OR m.occurred_at < now() - interval '${DIAS_SALDO_PENDIENTE_VIEJO} days'
       )
     ORDER BY ABS(m.saldo_pendiente_restante) DESC
     LIMIT 50`,
    [UMBRAL_SALDO_PENDIENTE_ALTA]
  );
  return res.rows.map((r: any) => {
    const restante = Number(r.saldo_pendiente_restante);
    const dias = diasDesde(new Date(r.occurred_at));
    const esAlta = Math.abs(restante) >= UMBRAL_SALDO_PENDIENTE_ALTA;
    return {
      id: `saldo_pendiente_${r.id}`,
      tipo: "SALDO_PENDIENTE",
      severidad: esAlta ? "alta" : "media",
      mensaje: `${r.agent_name} (${r.club_name}): queda US$ ${money(Math.abs(restante))} pendiente de un ${r.type.toLowerCase()}, desde hace ${dias} día${dias === 1 ? "" : "s"}.`,
      agentId: r.agent_id,
      agentName: r.agent_name,
      clubId: r.club_id,
      clubName: r.club_name,
      monto: restante,
      fecha: r.occurred_at,
    } as Alerta;
  });
}

async function alertasMovimientosInusuales(): Promise<Alerta[]> {
  const res = await pool.query(
    `SELECT m.id, m.agent_id, a.name as agent_name, m.club_id, c.name as club_name,
            m.type, m.amount, m.occurred_at, m.registered_at
     FROM ledger_movements m
     JOIN agents a ON a.id = m.agent_id
     JOIN clubs c ON c.id = m.club_id
     WHERE m.status <> 'REVERTIDO'
       AND m.type NOT IN ('CIERRE_SEMANAL')
       AND m.registered_at > now() - interval '${DIAS_VENTANA_MOVIMIENTOS_RECIENTES} days'
       AND (
         ABS(m.amount) >= $1
         OR m.occurred_at < m.registered_at - interval '${DIAS_BACKDATE_SOSPECHOSO} days'
       )
     ORDER BY m.registered_at DESC
     LIMIT 50`,
    [UMBRAL_MOVIMIENTO_GRANDE]
  );
  return res.rows.map((r: any) => {
    const monto = Number(r.amount);
    const backdateDias = Math.floor(
      (new Date(r.registered_at).getTime() - new Date(r.occurred_at).getTime()) / 86400000
    );
    const esBackdate = backdateDias >= DIAS_BACKDATE_SOSPECHOSO;
    const esGrande = Math.abs(monto) >= UMBRAL_MOVIMIENTO_GRANDE;
    let detalle = "";
    if (esGrande && esBackdate) {
      detalle = `importe grande (US$ ${money(Math.abs(monto))}) y cargado con fecha ${backdateDias} días anterior a cuando se registró`;
    } else if (esGrande) {
      detalle = `importe grande: US$ ${money(Math.abs(monto))}`;
    } else {
      detalle = `cargado con fecha ${backdateDias} días anterior a cuando se registró -- revisar que no sea un movimiento de prueba o un error de fecha`;
    }
    return {
      id: `movimiento_${r.id}`,
      tipo: "MOVIMIENTO_INUSUAL",
      severidad: esGrande ? "alta" : "media",
      mensaje: `${r.agent_name} (${r.club_name}): ${r.type} de ${detalle}.`,
      agentId: r.agent_id,
      agentName: r.agent_name,
      clubId: r.club_id,
      clubName: r.club_name,
      monto,
      fecha: r.registered_at,
    } as Alerta;
  });
}

async function alertasSinDeal(): Promise<Alerta[]> {
  const res = await pool.query(
    `SELECT a.id, a.name
     FROM agents a
     WHERE a.active <> false
       AND a.account_type IN ('WIN_LOSE','PREPAGO')
       AND NOT EXISTS (
         SELECT 1 FROM agent_club_deals d WHERE d.agent_id = a.id AND d.valid_to IS NULL
       )
     ORDER BY a.name
     LIMIT 50`
  );
  return res.rows.map((r: any) => ({
    id: `sin_deal_${r.id}`,
    tipo: "SIN_DEAL",
    severidad: "media",
    mensaje: `${r.name} está activo (Win/Lose o Prepago) pero no tiene ningún deal asignado en ningún club -- hoy no tiene % de rakeback/rebate propio.`,
    agentId: r.id,
    agentName: r.name,
    clubId: null,
    clubName: null,
    monto: null,
    fecha: new Date().toISOString(),
  }));
}

async function alertasReversionTardia(): Promise<Alerta[]> {
  // La reversa de un movimiento SIEMPRE se guarda como type='AJUSTE', con idempotency_key
  // 'revert_<id del original>' y occurred_at=ahora (ver revertirMovimiento en ledger.ts) --
  // nunca con la fecha del movimiento que cancela. Si el original era de hace varios días, su
  // efecto quedó contado en el bucket semanal de ESA fecha, pero la reversa que lo cancela cae
  // en el bucket de HOY -- "Resumen por agente" puede mostrar residuo en las dos semanas hasta
  // que alguien lo note a mano (caso real: El Látigo Loco, 05/10/2026).
  const res = await pool.query(
    `SELECT m.id, m.agent_id, a.name as agent_name, m.club_id, c.name as club_name,
            m.occurred_at as revertido_en, orig.occurred_at as original_en, orig.type as original_type
     FROM ledger_movements m
     JOIN ledger_movements orig ON orig.id = substring(m.idempotency_key, 8)
     JOIN agents a ON a.id = m.agent_id
     JOIN clubs c ON c.id = m.club_id
     WHERE m.idempotency_key LIKE 'revert_%'
       AND m.status <> 'REVERTIDO'
       AND m.registered_at > now() - interval '${DIAS_VENTANA_REVERSIONES_RECIENTES} days'
       AND orig.occurred_at < m.occurred_at - interval '${DIAS_REVERSION_TARDIA} days'
     ORDER BY m.registered_at DESC
     LIMIT 50`
  );
  return res.rows.map((r: any) => {
    const dias = Math.floor(
      (new Date(r.revertido_en).getTime() - new Date(r.original_en).getTime()) / 86400000
    );
    return {
      id: `reversion_tardia_${r.id}`,
      tipo: "REVERSION_TARDIA",
      severidad: "media",
      mensaje: `${r.agent_name} (${r.club_name}): se revirtió un ${r.original_type.toLowerCase()} de hace ${dias} días -- revisar "Resumen por agente" de esa semana y de esta, puede haber quedado un residuo sin cancelar.`,
      agentId: r.agent_id,
      agentName: r.agent_name,
      clubId: r.club_id,
      clubName: r.club_name,
      monto: null,
      fecha: r.revertido_en,
    } as Alerta;
  });
}

// Solicitudes de retiro de un supervisor, pendientes de que el admin las mande (16/10/2026,
// pedido de Leo: "que nos llegue la notificacion a nosotros que solicito el retiro/pago") --
// mismo criterio que el resto de esta campana: se recalcula en caliente, nada guardado que se
// pueda desincronizar.
async function alertasSolicitudesRetiro(): Promise<Alerta[]> {
  const res = await pool.query(
    `SELECT sr.id, sr.amount, sr.requested_at, a.id as agent_id, a.name as agent_name
     FROM supervisor_solicitudes_retiro sr
     JOIN agents a ON a.id = sr.supervisor_agent_id
     WHERE sr.estado = 'PENDIENTE'
     ORDER BY sr.requested_at ASC`
  );
  return res.rows.map((r) => ({
    id: `solicitud-retiro:${r.id}`,
    tipo: "SOLICITUD_RETIRO" as TipoAlerta,
    severidad: "alta" as SeveridadAlerta,
    mensaje: `${r.agent_name} solicitó un retiro de US$ ${money(Number(r.amount))}`,
    agentId: r.agent_id,
    agentName: r.agent_name,
    clubId: null,
    clubName: null,
    monto: Number(r.amount),
    fecha: r.requested_at,
  }));
}

// Solicitudes de retiro de un proveedor, pendientes de que el admin las mande (16/10/2026,
// pedido de Leo: "necesito todo esto mismo para la sección de proveedores") -- mismo criterio
// que la de arriba, se recalcula en caliente.
async function alertasSolicitudesRetiroProveedor(): Promise<Alerta[]> {
  const res = await pool.query(
    `SELECT sr.id, sr.amount, sr.requested_at, p.id as proveedor_id, p.name as proveedor_name
     FROM proveedor_solicitudes_retiro sr
     JOIN proveedores p ON p.id = sr.proveedor_id
     WHERE sr.estado = 'PENDIENTE'
     ORDER BY sr.requested_at ASC`
  );
  return res.rows.map((r) => ({
    id: `solicitud-retiro-proveedor:${r.id}`,
    tipo: "SOLICITUD_RETIRO_PROVEEDOR" as TipoAlerta,
    severidad: "alta" as SeveridadAlerta,
    mensaje: `${r.proveedor_name} solicitó un retiro de US$ ${money(Number(r.amount))}`,
    agentId: null,
    agentName: r.proveedor_name,
    clubId: null,
    clubName: null,
    monto: Number(r.amount),
    fecha: r.requested_at,
  }));
}

// ---- Cierres que faltan (10/12/2026, pedido de Leo: "necesito que creemos una alerta para los cierres") ----
// Desde el lunes (hora de Argentina) avisa lo que todavía no se cerró de la semana anterior (lunes a domingo).
// Igual que el resto de la campana: se calcula en el momento y se va sola cuando el cierre se aplica.
//   - Club: agentes que tuvieron cierre en ese club la semana de antes y todavía no tienen el de la semana pasada.
//     Si al club no se le aplicó ningún cierre, es una sola alerta "alta" ("sin cierres").
//   - Supervisor / cuenta de agente: algún agente de la cuenta ya tiene el cierre de la semana pasada aplicado,
//     pero el cierre consolidado de la cuenta (Supervisores -> Cierre semanal) todavía no.
const AR_MS = 3 * 3_600_000; // Argentina, UTC-3 (sin horario de verano)
const MAX_NOMBRES_EN_MENSAJE = 4;

/** Lunes (aaaa-mm-dd) de la semana pasada, contando el día en hora de Argentina. */
export function lunesSemanaPasada(ahora: Date = new Date()): string {
  const local = new Date(ahora.getTime() - AR_MS);
  const dia = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const desdeLunes = (new Date(dia).getUTCDay() + 6) % 7;
  return new Date(dia - (desdeLunes + 7) * 86400000).toISOString().slice(0, 10);
}

function sumarDias(iso: string, dias: number): string {
  return new Date(Date.parse(iso + "T00:00:00Z") + dias * 86400000).toISOString().slice(0, 10);
}

function ddmm(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

function listaNombres(nombres: string[]): string {
  if (nombres.length <= MAX_NOMBRES_EN_MENSAJE) return nombres.length > 1 ? `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}` : nombres.join("");
  return `${nombres.slice(0, MAX_NOMBRES_EN_MENSAJE).join(", ")} y ${nombres.length - MAX_NOMBRES_EN_MENSAJE} más`;
}

async function alertasCierresFaltantes(ahora: Date = new Date()): Promise<Alerta[]> {
  const semana = lunesSemanaPasada(ahora);
  const anterior = sumarDias(semana, -7);
  const etiqueta = `semana ${ddmm(semana)} al ${ddmm(sumarDias(semana, 6))}`;
  const fechaRef = new Date(Date.parse(sumarDias(semana, 7) + "T03:00:00Z")).toISOString(); // lunes 00:00 AR

  const [clubes, cuentas] = await Promise.all([
    pool.query(
      `SELECT c.id AS club_id, c.name AS club_name,
              array_agg(a.name ORDER BY a.name) AS faltan,
              EXISTS (SELECT 1 FROM weekly_closings x WHERE x.club_id = c.id AND x.week_start = $1 AND x.status <> 'REVERTIDO') AS club_con_algun_cierre
       FROM weekly_closings prev
       JOIN agents a ON a.id = prev.agent_id
       JOIN clubs c ON c.id = prev.club_id
       WHERE prev.week_start = $2 AND prev.status <> 'REVERTIDO' AND a.active <> false
         AND NOT EXISTS (
           SELECT 1 FROM weekly_closings w
           WHERE w.agent_id = prev.agent_id AND w.club_id = prev.club_id AND w.week_start = $1 AND w.status <> 'REVERTIDO'
         )
       GROUP BY c.id, c.name
       ORDER BY c.name`,
      [semana, anterior]
    ),
    pool.query(
      `WITH titulares AS (
         SELECT a.id, a.name, a.account_type FROM agents a WHERE a.usa_cuenta_consolidada = true AND a.active = true
       ), cuenta AS (
         SELECT t.id AS owner_id, s.id AS agent_id FROM titulares t JOIN agents s ON s.supervisor = t.name
         UNION
         SELECT t.id, t.id FROM titulares t
         WHERE t.account_type <> 'SUPERVISOR' AND NOT EXISTS (SELECT 1 FROM agents s WHERE s.supervisor = t.name)
       )
       SELECT t.id, t.name, COUNT(DISTINCT wc.id)::int AS cierres
       FROM titulares t
       JOIN cuenta cu ON cu.owner_id = t.id
       JOIN weekly_closings wc ON wc.agent_id = cu.agent_id AND wc.week_start = $1 AND wc.status <> 'REVERTIDO'
       WHERE NOT EXISTS (
         SELECT 1 FROM supervisor_cierres sc WHERE sc.supervisor_agent_id = t.id AND sc.week_start = $1 AND sc.status <> 'REVERTIDO'
       )
       GROUP BY t.id, t.name
       ORDER BY t.name`,
      [semana]
    ),
  ]);

  const out: Alerta[] = [];
  for (const r of clubes.rows) {
    const faltan: string[] = r.faltan ?? [];
    const sinNada = !r.club_con_algun_cierre;
    out.push({
      id: `cierre_falta_club:${r.club_id}:${semana}`,
      tipo: "CIERRE_FALTA_CLUB",
      severidad: sinNada ? "alta" : "media",
      mensaje: sinNada
        ? `${r.club_name}: todavía no se aplicó ningún cierre de la ${etiqueta}.`
        : `${r.club_name}: falta el cierre de la ${etiqueta} de ${faltan.length === 1 ? faltan[0] : `${faltan.length} agentes (${listaNombres(faltan)})`}, que sí cerraron la semana anterior.`,
      agentId: null,
      agentName: null,
      clubId: r.club_id,
      clubName: r.club_name,
      monto: null,
      fecha: fechaRef,
    });
  }
  for (const r of cuentas.rows) {
    out.push({
      id: `cierre_falta_supervisor:${r.id}:${semana}`,
      tipo: "CIERRE_FALTA_SUPERVISOR",
      severidad: "media",
      mensaje: `${r.name}: falta aplicar el cierre consolidado de la ${etiqueta} (ya hay ${r.cierres} cierre${r.cierres === 1 ? "" : "s"} de sus agentes).`,
      agentId: r.id,
      agentName: r.name,
      clubId: null,
      clubName: null,
      monto: null,
      fecha: fechaRef,
    });
  }
  return out;
}

// ---- Alertas descartadas ("Limpiar" y la ✕ de cada una, 10/12/2026, pedido de Leo: "necesito limpiar las notificaciones") ----
// Se guarda por login (no por navegador) qué alertas ya se descartaron. Como cada alerta tiene un id estable, una alerta
// descartada no vuelve; lo nuevo (otro movimiento, otra solicitud, la semana siguiente) trae un id nuevo y sí aparece.
let schemaDescartadas: Promise<void> | null = null;
function asegurarSchemaDescartadas(): Promise<void> {
  schemaDescartadas ??= pool
    .query(
      `CREATE TABLE IF NOT EXISTS alertas_descartadas (
         user_id      TEXT NOT NULL,
         alerta_id    TEXT NOT NULL,
         descartada_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (user_id, alerta_id)
       )`
    )
    .then(() => undefined)
    .catch((e) => {
      schemaDescartadas = null;
      throw e;
    });
  return schemaDescartadas;
}

export async function descartarAlertas(userId: string, alertaIds: string[]) {
  const ids = [...new Set(alertaIds.filter((x) => typeof x === "string" && x.length > 0 && x.length <= 200))].slice(0, 500);
  if (ids.length === 0) return 0;
  await asegurarSchemaDescartadas();
  const r = await pool.query(
    `INSERT INTO alertas_descartadas (user_id, alerta_id) SELECT $1, x FROM unnest($2::text[]) AS x ON CONFLICT DO NOTHING`,
    [userId, ids]
  );
  return r.rowCount ?? 0;
}

/** Vuelve a mostrar todo lo que ese login había descartado. */
export async function restaurarAlertas(userId: string) {
  await asegurarSchemaDescartadas();
  await pool.query(`DELETE FROM alertas_descartadas WHERE user_id = $1`, [userId]);
}

async function idsDescartados(userId: string): Promise<Set<string>> {
  await asegurarSchemaDescartadas();
  const r = await pool.query(`SELECT alerta_id FROM alertas_descartadas WHERE user_id = $1`, [userId]);
  return new Set(r.rows.map((x: any) => x.alerta_id));
}

export interface ResultadoAlertas {
  alertas: Alerta[];
  descartadas: number;
  /** Semana (lunes a domingo) que revisa la alerta de cierres, y cuántas alertas de cierres de esa semana se descartaron. */
  semanaCierres: { desde: string; hasta: string; descartadas: number };
}

export async function listarAlertas(userId?: string): Promise<ResultadoAlertas> {
  const [saldos, movimientos, sinDeal, reversiones, solicitudesRetiro, solicitudesRetiroProveedor, cierres, descartados] = await Promise.all([
    alertasSaldoPendiente(),
    alertasMovimientosInusuales(),
    alertasSinDeal(),
    alertasReversionTardia(),
    alertasSolicitudesRetiro(),
    alertasSolicitudesRetiroProveedor(),
    alertasCierresFaltantes(),
    userId ? idsDescartados(userId) : Promise.resolve(new Set<string>()),
  ]);
  const generadas = [...cierres, ...saldos, ...movimientos, ...sinDeal, ...reversiones, ...solicitudesRetiro, ...solicitudesRetiroProveedor];
  const todas = generadas.filter((a) => !descartados.has(a.id));
  const orden: Record<SeveridadAlerta, number> = { alta: 0, media: 1 };
  todas.sort((a, b) => orden[a.severidad] - orden[b.severidad] || new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
  const desde = lunesSemanaPasada();
  return {
    alertas: todas,
    descartadas: generadas.length - todas.length,
    semanaCierres: { desde, hasta: sumarDias(desde, 6), descartadas: cierres.filter((a) => descartados.has(a.id)).length },
  };
}
