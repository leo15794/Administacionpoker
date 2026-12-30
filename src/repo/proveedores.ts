import { pool, newId } from "../db/pool.js";
import type { PoolClient } from "pg";
import { getResumenClubSemanal, type ResumenClubSemanal } from "./clubResumen.js";
import { getResumenTinyExtra } from "./tinyResumen.js";
import { registrarAjusteTesoreria, revertirAjusteTesoreria } from "./treasury.js";
import { asegurarSchemaSuperAgencias, paresSuperAgenciaSemana, agentesDeSuperAgenciasEnClub } from "./superAgencias.js";

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// Rebate que el CLUB nos reconoce a nosotros -- CONCEPTO DISTINTO del rebate de agentes que ya
// existe en weekly_closings.rebate (ese ya está adentro del final_closing de cada agente, NUNCA
// se reutiliza acá, sería contarlo dos veces). Depende de la familia del club (22/09/2026,
// casos reales confirmados por Leo -- Prodigio y Uriel en TeamBack GG, fixture de Tiny):
//  - "GG" (TeamBack GG): SIEMPRE (rebateInfo?.base != null && rebateInfo.base < 0 ? ... : ...)
//    (resultado_total + rake_total) × -10%, sin condición de signo -- puede dar positivo o
//    negativo según el caso, y así es como tiene que ser (confirmado con 2 casos reales).
//  - "TINY": reutiliza el rebate YA CALCULADO Y PROBADO de tiny_rebate_union (ver
//    repo/tinyResumen.ts, getResumenTinyExtra) -- nunca se recalcula acá, evita que la fórmula
//    se desincronice de la que ya usa la pantalla de conciliación de Cierres.
//  - "FENIX_GG" / "SUPREMA" / cualquier otra: 0 (sin rebate de club).
async function calcularClubRebate(resumen: ResumenClubSemanal): Promise<number> {
  if (resumen.clubFamily === "GG") {
    return round2((resumen.resultadoTotal + resumen.rakeTotal) * -0.1);
  }
  if (resumen.clubFamily === "TINY") {
    // tiny_rebate_union está en moneda de Tiny; el resto de la línea está en USDT -> se divide por la tasa de la semana (28/10/2026).
    const tinyExtra = await getResumenTinyExtra(resumen.clubId, resumen.weekStart);
    return tinyExtra && tinyExtra.rateSemanal ? round2(tinyExtra.rebateGlobal / tinyExtra.rateSemanal) : 0;
  }
  return 0;
}

// Memoria de rodeo del PROVEEDOR (24/11/2026, pedido de Leo: "el proveedor tiene memoria, funciona de la misma manera que nosotros le
// hacemos a un agente"). Es por club: cada semana se netea el rodeo de todos los agentes del club; si da negativo el proveedor no cobra
// rodeo y el neto ENTERO queda como memoria; si da positivo, se saca el 35% y a ese 35% se le resta la memoria (24/11/2026, Leo:
// "es -257.44 + 291.59"). Se recalcula siempre desde el historial de cierres (nunca se guarda un acumulado que se pueda desincronizar
// con un cierre revertido o reimportado). Los rodeos cargados a mano (sin detalle por jugador) no entran en la memoria: se suman tal cual.
export const PCT_RODEO_PROVEEDOR = 0.35;

export interface RodeoProveedorSemana {
  netoClub: number;
  parte35: number; // 35% del neto del club si dio positivo (0 si dio negativo)
  memoriaAnterior: number;
  tapado: number; // cuánto de la memoria se descontó esta semana
  memoriaNueva: number;
  manual: number;
  monto: number; // parte35 - tapado + manual (sin signo de dirección)
}

async function netosRodeoPorSemana(clubId: string, hastaWeekStart?: string): Promise<{ weekStart: string; neto: number }[]> {
  const r = await pool.query(
    `SELECT wc.week_start::date::text AS ws,
            SUM(COALESCE((SELECT SUM((j->>'baseRodeo')::numeric) FROM jsonb_array_elements(wc.rodeo_detalle->'jugadores') j), 0)) AS neto
     FROM weekly_closings wc
     WHERE wc.club_id = $1 AND wc.status <> 'REVERTIDO' AND wc.rodeo_detalle IS NOT NULL
       AND ($2::date IS NULL OR wc.week_start < $2::date)
     GROUP BY 1 ORDER BY 1`,
    [clubId, hastaWeekStart ?? null]
  );
  return r.rows.map((x: any) => ({ weekStart: x.ws, neto: round2(Number(x.neto)) }));
}

// Una semana: negativa suma el neto entero a la memoria; positiva saca el 35% y le descuenta la memoria.
function semanaRodeo(neto: number, memoriaAnterior: number) {
  if (neto < 0) return { parte35: 0, tapado: 0, memoriaNueva: round2(memoriaAnterior - neto) };
  const parte35 = round2(neto * PCT_RODEO_PROVEEDOR);
  const tapado = round2(Math.min(parte35, memoriaAnterior));
  return { parte35, tapado, memoriaNueva: round2(memoriaAnterior - tapado) };
}

function arrastrarMemoria(netos: number[]): number {
  let mem = 0;
  for (const n of netos) mem = semanaRodeo(n, mem).memoriaNueva;
  return mem;
}

export async function memoriaRodeoProveedorAntesDe(clubId: string, weekStart: string): Promise<number> {
  return arrastrarMemoria((await netosRodeoPorSemana(clubId, weekStart)).map((x) => x.neto));
}

// Memoria vigente hoy por club (para mostrar en Proveedores): incluye todas las semanas cargadas.
export async function memoriaRodeoProveedorActual(clubId: string): Promise<{ memoria: number; ultimaSemana: string | null }> {
  const netos = await netosRodeoPorSemana(clubId);
  return { memoria: arrastrarMemoria(netos.map((x) => x.neto)), ultimaSemana: netos.length ? netos[netos.length - 1].weekStart : null };
}

export async function calcularRodeoProveedorSemana(resumen: ResumenClubSemanal): Promise<RodeoProveedorSemana> {
  const netoClub = round2(resumen.rodeoNetoClub);
  const memoriaAnterior = await memoriaRodeoProveedorAntesDe(resumen.clubId, resumen.weekStart);
  const s = semanaRodeo(netoClub, memoriaAnterior);
  const manual = round2(resumen.rodeoManualProveedor);
  return { netoClub, parte35: s.parte35, memoriaAnterior, tapado: s.tapado, memoriaNueva: s.memoriaNueva, manual, monto: round2(s.parte35 - s.tapado + manual) };
}

export interface LineaClubPreview {
  resumen: ResumenClubSemanal;
  /** Agentes de super agencias que se liquidan aparte en este mismo cierre: su resultado y rake no entran en esta línea. */
  excluido: { resultado: number; rake: number; agentes: string[] } | null;
  participacionRake: number;
  clubRebate: number;
  impactoRodeo: number;
  rodeo: RodeoProveedorSemana;
  montoCrudo: number;
  montoAplicado: number;
}

// Preview de una línea tipo CLUB (usado por el formulario de Proveedores antes de confirmar, y
// por aplicarCierreProveedor -- misma función en los dos lados, así el número que Leo ve antes
// de aplicar es EXACTAMENTE el que se va a guardar, nunca dos fórmulas que se puedan desincronizar.
let columnaRodeoLista = false;
async function asegurarColumnaRodeo() {
  if (columnaRodeoLista) return;
  await pool.query(`ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS rodeo_a_favor_nuestro BOOLEAN NOT NULL DEFAULT false`);
  // Desglose del rodeo con memoria del proveedor (24/11/2026): neto del club, memoria antes/después, lo que se repartió.
  await pool.query(`ALTER TABLE proveedor_cierre_lineas ADD COLUMN IF NOT EXISTS rodeo_detalle JSONB`);
  columnaRodeoLista = true;
}

// Proveedores donde el rodeo es a favor nuestro (ej. Suprema): suma al cierre bruto en vez de restar.
export async function proveedorRodeoAFavorNuestro(proveedorId?: string | null): Promise<boolean> {
  if (!proveedorId) return false;
  await asegurarColumnaRodeo();
  const r = await pool.query(`SELECT rodeo_a_favor_nuestro FROM proveedores WHERE id = $1`, [proveedorId]);
  return r.rows[0]?.rodeo_a_favor_nuestro === true;
}

// Agente SOLO DE REFERENCIA (F coco, 28/10/2026, pedido de Leo): su cierre operativo queda en cero y no suma a ningun lado, pero en el cierre de
// Suprema entra como una linea mas, calculada con sus numeros reales (weekly_closings.ref_result/ref_rake, o result/rake_total en los cierres
// viejos que se cargaron antes de la regla): -(resultado + rake x 80%), invertido como una linea de club.
const PCT_REFERENCIA = 0.8;
function montoAgenteDeCierre(c: any): { referencia: boolean; monto: number; resultado: number; rake: number } {
  if (!c.solo_referencia) return { referencia: false, monto: Number(c.final_closing), resultado: 0, rake: 0 };
  const resultado = Number(c.ref_result ?? c.result ?? 0);
  const rake = Number(c.ref_rake ?? c.rake_total ?? 0);
  // Se invierte igual que las lineas de club (F coco es parte del resultado de TeamBack Suprema): resultado negativo de sus jugadores = a favor del proveedor.
  return { referencia: true, monto: -round2(resultado + rake * PCT_REFERENCIA), resultado, rake };
}

export async function calcularLineaClubPreview(
  clubId: string,
  weekStart: string,
  rakebackPct: number,
  rodeoAFavorNuestro = false,
  excluirAgentIds: string[] = []
): Promise<LineaClubPreview> {
  const resumenCompleto = await getResumenClubSemanal(clubId, weekStart);
  if (!resumenCompleto) throw new Error("Club no encontrado.");
  // Super agencias liquidadas aparte en el mismo cierre (02/12/2026, para no contarlas dos veces): se restan su resultado y su rake
  // del total del club. El rodeo con memoria sigue siendo del club entero.
  const filasFuera = excluirAgentIds.length ? resumenCompleto.filas.filter((f) => excluirAgentIds.includes(f.agentId)) : [];
  const excluido = filasFuera.length
    ? {
        resultado: round2(filasFuera.reduce((t, f) => t + f.resultado, 0)),
        rake: round2(filasFuera.reduce((t, f) => t + f.rakeTotal, 0)),
        agentes: filasFuera.map((f) => f.agentName),
      }
    : null;
  const resumen: ResumenClubSemanal = excluido
    ? {
        ...resumenCompleto,
        resultadoTotal: resumenCompleto.resultadoTotal - filasFuera.reduce((t, f) => t + f.resultado, 0),
        rakeTotal: resumenCompleto.rakeTotal - filasFuera.reduce((t, f) => t + f.rakeTotal, 0),
      }
    : resumenCompleto;
  if (resumen.agentesConCierre === 0) {
    throw new Error(
      `Todavía no hay ningún cierre semanal cargado para "${resumen.clubName ?? "este club"}" en esa semana -- cargá primero el cierre normal en "Cierres semanales" y después aplicá el cierre de proveedor.`
    );
  }
  if (!resumen.weekEnd) throw new Error("El resumen del club no tiene fecha de fin de semana todavía.");

  const participacionRake = resumen.rakeTotal * rakebackPct;
  const clubRebate = await calcularClubRebate(resumen);
  // 35% del rodeo neto del club, ya descontada la memoria del proveedor (ver calcularRodeoProveedorSemana).
  const rodeo = await calcularRodeoProveedorSemana(resumen);
  const impactoRodeo = (rodeoAFavorNuestro ? 1 : -1) * rodeo.monto;
  const montoCrudo = resumen.resultadoTotal + participacionRake + clubRebate + impactoRodeo;
  const montoAplicado = -montoCrudo; // inversión exclusiva de Proveedores

  return { resumen, excluido, participacionRake, clubRebate, impactoRodeo, rodeo, montoCrudo, montoAplicado };
}

// Línea "Super agencia" del cierre de proveedor (02/12/2026, pedido de Leo: "al momento del cierre elegir la superagencia que queremos
// liquidar, una o varias, y asignarles los porcentajes"). Misma cuenta que la línea "Club total" pero solo con los agentes de la super
// agencia: (resultado + rake × %) invertido, una sub-línea por cada club donde sus agentes tienen cierre esa semana (el saldo del
// proveedor es por club). Sin rodeo con memoria ni rebate del club: esos se calculan sobre el club entero y quedan en la línea de club.
export interface LineaSuperAgenciaClub {
  clubId: string;
  clubName: string;
  agentes: { agentId: string; agentName: string; resultado: number; rake: number }[];
  resultado: number;
  rake: number;
  participacionRake: number;
  montoCrudo: number;
  montoAplicado: number;
  weekEnd: string | null;
}
export interface LineaSuperAgenciaPreview {
  superAgenciaId: string;
  superAgenciaName: string;
  proveedorId: string | null;
  agentIds: string[];
  clubes: LineaSuperAgenciaClub[];
  montoAplicado: number;
  /** % con el que se cerró la última vez, en una semana anterior a esta (22/12/2026): referencia para el paso previo al cierre. */
  ultimo: { pct: number; weekStart: string } | null;
}

export async function calcularLineaSuperAgenciaPreview(superAgenciaId: string, weekStart: string, rakebackPct: number): Promise<LineaSuperAgenciaPreview> {
  await asegurarSchemaSuperAgencias();
  const saR = await pool.query(`SELECT id, name, proveedor_id FROM super_agencias WHERE id = $1`, [superAgenciaId]);
  const sa = saR.rows[0];
  if (!sa) throw new Error("Esa super agencia ya no existe.");
  // Por (agente, club) desde el 02/12/2026: un agente puede ser de esta super agencia en un club y de otra en otro.
  const pares = (await paresSuperAgenciaSemana(weekStart)).filter((x) => x.superAgenciaId === superAgenciaId);
  const agentIds = [...new Set(pares.map((x) => x.agentId))];
  const clubesR = { rows: [...new Set(pares.map((x) => x.clubId))].map((club_id) => ({ club_id })) };
  if (clubesR.rows.length === 0) {
    throw new Error(`Ningún agente de ${sa.name} tiene un cierre cargado esa semana -- cargalo primero en "Cierres semanales".`);
  }
  const clubes: LineaSuperAgenciaClub[] = [];
  for (const { club_id } of clubesR.rows) {
    const resumen = await getResumenClubSemanal(club_id, weekStart);
    if (!resumen) continue;
    const suyos = new Set(pares.filter((x) => x.clubId === club_id).map((x) => x.agentId));
    const filas = resumen.filas.filter((f) => suyos.has(f.agentId));
    // Sin redondear (igual que la línea de club), así club sin la super agencia + super agencia al mismo % = club entero, al centavo.
    const resultado = filas.reduce((t, f) => t + f.resultado, 0);
    const rake = filas.reduce((t, f) => t + f.rakeTotal, 0);
    const participacionRake = rake * rakebackPct;
    const montoCrudo = resultado + participacionRake;
    clubes.push({
      clubId: club_id,
      clubName: resumen.clubName,
      agentes: filas.map((f) => ({ agentId: f.agentId, agentName: f.agentName, resultado: round2(f.resultado), rake: round2(f.rakeTotal) })),
      resultado,
      rake,
      participacionRake,
      montoCrudo,
      montoAplicado: -montoCrudo, // misma inversión exclusiva de Proveedores que la línea de club
      weekEnd: resumen.weekEnd,
    });
  }
  clubes.sort((a, b) => a.clubName.localeCompare(b.clubName));
  await asegurarTipoAjuste(); // la columna super_agencia_id puede no existir todavía en una base nueva
  const ultR = await pool.query(
    `SELECT l.rakeback_pct, pc.week_start::date::text AS ws
     FROM proveedor_cierre_lineas l JOIN proveedor_cierres pc ON pc.id = l.cierre_id
     WHERE l.tipo = 'SUPER_AGENCIA' AND l.super_agencia_id = $1 AND l.rakeback_pct IS NOT NULL
       AND pc.status <> 'REVERTIDO' AND pc.week_start < $2
     ORDER BY pc.week_start DESC, l.created_at DESC LIMIT 1`,
    [superAgenciaId, weekStart]
  );
  const ult = ultR.rows[0];
  return {
    superAgenciaId: sa.id,
    superAgenciaName: sa.name,
    proveedorId: sa.proveedor_id ?? null,
    agentIds,
    clubes,
    montoAplicado: round2(clubes.reduce((t, c) => t + c.montoAplicado, 0)),
    ultimo: ult ? { pct: Number(ult.rakeback_pct), weekStart: ult.ws } : null,
  };
}

// Repositorio de Proveedores (22/09/2026, pedido de Leo) -- entidad separada de agents.
// Ver comentario largo en schema.sql. Mismo criterio de signo que balances: positivo = a
// favor del proveedor (le debemos), negativo = a favor nuestro (nos debe).

export async function listProveedores(includeInactive = false) {
  const where = includeInactive ? "" : "WHERE active = true";
  const r = await pool.query(`SELECT * FROM proveedores ${where} ORDER BY name`);
  return r.rows;
}

export async function crearProveedor(
  name: string,
  notes?: string,
  autoCierreClubId?: string | null,
  autoCierreRakebackPct?: number | null
) {
  const id = newId("prov");
  const r = await pool.query(
    `INSERT INTO proveedores (id, name, notes, active, auto_cierre_club_id, auto_cierre_rakeback_pct)
     VALUES ($1,$2,$3,true,$4,$5) RETURNING *`,
    [id, name.trim(), notes?.trim() || null, autoCierreClubId || null, autoCierreRakebackPct ?? null]
  );
  return r.rows[0];
}

export async function actualizarProveedor(
  id: string,
  patch: {
    name?: string;
    notes?: string | null;
    active?: boolean;
    autoCierreClubId?: string | null;
    autoCierreRakebackPct?: number | null;
    rodeoAFavorNuestro?: boolean;
  }
) {
  await asegurarColumnaRodeo();
  const r = await pool.query(
    `UPDATE proveedores SET
       name = COALESCE($2, name),
       notes = CASE WHEN $3::boolean THEN $4 ELSE notes END,
       active = COALESCE($5, active),
       auto_cierre_club_id = CASE WHEN $6::boolean THEN $7 ELSE auto_cierre_club_id END,
       auto_cierre_rakeback_pct = CASE WHEN $8::boolean THEN $9 ELSE auto_cierre_rakeback_pct END,
       rodeo_a_favor_nuestro = COALESCE($10, rodeo_a_favor_nuestro)
     WHERE id = $1 RETURNING *`,
    [
      id,
      patch.name ?? null,
      patch.notes !== undefined,
      patch.notes ?? null,
      patch.active ?? null,
      patch.autoCierreClubId !== undefined,
      patch.autoCierreClubId || null,
      patch.autoCierreRakebackPct !== undefined,
      patch.autoCierreRakebackPct ?? null,
      patch.rodeoAFavorNuestro ?? null,
    ]
  );
  if (!r.rows[0]) throw new Error("Proveedor no encontrado.");
  return r.rows[0];
}

export async function listSaldosProveedores() {
  const r = await pool.query(
    `SELECT ps.*, p.name as proveedor_name, c.name as club_name
     FROM proveedor_saldos ps
     JOIN proveedores p ON p.id = ps.proveedor_id
     JOIN clubs c ON c.id = ps.club_id
     ORDER BY p.name, c.name`
  );
  // Memoria de rodeo vigente del club (24/11/2026), solo en clubes con rodeo cargado.
  const memorias = new Map<string, { memoria: number; ultimaSemana: string | null }>();
  for (const clubId of new Set<string>(r.rows.map((x: any) => x.club_id))) {
    const m = await memoriaRodeoProveedorActual(clubId);
    if (m.ultimaSemana) memorias.set(clubId, m);
  }
  return r.rows.map((x: any) => {
    const m = memorias.get(x.club_id);
    return { ...x, memoria_rodeo: m ? m.memoria : null, memoria_rodeo_semana: m ? m.ultimaSemana : null };
  });
}

// Historial de movimientos que arman el saldo de un proveedor+club (22/09/2026, pedido de
// Leo: "en algun lado tendria que tener el saldo que van sumando y restando, porque asi queda
// muy mezclado") -- junta las líneas de cierre (club o agente) y los pagos/cobros de ESE club
// puntual, ordenados por fecha, cada uno con el saldo antes/después ya guardado (nunca se
// recalcula acá, son los mismos saldo_anterior/saldo_nuevo que se persistieron al aplicar cada
// movimiento). Sirve para ver de dónde salió el número final sin tener que sumar a mano.
export interface MovimientoSaldoProveedor {
  id: string;
  tipo: "CIERRE_CLUB" | "CIERRE_AGENTE" | "PAGO" | "COBRO";
  fecha: string;
  label: string;
  delta: number;
  saldoAnterior: number;
  saldoNuevo: number;
  status: string;
}

export async function listMovimientosSaldoProveedor(proveedorId: string, clubId: string): Promise<MovimientoSaldoProveedor[]> {
  await asegurarTipoAjuste();
  const cierresR = await pool.query(
    `SELECT pcl.id, pcl.tipo, pcl.notes, pcl.monto_aplicado, pcl.saldo_anterior, pcl.saldo_nuevo, pcl.created_at,
            pc.week_start, pc.status, a.name as agent_name, sa.name as super_agencia_name
     FROM proveedor_cierre_lineas pcl
     JOIN proveedor_cierres pc ON pc.id = pcl.cierre_id
     LEFT JOIN agents a ON a.id = pcl.agent_id
     LEFT JOIN super_agencias sa ON sa.id = pcl.super_agencia_id
     WHERE pc.proveedor_id = $1 AND pcl.club_id = $2
     ORDER BY pcl.created_at`,
    [proveedorId, clubId]
  );
  const pagosR = await pool.query(
    `SELECT * -- incluye comision_monto/comision_quien si existen (el saldo se mueve importe ± comisión)
     FROM proveedor_pagos
     WHERE proveedor_id = $1 AND club_id = $2
     ORDER BY occurred_at`,
    [proveedorId, clubId]
  );

  const movimientos: MovimientoSaldoProveedor[] = [];
  for (const row of cierresR.rows) {
    movimientos.push({
      id: row.id,
      tipo: row.tipo === "AGENTE" ? "CIERRE_AGENTE" : "CIERRE_CLUB",
      fecha: row.created_at,
      label:
        row.tipo === "AGENTE"
          ? `Cierre de agente (${row.agent_name ?? "?"}) -- semana ${row.week_start}`
          : row.tipo === "AJUSTE"
            ? `Ajuste manual del cierre${row.notes ? ` (${row.notes})` : ""} -- semana ${row.week_start}`
            : row.tipo === "SUPER_AGENCIA"
              ? `Cierre de super agencia (${row.super_agencia_name ?? "?"}) -- semana ${row.week_start}`
              : `Cierre de club -- semana ${row.week_start}`,
      delta: Number(row.monto_aplicado),
      saldoAnterior: Number(row.saldo_anterior),
      saldoNuevo: Number(row.saldo_nuevo),
      status: row.status,
    });
  }
  for (const row of pagosR.rows) {
    const delta = deltaSaldoPago(row.direction, Number(row.amount), row.comision_monto, row.comision_quien);
    movimientos.push({
      id: row.id,
      tipo: row.direction === "PAGO" ? "PAGO" : "COBRO",
      fecha: row.occurred_at,
      label: `${row.direction === "PAGO" ? "Pago" : "Cobro"} (${row.medio})${Number(row.comision_monto) > 0 ? ` · incluye comisión ${String(Number(row.comision_pct)).replace(".", ",")}%` : ""}`,
      delta,
      saldoAnterior: Number(row.saldo_anterior),
      saldoNuevo: Number(row.saldo_nuevo),
      status: row.status,
    });
  }

  movimientos.sort((a, b) => new Date(a.fecha).getTime() - new Date(b.fecha).getTime());
  return movimientos;
}

async function getSaldoParaUpdate(client: PoolClient, proveedorId: string, clubId: string) {
  const existing = await client.query(
    `SELECT * FROM proveedor_saldos WHERE proveedor_id = $1 AND club_id = $2 FOR UPDATE`,
    [proveedorId, clubId]
  );
  if (existing.rows[0]) return existing.rows[0];
  const r = await client.query(
    `INSERT INTO proveedor_saldos (id, proveedor_id, club_id, amount) VALUES ($1,$2,$3,0) RETURNING *`,
    [newId("psal"), proveedorId, clubId]
  );
  return r.rows[0];
}

export type TipoLineaCierreProveedor = "CLUB" | "AGENTE" | "AJUSTE" | "SUPER_AGENCIA";

export interface LineaCierreProveedorInput {
  tipo: TipoLineaCierreProveedor;
  clubId: string;
  /** Requerido para tipo CLUB (ej. 0.75 = 75%). */
  rakebackPct?: number;
  /** Requerido para tipo AGENTE: el agente cuyo weekly_closing (Cierres semanales) ya
   * aplicado para este club+semana se va a tomar tal cual (ver repo/closings.ts). */
  agentId?: string;
  /** Requerido para tipo SUPER_AGENCIA (con rakebackPct). clubId no se usa: sale una sub-línea por cada club con cierres. */
  superAgenciaId?: string;
  /** Solo tipo AJUSTE: monto con signo que se suma tal cual al cierre (positivo = le debemos, negativo = nos debe). */
  monto?: number;
  notes?: string;
}

export interface CierreProveedorInput {
  proveedorId: string;
  weekStart: string; // YYYY-MM-DD
  lineas: LineaCierreProveedorInput[];
  notes?: string;
  createdBy?: string;
  /** Si el proveedor ya tiene un cierre esa semana (ej. el automático de Fénix GG), sumarle estas líneas en vez de fallar. */
  sumarAlExistente?: boolean;
}

/**
 * Aplica el cierre semanal de un proveedor, compuesto por una o más líneas (22/09/2026,
 * pedido de Leo -- caso Manzur: una línea CLUB para Fénix GG donde es "la unión" + una
 * línea AGENTE para M CHOCO en Fénix Suprema, que ya tiene su cierre normal en Cierres
 * semanales.
 *
 * Línea CLUB: cierre = resultado_total del club + (rake_total del club × rakeback_pct),
 * sacado de getResumenClubSemanal (mismos totales que "Resumen por club", nunca se re-tipean).
 * Se guarda INVERTIDO (× -1) -- ESTA inversión es exclusiva del cierre de Proveedores, a
 * pedido explícito de Leo (22/09/2026): "tenemos que hacerlo solo para la sección de
 * proveedores... al momento de hacer el cierre dentro de los proveedores que se vaya x -1
 * ahí, no en todo el sistema" -- no toca clubResumen, closings, ledger ni ninguna otra
 * parte del sistema.
 *
 * Línea AGENTE: se busca el weekly_closing YA APLICADO de ese agente+club+semana (Cierres
 * semanales) y se usa su final_closing TAL CUAL, sin invertir. Ver explicación de Leo sobre
 * M CHOCO/Manzur: al pasar de "cierre del agente" a "impacto en Manzur" el signo se invierte
 * una vez; al persistir el impacto de Manzur en el saldo de Proveedores (convención estándar
 * del sistema) se invierte una segunda vez -- las dos inversiones se cancelan, así que la
 * línea de agente entra sin tocar su signo original.
 *
 * Cada línea actualiza el saldo de proveedor_saldos correspondiente a su propio club (un
 * mismo cierre puede tocar varios clubes a la vez, ej. Fénix Suprema y Fénix GG). Todo en
 * una sola transacción: o se aplican todas las líneas, o ninguna.
 */
// Ajustes manuales del cierre (27/10/2026): si la base todavía no corrió "npm run migrate", acepta el tipo AJUSTE igual.
// Línea SUPER_AGENCIA (02/12/2026): mismo mecanismo, suma el tipo y la columna super_agencia_id.
let tipoAjusteListo = false;
// agent_ids (22/12/2026): qué agentes entraron en cada línea SUPER_AGENCIA al cerrarla. "Resumen por club" lo usa para calcular la
// ganancia con el % real (ver getResumenClubSemanal) sin depender de la super agencia que el agente tenga hoy: si después lo cambian de
// super agencia, las semanas ya cerradas no se mueven. Las líneas anteriores se completan una sola vez con los nombres de su nota.
export async function asegurarTipoAjuste() {
  if (tipoAjusteListo) return;
  await asegurarSchemaSuperAgencias();
  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'proveedor_cierre_lineas_tipo_check'
                 AND pg_get_constraintdef(oid) NOT LIKE '%SUPER_AGENCIA%') THEN
        ALTER TABLE proveedor_cierre_lineas DROP CONSTRAINT proveedor_cierre_lineas_tipo_check;
        ALTER TABLE proveedor_cierre_lineas ADD CONSTRAINT proveedor_cierre_lineas_tipo_check CHECK (tipo IN ('CLUB','AGENTE','AJUSTE','SUPER_AGENCIA'));
      END IF;
    END $$;
    ALTER TABLE proveedor_cierre_lineas ADD COLUMN IF NOT EXISTS super_agencia_id TEXT REFERENCES super_agencias(id) ON DELETE SET NULL;
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = current_schema() AND table_name = 'proveedor_cierre_lineas' AND column_name = 'agent_ids') THEN
        ALTER TABLE proveedor_cierre_lineas ADD COLUMN IF NOT EXISTS agent_ids TEXT[];
        UPDATE proveedor_cierre_lineas l SET agent_ids = (
          SELECT array_agg(DISTINCT wc.agent_id) FROM proveedor_cierres pc
          JOIN weekly_closings wc ON wc.week_start = pc.week_start AND wc.club_id = l.club_id AND wc.status <> 'REVERTIDO'
          JOIN agents a ON a.id = wc.agent_id
          WHERE pc.id = l.cierre_id AND a.name = ANY(string_to_array(substring(l.notes from position(': ' in l.notes) + 2), ', ')))
        WHERE l.tipo = 'SUPER_AGENCIA' AND l.agent_ids IS NULL;
      END IF;
    END $$;`);
  tipoAjusteListo = true;
}

let agentesLineaSaListo: Promise<void> | null = null;
/** Para las pantallas de solo lectura: mira si la columna agent_ids ya existe y solo si falta corre la migración (que bloquea la tabla). */
export function asegurarAgentesEnLineaSa(): Promise<void> {
  agentesLineaSaListo ??= pool
    .query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'proveedor_cierre_lineas' AND column_name = 'agent_ids'`
    )
    .then((r) => (r.rows[0] ? undefined : asegurarTipoAjuste()))
    .catch((e) => {
      agentesLineaSaListo = null;
      throw e;
    });
  return agentesLineaSaListo;
}

export async function aplicarCierreProveedor(input: CierreProveedorInput): Promise<any> {
  if (!input.lineas || input.lineas.length === 0) {
    throw new Error("El cierre necesita al menos una línea (club o agente).");
  }
  for (const linea of input.lineas) {
    if (linea.tipo === "CLUB") {
      if (linea.rakebackPct === undefined || linea.rakebackPct < 0 || linea.rakebackPct > 1) {
        throw new Error("El % de rakeback tiene que estar entre 0 y 1 (ej. 0.75 = 75%) en cada línea de club.");
      }
    } else if (linea.tipo === "AGENTE") {
      if (!linea.agentId) throw new Error("Cada línea de tipo agente necesita un agente.");
    } else if (linea.tipo === "SUPER_AGENCIA") {
      if (!linea.superAgenciaId) throw new Error("Cada línea de super agencia necesita una super agencia.");
      if (linea.rakebackPct === undefined || linea.rakebackPct < 0 || linea.rakebackPct > 1) {
        throw new Error("El % de cada super agencia tiene que estar entre 0 y 1 (ej. 0.75 = 75%).");
      }
    } else if (linea.tipo === "AJUSTE") {
      if (!Number.isFinite(linea.monto) || Math.abs(linea.monto as number) < 0.005) {
        throw new Error("Cada ajuste manual necesita un monto distinto de cero.");
      }
      if (!linea.notes?.trim()) throw new Error("Cada ajuste manual necesita un motivo.");
    } else {
      throw new Error("Tipo de línea inválido.");
    }
  }

  if (input.lineas.every((l) => l.tipo === "AJUSTE")) throw new Error("El cierre necesita al menos una línea de club, agente o super agencia además de los ajustes.");
  const lineasSa = input.lineas.filter((l) => l.tipo === "SUPER_AGENCIA");
  const saIds = [...new Set(lineasSa.map((l) => l.superAgenciaId as string))];
  if (saIds.length !== lineasSa.length) throw new Error("Elegiste la misma super agencia dos veces.");
  await asegurarTipoAjuste();

  if (input.sumarAlExistente) {
    const ex = await pool.query(
      `SELECT id FROM proveedor_cierres WHERE proveedor_id = $1 AND week_start = $2 AND status <> 'REVERTIDO'`,
      [input.proveedorId, input.weekStart]
    );
    if (ex.rows[0]) return sumarAlCierreExistente(ex.rows[0].id, input);
  }

  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");

    let weekEnd: string | null = null;
    // Acumula, por club, el saldo corriente DENTRO de este mismo cierre (para que dos líneas
    // del mismo club en un mismo cierre se encadenen bien, en vez de pisarse).
    const saldoPorClub = new Map<string, { id: string; anterior: number; actual: number }>();

    async function getOrInitSaldo(clubId: string) {
      let entry = saldoPorClub.get(clubId);
      if (!entry) {
        const saldo = await getSaldoParaUpdate(client, input.proveedorId, clubId);
        entry = { id: saldo.id, anterior: Number(saldo.amount), actual: Number(saldo.amount) };
        saldoPorClub.set(clubId, entry);
      }
      return entry;
    }

    const rodeoAFavor = await proveedorRodeoAFavorNuestro(input.proveedorId);
    const lineasPreparadas: Array<{
      tipo: TipoLineaCierreProveedor;
      clubId: string;
      agentId: string | null;
      weeklyClosingId: string | null;
      resultadoTotal: number | null;
      rakeTotal: number | null;
      rakebackPct: number | null;
      clubRebate: number | null;
      impactoRodeo: number | null;
      rodeoDetalle: RodeoProveedorSemana | null;
      montoCrudo: number;
      montoAplicado: number;
      saldoAnterior: number;
      saldoNuevo: number;
      notes: string | null;
      superAgenciaId: string | null;
      /** Solo SUPER_AGENCIA: los agentes que entraron en la línea. */
      agentIds?: string[];
    }> = [];

    for (const linea of input.lineas) {
      if (linea.tipo === "CLUB") {
        // Agentes que en este club se liquidan por su super agencia: salen de la línea "Club total" de este mismo cierre.
        const agentesExcluidos = await agentesDeSuperAgenciasEnClub(saIds, linea.clubId);
        const preview = await calcularLineaClubPreview(linea.clubId, input.weekStart, linea.rakebackPct as number, rodeoAFavor, agentesExcluidos);
        weekEnd = weekEnd ?? preview.resumen.weekEnd;

        const entry = await getOrInitSaldo(linea.clubId);
        const saldoAnterior = entry.actual;
        entry.actual += preview.montoAplicado;

        lineasPreparadas.push({
          tipo: "CLUB",
          clubId: linea.clubId,
          agentId: null,
          weeklyClosingId: null,
          resultadoTotal: preview.resumen.resultadoTotal,
          rakeTotal: preview.resumen.rakeTotal,
          rakebackPct: linea.rakebackPct as number,
          clubRebate: preview.clubRebate,
          impactoRodeo: preview.impactoRodeo,
          rodeoDetalle: preview.rodeo,
          montoCrudo: preview.montoCrudo,
          montoAplicado: preview.montoAplicado,
          saldoAnterior,
          saldoNuevo: entry.actual,
          notes: linea.notes ?? (preview.excluido ? `Sin ${preview.excluido.agentes.join(", ")} (se liquidan por su super agencia).` : null),
          superAgenciaId: null,
        });
      } else if (linea.tipo === "SUPER_AGENCIA") {
        const pv = await calcularLineaSuperAgenciaPreview(linea.superAgenciaId as string, input.weekStart, linea.rakebackPct as number);
        for (const c of pv.clubes) {
          weekEnd = weekEnd ?? c.weekEnd;
          const entry = await getOrInitSaldo(c.clubId);
          const saldoAnterior = entry.actual;
          entry.actual += c.montoAplicado;
          lineasPreparadas.push({
            tipo: "SUPER_AGENCIA",
            clubId: c.clubId,
            agentId: null,
            weeklyClosingId: null,
            resultadoTotal: c.resultado,
            rakeTotal: c.rake,
            rakebackPct: linea.rakebackPct as number,
            clubRebate: null,
            impactoRodeo: null,
            rodeoDetalle: null,
            montoCrudo: c.montoCrudo,
            montoAplicado: c.montoAplicado,
            saldoAnterior,
            saldoNuevo: entry.actual,
            notes: `${pv.superAgenciaName}: ${c.agentes.map((a) => a.agentName).join(", ")}`,
            superAgenciaId: pv.superAgenciaId,
            agentIds: c.agentes.map((a) => a.agentId),
          });
        }
      } else if (linea.tipo === "AJUSTE") {
        // Los ajustes se aplican al final (después de las líneas de club/agente), así quedan encadenados al saldo de su club.
        continue;
      } else {
        const wc = await client.query(
          `SELECT wc.*, a.name as agent_name, a.solo_referencia FROM weekly_closings wc
           JOIN agents a ON a.id = wc.agent_id
           WHERE wc.agent_id = $1 AND wc.club_id = $2 AND wc.week_start = $3 AND wc.status <> 'REVERTIDO'
           ORDER BY wc.created_at DESC LIMIT 1`,
          [linea.agentId, linea.clubId, input.weekStart]
        );
        const closing = wc.rows[0];
        if (!closing) {
          throw new Error(
            `El agente no tiene un cierre aplicado en ese club para esa semana -- cargalo primero en "Cierres semanales".`
          );
        }
        weekEnd = weekEnd ?? closing.week_end;

        const calcAgente = montoAgenteDeCierre(closing);
        if (calcAgente.referencia && Math.abs(calcAgente.resultado) < 0.005 && Math.abs(calcAgente.rake) < 0.005) {
          throw new Error(`${closing.agent_name} no tiene los datos reales de esa semana -- volvé a importar el reporte de ese club en "Cierres semanales".`);
        }
        const montoCrudo = calcAgente.monto;
        const montoAplicado = montoCrudo; // sin invertir (las dos inversiones se cancelan)

        const entry = await getOrInitSaldo(linea.clubId);
        const saldoAnterior = entry.actual;
        entry.actual += montoAplicado;

        lineasPreparadas.push({
          tipo: "AGENTE",
          clubId: linea.clubId,
          agentId: linea.agentId as string,
          weeklyClosingId: closing.id,
          resultadoTotal: calcAgente.referencia ? calcAgente.resultado : null,
          rakeTotal: calcAgente.referencia ? calcAgente.rake : null,
          rakebackPct: calcAgente.referencia ? PCT_REFERENCIA : null,
          clubRebate: null,
          impactoRodeo: null,
          rodeoDetalle: null,
          montoCrudo,
          montoAplicado,
          saldoAnterior,
          saldoNuevo: entry.actual,
          notes: linea.notes ?? null,
          superAgenciaId: null,
        });
      }
    }

    for (const linea of input.lineas) {
      if (linea.tipo !== "AJUSTE") continue;
      const monto = Math.round((linea.monto as number) * 100) / 100;
      const entry = await getOrInitSaldo(linea.clubId);
      const saldoAnterior = entry.actual;
      entry.actual += monto;
      lineasPreparadas.push({
        tipo: "AJUSTE",
        clubId: linea.clubId,
        agentId: null,
        weeklyClosingId: null,
        resultadoTotal: null,
        rakeTotal: null,
        rakebackPct: null,
        clubRebate: null,
        impactoRodeo: null,
        rodeoDetalle: null,
        montoCrudo: monto,
        montoAplicado: monto,
        saldoAnterior,
        saldoNuevo: entry.actual,
        notes: (linea.notes as string).trim(),
        superAgenciaId: null,
      });
    }

    if (!weekEnd) throw new Error("No se pudo determinar la fecha de fin de semana.");

    const cierreTotal = lineasPreparadas.reduce((acc, l) => acc + l.montoAplicado, 0);
    const saldoAnteriorTotal = Array.from(saldoPorClub.values()).reduce((acc, s) => acc + s.anterior, 0);
    const saldoNuevoTotal = Array.from(saldoPorClub.values()).reduce((acc, s) => acc + s.actual, 0);

    const id = newId("pcie");
    let row;
    try {
      const r = await client.query(
        `INSERT INTO proveedor_cierres
          (id, proveedor_id, club_id, week_start, week_end, cierre, saldo_anterior, saldo_nuevo, notes, created_by)
         VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [
          id,
          input.proveedorId,
          input.weekStart,
          weekEnd,
          cierreTotal,
          saldoAnteriorTotal,
          saldoNuevoTotal,
          input.notes ?? null,
          input.createdBy ?? null,
        ]
      );
      row = r.rows[0];
    } catch (err: any) {
      if (err.code === "23505") {
        throw new Error("Ya existe un cierre para este proveedor en esa semana. Revertí el anterior si necesitás cargarlo de nuevo.");
      }
      throw err;
    }

    for (const linea of lineasPreparadas) {
      await client.query(
        `INSERT INTO proveedor_cierre_lineas
          (id, cierre_id, tipo, club_id, agent_id, weekly_closing_id, resultado_total, rake_total,
           rakeback_pct, club_rebate, impacto_rodeo, monto_crudo, monto_aplicado, saldo_anterior, saldo_nuevo, notes, rodeo_detalle, super_agencia_id, agent_ids)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
        [
          newId("pclin"),
          id,
          linea.tipo,
          linea.clubId,
          linea.agentId,
          linea.weeklyClosingId,
          linea.resultadoTotal,
          linea.rakeTotal,
          linea.rakebackPct,
          linea.clubRebate,
          linea.impactoRodeo,
          linea.montoCrudo,
          linea.montoAplicado,
          linea.saldoAnterior,
          linea.saldoNuevo,
          linea.notes,
          linea.rodeoDetalle ? JSON.stringify(linea.rodeoDetalle) : null,
          linea.superAgenciaId,
          linea.agentIds ?? null,
        ]
      );
    }

    for (const [clubId, entry] of saldoPorClub) {
      await client.query(`UPDATE proveedor_saldos SET amount = $1, updated_at = now() WHERE id = $2`, [
        entry.actual,
        entry.id,
      ]);
    }

    await client.query("COMMIT");
    return { ...row, lineas: lineasPreparadas };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Preview para el formulario de "Cierres semanales" en Proveedores: busca el weekly_closing
// ya aplicado de un agente+club+semana (sin aplicar nada) -- para mostrar el monto ANTES de
// que Leo confirme agregar esa línea al cierre del proveedor.
export async function obtenerCierreAgentePreview(agentId: string, clubId: string, weekStart: string) {
  const r = await pool.query(
    `SELECT wc.*, a.name as agent_name, a.solo_referencia, c.name as club_name FROM weekly_closings wc
     JOIN agents a ON a.id = wc.agent_id
     JOIN clubs c ON c.id = wc.club_id
     WHERE wc.agent_id = $1 AND wc.club_id = $2 AND wc.week_start = $3 AND wc.status <> 'REVERTIDO'
     ORDER BY wc.created_at DESC LIMIT 1`,
    [agentId, clubId, weekStart]
  );
  const row = r.rows[0];
  if (!row) return null;
  const m = montoAgenteDeCierre(row);
  return m.referencia ? { ...row, final_closing: m.monto, referencia: true, ref_resultado: m.resultado, ref_rake: m.rake, ref_pct: PCT_REFERENCIA } : row;
}

// Recalcula un cierre ya aplicado, tomando los datos actuales en vez de tener que revertir a
// mano y volver a cargarlo todo de nuevo (22/09/2026, pedido de Leo: "si un cierre ya esta
// realizado que se pueda recalcular... si no tengo que borrar todo y volver a hacerlo"). Es
// exactamente lo mismo que Leo haría a mano -- revertir (con las mismas validaciones y
// restricciones que ya tiene revertirCierreProveedor: falla si hay pagos/cierres más nuevos
// encima) y volver a aplicar las mismas líneas (mismos clubes/agentes/% de rakeback), pero
// automático y en un solo paso. Como aplicarCierreProveedor siempre recalcula desde
// getResumenClubSemanal / weekly_closings.final_closing (nunca desde lo guardado), el
// resultado sale con los datos de hoy -- si algo cambió upstream (una corrección en un cierre
// de agente, un ajuste en el resumen del club), el recálculo lo refleja.
export async function recalcularCierreProveedor(id: string, createdBy?: string) {
  const cierreR = await pool.query(`SELECT * FROM proveedor_cierres WHERE id = $1`, [id]);
  const cierre = cierreR.rows[0];
  if (!cierre) throw new Error("Cierre no encontrado.");
  if (cierre.status === "REVERTIDO") throw new Error("Este cierre ya fue revertido -- no hay nada para recalcular.");

  const lineasR = await pool.query(
    `SELECT * FROM proveedor_cierre_lineas WHERE cierre_id = $1 ORDER BY created_at`,
    [id]
  );
  if (lineasR.rows.length === 0) {
    throw new Error("Este cierre no tiene líneas registradas -- no se puede recalcular (¿es un cierre viejo del formato anterior?).");
  }

  const lineasInput = lineasInputDeCierre(lineasR.rows);

  await revertirCierreProveedor(id);

  return aplicarCierreProveedor({
    proveedorId: cierre.proveedor_id,
    weekStart: cierre.week_start,
    lineas: lineasInput,
    notes: (cierre.notes ? `${cierre.notes} -- ` : "") + "Recalculado con los datos actuales.",
    createdBy,
  });
}

// Pasa las líneas guardadas de un cierre a líneas de entrada para volver a aplicarlo. Las sub-líneas de una super agencia (una por club)
// vuelven a ser UNA línea; las notas automáticas (no escritas por Leo) no se copian, se regeneran.
function lineasInputDeCierre(rows: any[]): LineaCierreProveedorInput[] {
  const out: LineaCierreProveedorInput[] = [];
  const saVistas = new Set<string>();
  for (const l of rows) {
    if (l.tipo === "SUPER_AGENCIA") {
      if (!l.super_agencia_id || saVistas.has(l.super_agencia_id)) continue;
      saVistas.add(l.super_agencia_id);
      out.push({ tipo: "SUPER_AGENCIA", clubId: l.club_id, superAgenciaId: l.super_agencia_id, rakebackPct: Number(l.rakeback_pct) });
      continue;
    }
    const notaAuto = l.tipo === "CLUB" && typeof l.notes === "string" && l.notes.endsWith("(se liquidan por su super agencia).");
    out.push({
      tipo: l.tipo as TipoLineaCierreProveedor,
      clubId: l.club_id,
      rakebackPct: l.rakeback_pct != null ? Number(l.rakeback_pct) : undefined,
      agentId: l.agent_id ?? undefined,
      monto: l.tipo === "AJUSTE" ? Number(l.monto_aplicado) : undefined,
      notes: notaAuto ? undefined : l.notes ?? undefined,
    });
  }
  return out;
}

// Sumar líneas a un cierre que ya existe esa semana (02/12/2026): el cierre de Fénix GG de Manzur se aplica solo al guardar el resumen
// del club, así que cuando Leo va a liquidar una super agencia el cierre ya está. Se hace lo mismo que "Recalcular": revertir y volver a
// aplicar, con las líneas de antes más las nuevas (una línea nueva del mismo club/agente/super agencia reemplaza a la vieja). Si el
// nuevo cierre falla, se vuelve a aplicar el de antes tal cual, así la semana nunca queda sin cierre.
async function sumarAlCierreExistente(cierreId: string, input: CierreProveedorInput): Promise<any> {
  const cierreR = await pool.query(`SELECT * FROM proveedor_cierres WHERE id = $1`, [cierreId]);
  const cierre = cierreR.rows[0];
  const lineasR = await pool.query(`SELECT * FROM proveedor_cierre_lineas WHERE cierre_id = $1 ORDER BY created_at`, [cierreId]);
  const anteriores = lineasInputDeCierre(lineasR.rows);
  const clave = (l: LineaCierreProveedorInput) =>
    l.tipo === "CLUB" ? `C:${l.clubId}` : l.tipo === "AGENTE" ? `A:${l.agentId}:${l.clubId}` : l.tipo === "SUPER_AGENCIA" ? `S:${l.superAgenciaId}` : null;
  const nuevas = new Set(input.lineas.map(clave).filter(Boolean));
  const combinadas = [...anteriores.filter((l) => !nuevas.has(clave(l))), ...input.lineas];
  const notes = [cierre.notes, input.notes].filter(Boolean).join(" -- ") || undefined;

  await revertirCierreProveedor(cierreId);
  try {
    return await aplicarCierreProveedor({ proveedorId: input.proveedorId, weekStart: input.weekStart, lineas: combinadas, notes, createdBy: input.createdBy });
  } catch (err) {
    await aplicarCierreProveedor({
      proveedorId: cierre.proveedor_id,
      weekStart: input.weekStart,
      lineas: anteriores,
      notes: cierre.notes ?? undefined,
      createdBy: cierre.created_by ?? undefined,
    }).catch(() => {});
    throw err;
  }
}

export async function listLineasCierreProveedor(cierreId: string) {
  await asegurarTipoAjuste();
  // LEFT JOIN weekly_closings (22/09/2026, para el PDF de liquidación) -- las líneas tipo
  // AGENTE no guardan su propio resultado_total/rake_total/rakeback/rodeo (solo el
  // weekly_closing_id de referencia), así que para poder mostrar ese desglose en el reporte se
  // trae tal cual del cierre de agente ya aplicado -- nunca se recalcula acá.
  const r = await pool.query(
    `SELECT pcl.*, c.name as club_name, a.name as agent_name, sa.name as super_agencia_name,
            wc.result as wc_result, wc.rake_total as wc_rake_total,
            wc.rakeback as wc_rakeback, wc.rakeback_pct as wc_rakeback_pct, wc.rodeo as wc_rodeo
     FROM proveedor_cierre_lineas pcl
     JOIN clubs c ON c.id = pcl.club_id
     LEFT JOIN agents a ON a.id = pcl.agent_id
     LEFT JOIN weekly_closings wc ON wc.id = pcl.weekly_closing_id
     LEFT JOIN super_agencias sa ON sa.id = pcl.super_agencia_id
     WHERE pcl.cierre_id = $1
     ORDER BY pcl.created_at`,
    [cierreId]
  );
  return r.rows;
}

export async function revertirCierreProveedor(id: string) {
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query(`SELECT * FROM proveedor_cierres WHERE id = $1 FOR UPDATE`, [id]);
    const cierre = r.rows[0];
    if (!cierre) throw new Error("Cierre no encontrado.");
    if (cierre.status === "REVERTIDO") throw new Error("Este cierre ya fue revertido.");

    const lineasR = await client.query(
      `SELECT * FROM proveedor_cierre_lineas WHERE cierre_id = $1 ORDER BY created_at`,
      [id]
    );
    const lineas = lineasR.rows;
    if (lineas.length === 0) {
      throw new Error("Este cierre no tiene líneas registradas -- no se puede revertir de forma segura (¿es un cierre viejo del formato anterior?).");
    }

    // Agrupa por club: la primera línea de cada club marca el saldo "antes" de este cierre,
    // la última marca el saldo "después" -- así dos líneas del mismo club dentro de un mismo
    // cierre (poco común, pero posible) se revierten juntas de forma consistente.
    const porClub = new Map<string, { primeraAnterior: number; ultimaNueva: number }>();
    for (const l of lineas) {
      const clubId = l.club_id as string;
      const existente = porClub.get(clubId);
      if (!existente) {
        porClub.set(clubId, { primeraAnterior: Number(l.saldo_anterior), ultimaNueva: Number(l.saldo_nuevo) });
      } else {
        existente.ultimaNueva = Number(l.saldo_nuevo);
      }
    }

    for (const [clubId, { primeraAnterior, ultimaNueva }] of porClub) {
      const saldo = await getSaldoParaUpdate(client, cierre.proveedor_id, clubId);
      if (Number(saldo.amount) !== ultimaNueva) {
        throw new Error(
          "El saldo del proveedor cambió desde este cierre (hay pagos o cierres más nuevos encima) -- no se puede revertir sin desarmar antes lo que se aplicó después."
        );
      }
      await client.query(`UPDATE proveedor_saldos SET amount = $1, updated_at = now() WHERE id = $2`, [
        primeraAnterior,
        saldo.id,
      ]);
    }

    await client.query(`UPDATE proveedor_cierres SET status = 'REVERTIDO' WHERE id = $1`, [id]);

    await client.query("COMMIT");
    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// ============ Config de auto-cierre multi-club (22/09/2026, pedido de Leo) ============
// Un proveedor puede tener cualquier cantidad de clubes configurados para auto-cierre (ej.
// Manzur: M CHOCO/Suprema Y Fénix GG a la vez -- antes solo soportaba uno, por eso Fénix GG
// no le llegaba solo). Reemplaza a auto_cierre_club_id/auto_cierre_rakeback_pct en proveedores
// (esas columnas quedan en la tabla para no romper filas viejas, pero ya no se usan).

export interface AutoCierreClubConfig {
  id: string;
  proveedorId: string;
  clubId: string;
  clubName?: string;
  rakebackPct: number;
  active: boolean;
}

export async function listAutoCierreClubesProveedor(proveedorId: string): Promise<AutoCierreClubConfig[]> {
  const r = await pool.query(
    `SELECT pac.*, c.name as club_name FROM proveedor_auto_cierre_clubes pac
     JOIN clubs c ON c.id = pac.club_id
     WHERE pac.proveedor_id = $1 ORDER BY c.name`,
    [proveedorId]
  );
  return r.rows.map((row) => ({
    id: row.id,
    proveedorId: row.proveedor_id,
    clubId: row.club_id,
    clubName: row.club_name,
    rakebackPct: Number(row.rakeback_pct),
    active: row.active,
  }));
}

// Todas las configs de todos los proveedores juntas (para pintar la columna "Auto-cierre" en
// la tabla de Proveedores sin hacer un fetch por fila).
export async function listAutoCierreClubesTodos(): Promise<AutoCierreClubConfig[]> {
  const r = await pool.query(
    `SELECT pac.*, c.name as club_name FROM proveedor_auto_cierre_clubes pac
     JOIN clubs c ON c.id = pac.club_id
     WHERE pac.active = true
     ORDER BY c.name`
  );
  return r.rows.map((row) => ({
    id: row.id,
    proveedorId: row.proveedor_id,
    clubId: row.club_id,
    clubName: row.club_name,
    rakebackPct: Number(row.rakeback_pct),
    active: row.active,
  }));
}

export async function agregarAutoCierreClub(proveedorId: string, clubId: string, rakebackPct: number) {
  if (rakebackPct < 0 || rakebackPct > 1) {
    throw new Error("El % de rakeback tiene que estar entre 0 y 1 (ej. 0.75 = 75%).");
  }
  const r = await pool.query(
    `INSERT INTO proveedor_auto_cierre_clubes (id, proveedor_id, club_id, rakeback_pct, active)
     VALUES ($1,$2,$3,$4,true)
     ON CONFLICT (proveedor_id, club_id) DO UPDATE SET rakeback_pct = $4, active = true
     RETURNING *`,
    [newId("pacc"), proveedorId, clubId, rakebackPct]
  );
  return r.rows[0];
}

export async function eliminarAutoCierreClub(id: string) {
  await pool.query(`DELETE FROM proveedor_auto_cierre_clubes WHERE id = $1`, [id]);
  return { ok: true };
}

// Auto-cierre (22/09/2026, pedido de Leo): se llama desde el guardado de "Resumen por club"
// (routes/dashboard.ts, POST /resumen-club/extras) -- busca todos los proveedores que tengan
// este club configurado en proveedor_auto_cierre_clubes y les aplica (o agrega, si ya tienen
// un cierre activo esa semana por otro club) la línea CLUB correspondiente, sin que Leo tenga
// que ir a la pestaña Proveedores y tocar nada. Líneas de agente se siguen cargando a mano
// desde "Cierres semanales" en Proveedores. Si un proveedor ya tiene ESE club aplicado en esa
// semana (por ejemplo porque el resumen se guardó dos veces), se lo salta sin error -- nunca
// duplica ni revienta el guardado del resumen del club por esto.
export interface ResultadoAutoCierreProveedor {
  proveedorId: string;
  proveedorName: string;
  applied: boolean;
  cierre?: number;
  reason?: string;
}

export async function aplicarCierresAutomaticosParaClub(
  clubId: string,
  weekStart: string,
  createdBy?: string
): Promise<ResultadoAutoCierreProveedor[]> {
  const r = await pool.query(
    `SELECT pac.proveedor_id, pac.rakeback_pct, p.name as proveedor_name
     FROM proveedor_auto_cierre_clubes pac
     JOIN proveedores p ON p.id = pac.proveedor_id
     WHERE pac.active = true AND p.active = true AND pac.club_id = $1`,
    [clubId]
  );
  const resultados: ResultadoAutoCierreProveedor[] = [];
  for (const row of r.rows) {
    try {
      const monto = await aplicarOAgregarLineaClubAutomatica(
        row.proveedor_id,
        clubId,
        weekStart,
        Number(row.rakeback_pct),
        createdBy
      );
      resultados.push({ proveedorId: row.proveedor_id, proveedorName: row.proveedor_name, applied: true, cierre: monto });
    } catch (err: any) {
      // "Ya existe una línea de este club..." es el caso normal de re-guardar el resumen --
      // no es un error real, solo significa que este club ya estaba cerrado para esta semana.
      resultados.push({ proveedorId: row.proveedor_id, proveedorName: row.proveedor_name, applied: false, reason: err.message });
    }
  }
  return resultados;
}

// Si el proveedor todavía no tiene un cierre activo para esa semana, crea uno nuevo con una
// sola línea CLUB (caso simple, como antes). Si YA tiene un cierre activo esa semana (por
// ejemplo porque otro club de este mismo proveedor -- M CHOCO -- ya disparó el auto-cierre),
// le AGREGA esta línea de club al cierre existente en vez de fallar por "ya existe un cierre"
// -- así Manzur puede recibir Fénix GG y M CHOCO en el mismo cierre semanal sin pisarse.
async function aplicarOAgregarLineaClubAutomatica(
  proveedorId: string,
  clubId: string,
  weekStart: string,
  rakebackPct: number,
  createdBy?: string
): Promise<number> {
  const existing = await pool.query(
    `SELECT id FROM proveedor_cierres WHERE proveedor_id = $1 AND week_start = $2 AND status <> 'REVERTIDO'`,
    [proveedorId, weekStart]
  );

  if (!existing.rows[0]) {
    const cierre = await aplicarCierreProveedor({
      proveedorId,
      weekStart,
      lineas: [{ tipo: "CLUB", clubId, rakebackPct }],
      notes: "Cierre automático al guardar el resumen semanal del club.",
      createdBy,
    });
    const linea = cierre.lineas.find((l: any) => l.clubId === clubId);
    return linea ? linea.montoAplicado : Number(cierre.cierre);
  }

  const cierreId = existing.rows[0].id;
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");

    const yaExiste = await client.query(
      `SELECT id FROM proveedor_cierre_lineas WHERE cierre_id = $1 AND club_id = $2 AND tipo = 'CLUB' FOR UPDATE`,
      [cierreId, clubId]
    );
    if (yaExiste.rows[0]) {
      throw new Error("Ya existe una línea de este club en el cierre de esta semana.");
    }

    const preview = await calcularLineaClubPreview(clubId, weekStart, rakebackPct, await proveedorRodeoAFavorNuestro(proveedorId));
    const saldo = await getSaldoParaUpdate(client, proveedorId, clubId);
    const saldoAnterior = Number(saldo.amount);
    const saldoNuevo = round2(saldoAnterior + preview.montoAplicado);

    await client.query(
      `INSERT INTO proveedor_cierre_lineas
        (id, cierre_id, tipo, club_id, agent_id, weekly_closing_id, resultado_total, rake_total,
         rakeback_pct, club_rebate, impacto_rodeo, monto_crudo, monto_aplicado, saldo_anterior, saldo_nuevo, notes, rodeo_detalle)
       VALUES ($1,$2,'CLUB',$3,NULL,NULL,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        newId("pclin"),
        cierreId,
        clubId,
        preview.resumen.resultadoTotal,
        preview.resumen.rakeTotal,
        rakebackPct,
        preview.clubRebate,
        preview.impactoRodeo,
        preview.montoCrudo,
        preview.montoAplicado,
        saldoAnterior,
        saldoNuevo,
        "Línea agregada automáticamente al guardar el resumen semanal del club.",
        JSON.stringify(preview.rodeo),
      ]
    );

    await client.query(`UPDATE proveedor_saldos SET amount = $1, updated_at = now() WHERE id = $2`, [saldoNuevo, saldo.id]);

    await client.query(
      `UPDATE proveedor_cierres SET
         cierre = cierre + $2,
         saldo_anterior = saldo_anterior + $3,
         saldo_nuevo = saldo_nuevo + $4
       WHERE id = $1`,
      [cierreId, preview.montoAplicado, saldoAnterior, saldoNuevo]
    );

    await client.query("COMMIT");
    return preview.montoAplicado;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function listCierresProveedor(proveedorId?: string) {
  const where = proveedorId ? "WHERE pc.proveedor_id = $1" : "";
  const values = proveedorId ? [proveedorId] : [];
  const r = await pool.query(
    `SELECT pc.*, p.name as proveedor_name
     FROM proveedor_cierres pc
     JOIN proveedores p ON p.id = pc.proveedor_id
     ${where}
     ORDER BY pc.week_start DESC, pc.created_at DESC
     LIMIT 500`,
    values
  );
  return r.rows;
}

// Historial de cierres de un proveedor (30/12/2026, pedido de Leo: "el historial de cierres de supervisores, hacerlo en
// proveedores"). Solo lectura, mismo formato que getHistorialCierresSupervisor (repo/supervisores.ts): una fila por cierre no
// revertido, con sus líneas tal como quedaron guardadas (no se recalcula). Signos, igual que en la pestaña "Cierres":
//  - resultado / rakeback / rebate / rodeo: los números de las mesas, sin invertir.
//  - ajustes / otros / total: con el signo del saldo (positivo = le debemos, negativo = nos debe).
// Club, super agencia y agente de referencia: total = -(resultado + rakeback + rebate + rodeo). Agente común (ej. M CHOCO):
// total = + (lo mismo), porque entra sin invertir. "otros" es lo que no salga de esa cuenta (normalmente 0).
export async function getHistorialCierresProveedor(proveedorId: string) {
  await asegurarTipoAjuste();
  await asegurarColumnaRodeo();
  const prov = await pool.query(`SELECT name FROM proveedores WHERE id = $1`, [proveedorId]);
  if (!prov.rows[0]) throw new Error("Proveedor no encontrado.");
  const [cab, lin] = await Promise.all([
    pool.query(
      `SELECT id, week_start::text as week_start, week_end::text as week_end, cierre, notes, created_at, created_by
       FROM proveedor_cierres WHERE proveedor_id = $1 AND status <> 'REVERTIDO' ORDER BY week_start DESC`,
      [proveedorId]
    ),
    pool.query(
      `SELECT l.cierre_id, l.tipo, l.notes, l.resultado_total, l.rake_total, l.rakeback_pct, l.club_rebate, l.impacto_rodeo, l.monto_aplicado,
              c.name as club_name, a.name as agent_name, sa.name as super_agencia_name,
              wc.result as wc_result, wc.rake_total as wc_rake_total, wc.rakeback as wc_rakeback, wc.rakeback_pct as wc_rakeback_pct,
              wc.rebate as wc_rebate, wc.rodeo as wc_rodeo
       FROM proveedor_cierre_lineas l
       JOIN proveedor_cierres pc ON pc.id = l.cierre_id
       JOIN clubs c ON c.id = l.club_id
       LEFT JOIN agents a ON a.id = l.agent_id
       LEFT JOIN super_agencias sa ON sa.id = l.super_agencia_id
       LEFT JOIN weekly_closings wc ON wc.id = l.weekly_closing_id
       WHERE pc.proveedor_id = $1 AND pc.status <> 'REVERTIDO'
       ORDER BY c.name, array_position(ARRAY['CLUB','SUPER_AGENCIA','AGENTE','AJUSTE'], l.tipo), l.created_at, l.id`,
      [proveedorId]
    ),
  ]);
  const n = (v: any) => Number(v ?? 0);
  const CAMPOS = ["resultado", "rake", "rakeback", "rebate", "rodeo", "ajustes", "otros", "total"] as const;
  type Linea = { tipo: TipoLineaCierreProveedor; agente: string; club: string; rakebackPct: number | null } & Record<(typeof CAMPOS)[number], number>;
  const porCierre = new Map<string, Linea[]>();
  for (const l of lin.rows) {
    const total = n(l.monto_aplicado);
    const esAjuste = l.tipo === "AJUSTE";
    // Agente común: la línea no guarda el desglose, sale de su cierre semanal. El de referencia (F coco) sí lo guarda.
    const agenteComun = l.tipo === "AGENTE" && l.resultado_total === null;
    const resultado = n(agenteComun ? l.wc_result : l.resultado_total);
    const rake = n(agenteComun ? l.wc_rake_total : l.rake_total);
    const pct = agenteComun ? l.wc_rakeback_pct : l.rakeback_pct;
    const rakeback = agenteComun ? n(l.wc_rakeback) : rake * n(pct);
    const rebate = n(agenteComun ? l.wc_rebate : l.club_rebate);
    const rodeo = n(agenteComun ? l.wc_rodeo : l.impacto_rodeo);
    const bruto = resultado + rakeback + rebate + rodeo;
    const ajustes = esAjuste ? total : 0;
    const otros = total - ajustes - (agenteComun ? bruto : -bruto);
    const concepto = esAjuste
      ? `Ajuste${l.notes ? `: ${l.notes}` : ""}`
      : l.tipo === "CLUB" ? "Club total"
      : l.tipo === "SUPER_AGENCIA" ? `Super agencia ${l.super_agencia_name ?? ""}`.trim()
      : `Agente ${l.agent_name ?? ""}`.trim();
    const arr = porCierre.get(l.cierre_id) ?? [];
    arr.push({ tipo: l.tipo, agente: concepto, club: l.club_name, rakebackPct: pct === null || pct === undefined ? null : Number(pct), resultado, rake, rakeback, rebate, rodeo, ajustes, otros, total });
    porCierre.set(l.cierre_id, arr);
  }
  const cierres = cab.rows.map((c) => {
    const lineas = porCierre.get(c.id) ?? [];
    // Se suma sin redondear y se redondea al final, para que la semana dé al centavo lo que se aplicó.
    const totales = Object.fromEntries(CAMPOS.map((k) => [k, round2(lineas.reduce((s, l) => s + l[k], 0))]));
    return {
      id: c.id,
      weekStart: c.week_start,
      weekEnd: c.week_end,
      aplicadoEl: c.created_at,
      aplicadoPor: c.created_by,
      notas: c.notes,
      agentes: lineas.length,
      ...totales,
      // Cierre del formato viejo, sin líneas: al menos el total.
      ...(lineas.length === 0 ? { otros: round2(n(c.cierre)), total: round2(n(c.cierre)) } : {}),
      aFichas: 0,
      aCuentaCorriente: round2(n(c.cierre)),
      lineas: lineas.map((l) => ({ ...l, ...Object.fromEntries(CAMPOS.map((k) => [k, round2(l[k])])) })),
    };
  });
  return { nombre: prov.rows[0].name as string, sistema: "PROVEEDOR", generado: new Date().toISOString(), cierres };
}

export interface PagoProveedorInput {
  proveedorId: string;
  clubId: string;
  amount: number; // siempre positivo
  medio: "USDT" | "EFECTIVO" | "ZELLE" | "OTRO" | "SIN_TESORERIA";
  direction: "PAGO" | "COBRO"; // PAGO = le pagamos (resta saldo a favor del proveedor); COBRO = nos paga (suma)
  notes?: string;
  createdBy?: string;
  // cierreLineaId (30/09/2026, pedido de Leo: "en pago/cobro deberiamos poder elegir varios
  // clubes y elegir el cierre el cual pago"): a qué línea de cierre puntual corresponde este
  // pago -- opcional, un pago "suelto" (sin elegir línea, como funcionaba antes) sigue andando
  // igual que siempre, solo mueve el saldo agregado sin marcar ninguna línea como pagada. Con
  // línea, además de mover el saldo agregado (de siempre) también acumula en
  // proveedor_cierre_lineas.pagado, así el formulario puede mostrar "disponible" por línea y
  // dejar tildar varias (de distintos clubes/semanas) en una sola tanda.
  cierreLineaId?: string | null;
  // origen (30/09/2026, pedido de Leo: "necesitamos hacer varios ajuste manuales sobre los
  // proveedores"): AJUSTE es una corrección suelta del saldo proveedor+club -- mismo mecanismo
  // de movimiento que un pago/cobro real (mismo delta sobre proveedor_saldos), pero se guarda
  // marcado aparte para no mostrarse como si fuera plata que realmente entró/salió por
  // tesorería (medio se fuerza a SIN_TESORERIA, igual que el AJUSTE de agentes en ledger.ts).
  // Nunca va atado a una línea (una corrección no es "el pago de tal cierre").
  origen?: "PAGO_COBRO" | "AJUSTE";
  // custodian (07/10/2026, fix wallet -- ver comentario largo en schema.sql junto a
  // treasury_adjustment_id): obligatorio cuando medio = EFECTIVO, mismo criterio BIT-051/052
  // que ya usan los movimientos de agentes (ver ledger.ts) -- quién tiene la plata físicamente.
  custodian?: string | null;
  // paymentLink (16/10/2026, pedido de Leo: "necesito todo esto mismo para la sección de
  // proveedores") -- link de pago/trackeo de una transferencia real de USDT, igual que
  // supervisor_movimientos.payment_link. Opcional, disponible para cualquier Pago/Cobro.
  paymentLink?: string | null;
  // Comisión (27/11/2026, pedido de Leo, mismo criterio que Supervisores / mockup 100): % sobre el importe que nos cobran o nos
  // pagan. El saldo del proveedor se mueve solo por el importe; la comisión mueve la tesorería y va a Gastos operativos de Socios.
  comisionPct?: number | null;
  comisionQuien?: "NOSOTROS" | "ELLOS" | null;
}

// Cuánto mueve el saldo del proveedor un pago/cobro (27/11/2026, pedido de Leo): con comisión que pagamos nosotros se descuenta
// importe + comisión (cobramos 759 con 37,95 de comisión: la deuda baja 796,95; pagamos 750 con 37,50: lo que le debemos baja
// 787,50); si nos la pagan, importe − comisión. La tesorería mueve siempre el importe justo y la comisión va a Gastos operativos.
export function deltaSaldoPago(direction: string, amount: number, comisionMonto?: number | string | null, quien?: string | null): number {
  const c = Number(comisionMonto) > 0 ? (quien === "ELLOS" ? -Number(comisionMonto) : Number(comisionMonto)) : 0;
  const magnitud = round2(Math.abs(Number(amount)) + c);
  return direction === "PAGO" ? -magnitud : magnitud;
}

let columnasComisionProvListas = false;
export async function asegurarColumnasComisionProveedor() {
  if (columnasComisionProvListas) return;
  await pool.query(`
    ALTER TABLE proveedor_pagos ADD COLUMN IF NOT EXISTS comision_pct NUMERIC(9,4);
    ALTER TABLE proveedor_pagos ADD COLUMN IF NOT EXISTS comision_monto NUMERIC(18,2);
    ALTER TABLE proveedor_pagos ADD COLUMN IF NOT EXISTS comision_quien TEXT;
    ALTER TABLE partner_account_entries ADD COLUMN IF NOT EXISTS proveedor_pago_id TEXT;`);
  columnasComisionProvListas = true;
}

function calcularComision(amount: number, direction: "PAGO" | "COBRO", pctIn?: number | null, quienIn?: string | null) {
  const pct = pctIn ? Math.round(Number(pctIn) * 10000) / 10000 : 0;
  if (!Number.isFinite(pct) || pct < 0 || pct >= 100) throw new Error("El % de comisión tiene que estar entre 0 y 100.");
  const quien: "NOSOTROS" | "ELLOS" = quienIn === "ELLOS" ? "ELLOS" : "NOSOTROS";
  const monto = pct > 0 ? round2((Math.abs(amount) * pct) / 100) : 0;
  // Lo que se suma a la tesorería: la comisión que pagamos sale de más (o entra de menos); la que nos pagan, al revés.
  // La tesorería mueve exactamente el importe (27/11/2026, Leo): la comisión solo va a Gastos operativos de Socios.
  const ajusteTesoreria = 0;
  return { pct, quien, monto, ajusteTesoreria };
}

// Gasto operativo de la comisión en Socios (+ si la pagamos, − si nos la pagan), atado al pago por proveedor_pago_id.
async function registrarGastoComisionProveedor(
  client: PoolClient,
  pago: { id: string; direction: string; amount: number; proveedorNombre: string; fecha?: string | null },
  c: { pct: number; quien: "NOSOTROS" | "ELLOS"; monto: number }
) {
  let cuenta = (await client.query(
    `SELECT id FROM partner_accounts WHERE kind = 'OPERATIVA' AND active = true AND name ILIKE 'gastos%' ORDER BY created_at LIMIT 1`
  )).rows[0]?.id;
  if (!cuenta) {
    cuenta = newId("pacc");
    await client.query(`INSERT INTO partner_accounts (id, name, kind) VALUES ($1, 'Gastos operativo', 'OPERATIVA')`, [cuenta]);
  }
  const fmtN = (n: number) => n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  await client.query(
    `INSERT INTO partner_account_entries (id, account_id, category, concept, amount, entry_date, notes, proveedor_pago_id)
     VALUES ($1, $2, 'GASTO', $3, $4, COALESCE($5::date, (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date), $6, $7)`,
    [
      newId("pentry"),
      cuenta,
      `Comisión ${String(c.pct).replace(".", ",")}% · ${pago.direction === "PAGO" ? "Pago a" : "Cobro de"} ${pago.proveedorNombre} · US$ ${fmtN(Math.abs(pago.amount))}`,
      c.quien === "NOSOTROS" ? c.monto : -c.monto,
      pago.fecha ?? null,
      c.quien === "NOSOTROS" ? "Comisión que pagamos nosotros (Proveedores)." : "Comisión que nos pagaron (Proveedores).",
      pago.id,
    ]
  );
}

/**
 * Registra un pago/cobro contra el saldo del proveedor, separado del cierre semanal (Leo:
 * "los pagos USDT deben mostrarse por separado y aplicarse al saldo, no modificando la
 * fórmula del cierre semanal"). PAGO resta del saldo a favor del proveedor (ya le dimos esa
 * plata), COBRO lo suma (nos devolvió/pagó algo). Con cierreLineaId, el mismo delta también se
 * acumula en esa línea puntual (ver comentario del campo arriba) para trackear su disponible.
 */
export async function registrarPagoProveedor(input: PagoProveedorInput) {
  if (input.amount <= 0) throw new Error("El monto tiene que ser mayor a 0.");
  const origen = input.origen ?? "PAGO_COBRO";
  const medio = origen === "AJUSTE" ? "SIN_TESORERIA" : input.medio;
  // Tesorería real (07/10/2026, fix wallet -- ver comentario largo en schema.sql): mismo
  // criterio que ledger.ts usa para agentes -- USDT/EFECTIVO/ZELLE SIEMPRE mueven la Wallet
  // de verdad, OTRO/SIN_TESORERIA/AJUSTE nunca. EFECTIVO requiere custodio (BIT-051/052).
  const moveWallet = medio === "USDT" || medio === "EFECTIVO" || medio === "ZELLE";
  if (medio === "EFECTIVO" && !input.custodian?.trim()) {
    throw new Error("Un pago/cobro en efectivo requiere custodio (BIT-051/052).");
  }
  // Comisión: solo en pagos/cobros (un ajuste es una corrección, no plata que se mueve).
  const comision = origen === "AJUSTE" ? calcularComision(input.amount, input.direction, 0) : calcularComision(input.amount, input.direction, input.comisionPct, input.comisionQuien);
  if (comision.monto > 0) await asegurarColumnasComisionProveedor();

  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");

    const saldo = await getSaldoParaUpdate(client, input.proveedorId, input.clubId);
    const delta = deltaSaldoPago(input.direction, input.amount, comision.monto, comision.quien);
    const saldoAnterior = Number(saldo.amount);
    const saldoNuevo = saldoAnterior + delta;

    const id = newId("ppag");
    const r = await client.query(
      `INSERT INTO proveedor_pagos
        (id, proveedor_id, club_id, amount, medio, direction, saldo_anterior, saldo_nuevo, notes, created_by, cierre_linea_id, origen, custodian, payment_link)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [
        id,
        input.proveedorId,
        input.clubId,
        Math.abs(input.amount),
        medio,
        input.direction,
        saldoAnterior,
        saldoNuevo,
        input.notes ?? null,
        input.createdBy ?? null,
        input.cierreLineaId ?? null,
        origen,
        medio === "EFECTIVO" ? input.custodian?.trim() : null,
        input.paymentLink ?? null,
      ]
    );
    let pago = r.rows[0];

    await client.query(`UPDATE proveedor_saldos SET amount = $1, updated_at = now() WHERE id = $2`, [saldoNuevo, saldo.id]);

    if (input.cierreLineaId) {
      await client.query(`UPDATE proveedor_cierre_lineas SET pagado = pagado + $1 WHERE id = $2`, [delta, input.cierreLineaId]);
    }

    const proveedorNombre = (await client.query(`SELECT name FROM proveedores WHERE id = $1`, [input.proveedorId])).rows[0]?.name ?? "proveedor";
    if (comision.monto > 0) {
      const r3 = await client.query(
        `UPDATE proveedor_pagos SET comision_pct = $2, comision_monto = $3, comision_quien = $4 WHERE id = $1 RETURNING *`,
        [id, comision.pct, comision.monto, comision.quien]
      );
      pago = r3.rows[0];
      await registrarGastoComisionProveedor(client, { id, direction: input.direction, amount: input.amount, proveedorNombre }, comision);
    }

    await client.query("COMMIT");

    // Ajuste de tesorería fuera de la transacción de arriba (mismo patrón que
    // partnerAccounts.ts crearMovimiento -- registrarAjusteTesoreria usa el pool compartido,
    // no un client propio). Si esto llegara a fallar, el pago ya quedó registrado en
    // proveedor_pagos/proveedor_saldos -- Leo puede revertirlo y recargarlo si hace falta.
    if (moveWallet) {
      const { id: treasuryId } = await registrarAjusteTesoreria({
        ledger: medio === "EFECTIVO" ? "CAJA_EFECTIVO" : medio === "ZELLE" ? "ZELLE" : "WALLET_MANOS",
        direction: input.direction === "PAGO" ? "EGRESO" : "INGRESO",
        amount: round2(Math.abs(input.amount)),
        custodian: medio === "EFECTIVO" ? input.custodian?.trim() : null,
        reason:
          `${input.direction === "PAGO" ? "Pago" : "Cobro"} a proveedor ${proveedorNombre} (${medio})` +
          (comision.monto ? ` (comisión ${comision.pct}% ${comision.monto.toFixed(2)} a Gastos operativos)` : "") +
          `${input.notes ? ` -- ${input.notes}` : ""}`,
        createdBy: input.createdBy ?? null,
      });
      const r2 = await pool.query(`UPDATE proveedor_pagos SET treasury_adjustment_id = $1 WHERE id = $2 RETURNING *`, [treasuryId, id]);
      pago = r2.rows[0];
    }

    return pago;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Editar o quitar la comisión de un pago/cobro ya cargado (27/11/2026). El saldo del proveedor no cambia (la comisión nunca lo
// tocó): se rehace solo la tesorería (se revierte el asiento y se carga uno nuevo con el importe ± la comisión nueva) y el gasto en
// Socios. pct 0 la quita.
export async function editarComisionPagoProveedor(id: string, pctIn: number, quienIn?: "NOSOTROS" | "ELLOS" | null, editadoPor?: string | null) {
  await asegurarColumnasComisionProveedor();
  const pago = (await pool.query(`SELECT pp.*, p.name AS proveedor_name FROM proveedor_pagos pp JOIN proveedores p ON p.id = pp.proveedor_id WHERE pp.id = $1`, [id])).rows[0];
  if (!pago) throw new Error("Pago no encontrado.");
  if (pago.status === "REVERTIDO") throw new Error("Este pago está revertido: no se puede editar la comisión.");
  if ((pago.origen ?? "PAGO_COBRO") === "AJUSTE") throw new Error("Un ajuste no lleva comisión.");
  const amount = Number(pago.amount);
  const c = calcularComision(amount, pago.direction, pctIn, quienIn ?? pago.comision_quien);
  const antes = calcularComision(amount, pago.direction, Number(pago.comision_monto) > 0 ? Number(pago.comision_pct) : 0, pago.comision_quien);
  if (c.monto === antes.monto && c.quien === antes.quien) return { id, cambios: 0 };

  // El saldo del proveedor se mueve importe ± comisión (ver deltaSaldoPago): cambiar la comisión cambia el saldo. Como el saldo es una
  // cadena anterior → nuevo, solo se puede si este pago es el último movimiento de ese proveedor+club (mismo criterio que Revertir).
  const deltaViejo = deltaSaldoPago(pago.direction, amount, antes.monto, antes.quien);
  const deltaNuevo = deltaSaldoPago(pago.direction, amount, c.monto, c.quien);
  const diff = round2(deltaNuevo - deltaViejo);
  if (diff !== 0) {
    const s = (await pool.query(`SELECT amount FROM proveedor_saldos WHERE proveedor_id = $1 AND club_id = $2`, [pago.proveedor_id, pago.club_id])).rows[0];
    if (!s || round2(Number(s.amount)) !== round2(Number(pago.saldo_nuevo))) {
      throw new Error("Hay movimientos más nuevos de este proveedor en ese club: la comisión cambia el saldo, así que primero revertí o eliminá lo que se cargó después.");
    }
  }

  // Tesorería: debe mover exactamente el importe. Solo se rehace si quedó distinta (pagos cargados con la regla anterior, que sumaba
  // o restaba la comisión): se revierte el asiento viejo y se carga uno por el importe justo.
  let treasuryId: string | null = pago.treasury_adjustment_id ?? null;
  const adjActual = pago.treasury_adjustment_id ? (await pool.query(`SELECT * FROM treasury_adjustments WHERE id = $1`, [pago.treasury_adjustment_id])).rows[0] : null;
  if (adjActual && adjActual.status !== "REVERTIDO" && round2(Number(adjActual.amount)) !== round2(amount)) {
    const adj = adjActual;
    await revertirAjusteTesoreria(pago.treasury_adjustment_id, `Se cambió la comisión del pago/cobro ${id} de Proveedores.`, editadoPor ?? null);
    const nuevo = await registrarAjusteTesoreria({
      ledger: adj.ledger,
      direction: pago.direction === "PAGO" ? "EGRESO" : "INGRESO",
      amount: round2(amount),
      custodian: adj.custodian ?? null,
      reason:
        `${pago.direction === "PAGO" ? "Pago" : "Cobro"} a proveedor ${pago.proveedor_name} (${pago.medio})` +
        (c.monto ? ` (comisión ${c.pct}% ${c.monto.toFixed(2)} a Gastos operativos)` : "") +
        " -- tesorería corregida al importe",
      createdBy: editadoPor ?? null,
    });
    treasuryId = nuevo.id;
  }

  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE proveedor_pagos SET comision_pct = $2, comision_monto = $3, comision_quien = $4, treasury_adjustment_id = $5 WHERE id = $1`,
      [id, c.monto ? c.pct : null, c.monto || null, c.monto ? c.quien : null, treasuryId]
    );
    if (diff !== 0) {
      const saldo = await getSaldoParaUpdate(client, pago.proveedor_id, pago.club_id);
      const nuevo = Number(saldo.amount) + diff; // sin redondear: el saldo guarda 4 decimales
      await client.query(`UPDATE proveedor_saldos SET amount = $1, updated_at = now() WHERE id = $2`, [nuevo, saldo.id]);
      await client.query(`UPDATE proveedor_pagos SET saldo_nuevo = $2 WHERE id = $1`, [id, nuevo]);
      if (pago.cierre_linea_id) {
        await client.query(`UPDATE proveedor_cierre_lineas SET pagado = pagado + $1 WHERE id = $2`, [diff, pago.cierre_linea_id]);
      }
    }
    await client.query(`DELETE FROM partner_account_entries WHERE proveedor_pago_id = $1`, [id]);
    if (c.monto > 0) {
      const fecha = (await client.query(`SELECT (occurred_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS f FROM proveedor_pagos WHERE id = $1`, [id])).rows[0]?.f ?? null;
      await registrarGastoComisionProveedor(client, { id, direction: pago.direction, amount, proveedorNombre: pago.proveedor_name, fecha }, c);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return { id, cambios: 1, comision: c.monto };
}

// Pago de proveedor a partir de su gasto de comisión en Socios (para editar o quitar desde Socios → Gastos operativos).
export async function pagoProveedorDeGastoComision(entryId: string): Promise<string | null> {
  await asegurarColumnasComisionProveedor();
  const r = await pool.query(`SELECT proveedor_pago_id FROM partner_account_entries WHERE id = $1`, [entryId]);
  return r.rows[0]?.proveedor_pago_id ?? null;
}

export async function revertirPagoProveedor(id: string) {
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query(`SELECT * FROM proveedor_pagos WHERE id = $1 FOR UPDATE`, [id]);
    const pago = r.rows[0];
    if (!pago) throw new Error("Pago no encontrado.");
    if (pago.status === "REVERTIDO") throw new Error("Este pago ya fue revertido.");

    const saldo = await getSaldoParaUpdate(client, pago.proveedor_id, pago.club_id);
    if (Number(saldo.amount) !== Number(pago.saldo_nuevo)) {
      throw new Error(
        "El saldo del proveedor cambió desde este pago (hay movimientos más nuevos encima) -- no se puede revertir sin desarmar antes lo que se aplicó después."
      );
    }

    await client.query(`UPDATE proveedor_saldos SET amount = $1, updated_at = now() WHERE id = $2`, [
      pago.saldo_anterior,
      saldo.id,
    ]);
    // Si este pago estaba atado a una línea puntual, devolverle lo acumulado (30/09/2026) --
    // es una simple resta del mismo delta que se le sumó al aplicar el pago, no depende del
    // orden de otros pagos sobre la misma línea (a diferencia del saldo agregado de arriba,
    // que sí es una cadena estricta anterior/nuevo).
    if (pago.cierre_linea_id) {
      const delta = deltaSaldoPago(pago.direction, Number(pago.amount), pago.comision_monto, pago.comision_quien);
      await client.query(`UPDATE proveedor_cierre_lineas SET pagado = pagado - $1 WHERE id = $2`, [delta, pago.cierre_linea_id]);
    }
    await client.query(`UPDATE proveedor_pagos SET status = 'REVERTIDO' WHERE id = $1`, [id]);
    // La comisión (27/11/2026) se va con el pago: se borra su gasto operativo de Socios.
    if (Number(pago.comision_monto) > 0) {
      await client.query(`DELETE FROM partner_account_entries WHERE proveedor_pago_id = $1`, [id]);
    }

    await client.query("COMMIT");

    // Si este pago había movido la Wallet real (07/10/2026), revertir también ESE lado --
    // ledger de tesorería inmutable, nunca se borra (ver revertirAjusteTesoreria).
    if (pago.treasury_adjustment_id) {
      await revertirAjusteTesoreria(pago.treasury_adjustment_id, `Se revirtió el pago/cobro ${id} de Proveedores.`, null);
    }

    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Líneas de cierre con saldo pendiente de un proveedor (30/09/2026, pedido de Leo: "en
// pago/cobro deberiamos poder elegir varios clubes y elegir el cierre el cual pago") -- todas
// las líneas de sus cierres APLICADOS (nunca de un cierre revertido) con disponible != 0,
// de cualquier club/semana, para que el formulario de Pago/Cobro las liste todas juntas y se
// puedan tildar varias en una sola tanda. disponible = monto_aplicado + pagado (ver comentario
// de PagoProveedorInput.cierreLineaId más arriba sobre el signo).
export async function listLineasPendientesProveedor(proveedorId: string) {
  await asegurarTipoAjuste();
  const r = await pool.query(
    `SELECT pcl.id, pcl.tipo, pcl.club_id, c.name as club_name, pcl.agent_id, a.name as agent_name, sa.name as super_agencia_name,
            pcl.monto_aplicado, pcl.pagado, (pcl.monto_aplicado + pcl.pagado) as disponible,
            pc.week_start, pc.week_end
     FROM proveedor_cierre_lineas pcl
     JOIN proveedor_cierres pc ON pc.id = pcl.cierre_id
     JOIN clubs c ON c.id = pcl.club_id
     LEFT JOIN agents a ON a.id = pcl.agent_id
     LEFT JOIN super_agencias sa ON sa.id = pcl.super_agencia_id
     WHERE pc.proveedor_id = $1 AND pc.status = 'APLICADO' AND ABS(pcl.monto_aplicado + pcl.pagado) > 0.004
     ORDER BY pc.week_start DESC, c.name`,
    [proveedorId]
  );
  return r.rows;
}

export async function listPagosProveedor(proveedorId?: string) {
  const where = proveedorId ? "WHERE pp.proveedor_id = $1" : "";
  const values = proveedorId ? [proveedorId] : [];
  const r = await pool.query(
    `SELECT pp.*, p.name as proveedor_name, c.name as club_name
     FROM proveedor_pagos pp
     JOIN proveedores p ON p.id = pp.proveedor_id
     JOIN clubs c ON c.id = pp.club_id
     ${where}
     ORDER BY pp.occurred_at DESC
     LIMIT 500`,
    values
  );
  return r.rows;
}

// ---- Garantía de proveedor (mismo patrón que repo/guarantees.ts, tabla separada) ----

export type ProveedorGuaranteeMovementType = "ALTA" | "AUMENTO" | "REDUCCION" | "CONSUMO" | "BAJA";

// Dos formas (29/12/2026, pedido de Leo): A_FAVOR = plata nuestra en poder del proveedor (nos la
// debe); EN_CONTRA = plata del proveedor en poder nuestro (se la debemos). Un proveedor puede
// tener una activa de cada una a la vez.
export type SentidoGarantia = "A_FAVOR" | "EN_CONTRA";

let schemaGarantias: Promise<void> | null = null;
function asegurarSchemaGarantias(): Promise<void> {
  schemaGarantias ??= pool
    .query(
      `ALTER TABLE proveedor_garantias ADD COLUMN IF NOT EXISTS sentido TEXT NOT NULL DEFAULT 'A_FAVOR' CHECK (sentido IN ('A_FAVOR','EN_CONTRA'))`
    )
    .then(() => undefined)
    .catch((e) => {
      schemaGarantias = null;
      throw e;
    });
  return schemaGarantias;
}

export interface AjusteGarantiaProveedorInput {
  proveedorId: string;
  sentido: SentidoGarantia;
  type: ProveedorGuaranteeMovementType;
  amount: number;
  notes?: string;
  createdBy?: string;
}

export async function listGarantiasProveedores() {
  await asegurarSchemaGarantias();
  const r = await pool.query(
    `SELECT g.*, p.name as proveedor_name
     FROM proveedor_garantias g JOIN proveedores p ON p.id = g.proveedor_id
     WHERE g.active = true
     ORDER BY p.name, g.sentido`
  );
  return r.rows;
}

export async function listGarantiaProveedorMovements(proveedorId?: string) {
  await asegurarSchemaGarantias();
  const where = proveedorId ? `WHERE m.proveedor_id = $1` : "";
  const values = proveedorId ? [proveedorId] : [];
  const r = await pool.query(
    `SELECT m.*, g.sentido, p.name as proveedor_name
     FROM proveedor_garantia_movements m
     JOIN proveedor_garantias g ON g.id = m.garantia_id
     JOIN proveedores p ON p.id = m.proveedor_id
     ${where}
     ORDER BY m.occurred_at DESC
     LIMIT 500`,
    values
  );
  return r.rows;
}

export async function ajustarGarantiaProveedor(input: AjusteGarantiaProveedorInput) {
  if (input.amount < 0) throw new Error("El monto tiene que ser positivo — el tipo de movimiento ya define si suma o resta.");
  await asegurarSchemaGarantias();
  const forma = input.sentido === "EN_CONTRA" ? "en contra" : "a favor";
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");

    const existing = await client.query(
      `SELECT * FROM proveedor_garantias WHERE proveedor_id = $1 AND sentido = $2 AND active = true ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
      [input.proveedorId, input.sentido]
    );
    const actual = existing.rows[0] ?? null;

    if (input.type === "ALTA") {
      if (actual) throw new Error(`El proveedor ya tiene una garantía ${forma} activa — usá 'Aumento' en vez de 'Alta', o dala de baja primero.`);
      const id = newId("pgua");
      const r = await client.query(
        `INSERT INTO proveedor_garantias (id, proveedor_id, sentido, amount, consumed, active, notes) VALUES ($1,$2,$3,$4,0,true,$5) RETURNING *`,
        [id, input.proveedorId, input.sentido, input.amount, input.notes ?? null]
      );
      const garantia = r.rows[0];
      await registrarMovimientoGarantia(client, garantia, "ALTA", input.amount, input.notes, input.createdBy);
      await client.query("COMMIT");
      return garantia;
    }

    if (!actual) throw new Error(`El proveedor no tiene una garantía ${forma} activa todavía — usá 'Alta' primero.`);

    let nuevoAmount = Number(actual.amount);
    let nuevoConsumed = Number(actual.consumed);
    let nuevoActive = true;

    if (input.type === "AUMENTO") {
      nuevoAmount += input.amount;
    } else if (input.type === "REDUCCION") {
      nuevoAmount -= input.amount;
      if (nuevoAmount < 0) throw new Error("La reducción no puede dejar la garantía en negativo.");
      if (nuevoAmount < nuevoConsumed) throw new Error("La garantía no puede quedar por debajo de lo ya consumido.");
    } else if (input.type === "CONSUMO") {
      nuevoConsumed += input.amount;
      if (nuevoConsumed > nuevoAmount) throw new Error("El consumo no puede superar el monto total de la garantía.");
    } else if (input.type === "BAJA") {
      nuevoActive = false;
    }

    const r = await client.query(
      `UPDATE proveedor_garantias SET amount=$1, consumed=$2, active=$3, notes=COALESCE($4, notes), updated_at=now()
       WHERE id=$5 RETURNING *`,
      [nuevoAmount, nuevoConsumed, nuevoActive, input.notes ?? null, actual.id]
    );
    const garantia = r.rows[0];
    await registrarMovimientoGarantia(client, garantia, input.type, input.amount, input.notes, input.createdBy);
    await client.query("COMMIT");
    return garantia;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// ---- Borrado real (22/09/2026, pedido de Leo: "seguimos haciendo pruebas") ----
// Mismo criterio que eliminarCierreSemanalDefinitivo (repo/closings.ts): pensado para limpiar
// datos de PRUEBA rápido, nunca plata real operada. Si el registro todavía está activo,
// deshace su efecto en el saldo ANTES de borrar (sin dejar rastro de reversa, total se borra
// todo) -- si ya estaba revertido, el saldo ya está deshecho, solo hay que borrar filas.

export async function eliminarCierreProveedorDefinitivo(id: string) {
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query(`SELECT * FROM proveedor_cierres WHERE id = $1 FOR UPDATE`, [id]);
    const cierre = r.rows[0];
    if (!cierre) {
      await client.query("ROLLBACK");
      return { found: false };
    }

    if (cierre.status !== "REVERTIDO") {
      const lineasR = await client.query(
        `SELECT * FROM proveedor_cierre_lineas WHERE cierre_id = $1 ORDER BY created_at`,
        [id]
      );
      const porClub = new Map<string, number>(); // club_id -> delta total a deshacer
      for (const l of lineasR.rows) {
        const clubId = l.club_id as string;
        porClub.set(clubId, (porClub.get(clubId) ?? 0) + Number(l.monto_aplicado));
      }
      for (const [clubId, delta] of porClub) {
        const saldo = await getSaldoParaUpdate(client, cierre.proveedor_id, clubId);
        await client.query(`UPDATE proveedor_saldos SET amount = $1, updated_at = now() WHERE id = $2`, [
          Number(saldo.amount) - delta,
          saldo.id,
        ]);
      }
    }

    await client.query(`DELETE FROM proveedor_cierre_lineas WHERE cierre_id = $1`, [id]);
    await client.query(`DELETE FROM proveedor_cierres WHERE id = $1`, [id]);
    await client.query("COMMIT");
    return { found: true };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function eliminarPagoProveedorDefinitivo(id: string) {
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query(`SELECT * FROM proveedor_pagos WHERE id = $1 FOR UPDATE`, [id]);
    const pago = r.rows[0];
    if (!pago) {
      await client.query("ROLLBACK");
      return { found: false };
    }

    if (pago.status !== "REVERTIDO") {
      const delta = deltaSaldoPago(pago.direction, Number(pago.amount), pago.comision_monto, pago.comision_quien);
      const saldo = await getSaldoParaUpdate(client, pago.proveedor_id, pago.club_id);
      await client.query(`UPDATE proveedor_saldos SET amount = $1, updated_at = now() WHERE id = $2`, [
        Number(saldo.amount) - delta,
        saldo.id,
      ]);
    }

    if (Number(pago.comision_monto) > 0) {
      await client.query(`DELETE FROM partner_account_entries WHERE proveedor_pago_id = $1`, [id]);
    }
    await client.query(`DELETE FROM proveedor_pagos WHERE id = $1`, [id]);
    await client.query("COMMIT");

    // Mismo criterio que revertirPagoProveedor: si movía la Wallet real y todavía no se
    // había revertido, deshacerlo también -- el ledger de tesorería nunca se borra, incluso
    // en este borrado "definitivo" de proveedor_pagos (pensado para limpiar pruebas).
    if (pago.status !== "REVERTIDO" && pago.treasury_adjustment_id) {
      await revertirAjusteTesoreria(pago.treasury_adjustment_id, `Se borró en forma definitiva el pago/cobro ${id} de Proveedores.`, null);
    }

    return { found: true };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Borra una garantía entera (y todo su historial de movimientos) -- a diferencia de "Baja"
// (que la deja registrada como inactiva), esto la saca del todo, para limpiar pruebas.
export async function eliminarGarantiaProveedorDefinitivo(id: string) {
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query(`SELECT * FROM proveedor_garantias WHERE id = $1 FOR UPDATE`, [id]);
    if (!r.rows[0]) {
      await client.query("ROLLBACK");
      return { found: false };
    }
    await client.query(`DELETE FROM proveedor_garantia_movements WHERE garantia_id = $1`, [id]);
    await client.query(`DELETE FROM proveedor_garantias WHERE id = $1`, [id]);
    await client.query("COMMIT");
    return { found: true };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Borra un proveedor ENTERO junto con todo su rastro (saldos, cierres+líneas, pagos,
// garantías+movimientos) -- el módulo de Proveedores es autocontenido (no toca balances ni
// ledger_movements de Agentes), así que no hay nada que deshacer afuera, solo borrar sus
// propias tablas en orden (líneas/movimientos primero, por las foreign keys).
export async function eliminarProveedorDefinitivo(id: string) {
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    const r = await client.query(`SELECT * FROM proveedores WHERE id = $1 FOR UPDATE`, [id]);
    if (!r.rows[0]) {
      await client.query("ROLLBACK");
      return { found: false };
    }

    await client.query(
      `DELETE FROM proveedor_cierre_lineas WHERE cierre_id IN (SELECT id FROM proveedor_cierres WHERE proveedor_id = $1)`,
      [id]
    );
    await client.query(`DELETE FROM proveedor_cierres WHERE proveedor_id = $1`, [id]);
    await client.query(`DELETE FROM proveedor_pagos WHERE proveedor_id = $1`, [id]);
    await client.query(
      `DELETE FROM proveedor_garantia_movements WHERE proveedor_id = $1`,
      [id]
    );
    await client.query(`DELETE FROM proveedor_garantias WHERE proveedor_id = $1`, [id]);
    await client.query(`DELETE FROM proveedor_saldos WHERE proveedor_id = $1`, [id]);
    await client.query(`DELETE FROM proveedores WHERE id = $1`, [id]);

    await client.query("COMMIT");
    return { found: true };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function registrarMovimientoGarantia(
  client: PoolClient,
  garantia: any,
  type: ProveedorGuaranteeMovementType,
  amount: number,
  notes: string | undefined,
  createdBy: string | undefined
) {
  await client.query(
    `INSERT INTO proveedor_garantia_movements (id, proveedor_id, garantia_id, type, amount, resulting_amount, resulting_consumed, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      newId("pguamov"),
      garantia.proveedor_id,
      garantia.id,
      type,
      amount,
      garantia.amount,
      garantia.consumed,
      notes ?? null,
      createdBy ?? null,
    ]
  );
}

// =================================================================================================
// Solicitudes de retiro/pago de un Proveedor (16/10/2026, pedido de Leo: "necesito todo esto
// mismo para la sección de proveedores") -- mismo mecanismo que supervisor_solicitudes_retiro
// (ver repo/supervisores.ts), con una diferencia: el saldo del proveedor SÍ está separado por
// club (proveedor_saldos), no es un pool único -- por eso el proveedor pide un MONTO TOTAL sin
// club, y es el admin quien elige de qué club sale al resolver la solicitud (marcarSolicitud-
// RetiroEnviadaProveedor). Ver repo/alertas.ts para cómo le llega la notificación al admin.
// =================================================================================================

export async function crearSolicitudRetiroProveedor(
  proveedorId: string,
  amount: number,
  nota: string | null,
  createdBy?: string | null
) {
  const prov = await pool.query(`SELECT id, active FROM proveedores WHERE id = $1`, [proveedorId]);
  if (!prov.rows[0]) throw new Error("Proveedor no encontrado.");
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("El monto debe ser mayor a 0.");

  const id = newId("pvsol");
  const r = await pool.query(
    `INSERT INTO proveedor_solicitudes_retiro (id, proveedor_id, amount, nota, created_by)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [id, proveedorId, round2(amount), nota, createdBy ?? null]
  );
  return r.rows[0];
}

export async function listSolicitudesRetiroProveedor(proveedorId: string) {
  const r = await pool.query(
    `SELECT * FROM proveedor_solicitudes_retiro WHERE proveedor_id = $1 ORDER BY requested_at DESC`,
    [proveedorId]
  );
  return r.rows;
}

// Lado admin: todas las pendientes, de cualquier proveedor -- para el panel en Administración
// -> Proveedores y para la campana de notificaciones (repo/alertas.ts).
export async function listSolicitudesRetiroPendientesTodasProveedor() {
  const r = await pool.query(
    `SELECT sr.*, p.name as proveedor_name
     FROM proveedor_solicitudes_retiro sr
     JOIN proveedores p ON p.id = sr.proveedor_id
     WHERE sr.estado = 'PENDIENTE'
     ORDER BY sr.requested_at ASC`
  );
  return r.rows;
}

// El admin ya mandó los USDT de verdad: esto crea el Pago de siempre (ledger inmutable,
// medio USDT, direction PAGO -- mueve Wallet Manos igual que cualquier otro pago real) con el
// link de pago adentro, y deja la solicitud marcada ENVIADO apuntando a ese pago. No es atómico
// entre las dos tablas (mismo criterio ya usado en supervisor_solicitudes_retiro) -- si la
// segunda parte fallara, el pago ya quedó registrado y auditable, se puede enlazar a mano.
export async function marcarSolicitudRetiroEnviadaProveedor(
  solicitudId: string,
  input: { clubId: string; paymentLink: string; createdBy?: string | null }
) {
  const sol = await pool.query(`SELECT * FROM proveedor_solicitudes_retiro WHERE id = $1`, [solicitudId]);
  const solicitud = sol.rows[0];
  if (!solicitud) throw new Error("Solicitud no encontrada.");
  if (solicitud.estado !== "PENDIENTE") throw new Error("Esta solicitud ya fue resuelta.");
  if (!input.paymentLink?.trim()) throw new Error("Falta el link de pago.");

  const pago = await registrarPagoProveedor({
    proveedorId: solicitud.proveedor_id,
    clubId: input.clubId,
    amount: Number(solicitud.amount),
    medio: "USDT",
    direction: "PAGO",
    notes: solicitud.nota ? `Solicitud de retiro del proveedor — ${solicitud.nota}` : "Solicitud de retiro del proveedor.",
    paymentLink: input.paymentLink.trim(),
    createdBy: input.createdBy ?? undefined,
  });

  const r = await pool.query(
    `UPDATE proveedor_solicitudes_retiro
     SET estado = 'ENVIADO', payment_link = $1, pago_id = $2, resuelto_at = now(), resuelto_by = $3
     WHERE id = $4 RETURNING *`,
    [input.paymentLink.trim(), pago.id, input.createdBy ?? null, solicitudId]
  );
  return r.rows[0];
}

export async function rechazarSolicitudRetiroProveedor(solicitudId: string, motivo: string | null, resueltoBy?: string | null) {
  const r = await pool.query(
    `UPDATE proveedor_solicitudes_retiro
     SET estado = 'RECHAZADO', resolucion_nota = $1, resuelto_at = now(), resuelto_by = $2
     WHERE id = $3 AND estado = 'PENDIENTE' RETURNING *`,
    [motivo, resueltoBy ?? null, solicitudId]
  );
  if (!r.rows[0]) throw new Error("Solicitud no encontrada o ya resuelta.");
  return r.rows[0];
}
