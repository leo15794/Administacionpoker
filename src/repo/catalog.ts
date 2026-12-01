import { pool, newId } from "../db/pool.js";
import { asegurarSchemaSuperAgencias } from "./superAgencias.js";

export type AccountType = "PREPAGO" | "WIN_LOSE" | "BANCADO" | "INTERNO" | "SUPERVISOR" | "UNION";

export async function upsertClub(name: string, unit = "USD", currentRate = 1) {
  const id = newId("club");
  const r = await pool.query(
    `INSERT INTO clubs (id, name, unit, current_rate) VALUES ($1,$2,$3,$4)
     ON CONFLICT (name) DO UPDATE SET unit=EXCLUDED.unit, current_rate=EXCLUDED.current_rate, updated_at=now()
     RETURNING *`,
    [id, name, unit, currentRate]
  );
  return r.rows[0];
}

/**
 * Configuración por defecto del club (punto 8 del documento de rediseño): lo que hereda
 * cualquier deal agente↔club que no defina su propio %. Solo actualiza los campos definidos.
 */
export async function updateClubConfig(
  id: string,
  fields: {
    name?: string;
    unit?: string;
    currentRate?: number;
    defaultRakebackPct?: number;
    defaultRebatePct?: number;
    rebateDestino?: "SALDO_OPERATIVO" | "RAKEBACK_SUPERVISOR";
    feePct?: number;
    platformPct?: number;
    unionPct?: number;
    active?: boolean;
    notes?: string | null;
    /** Nombre de hoja (.xlsx) que el importador de cierres asocia a este club — ej. "Fenix",
     * "tb". Es solo una sugerencia para precargar el selector, nunca un requisito. */
    importSource?: string | null;
    /** Plataforma/red de origen para el importador (ej. "SUPREMA") — filtra qué clubes
     * aparecen como opción al elegir club para una hoja de ESE formato de archivo. NULL =
     * este club no se carga por importador de archivo. */
    importPlatform?: string | null;
  }
) {
  const sets: string[] = [];
  const values: any[] = [];
  let i = 1;
  const map: Record<string, any> = {
    name: fields.name,
    unit: fields.unit,
    current_rate: fields.currentRate,
    default_rakeback_pct: fields.defaultRakebackPct,
    default_rebate_pct: fields.defaultRebatePct,
    rebate_destino: fields.rebateDestino,
    fee_pct: fields.feePct,
    platform_pct: fields.platformPct,
    union_pct: fields.unionPct,
    active: fields.active,
    notes: fields.notes,
    import_source: fields.importSource,
    import_platform: fields.importPlatform,
  };
  for (const [col, val] of Object.entries(map)) {
    if (val !== undefined) {
      sets.push(`${col} = $${i++}`);
      values.push(val);
    }
  }
  if (sets.length === 0) {
    const r = await pool.query(`SELECT * FROM clubs WHERE id = $1`, [id]);
    return r.rows[0] ?? null;
  }
  sets.push(`updated_at = now()`);
  values.push(id);
  const r = await pool.query(`UPDATE clubs SET ${sets.join(", ")} WHERE id = $${i} RETURNING *`, values);
  return r.rows[0] ?? null;
}

export async function upsertAgent(
  name: string,
  defaultSystem: "PREPAGO" | "WIN_LOSE",
  supervisor?: string | null,
  accountType?: AccountType,
  superAgenciaId?: string | null
) {
  const id = newId("agent");
  const r = await pool.query(
    `INSERT INTO agents (id, name, default_system, supervisor, account_type)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (name) DO UPDATE SET default_system=EXCLUDED.default_system, supervisor=EXCLUDED.supervisor,
       account_type=EXCLUDED.account_type, updated_at=now()
     RETURNING *`,
    [id, name, defaultSystem, supervisor ?? null, accountType ?? defaultSystem]
  );
  if (superAgenciaId !== undefined) return (await updateAgent(r.rows[0].id, { superAgenciaId })) ?? r.rows[0];
  return r.rows[0];
}

export async function getAgentByName(name: string) {
  const r = await pool.query(`SELECT * FROM agents WHERE name=$1`, [name]);
  return r.rows[0] ?? null;
}

export async function getClubByName(name: string) {
  const r = await pool.query(`SELECT * FROM clubs WHERE name=$1`, [name]);
  return r.rows[0] ?? null;
}

export async function addDeal(
  agentId: string,
  clubId: string,
  system: "PREPAGO" | "WIN_LOSE",
  rakebackPct: number,
  rebatePct: number,
  notes?: string
) {
  const id = newId("deal");
  await pool.query(
    `INSERT INTO agent_club_deals (id, agent_id, club_id, system, rakeback_pct, rebate_pct, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, agentId, clubId, system, rakebackPct, rebatePct, notes ?? null]
  );
  return id;
}

// Motor de reglas configurable (punto final del documento de rediseño): reemplaza el patrón
// "if (agente === 'Manzur') ..." por una tabla versionada. Igual que upsertDeal, cierra
// (valid_to = now()) la regla activa anterior para ese mismo agente+club antes de insertar la
// nueva vigente, así un cierre viejo siempre se puede recalcular con la regla que tenía en su
// momento. club_id NULL = regla global del agente (aplica en cualquier club que no tenga una
// regla más específica propia).
export async function addRuleVersion(agentId: string, ruleKey: string, params: object, description: string, clubId?: string | null) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE rule_versions SET valid_to = now()
       WHERE agent_id = $1 AND valid_to IS NULL AND club_id IS NOT DISTINCT FROM $2`,
      [agentId, clubId ?? null]
    );
    const id = newId("rule");
    await client.query(
      `INSERT INTO rule_versions (id, agent_id, club_id, rule_key, params, description) VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, agentId, clubId ?? null, ruleKey, JSON.stringify(params), description]
    );
    await client.query("COMMIT");
    return id;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Termina (valid_to = now()) una regla especial vigente sin reemplazarla por otra: el agente
// vuelve a liquidarse con la fórmula genérica desde ahora. No borra la fila (queda en el
// historial para poder recalcular cierres viejos con la regla que tenían en su momento).
export async function endRuleVersion(ruleId: string) {
  const r = await pool.query(
    `UPDATE rule_versions SET valid_to = now() WHERE id = $1 AND valid_to IS NULL RETURNING *`,
    [ruleId]
  );
  return r.rows[0] ?? null;
}

export async function listRulesForAgent(agentId: string) {
  const r = await pool.query(
    `SELECT rv.*, c.name as club_name FROM rule_versions rv LEFT JOIN clubs c ON c.id = rv.club_id
     WHERE rv.agent_id = $1 ORDER BY rv.valid_from DESC`,
    [agentId]
  );
  return r.rows;
}

// Vista global (todas las reglas de todos los agentes en un solo listado) — para no tener que
// entrar agente por agente a buscar cuáles tienen reglas especiales activas.
export async function listAllRules() {
  const r = await pool.query(
    `SELECT rv.*, a.name as agent_name, c.name as club_name
     FROM rule_versions rv
     JOIN agents a ON a.id = rv.agent_id
     LEFT JOIN clubs c ON c.id = rv.club_id
     ORDER BY (rv.valid_to IS NULL) DESC, rv.valid_from DESC`
  );
  return r.rows;
}

// Árbol Plataforma -> Club -> Agentes: para cada club activo, los agentes que YA tienen al
// menos un jugador cargado ahí (vía import o carga manual), con su % vigente (deal propio o
// default del club, mismo resolverConfigVigente que usa el importador — nunca inventa un número
// acá tampoco). Cada club lleva su import_platform (SUPREMA/GG/XPOKER/null) para que el frontend
// agrupe primero por plataforma — un mismo club real puede tener actividad en más de una
// plataforma a la vez (ver nota de negocio: "Teamback puede estar en Suprema, GG y X-Poker").
// Los jugadores de cada agente se piden aparte (getJugadoresDeAgenteEnClub) para no traer una
// lista gigante de una si nadie la va a abrir.
export async function getArbolClubes() {
  // Antes era N+1 (1 query de clubes + 1 por club + 2 por agente vía resolverConfigVigente).
  // Ahora son 2 queries en paralelo: clubes activos, y todos los agentes con jugadores en esos
  // clubes con su deal vigente resuelto en la misma consulta (LEFT JOIN LATERAL). La regla es
  // la MISMA que resolverConfigVigente con atDate = ahora (comparación por día calendario, el
  // deal con valid_from más reciente; sin deal -> 0/0 "sin_configurar" con default_system del
  // agente). Se le pasa new Date() como $1, igual que resolverConfigVigente, para que el día
  // de corte salga idéntico. Si se cambia la regla allá, cambiarla acá también.
  const ahora = new Date();
  const [clubesRes, agentesRes] = await Promise.all([
    pool.query(`SELECT id, name, import_platform FROM clubs WHERE active = true ORDER BY name`),
    pool.query(
      `SELECT g.club_id, g.agent_id, g.agent_name, g.default_system, g.jugadores,
              d.system as deal_system, d.rakeback_pct, d.rebate_pct
       FROM (
         SELECT p.club_id, p.agent_id, a.name as agent_name, a.default_system, COUNT(*) as jugadores
         FROM players p
         JOIN agents a ON a.id = p.agent_id
         JOIN clubs c ON c.id = p.club_id AND c.active = true
         WHERE p.agent_id IS NOT NULL
         GROUP BY p.club_id, p.agent_id, a.name, a.default_system
       ) g
       LEFT JOIN LATERAL (
         SELECT system, rakeback_pct, rebate_pct FROM agent_club_deals
         WHERE agent_id = g.agent_id AND club_id = g.club_id
           AND valid_from::date <= $1::date
           AND (valid_to IS NULL OR valid_to::date > $1::date)
         ORDER BY valid_from DESC LIMIT 1
       ) d ON true
       ORDER BY g.agent_name`,
      [ahora]
    ),
  ]);
  const agentesPorClub = new Map<string, any[]>();
  for (const ag of agentesRes.rows) {
    const tieneDeal = ag.deal_system != null;
    const lista = agentesPorClub.get(ag.club_id) ?? [];
    lista.push({
      agentId: ag.agent_id,
      agentName: ag.agent_name,
      jugadores: Number(ag.jugadores),
      system: (tieneDeal ? ag.deal_system : (ag.default_system ?? "WIN_LOSE")) as "PREPAGO" | "WIN_LOSE",
      rakebackPct: tieneDeal ? Number(ag.rakeback_pct) : 0,
      rebatePct: tieneDeal ? Number(ag.rebate_pct) : 0,
      configSource: tieneDeal ? ("deal" as const) : ("sin_configurar" as const),
    });
    agentesPorClub.set(ag.club_id, lista);
  }
  return clubesRes.rows.map((club) => ({
    clubId: club.id,
    clubName: club.name,
    platform: club.import_platform ?? null,
    agentes: agentesPorClub.get(club.id) ?? [],
  }));
}

export async function getJugadoresDeAgenteEnClub(clubId: string, agentId: string) {
  const r = await pool.query(
    `SELECT id, external_id, display_name, subagente_name, subagente_rakeback_pct
     FROM players WHERE club_id = $1 AND agent_id = $2 ORDER BY display_name`,
    [clubId, agentId]
  );
  return r.rows;
}

// "Subagente" (23/09/2026, ajustado 24/09/2026 -- pedido de Leo: "que no sea obligatorio lo del
// subagente"): % de rakeback propio de un jugador puntual, distinto al % general de su agente
// -- ver nota completa en schema.sql (columnas players.subagente_name/subagente_rakeback_pct) y
// "Resumen por agente" en PDF. Nombre y % son INDEPENDIENTES:
//  - Solo % (sin nombre): "override" personal -- ese jugador cobra a SU % en vez del % del
//    agente, directo en su fila normal del cierre. No arma ninguna liquidación aparte.
//  - Nombre + %: además arma una liquidación aparte para ese "subagente" (puede agrupar varios
//    jugadores bajo el mismo nombre), en la sección "Subagentes" del PDF.
// subagenteName null Y rakebackPct null limpia todo (jugador vuelve a ser 100% normal).
export async function setSubagenteJugador(playerId: string, subagenteName: string | null, rakebackPct: number | null) {
  const r = await pool.query(
    `UPDATE players SET subagente_name = $1, subagente_rakeback_pct = $2 WHERE id = $3
     RETURNING id, subagente_name, subagente_rakeback_pct`,
    [subagenteName, rakebackPct, playerId]
  );
  return r.rows[0] ?? null;
}

// Todos los jugadores de un agente, en CUALQUIER club (a diferencia de getJugadoresDeAgenteEnClub,
// que filtra por un club puntual) — para el árbol de "Supervisores" (Supervisor -> Agentes a
// cargo -> Jugadores), donde un agente a cargo puede tener roster en más de un club.
export async function getJugadoresDeAgente(agentId: string) {
  const r = await pool.query(
    `SELECT p.id, p.external_id, p.display_name, p.club_id, c.name as club_name, p.bancado
     FROM players p JOIN clubs c ON c.id = p.club_id
     WHERE p.agent_id = $1
     ORDER BY c.name, p.display_name`,
    [agentId]
  );
  return r.rows;
}

// Borra una fila de "players" (catálogo/roster: club+agente asignado a un jugador). Esto NUNCA
// toca el ledger: weekly_closings y ledger_movements se referencian por agent_id+club_id, no por
// player_id, así que borrar acá no revierte ni afecta ningún cierre ya aplicado (ver schema.sql).
// Se usa para limpiar jugadores que quedaron mal asignados a un club por error de carga, para
// después recargarlos manualmente en el club correcto.
export async function eliminarJugador(playerId: string) {
  const r = await pool.query(`DELETE FROM players WHERE id = $1 RETURNING id`, [playerId]);
  return r.rowCount ? r.rowCount > 0 : false;
}

// "Jugadores bancados" (14/09/2026): jugadores puntuales de un agente que hay que excluir del
// cierre agregado de ese agente porque se contabilizan aparte. Ver columna players.bancado en
// schema.sql y repo/imports.ts (donde se usa el flag para omitirlos del agregado semanal).

// Lista TODOS los jugadores marcados como bancados, de cualquier club/agente, para la pantalla
// dedicada "Jugadores bancados" — no hace falta entrar club por club a buscarlos.
export async function listJugadoresBancados() {
  const r = await pool.query(
    `SELECT p.id, p.external_id, p.display_name, p.club_id, c.name as club_name,
            p.agent_id, a.name as agent_name
     FROM players p
     JOIN clubs c ON c.id = p.club_id
     LEFT JOIN agents a ON a.id = p.agent_id
     WHERE p.bancado = true
     ORDER BY c.name, a.name NULLS LAST, p.display_name`
  );
  return r.rows;
}

// Busca jugadores por nombre o ID (para elegir a cuál marcar como bancado) — trae club y
// agente para poder distinguir de un vistazo si hay más de un jugador con el mismo nombre en
// clubes distintos. Limitado a 30 resultados: es un buscador de a uno, no un listado completo.
export async function buscarJugadores(query: string) {
  const q = `%${query.trim()}%`;
  const r = await pool.query(
    `SELECT p.id, p.external_id, p.display_name, p.club_id, c.name as club_name,
            p.agent_id, a.name as agent_name, p.bancado
     FROM players p
     JOIN clubs c ON c.id = p.club_id
     LEFT JOIN agents a ON a.id = p.agent_id
     WHERE p.display_name ILIKE $1 OR p.external_id ILIKE $1
     ORDER BY p.display_name
     LIMIT 30`,
    [q]
  );
  return r.rows;
}

export async function setJugadorBancado(playerId: string, bancado: boolean) {
  const r = await pool.query(
    `UPDATE players SET bancado = $1 WHERE id = $2 RETURNING id, bancado`,
    [bancado, playerId]
  );
  return r.rows[0] ?? null;
}

// Mueve TODOS los jugadores de un agente en un club a otro club de una — para el caso típico de
// contaminación (un agente quedó entero bajo el club equivocado por el bug viejo de
// import_source). Igual que eliminarJugador, esto es un cambio de catálogo puro: no toca
// weekly_closings/ledger_movements. Fila por fila (no un UPDATE masivo) porque el destino puede
// ya tener una fila con el mismo external_id (UNIQUE(club_id, external_id)) — en ese caso esa
// fila puntual se salta en vez de romper todo el movimiento, y se informa cuántas se saltearon
// para que el usuario las revise a mano (probablemente ya está bien cargada del lado correcto).
export async function moverAgenteDeClub(fromClubId: string, agentId: string, toClubId: string) {
  const jugadores = await pool.query(
    `SELECT id FROM players WHERE club_id = $1 AND agent_id = $2`,
    [fromClubId, agentId]
  );
  let movidos = 0;
  let saltados = 0;
  for (const j of jugadores.rows) {
    try {
      await pool.query(`UPDATE players SET club_id = $1 WHERE id = $2`, [toClubId, j.id]);
      movidos++;
    } catch (err: any) {
      if (err.code === "23505") saltados++; // ya existe ese external_id en el club destino
      else throw err;
    }
  }
  return { movidos, saltados, total: jugadores.rows.length };
}

// Resuelve la regla especial vigente para un agente en un club a una fecha dada (por defecto
// ahora). Prioriza una regla específica del club por sobre una regla global del agente
// (club_id NULL) si ambas están vigentes al mismo tiempo.
export async function getActiveRule(agentId: string, clubId: string, atDate: string | Date = new Date()) {
  // Mismo ajuste que resolverConfigVigente (ver comentario ahi): comparar por dia calendario,
  // no por instante exacto, para que una regla cargada hoy ya aplique a un cierre de hoy.
  const r = await pool.query(
    `SELECT * FROM rule_versions
     WHERE agent_id = $1 AND (club_id = $2 OR club_id IS NULL)
       AND valid_from::date <= $3::date
       AND (valid_to IS NULL OR valid_to::date > $3::date)
     ORDER BY (club_id IS NULL) ASC, valid_from DESC
     LIMIT 1`,
    [agentId, clubId, atDate]
  );
  return r.rows[0] ?? null;
}

export async function setGuarantee(agentId: string, amount: number, consumed: number, notes?: string) {
  const id = newId("gua");
  await pool.query(
    `INSERT INTO guarantees (id, agent_id, amount, consumed, notes) VALUES ($1,$2,$3,$4,$5)`,
    [id, agentId, amount, consumed, notes ?? null]
  );
  return id;
}

/**
 * Edita un agente existente POR ID (a diferencia de upsertAgent, que "crea o pisa" por
 * nombre — sirve para altas, no para corregir un agente ya creado sin arriesgarse a
 * chocar contra otro nombre). Solo actualiza los campos que vienen definidos.
 */
export async function updateAgent(
  id: string,
  fields: {
    name?: string;
    defaultSystem?: "PREPAGO" | "WIN_LOSE";
    supervisor?: string | null;
    active?: boolean;
    accountType?: AccountType;
    /** ID del agente en la plataforma de origen (ej. "Agent ID" del reporte Suprema). Permite
     * que el importador lo reconozca aunque el nombre cambie o venga con espacios distintos. */
    externalId?: string | null;
    /** Cuenta de socio (caso Juan, BIT-068): si se setea, el cierre semanal de este agente deja
     * de tocar su balance/ledger y se rutea entero a la cuenta de socio con este nombre (debe
     * existir en Cuentas de socios — ver repo/closings.ts aplicarCierreCompensacionPersonaTx).
     * Se guarda en minúsculas para que el match por nombre en el cierre sea case-insensitive. */
    personKey?: string | null;
    /** Cuentas consolidadas para supervisores (30/09/2026, "Edwar es un super agente, todo lo
     * que pase con sus agentes va todo al mismo lugar") — ver src/db/schema.sql y
     * repo/supervisores.ts. Config que vive en la fila del propio supervisor. */
    usaCuentaConsolidada?: boolean;
    modeloCuenta?: "PREPAGO" | "WIN_LOSE" | null;
    exigirAgenteEnMovimientos?: boolean;
    consolidarCierres?: boolean;
    soloReferencia?: boolean;
    /** Super agencia (01/12/2026): solo informativa, ver repo/superAgencias.ts. */
    superAgenciaId?: string | null;
  }
) {
  if (fields.superAgenciaId !== undefined) await asegurarSchemaSuperAgencias();
  const sets: string[] = [];
  const values: any[] = [];
  let i = 1;
  if (fields.name !== undefined) { sets.push(`name = $${i++}`); values.push(fields.name); }
  if (fields.defaultSystem !== undefined) { sets.push(`default_system = $${i++}`); values.push(fields.defaultSystem); }
  if (fields.supervisor !== undefined) { sets.push(`supervisor = $${i++}`); values.push(fields.supervisor); }
  if (fields.active !== undefined) { sets.push(`active = $${i++}`); values.push(fields.active); }
  if (fields.accountType !== undefined) { sets.push(`account_type = $${i++}`); values.push(fields.accountType); }
  if (fields.externalId !== undefined) { sets.push(`external_id = $${i++}`); values.push(fields.externalId); }
  if (fields.personKey !== undefined) { sets.push(`person_key = $${i++}`); values.push(fields.personKey ? fields.personKey.toLowerCase() : null); }
  if (fields.usaCuentaConsolidada !== undefined) { sets.push(`usa_cuenta_consolidada = $${i++}`); values.push(fields.usaCuentaConsolidada); }
  if (fields.modeloCuenta !== undefined) { sets.push(`modelo_cuenta = $${i++}`); values.push(fields.modeloCuenta); }
  if (fields.exigirAgenteEnMovimientos !== undefined) { sets.push(`exigir_agente_en_movimientos = $${i++}`); values.push(fields.exigirAgenteEnMovimientos); }
  if (fields.consolidarCierres !== undefined) { sets.push(`consolidar_cierres = $${i++}`); values.push(fields.consolidarCierres); }
  if (fields.soloReferencia !== undefined) { sets.push(`solo_referencia = $${i++}`); values.push(fields.soloReferencia); }
  if (fields.superAgenciaId !== undefined) { sets.push(`super_agencia_id = $${i++}`); values.push(fields.superAgenciaId || null); }
  if (sets.length === 0) {
    const r = await pool.query(`SELECT * FROM agents WHERE id = $1`, [id]);
    return r.rows[0] ?? null;
  }
  sets.push(`updated_at = now()`);
  values.push(id);
  const r = await pool.query(`UPDATE agents SET ${sets.join(", ")} WHERE id = $${i} RETURNING *`, values).catch((e) => {
    if (e?.constraint === "agents_super_agencia_id_fkey") throw new Error("Esa super agencia ya no existe. Elegí otra de la lista.");
    throw e;
  });
  return r.rows[0] ?? null;
}

// `includeInactive`: "Dar de baja" nunca borra nada, pero listAgents() solo devolvía activos —
// una vez dado de baja, el agente desaparecía de la lista sin ninguna forma de volver a verlo,
// reactivarlo o (si era un duplicado de prueba) borrarlo de verdad. Con este flag el frontend
// puede pedir "también los dados de baja" y mostrarlos aparte (atenuados, con Reactivar/Eliminar).
export async function listAgents(includeInactive = false) {
  const r = await pool.query(
    includeInactive
      ? `SELECT * FROM agents ORDER BY active DESC, name`
      : `SELECT * FROM agents WHERE active = true ORDER BY name`
  );
  return r.rows;
}

/**
 * Borrado real de un agente (a diferencia de "dar de baja", que solo lo desactiva). Mismo
 * espíritu que eliminarCierreSemanalDefinitivo (closings.ts): pensado para limpiar agentes
 * creados por error o por el auto-create del importador (BIT-nueva) que nunca tuvieron
 * movimiento real — NUNCA para un agente con historial de plata real, aunque esté dado de baja.
 * Por eso se rechaza en bloque si tiene CUALQUIER rastro en otra tabla, en vez de intentar
 * despegarlo prolijamente — un agente con historial real no se borra, se da de baja.
 */
export async function eliminarAgenteDefinitivo(agentId: string) {
  const agentRes = await pool.query(`SELECT id, name FROM agents WHERE id = $1`, [agentId]);
  const agent = agentRes.rows[0];
  if (!agent) return { found: false as const };

  const checks: { label: string; sql: string; params: any[] }[] = [
    { label: "jugadores asignados", sql: `SELECT 1 FROM players WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "movimientos en el ledger", sql: `SELECT 1 FROM ledger_movements WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "cierres semanales", sql: `SELECT 1 FROM weekly_closings WHERE agent_id = $1 OR supervisor_agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "deals (% rakeback/rebate) cargados", sql: `SELECT 1 FROM agent_club_deals WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "reglas especiales", sql: `SELECT 1 FROM rule_versions WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "garantías", sql: `SELECT 1 FROM guarantees WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "movimientos de garantía", sql: `SELECT 1 FROM guarantee_movements WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "deuda de bancado", sql: `SELECT 1 FROM bancado_debts WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "memoria de Rodeo", sql: `SELECT 1 FROM rodeo_agent_memory WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "saldo en balances", sql: `SELECT 1 FROM balances WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "asignaciones manuales de jugador (overrides)", sql: `SELECT 1 FROM player_agent_overrides WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "usuarios de login vinculados", sql: `SELECT 1 FROM agent_users WHERE agent_id = $1 LIMIT 1`, params: [agentId] },
    { label: "otro agente lo tiene cargado como supervisor", sql: `SELECT 1 FROM agents WHERE supervisor = $1 AND id <> $2 LIMIT 1`, params: [agent.name, agentId] },
  ];
  for (const check of checks) {
    const r = await pool.query(check.sql, check.params);
    if (r.rows.length > 0) {
      throw new Error(
        `No se puede borrar "${agent.name}": todavía tiene ${check.label}. Si es un agente real, dalo de baja en vez de borrarlo — el borrado definitivo es solo para agentes de prueba/duplicados sin ningún rastro.`
      );
    }
  }

  await pool.query(`DELETE FROM agents WHERE id = $1`, [agentId]);
  return { found: true as const, id: agentId };
}

export async function listClubs() {
  const r = await pool.query(`SELECT * FROM clubs WHERE active = true ORDER BY name`);
  return r.rows;
}

/**
 * Crea una nueva versión de deal agente↔club: cierra (valid_to = now()) el deal activo
 * anterior para ese mismo agente+club si existe, e inserta el nuevo como vigente.
 * Así un cierre viejo siempre se puede recalcular con el % que tenía en su momento
 * (mismo principio que rule_versions).
 */
export async function upsertDeal(
  agentId: string,
  clubId: string,
  system: "PREPAGO" | "WIN_LOSE",
  rakebackPct: number,
  rebatePct: number,
  notes?: string,
  // Vigente desde (18/09/2026, pedido de Leo: precargar saldos históricos necesita poder cargar
  // HOY un deal que ya regía en semanas pasadas, no solo "a partir de ahora"). Sin este parámetro
  // (uso normal desde la pantalla de Agentes) se comporta igual que siempre: vigente desde este
  // mismo instante. Con una fecha pasada, el deal anterior (si había) se cierra justo en ESE
  // punto (no en "ahora"), para que no quede un período donde ambos "compiten" y gana el de
  // valid_from más nuevo por casualidad en vez de por intención real.
  validFrom?: string
) {
  const desde = validFrom ? new Date(validFrom + "T00:00:00Z") : new Date();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // FIX 05/10/2026 (bug encontrado en análisis de Administración, confirmado por Leo): antes
    // de este chequeo, backdatear un deal con una fecha ANTERIOR (o igual) al valid_from del
    // deal vigente actual dejaba a ese deal vigente con valid_from > valid_to -- un rango
    // invertido que resolverConfigVigente nunca vuelve a matchear para ninguna fecha. Resultado:
    // si se recalculaba un cierre de esas semanas intermedias, el agente aparecía "sin
    // configurar" en vez del % real que tenía. Se rechaza también el caso de la misma fecha
    // exacta, para no colapsar el intervalo del deal vigente a cero.
    const vigente = await client.query(
      `SELECT valid_from FROM agent_club_deals WHERE agent_id=$1 AND club_id=$2 AND valid_to IS NULL`,
      [agentId, clubId]
    );
    if (vigente.rows.length > 0 && desde <= new Date(vigente.rows[0].valid_from)) {
      const fechaVigente = new Date(vigente.rows[0].valid_from).toISOString().slice(0, 10);
      throw new Error(
        `Ya existe un deal vigente desde el ${fechaVigente}, igual o posterior a la fecha que elegiste. No se puede backdatear un deal antes de (o en el mismo día que) uno ya cargado -- si es una corrección, cargá primero la fecha correcta del deal que está vigente ahora.`
      );
    }
    await client.query(
      `UPDATE agent_club_deals SET valid_to = $3 WHERE agent_id=$1 AND club_id=$2 AND valid_to IS NULL`,
      [agentId, clubId, desde]
    );
    const id = newId("deal");
    await client.query(
      `INSERT INTO agent_club_deals (id, agent_id, club_id, system, rakeback_pct, rebate_pct, notes, valid_from)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, agentId, clubId, system, rakebackPct, rebatePct, notes ?? null, desde]
    );
    await client.query("COMMIT");
    return id;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Resuelve qué % de rakeback/rebate y qué sistema le corresponde a un agente en un club,
 * a una fecha dada — usado por el importador (BIT-nueva: "usar la configuración del sistema,
 * no que el archivo traiga su propio %"). Prioridad: deal vigente agente↔club > default del
 * club + sistema por defecto del agente. Nunca inventa un % — si no hay deal ni default
 * configurado, devuelve 0 y lo marca (source) para que la UI pueda avisar.
 *
 * CORRECCIÓN (14/09/2026, reporte del usuario: "seteo el % de rakeback y no lo toma en el
 * cierre"): la comparación era a nivel timestamp (valid_from <= atDate), pero valid_from se
 * guarda con la hora exacta en que se creó el deal (DEFAULT now()) mientras que atDate llega
 * como una fecha sin hora (el weekEnd del cierre/importación, ej. '2026-09-12'). Postgres
 * interpreta esa fecha como medianoche — así que un deal creado HOY a cualquier hora después
 * de las 00:00 quedaba SIEMPRE excluido de su propia semana (e incluso de semanas futuras con
 * la misma fecha), porque valid_from (hoy 14:32) nunca es <= hoy 00:00. Se compara por día
 * calendario en vez de por instante exacto: un deal cargado hoy ya aplica a cualquier cierre
 * de hoy o de antes (coincide con la intención real: "a partir de ahora/esta semana").
 */
export async function resolverConfigVigente(agentId: string, clubId: string, atDate: string | Date = new Date()) {
  const dealRes = await pool.query(
    `SELECT system, rakeback_pct, rebate_pct, valid_from FROM agent_club_deals
     WHERE agent_id = $1 AND club_id = $2
       AND valid_from::date <= $3::date
       AND (valid_to IS NULL OR valid_to::date > $3::date)
     ORDER BY valid_from DESC LIMIT 1`,
    [agentId, clubId, atDate]
  );
  if (dealRes.rows[0]) {
    return {
      system: dealRes.rows[0].system as "PREPAGO" | "WIN_LOSE",
      rakebackPct: Number(dealRes.rows[0].rakeback_pct),
      rebatePct: Number(dealRes.rows[0].rebate_pct),
      validFrom: dealRes.rows[0].valid_from as Date | string | null,
      source: "deal" as const,
    };
  }
  // CAMBIO (18/09/2026, pedido de Leo): se elimina el fallback al % default del club — traía
  // problemas porque se aplicaba en silencio (un agente sin deal propio quedaba cerrado con un
  // número que nadie cargó a propósito para él). Ahora, sin deal, no hay ningún % válido: se
  // devuelve 0/0 marcado como "sin_configurar" para que el importador/UI lo bloquee en vez de
  // dejarlo pasar como si fuera una configuración real.
  const agentRes = await pool.query(`SELECT default_system FROM agents WHERE id = $1`, [agentId]);
  return {
    system: (agentRes.rows[0]?.default_system as "PREPAGO" | "WIN_LOSE") ?? "WIN_LOSE",
    rakebackPct: 0,
    rebatePct: 0,
    source: "sin_configurar" as const,
  };
}

export async function listDealsForAgent(agentId: string) {
  const r = await pool.query(
    `SELECT d.*, c.name as club_name FROM agent_club_deals d JOIN clubs c ON c.id = d.club_id
     WHERE d.agent_id = $1 AND d.valid_to IS NULL ORDER BY c.name`,
    [agentId]
  );
  return r.rows;
}

// Todos los deals vigentes de TODOS los agentes, en una sola consulta — para que la lista de
// agentes pueda mostrar el % de cada uno de un vistazo (qué tiene deal propio y qué agente
// todavía no tiene nada cargado) sin pedir uno por uno (N+1) al backend.
export async function listAllDeals() {
  const r = await pool.query(
    `SELECT d.*, a.name as agent_name, c.name as club_name
     FROM agent_club_deals d
     JOIN agents a ON a.id = d.agent_id
     JOIN clubs c ON c.id = d.club_id
     WHERE d.valid_to IS NULL
     ORDER BY a.name, c.name`
  );
  return r.rows;
}

// Grupos de liquidación (09/10/2026, pedido de Leo, ver nota en schema.sql): plantilla chica
// (nombre + lista de agentIds) para elegir de un desplegable en Liquidaciones en vez de rearmar
// la selección de agentes a mano cada semana. A propósito NO toca balances/cierres/ledger --
// es solo una lista guardada que el frontend usa para precargar `seleccionados`+`nombreGrupo`.
export interface GrupoLiquidacion {
  id: string;
  name: string;
  agentIds: string[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

function mapGrupoLiquidacion(row: any): GrupoLiquidacion {
  return {
    id: row.id,
    name: row.name,
    agentIds: row.agent_ids ?? [],
    active: row.active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listGruposLiquidacion(includeInactive = false) {
  const r = await pool.query(
    `SELECT * FROM grupos_liquidacion ${includeInactive ? "" : "WHERE active"} ORDER BY name`
  );
  return r.rows.map(mapGrupoLiquidacion);
}

export async function crearGrupoLiquidacion(name: string, agentIds: string[], createdBy?: string | null) {
  if (!name.trim()) throw new Error("El grupo necesita un nombre.");
  if (agentIds.length === 0) throw new Error("El grupo necesita al menos un agente.");
  const existente = await pool.query(`SELECT id FROM grupos_liquidacion WHERE name = $1 AND active`, [name.trim()]);
  if (existente.rows.length > 0) {
    throw new Error(`Ya existe un grupo activo llamado "${name.trim()}" -- elegí otro nombre o editá el que ya existe.`);
  }
  const id = newId("grpliq");
  const r = await pool.query(
    `INSERT INTO grupos_liquidacion (id, name, agent_ids, created_by) VALUES ($1,$2,$3,$4) RETURNING *`,
    [id, name.trim(), agentIds, createdBy ?? null]
  );
  return mapGrupoLiquidacion(r.rows[0]);
}

export async function actualizarGrupoLiquidacion(
  id: string,
  fields: { name?: string; agentIds?: string[]; active?: boolean }
) {
  if (fields.name !== undefined && !fields.name.trim()) throw new Error("El grupo necesita un nombre.");
  if (fields.agentIds !== undefined && fields.agentIds.length === 0) {
    throw new Error("El grupo necesita al menos un agente.");
  }
  if (fields.name !== undefined) {
    const existente = await pool.query(
      `SELECT id FROM grupos_liquidacion WHERE name = $1 AND active AND id <> $2`,
      [fields.name.trim(), id]
    );
    if (existente.rows.length > 0) {
      throw new Error(`Ya existe otro grupo activo llamado "${fields.name.trim()}".`);
    }
  }
  const sets: string[] = [];
  const values: any[] = [];
  let i = 1;
  if (fields.name !== undefined) { sets.push(`name = $${i++}`); values.push(fields.name.trim()); }
  if (fields.agentIds !== undefined) { sets.push(`agent_ids = $${i++}`); values.push(fields.agentIds); }
  if (fields.active !== undefined) { sets.push(`active = $${i++}`); values.push(fields.active); }
  if (sets.length === 0) {
    const r = await pool.query(`SELECT * FROM grupos_liquidacion WHERE id = $1`, [id]);
    return r.rows[0] ? mapGrupoLiquidacion(r.rows[0]) : null;
  }
  sets.push(`updated_at = now()`);
  values.push(id);
  const r = await pool.query(
    `UPDATE grupos_liquidacion SET ${sets.join(", ")} WHERE id = $${i} RETURNING *`,
    values
  );
  return r.rows[0] ? mapGrupoLiquidacion(r.rows[0]) : null;
}

// "Eliminar" = active=false (mismo criterio que agents/clubs) -- nunca borra la fila ni afecta
// liquidaciones ya guardadas con ese nombre, que no dependen de esta tabla.
export async function eliminarGrupoLiquidacion(id: string) {
  const r = await pool.query(
    `UPDATE grupos_liquidacion SET active = false, updated_at = now() WHERE id = $1 RETURNING *`,
    [id]
  );
  return r.rows[0] ? mapGrupoLiquidacion(r.rows[0]) : null;
}
