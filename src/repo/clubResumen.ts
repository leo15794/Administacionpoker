// Resumen semanal por club — reproduce el bloque "RESUMEN DEL CLUB" de la planilla
// "automatizacion clubes" (RESUMEN_TB / RESUMEN_FENIX / RESUMEN_GG / RESUMEN_FENIX_GG /
// RESUMEN_XPOKER), confirmado formula por formula contra esa planilla el 14/09/2026. Ver el
// comentario en schema.sql (seccion "RESUMEN SEMANAL POR CLUB") para la explicacion completa
// de por que las 5 formulas se unifican en una sola. Tiny GG queda afuera por ahora.
//
// "Rodeo pagado agentes" y "Ganancia Rodeo Club" NO se cargan a mano: el motor de cierre
// (engine/rodeo.ts) ya calcula y guarda esto en weekly_closings.rodeo / .rodeo_club_share al
// aplicar cada cierre (solo aplica a SupremaPoker: Fenix/TeamBack Suprema). Solo "Ingreso por
// ventas" es un dato externo real que no sale de ningun cierre — ese si se carga a mano.
//
// "Jugadores"/"Ring Game"/"MTT"/"SNG" (columnas propias del formato Suprema) tambien vienen
// de weekly_closings — se guardan ahi desde la importacion (ver engine/importSuprema.ts,
// repo/imports.ts). NULL en cierres cargados antes de este cambio o de otras plataformas.
import { pool, newId } from "../db/pool.js";
import { getResumenTinyExtra } from "./tinyResumen.js";
import { asegurarAgentesEnLineaSa } from "./proveedores.js";

// A que "familia" de formula pertenece un club, para que el frontend elija que columnas
// mostrar en la tabla por agente (cada familia tiene columnas distintas en la planilla real).
export type ClubFamily = "SUPREMA" | "GG" | "FENIX_GG" | "XPOKER" | "TINY" | "OTRO";

// Tiny GG (18/09/2026): se detecta por import_platform en vez de por nombre -- a diferencia de
// los demas clubes (nombres fijos tipo "TeamBack GG"), el club de Tiny lo nombra Leo como
// quiera desde "Configurar clubes", pero import_platform se setea solo a 'TINY_GG' la primera
// vez que se importa un archivo de esa plataforma (ver repo/importsTinyGG.ts) -- mucho mas
// confiable que adivinar por nombre.
// 28/10/2026: si el import_platform quedó en otro valor (ej. "GG" puesto a mano desde Configurar clubes,
// el COALESCE del import ya no lo pisa), el club igual es Tiny cuando tiene filas en tiny_rebate_union.
function familiaDeClub(nombre: string, importPlatform: string | null, tieneRebateTiny = false): ClubFamily {
  if (importPlatform === "TINY_GG" || tieneRebateTiny) return "TINY";
  if (nombre === "TeamBack Suprema" || nombre === "Fénix Suprema") return "SUPREMA";
  if (nombre === "TeamBack GG") return "GG";
  if (nombre === "Fénix GG") return "FENIX_GG";
  if (nombre === "X-Poker") return "XPOKER";
  return "OTRO";
}

export interface FilaAgenteResumenClub {
  agentId: string;
  agentName: string;
  jugadores: number | null;
  resultado: number;
  rakeTotal: number;
  ringGame: number | null;
  mtt: number | null;
  sng: number | null;
  spin: number | null;
  rakebackPct: number;
  rakebackAgente: number;
  comisionPlataforma: number;
  rebate: number;
  rodeoAgente: number;
  rodeoClubShare: number;
  gananciaPorRake: number;
  cierreFinalAgente: number;
  // "Ajuste manual" (18/09/2026, tickets promocionales): ya viene incluido en cierreFinalAgente
  // (lo suma/resta el motor, ver engine/cierre.ts) -- se expone aparte solo para mostrarlo como
  // renglón informativo en el resumen del club, igual que rodeoAgente.
  ajusteManual: number;
  // Cargas de tesorería (21/09/2026, pedido de Leo): suma de los movimientos tipo CARGA de este
  // agente en este club, cargados durante ESTA semana (ver Cargar Movimiento) -- puramente
  // informativo, NUNCA entra en ningún cálculo de ganancia neta ni de cierre; se cruzan de
  // verdad en Liquidaciones (ver repo/cargaCruces.ts), esto es solo para verlo acá también.
  cargasTesoreria: number;
  // Sistema vigente de ESTE cierre puntual (snapshot en weekly_closings.system al momento de
  // aplicarlo) -- 24/09/2026, pedido de Leo: "necesito que separemos los win/lose de los
  // prepagos", ver los campos *WinLose/*Prepago más abajo en ResumenClubSemanal.
  system: "PREPAGO" | "WIN_LOSE";
}

export interface ResumenClubSemanal {
  clubId: string;
  clubName: string;
  clubFamily: ClubFamily;
  weekStart: string;
  weekEnd: string | null;
  filas: FilaAgenteResumenClub[];
  rakeTotal: number;
  comisionesAgentes: number;
  comisionPlataformaTotal: number;
  rebateTotal: number;
  rodeoPagadoAgentes: number;
  /** Parte de la Unión (35%) del rodeo a repartir de los agentes del club: es lo que toma el cierre de Proveedores. */
  rodeoUnionProveedor: number;
  rodeoNetoClub: number; // neto de los rodeos (con detalle) de todos los agentes del club esa semana, puede ser negativo
  rodeoManualProveedor: number; // rodeos cargados a mano (sin detalle): se suman tal cual
  gananciaRodeoClub: number;
  gananciaPorRake: number;
  ingresoPorVentas: number;
  tasaSemanalFija: number;
  gananciaNeta: number;
  cierreTotalAgentes: number;
  agentesConCierre: number;
  // Totales agregados para el resumen final (18/09/2026, pedido de Leo: que el resumen del
  // club muestre los mismos datos que venía anotando a mano en su planilla).
  jugadoresTotal: number | null;
  resultadoTotal: number;
  ajusteManualTotal: number;
  cargasTesoreriaTotal: number;
  // Desglose por sistema (24/09/2026, pedido de Leo): lo que SÍ es atribuible a cada agente
  // puntual (rake, rakeback, "ganancia por rake" = rake*ratio - rakeback, cierre final) se
  // separa limpio entre WIN_LOSE y PREPAGO acá abajo. Lo que NO se puede separar porque es del
  // CLUB entero, no de un agente (rodeoClubShare, ingresoPorVentas, tasaSemanalFija, y el
  // override de Tiny que reemplaza gananciaNeta entera por el settlement) sigue siendo un solo
  // número compartido -- gananciaNeta = gananciaPorRakeWinLose + gananciaPorRakePrepago +
  // "otros ingresos del club" (la diferencia), salvo en clubes Tiny donde gananciaNeta viene
  // pisada por el settlement y no es reconstruible desde el split.
  rakeTotalWinLose: number;
  rakeTotalPrepago: number;
  gananciaPorRakeWinLose: number;
  gananciaPorRakePrepago: number;
  cierreTotalAgentesWinLose: number;
  cierreTotalAgentesPrepago: number;
}

export async function getResumenClubSemanal(clubId: string, weekStart: string): Promise<ResumenClubSemanal | null> {
  const clubRes = await pool.query(`SELECT id, name, platform_pct, weekly_fixed_fee, import_platform FROM clubs WHERE id = $1`, [clubId]);
  if (clubRes.rows.length === 0) return null;
  const club = clubRes.rows[0];
  const ratioDefaultClub = 1 - Number(club.platform_pct);
  const rebateTinyRes = await pool.query(`SELECT 1 FROM tiny_rebate_union WHERE club_id = $1 LIMIT 1`, [clubId]);
  const clubFamily = familiaDeClub(club.name, club.import_platform ?? null, rebateTinyRes.rows.length > 0);

  // Super agencias (22/12/2026, pedido de Leo): si esa semana el agente entró en el cierre de una super agencia, lo que el proveedor
  // reconoce sobre su rake es el % de ESE cierre (60%, 75%, el que sea) y no el del club. Antes iba siempre el del club y la ganancia
  // de Fénix GG daba de más. Va antes que el override del deal porque es lo que realmente se liquidó.
  await asegurarAgentesEnLineaSa();
  const cierresRes = await pool.query(
    `SELECT wc.agent_id, a.name as agent_name, wc.week_end, wc.result, wc.rake_total, wc.rakeback_pct,
            wc.rakeback, wc.rebate, wc.final_closing, wc.rodeo, wc.rodeo_club_share, wc.rodeo_detalle, wc.system,
            wc.jugadores, wc.ring_game, wc.mtt, wc.sng, wc.spin, wc.ajuste_manual,
            (SELECT d.club_payout_ratio_override FROM agent_club_deals d
             WHERE d.agent_id = wc.agent_id AND d.club_id = wc.club_id AND d.valid_to IS NULL
             ORDER BY d.valid_from DESC LIMIT 1) as ratio_override,
            (SELECT l.rakeback_pct FROM proveedor_cierre_lineas l JOIN proveedor_cierres pc ON pc.id = l.cierre_id
             WHERE l.tipo = 'SUPER_AGENCIA' AND l.club_id = wc.club_id AND wc.agent_id = ANY(l.agent_ids) AND l.rakeback_pct IS NOT NULL
               AND pc.week_start = wc.week_start AND pc.status <> 'REVERTIDO'
             ORDER BY l.created_at DESC LIMIT 1) as pct_super_agencia
     FROM weekly_closings wc
     JOIN agents a ON a.id = wc.agent_id
     WHERE wc.club_id = $1 AND wc.week_start = $2 AND wc.status <> 'REVERTIDO'
     ORDER BY a.name`,
    [clubId, weekStart]
  );

  // Cargas de tesorería (21/09/2026): un mapa agentId -> total cargado ESTA semana en este
  // club (movimientos tipo CARGA con occurred_at dentro de [weekStart, weekEnd] del primer
  // cierre encontrado -- si todavía no hay ningún cierre cargado no hay weekEnd conocido, así
  // que se salta esta consulta y queda todo en 0, igual que ya pasa con el resto del resumen).
  const weekEndParaCargas: string | null = cierresRes.rows[0]?.week_end ?? null;
  const cargasPorAgente = new Map<string, number>();
  if (weekEndParaCargas) {
    const cargasRes = await pool.query(
      `SELECT agent_id, COALESCE(SUM(amount), 0) as total
       FROM ledger_movements
       WHERE club_id = $1 AND type = 'CARGA' AND status <> 'REVERTIDO'
         AND occurred_at::date >= $2::date AND occurred_at::date <= $3::date
       GROUP BY agent_id`,
      [clubId, weekStart, weekEndParaCargas]
    );
    for (const row of cargasRes.rows) cargasPorAgente.set(row.agent_id, Number(row.total));
  }

  const filas: FilaAgenteResumenClub[] = [];
  let rakeTotal = 0;
  let comisionesAgentes = 0;
  let comisionPlataformaTotal = 0;
  let rebateTotal = 0;
  let rodeoPagadoAgentes = 0;
  // Rodeo neto del club (11/11/2026, ver abajo): suma de los rodeos de todos los agentes, positivos y negativos.
  let rodeoNetoClub = 0;
  let rodeoManualProveedor = 0;
  let gananciaRodeoClub = 0;
  let gananciaPorRake = 0;
  let cierreTotalAgentes = 0;
  let jugadoresTotal: number | null = null;
  let resultadoTotal = 0;
  let ajusteManualTotal = 0;
  let cargasTesoreriaTotal = 0;
  let weekEnd: string | null = null;
  let rakeTotalWinLose = 0;
  let rakeTotalPrepago = 0;
  let gananciaPorRakeWinLose = 0;
  let gananciaPorRakePrepago = 0;
  let cierreTotalAgentesWinLose = 0;
  let cierreTotalAgentesPrepago = 0;
  for (const r of cierresRes.rows) {
    const rake = Number(r.rake_total);
    const rakeback = Number(r.rakeback);
    const ratio =
      r.pct_super_agencia !== null ? Number(r.pct_super_agencia) : r.ratio_override !== null ? Number(r.ratio_override) : ratioDefaultClub;
    const gananciaFila = rake * ratio - rakeback;
    const comisionPlataformaFila = rake * (1 - ratio);
    const system: "PREPAGO" | "WIN_LOSE" = r.system;
    filas.push({
      agentId: r.agent_id,
      agentName: r.agent_name,
      jugadores: r.jugadores !== null ? Number(r.jugadores) : null,
      resultado: Number(r.result),
      rakeTotal: rake,
      ringGame: r.ring_game !== null ? Number(r.ring_game) : null,
      mtt: r.mtt !== null ? Number(r.mtt) : null,
      sng: r.sng !== null ? Number(r.sng) : null,
      spin: r.spin !== null ? Number(r.spin) : null,
      rakebackPct: Number(r.rakeback_pct),
      rakebackAgente: rakeback,
      comisionPlataforma: comisionPlataformaFila,
      rebate: Number(r.rebate),
      rodeoAgente: Number(r.rodeo),
      rodeoClubShare: Number(r.rodeo_club_share),
      gananciaPorRake: gananciaFila,
      cierreFinalAgente: Number(r.final_closing),
      ajusteManual: Number(r.ajuste_manual ?? 0),
      cargasTesoreria: cargasPorAgente.get(r.agent_id) ?? 0,
      system,
    });
    rakeTotal += rake;
    comisionesAgentes += rakeback;
    comisionPlataformaTotal += comisionPlataformaFila;
    rebateTotal += Number(r.rebate);
    rodeoPagadoAgentes += Number(r.rodeo);
    // Proveedores toma el 35% (Unión) del rodeo NETO DEL CLUB (11/11/2026, pedido de Leo: Suprema compensa los rodeos de todos los
    // agentes entre sí -- semana del 02/11 en Fénix Suprema: +221,26 de Mar Bruno, -175,20 de M CHOCO y -1,02 de E Franky = 45,04 x 35%
    // = 15,76). Antes (27/10) se sumaba agente por agente solo lo positivo y neto de su memoria, y daba 77,44. La memoria de cada agente
    // sigue valiendo para su propio cierre; acá no se usa. Un cierre con rodeo cargado a mano no guarda el detalle: se suma el monto cargado.
    const detRodeo = r.rodeo_detalle;
    if (detRodeo) {
      rodeoNetoClub += (detRodeo.jugadores ?? []).reduce((t: number, j: any) => t + Number(j.baseRodeo), 0);
    } else {
      rodeoManualProveedor += Number(r.rodeo);
    }
    gananciaRodeoClub += Number(r.rodeo_club_share);
    gananciaPorRake += gananciaFila;
    cierreTotalAgentes += Number(r.final_closing);
    if (r.jugadores !== null) jugadoresTotal = (jugadoresTotal ?? 0) + Number(r.jugadores);
    resultadoTotal += Number(r.result);
    ajusteManualTotal += Number(r.ajuste_manual ?? 0);
    cargasTesoreriaTotal += cargasPorAgente.get(r.agent_id) ?? 0;
    if (!weekEnd) weekEnd = r.week_end;
    if (system === "WIN_LOSE") {
      rakeTotalWinLose += rake;
      gananciaPorRakeWinLose += gananciaFila;
      cierreTotalAgentesWinLose += Number(r.final_closing);
    } else {
      rakeTotalPrepago += rake;
      gananciaPorRakePrepago += gananciaFila;
      cierreTotalAgentesPrepago += Number(r.final_closing);
    }
  }

  const extrasRes = await pool.query(
    `SELECT ingreso_por_ventas FROM club_weekly_extras WHERE club_id = $1 AND week_start = $2`,
    [clubId, weekStart]
  );
  const ingresoPorVentas = Number(extrasRes.rows[0]?.ingreso_por_ventas ?? 0);
  const tasaSemanalFija = Number(club.weekly_fixed_fee);

  // Tiny GG (18/09/2026, bug reportado por Leo: "Ganancia Neta" le daba 6.70 pero la cuenta
  // real (contra su planilla) da 5.55): la formula generica de arriba (gananciaPorRake +
  // gananciaRodeoClub + ingresoPorVentas + tasaSemanalFija) asume que la ganancia del club sale
  // de un % fijo sobre el rake -- eso NO aplica a Tiny. Para Tiny la ganancia real es la del
  // Settlement (ver repo/tinyResumen.ts, formula confirmada contra la planilla "TINY - CIERRE
  // SEMANAL"), asi que se pisa gananciaNeta con ese valor para que todo el sistema (esta
  // pantalla, el PDF, el dashboard, Resumen financiero) muestre un solo numero consistente en
  // vez de dos "ganancias" distintas para el mismo club/semana.
  let gananciaNeta = gananciaPorRake + gananciaRodeoClub + ingresoPorVentas + tasaSemanalFija;
  if (clubFamily === "TINY") {
    const tinyExtra = await getResumenTinyExtra(clubId, weekStart);
    if (tinyExtra) gananciaNeta = tinyExtra.gananciaNuestraUsdt;
  }

  return {
    clubId: club.id,
    clubName: club.name,
    clubFamily,
    weekStart,
    weekEnd,
    filas,
    rakeTotal,
    comisionesAgentes,
    comisionPlataformaTotal,
    rebateTotal,
    rodeoPagadoAgentes,
    rodeoUnionProveedor: Math.max(0, rodeoNetoClub) * 0.35 + rodeoManualProveedor,
    rodeoNetoClub: Math.round(rodeoNetoClub * 100) / 100,
    rodeoManualProveedor,
    gananciaRodeoClub,
    gananciaPorRake,
    ingresoPorVentas,
    tasaSemanalFija,
    gananciaNeta,
    cierreTotalAgentes,
    agentesConCierre: filas.length,
    jugadoresTotal,
    resultadoTotal,
    ajusteManualTotal,
    cargasTesoreriaTotal,
    rakeTotalWinLose,
    rakeTotalPrepago,
    gananciaPorRakeWinLose,
    gananciaPorRakePrepago,
    cierreTotalAgentesWinLose,
    cierreTotalAgentesPrepago,
  };
}

export async function listSemanasConCierres(clubId?: string) {
  const r = await pool.query(
    clubId
      ? `SELECT DISTINCT week_start, week_end FROM weekly_closings WHERE club_id = $1 AND status <> 'REVERTIDO' ORDER BY week_start DESC`
      : `SELECT DISTINCT week_start, week_end FROM weekly_closings WHERE status <> 'REVERTIDO' ORDER BY week_start DESC`,
    clubId ? [clubId] : []
  );
  return r.rows;
}

// Solo "Ingreso por ventas" se carga a mano (ver nota arriba) — el resto de esta tabla queda
// para el dia que haya que registrar mas datos externos de club/semana.
export interface ClubWeeklyExtrasInput {
  clubId: string;
  weekStart: string;
  weekEnd: string;
  ingresoPorVentas: number;
  observaciones?: string | null;
  createdBy?: string | null;
}

export async function upsertClubWeeklyExtras(input: ClubWeeklyExtrasInput) {
  const id = newId("cwe");
  const r = await pool.query(
    `INSERT INTO club_weekly_extras (id, club_id, week_start, week_end, ingreso_por_ventas, observaciones, created_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, now())
     ON CONFLICT (club_id, week_start) DO UPDATE SET
       week_end = EXCLUDED.week_end,
       ingreso_por_ventas = EXCLUDED.ingreso_por_ventas,
       observaciones = EXCLUDED.observaciones,
       created_by = EXCLUDED.created_by,
       updated_at = now()
     RETURNING *`,
    [id, input.clubId, input.weekStart, input.weekEnd, input.ingresoPorVentas, input.observaciones ?? null, input.createdBy ?? null]
  );
  return r.rows[0];
}
