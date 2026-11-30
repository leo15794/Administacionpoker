// Cuentas de socios (equivalente a "Cuentas y memorias" de la planilla: Saldo Uriel,
// Compensación Juan, etc.) — plata de los SOCIOS de la empresa, sin relación con agentes ni
// clubes. A diferencia del resto del sistema (ledger inmutable, revertir en vez de borrar),
// acá el usuario pidió explícitamente poder editar y eliminar todo directo — "control 100%".
// Una cuenta es un nombre con saldo = suma de sus movimientos (monto libre, +/-).
import { pool, newId } from "../db/pool.js";
import { getResumenClubSemanal } from "./clubResumen.js";
import { registrarAjusteTesoreria, revertirAjusteTesoreria } from "./treasury.js";
import { periodoDeMovimientoDeSueldo, totalSueldosPeriodosCerrados } from "./sueldoManos.js";

// Monto de un movimiento para los totales de categoría: RETIRO y GASTO siempre cuentan como lo
// que salió (valor absoluto), se hayan cargado en positivo o en negativo -- el monto es libre y
// un gasto cargado con "-" se terminaba sumando a la ganancia. AJUSTE mantiene el signo (puede
// ser ingreso o descuento). Lo usan Cuentas de socios y Ganancia por período.
// Excepción (27/11/2026, mockup 100): la comisión de un Pagar/Cobrar de Supervisores o de Proveedores conserva su signo -- negativa = nos la pagaron,
// así baja los gastos operativos en vez de sumarlos.
export const MONTO_CATEGORIA_SQL = `(CASE WHEN category IN ('RETIRO','GASTO') AND supervisor_movimiento_id IS NULL AND proveedor_pago_id IS NULL THEN ABS(amount) ELSE amount END)`;

// La columna supervisor_movimiento_id la crea la comisión de Supervisores; se asegura acá antes de usar MONTO_CATEGORIA_SQL.
let columnaComisionLista = false;
export async function asegurarColumnaComisionSocios(q: { query: (sql: string) => Promise<any> } = pool) {
  if (columnaComisionLista) return;
  await q.query(`ALTER TABLE partner_account_entries ADD COLUMN IF NOT EXISTS supervisor_movimiento_id TEXT`);
  await q.query(`ALTER TABLE partner_account_entries ADD COLUMN IF NOT EXISTS proveedor_pago_id TEXT`);
  columnaComisionLista = true;
}

// "YYYY-MM-DD" (o una fecha DATE de la base, que pg devuelve como medianoche UTC) interpretada
// tal cual en una zona con offset negativo (Argentina, UTC-3) aparece un día antes al mostrarla
// -- se re-ancla para que el día de calendario se mantenga sin importar la zona del servidor.
// Si la fecha elegida es HOY, usa el momento real (así dos movimientos "mueve Wallet" cargados
// el mismo día se distinguen por hora de verdad en el historial de Wallet, pedido de Leo
// 02/10/2026: "se mezclan los movimientos"). Si es una fecha pasada/futura (carga con fecha
// distinta a hoy), usa el mediodía de ese día -- no hay una hora real que inventar ahí.
export function fechaSinCorrimiento(fecha: string | Date): Date {
  let y: number, m: number, d: number;
  if (typeof fecha === "string") {
    [y, m, d] = fecha.slice(0, 10).split("-").map(Number);
  } else {
    y = fecha.getUTCFullYear();
    m = fecha.getUTCMonth() + 1;
    d = fecha.getUTCDate();
  }
  const ahora = new Date();
  const esHoy = y === ahora.getFullYear() && m === ahora.getMonth() + 1 && d === ahora.getDate();
  if (esHoy) return ahora;
  return new Date(y, m - 1, d, 12, 0, 0);
}

export type PartnerEntryCategory = "COMPENSACION" | "COMISION" | "PAGO" | "RETIRO" | "GASTO" | "AJUSTE" | "OTRO";

export type PartnerAccountKind = "SOCIO" | "OPERATIVA";

export interface PartnerAccountInput {
  name: string;
  description?: string;
  kind?: PartnerAccountKind;
}

export interface PartnerEntryInput {
  accountId: string;
  category: PartnerEntryCategory;
  concept: string;
  amount: number; // libre, +/- — quien carga decide el signo
  entryDate?: string; // YYYY-MM-DD, default hoy
  notes?: string;
  moveWallet?: boolean; // si true, además genera/actualiza un ingreso o egreso real en Wallet (USDT)
}

// Todas las cuentas activas con su saldo (suma de movimientos) y cantidad de movimientos.
export async function listPartnerAccounts() {
  const r = await pool.query(
    `SELECT pa.*, COALESCE(SUM(e.amount), 0) as saldo, COUNT(e.id)::int as movimientos
     FROM partner_accounts pa
     LEFT JOIN partner_account_entries e ON e.account_id = pa.id
     WHERE pa.active = true
     GROUP BY pa.id
     ORDER BY pa.name`
  );
  return r.rows;
}

export async function crearCuenta(input: PartnerAccountInput) {
  if (!input.name.trim()) throw new Error("El nombre de la cuenta es obligatorio.");
  const id = newId("pacc");
  const r = await pool.query(
    `INSERT INTO partner_accounts (id, name, description, kind) VALUES ($1,$2,$3,$4) RETURNING *`,
    [id, input.name.trim(), input.description?.trim() || null, input.kind || "SOCIO"]
  );
  return r.rows[0];
}

export async function editarCuenta(id: string, input: Partial<PartnerAccountInput>) {
  const r = await pool.query(
    `UPDATE partner_accounts SET
       name = COALESCE($1, name),
       description = CASE WHEN $2::boolean THEN $3 ELSE description END,
       kind = COALESCE($4, kind),
       updated_at = now()
     WHERE id = $5 RETURNING *`,
    [input.name?.trim() || null, input.description !== undefined, input.description?.trim() || null, input.kind || null, id]
  );
  if (!r.rows[0]) throw new Error("No se encontró esa cuenta.");
  return r.rows[0];
}

// Borrado real — la cuenta y todos sus movimientos (ON DELETE CASCADE). Control total pedido
// explícitamente por el usuario para este módulo, a diferencia del resto del sistema.
export async function eliminarCuenta(id: string) {
  const r = await pool.query(`DELETE FROM partner_accounts WHERE id = $1 RETURNING id`, [id]);
  if (r.rowCount === 0) throw new Error("No se encontró esa cuenta.");
}

export async function listPartnerEntries(accountId?: string) {
  const where = accountId ? `WHERE e.account_id = $1` : "";
  const values = accountId ? [accountId] : [];
  const r = await pool.query(
    `SELECT e.*, pa.name as account_name
     FROM partner_account_entries e
     JOIN partner_accounts pa ON pa.id = e.account_id
     ${where}
     ORDER BY e.entry_date DESC, e.created_at DESC
     LIMIT 1000`,
    values
  );
  return r.rows;
}

export async function crearMovimiento(input: PartnerEntryInput, createdBy?: string | null) {
  if (!input.concept.trim()) throw new Error("El concepto es obligatorio.");
  if (!(input.amount !== 0)) throw new Error("El monto no puede ser 0.");
  const id = newId("pentry");
  const r = await pool.query(
    `INSERT INTO partner_account_entries (id, account_id, category, concept, amount, entry_date, notes)
     VALUES ($1,$2,$3,$4,$5,COALESCE($6, CURRENT_DATE),$7) RETURNING *`,
    [id, input.accountId, input.category, input.concept.trim(), input.amount, input.entryDate || null, input.notes?.trim() || null]
  );
  let entry = r.rows[0];

  // "Mueve Wallet": además de quedar registrado acá, genera un ingreso/egreso real en Wallet
  // (WALLET_MANOS) por el mismo monto -- positivo = salió (EGRESO), negativo = entró (INGRESO),
  // mismo criterio que ya se usa para cargar "cuanto salió" en Gastos operativo/Retiros.
  if (input.moveWallet) {
    const { id: treasuryId } = await registrarAjusteTesoreria({
      ledger: "WALLET_MANOS",
      direction: input.amount > 0 ? "EGRESO" : "INGRESO",
      amount: Math.abs(input.amount),
      reason: `Cuentas de socios — ${input.concept.trim()}`,
      occurredAt: input.entryDate ? fechaSinCorrimiento(input.entryDate) : new Date(),
      createdBy: createdBy ?? null,
    });
    const r2 = await pool.query(
      `UPDATE partner_account_entries SET treasury_adjustment_id = $1 WHERE id = $2 RETURNING *`,
      [treasuryId, id]
    );
    entry = r2.rows[0];
  }

  return entry;
}

export async function editarMovimiento(id: string, input: Partial<PartnerEntryInput>, createdBy?: string | null) {
  const existing = await pool.query(`SELECT * FROM partner_account_entries WHERE id = $1`, [id]);
  const actual = existing.rows[0];
  if (!actual) throw new Error("No se encontró ese movimiento.");
  await bloquearSiEsPagoDeSueldo(id);
  if (input.amount !== undefined && input.amount === 0) throw new Error("El monto no puede ser 0.");

  // Si este movimiento ya tenía un ingreso/egreso real en Wallet linkeado, y ahora se destilda
  // "Mueve Wallet" o cambia el monto, hay que corregir ESE lado también -- revertir el ajuste
  // viejo (ledger inmutable, nunca se borra) y, si sigue queriendo mover Wallet, crear uno nuevo
  // con el monto correcto. Si no cambia nada de esto, no se toca Wallet para nada.
  const nextAmount = input.amount ?? Number(actual.amount);
  const nextConcept = input.concept?.trim() || actual.concept;
  const wantsWallet = input.moveWallet !== undefined ? input.moveWallet : actual.treasury_adjustment_id != null;
  const montoCambio = nextAmount !== Number(actual.amount);

  let treasuryAdjustmentId: string | null = actual.treasury_adjustment_id;

  if (treasuryAdjustmentId && (!wantsWallet || montoCambio)) {
    await revertirAjusteTesoreria(
      treasuryAdjustmentId,
      `Corrección del movimiento "${actual.concept}" en Cuentas de socios.`,
      createdBy ?? null
    );
    treasuryAdjustmentId = null;
  }

  if (wantsWallet && !treasuryAdjustmentId) {
    const { id: nuevoId } = await registrarAjusteTesoreria({
      ledger: "WALLET_MANOS",
      direction: nextAmount > 0 ? "EGRESO" : "INGRESO",
      amount: Math.abs(nextAmount),
      reason: `Cuentas de socios — ${nextConcept}`,
      occurredAt: fechaSinCorrimiento(input.entryDate ?? actual.entry_date),
      createdBy: createdBy ?? null,
    });
    treasuryAdjustmentId = nuevoId;
  }

  const r = await pool.query(
    `UPDATE partner_account_entries SET
       category = COALESCE($1, category),
       concept = COALESCE($2, concept),
       amount = COALESCE($3, amount),
       entry_date = COALESCE($4, entry_date),
       notes = CASE WHEN $5::boolean THEN $6 ELSE notes END,
       treasury_adjustment_id = $7,
       updated_at = now()
     WHERE id = $8 RETURNING *`,
    [
      input.category ?? null,
      input.concept?.trim() || null,
      input.amount ?? null,
      input.entryDate || null,
      input.notes !== undefined,
      input.notes?.trim() || null,
      treasuryAdjustmentId,
      id,
    ]
  );
  return r.rows[0];
}

// El pago del sueldo de Manos (repo/sueldoManos.ts) queda atado al sueldo del período: editarlo o
// borrarlo desde acá dejaría el sueldo como pagado con la deuda de Juan sin bajar.
async function bloquearSiEsPagoDeSueldo(id: string) {
  const periodo = await periodoDeMovimientoDeSueldo(id);
  if (periodo) throw new Error(`Este movimiento es el pago del sueldo de Manos de "${periodo}": se maneja desde Ganancias por período.`);
}

// Borrado real — control 100% pedido explícitamente por el usuario.
export async function eliminarMovimiento(id: string, createdBy?: string | null) {
  const existing = await pool.query(`SELECT * FROM partner_account_entries WHERE id = $1`, [id]);
  const actual = existing.rows[0];
  if (!actual) throw new Error("No se encontró ese movimiento.");
  await bloquearSiEsPagoDeSueldo(id);
  // Si la salida de Wallet ya se revirtió aparte (ej. desde la Wallet, 30/11/2026: Leo revirtió el Wallet de un retiro cargado por
  // error y después "Deshacer" fallaba con "ya fue revertido"), la plata ya volvió: se borra el movimiento sin revertir dos veces.
  const ajuste = actual.treasury_adjustment_id
    ? (await pool.query(`SELECT status FROM treasury_adjustments WHERE id = $1`, [actual.treasury_adjustment_id])).rows[0]
    : null;
  if (ajuste && ajuste.status !== "REVERTIDO") {
    await revertirAjusteTesoreria(
      actual.treasury_adjustment_id,
      `Se eliminó el movimiento "${actual.concept}" en Cuentas de socios.`,
      createdBy ?? null
    );
  }
  await pool.query(`DELETE FROM partner_account_entries WHERE id = $1`, [id]);
}

// Columna vinculado_a (ver schema.sql): se crea sola la primera vez por si todavía no se corrió la migración.
let vinculoListo = false;
async function asegurarVinculo() {
  if (vinculoListo) return;
  await pool.query(`ALTER TABLE partner_account_entries ADD COLUMN IF NOT EXISTS vinculado_a TEXT`);
  vinculoListo = true;
}

export interface RetiroSocioInput {
  socioAccountId: string;
  monto: number; // positivo
  concepto: string;
  entryDate?: string;
  notes?: string;
  moveWallet?: boolean;
  compensa?: boolean;
}

/**
 * Botón "Retiro socio" (12/11/2026, pedido de Leo). El retiro va a la cuenta operativa de retiros, en positivo, con el socio en el
 * concepto: suma a Retiros de socios y baja el Saldo después de retiros sin tocar la deuda del socio (y mueve Wallet si se pide). Con
 * "Compensación", además se carga una Compensación por el mismo monto en negativo en la cuenta del socio (le baja la deuda), vinculada al
 * retiro para poder deshacer las dos juntas.
 */
export async function crearRetiroSocio(input: RetiroSocioInput, createdBy?: string | null) {
  await asegurarVinculo();
  const monto = Math.abs(Number(input.monto));
  if (!monto) throw new Error("Poné el monto del retiro.");
  if (!input.concepto.trim()) throw new Error("El concepto es obligatorio.");
  const socioR = await pool.query(`SELECT id, name, kind FROM partner_accounts WHERE id = $1 AND active = true`, [input.socioAccountId]);
  const socio = socioR.rows[0];
  if (!socio) throw new Error("No se encontró la cuenta del socio.");
  if (socio.kind === "OPERATIVA") throw new Error("El retiro socio se hace desde la cuenta de un socio, no desde una cuenta operativa.");
  const retirosR = await pool.query(
    `SELECT id FROM partner_accounts WHERE active = true AND kind = 'OPERATIVA' AND name ILIKE '%retiro%' ORDER BY created_at LIMIT 1`
  );
  if (!retirosR.rows[0]) throw new Error('Falta la cuenta operativa "Retiros de socios": creala desde "+ Nueva cuenta" (tipo Operativa).');

  const retiro = await crearMovimiento(
    {
      accountId: retirosR.rows[0].id,
      category: "RETIRO",
      concept: `Retiro socio · ${socio.name} — ${input.concepto.trim()}`,
      amount: monto,
      entryDate: input.entryDate,
      notes: input.notes,
      moveWallet: !!input.moveWallet,
    },
    createdBy
  );
  if (input.compensa) {
    try {
      await pool.query(
        `INSERT INTO partner_account_entries (id, account_id, category, concept, amount, entry_date, notes, vinculado_a)
         VALUES ($1,$2,'COMPENSACION',$3,$4,COALESCE($5, CURRENT_DATE),$6,$7)`,
        [newId("pentry"), socio.id, `Compensación por retiro socio — ${input.concepto.trim()}`, -monto, input.entryDate || null, input.notes?.trim() || null, retiro.id]
      );
    } catch (err) {
      // Sin la compensación no se deja el retiro a medias.
      await eliminarMovimiento(retiro.id, createdBy);
      throw err;
    }
  }
  return retiro;
}

/**
 * Deshacer un retiro (12/11/2026, pedido de Leo: "necesito poder tirar para atrás un retiro de socios"). Borra el retiro, revierte su
 * movimiento en Wallet si lo tenía (eliminarMovimiento) y borra la Compensación que haya generado en la cuenta del socio.
 */
export async function deshacerRetiro(id: string, createdBy?: string | null) {
  await asegurarVinculo();
  const r = await pool.query(`SELECT id, category FROM partner_account_entries WHERE id = $1`, [id]);
  if (!r.rows[0]) throw new Error("No se encontró ese retiro (puede que ya se haya deshecho).");
  if (r.rows[0].category !== "RETIRO") throw new Error("Ese movimiento no es un retiro.");
  const vinculados = await pool.query(`SELECT id FROM partner_account_entries WHERE vinculado_a = $1`, [id]);
  for (const v of vinculados.rows) await eliminarMovimiento(v.id, createdBy);
  await eliminarMovimiento(id, createdBy);
  return { compensacionesBorradas: vinculados.rows.length };
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
function toFecha(d: string | Date): string {
  return new Date(d).toISOString().slice(0, 10);
}

export interface GananciaHistoricaAjusteInput {
  amount: number; // libre, +/- -- normalmente positivo (ganancia de antes de usar el sistema)
  concept: string;
  notes?: string;
}

// Ajustes a "Ganancia operativa histórica" (ver comentario en schema.sql) -- para arrancar ese
// número desde un total viejo (planilla pre-sistema) sin tocar el cálculo en vivo de los cierres
// reales que comparten Resumen ejecutivo / Resumen por club / Resumen financiero.
export async function listGananciaHistoricaAjustes() {
  const r = await pool.query(`SELECT * FROM ganancia_operativa_ajustes_historicos ORDER BY created_at DESC`);
  return r.rows;
}

export async function crearGananciaHistoricaAjuste(input: GananciaHistoricaAjusteInput, createdBy?: string) {
  if (!input.concept.trim()) throw new Error("El concepto es obligatorio.");
  if (!(input.amount !== 0)) throw new Error("El monto no puede ser 0.");
  const id = newId("ghaj");
  const r = await pool.query(
    `INSERT INTO ganancia_operativa_ajustes_historicos (id, amount, concept, notes, created_by)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [id, input.amount, input.concept.trim(), input.notes?.trim() || null, createdBy || null]
  );
  return r.rows[0];
}

export async function editarGananciaHistoricaAjuste(id: string, input: Partial<GananciaHistoricaAjusteInput>) {
  if (input.amount !== undefined && input.amount === 0) throw new Error("El monto no puede ser 0.");
  const r = await pool.query(
    `UPDATE ganancia_operativa_ajustes_historicos SET
       amount = COALESCE($1, amount),
       concept = COALESCE($2, concept),
       notes = CASE WHEN $3::boolean THEN $4 ELSE notes END,
       updated_at = now()
     WHERE id = $5 RETURNING *`,
    [input.amount ?? null, input.concept?.trim() || null, input.notes !== undefined, input.notes?.trim() || null, id]
  );
  if (!r.rows[0]) throw new Error("No se encontró ese ajuste.");
  return r.rows[0];
}

// Borrado real -- control 100% pedido explícitamente por el usuario, mismo criterio que el
// resto de este módulo.
export async function eliminarGananciaHistoricaAjuste(id: string) {
  const r = await pool.query(`DELETE FROM ganancia_operativa_ajustes_historicos WHERE id = $1 RETURNING id`, [id]);
  if (r.rowCount === 0) throw new Error("No se encontró ese ajuste.");
}

/**
 * Agregados estilo "CONTROL_GANANCIAS" de la planilla — pero la ganancia operativa sale en vivo
 * de nuestros propios weekly_closings (todas las semanas con cierre real, no solo la última) en
 * vez de un histórico pegado a mano; los retiros/gastos/ajustes SÍ son manuales, cargados como
 * movimientos de cuenta con la categoría correspondiente, sin importar a qué cuenta pertenezcan.
 *
 * IMPORTANTE (01/10/2026, bug reportado por Leo: esta pantalla mostraba US$10.948,35 de
 * "Ganancia operativa histórica" y ese número no coincidía con nada de Resumen financiero):
 * antes esto sumaba "rake_total - rakeback - rebate" directo de weekly_closings — una cuenta
 * vieja, propia de esta pantalla, DISTINTA a la que ya usan Resumen ejecutivo / Resumen por
 * club / Resumen financiero (getResumenClubSemanal: rake*ratio del club - rakeback + ganancia
 * de rodeo del club + ingreso por ventas + tasa semanal fija, con el override de Tiny). Esa
 * cuenta vieja ni aplicaba el ratio del club al rake, ni sumaba rodeo/ventas/tasa fija, y de
 * paso contaba semanas en BORRADOR (no solo aplicadas/corregidas). Ahora reusa
 * getResumenClubSemanal — la MISMA cuenta que ya usan esas pantallas — para que nunca vuelva a
 * mostrar un número distinto al de ahí.
 */
export async function getAgregadosSocios() {
  await asegurarColumnaComisionSocios();
  const clubesSemana = await pool.query(
    `SELECT DISTINCT club_id, week_start FROM weekly_closings WHERE status IN ('APLICADO','CORREGIDO')`
  );
  const resumenes = await Promise.all(
    clubesSemana.rows.map((r) => getResumenClubSemanal(r.club_id, toFecha(r.week_start)))
  );
  const gananciaCierres = resumenes.reduce((s, r) => s + (r ? Number(r.gananciaNeta) : 0), 0);

  // Ajustes históricos (planilla pre-sistema, ver tabla ganancia_operativa_ajustes_historicos) --
  // se suman arriba del cálculo en vivo SOLO acá, nunca en getResumenClubSemanal.
  const ajustesHistoricos = await pool.query(
    `SELECT COALESCE(SUM(amount), 0) as total FROM ganancia_operativa_ajustes_historicos`
  );
  const gananciaOperativa = round2(gananciaCierres + Number(ajustesHistoricos.rows[0].total));

  const porCategoria = await pool.query(
    `SELECT category, COALESCE(SUM(${MONTO_CATEGORIA_SQL}), 0) as total
     FROM partner_account_entries
     WHERE category IN ('RETIRO','GASTO','AJUSTE')
     GROUP BY category`
  );
  const totales: Record<string, number> = { RETIRO: 0, GASTO: 0, AJUSTE: 0 };
  for (const row of porCategoria.rows) totales[row.category] = Number(row.total);

  // Historial de Retiros de socios agrupado por cuenta (12/11/2026, pedido de Leo, mismo panel del mockup 91). Un Retiro en negativo es un
  // "Retiro socio" (baja la deuda); en positivo, un retiro común. Para el total cuentan los dos en valor absoluto (MONTO_CATEGORIA_SQL).
  const retirosR = await pool.query(
    `SELECT e.id, e.account_id, pa.name AS account_name, pa.kind, e.concept, e.amount, e.entry_date, e.notes, e.treasury_adjustment_id,
            ta.status AS wallet_status
     FROM partner_account_entries e JOIN partner_accounts pa ON pa.id = e.account_id
     LEFT JOIN treasury_adjustments ta ON ta.id = e.treasury_adjustment_id
     WHERE e.category = 'RETIRO'
     ORDER BY e.entry_date DESC, e.created_at DESC`
  );
  // Un retiro cargado en una cuenta operativa (la de "Retiros de socios") se agrupa con el socio que nombra: el botón Retiro socio guarda
  // "Retiro socio · <socio> — <concepto>"; los viejos (ej. "Fede migracion") empiezan con el nombre del socio.
  await asegurarVinculo();
  const compR = await pool.query(`SELECT vinculado_a, SUM(-amount) AS monto FROM partner_account_entries WHERE vinculado_a IS NOT NULL GROUP BY vinculado_a`);
  const compensado = new Map<string, number>(compR.rows.map((c) => [c.vinculado_a as string, Number(c.monto)]));
  const personalesR = await pool.query(`SELECT id, name FROM partner_accounts WHERE active = true AND kind <> 'OPERATIVA'`);
  const personales = personalesR.rows.map((p) => ({ id: p.id as string, name: String(p.name), key: String(p.name).trim().toLowerCase() }));
  const porCuenta = new Map<string, { accountId: string; nombre: string; operativa: boolean; total: number; retiros: any[] }>();
  for (const r of retirosR.rows) {
    const monto = Number(r.amount);
    let concepto = String(r.concept);
    let retiroSocio = monto < 0;
    let grupoId = r.account_id as string;
    let grupoNombre = r.account_name as string;
    let operativa = r.kind === "OPERATIVA";
    if (operativa) {
      const m = concepto.match(/^Retiro socio · (.+?) — (.*)$/);
      const nombre = m ? m[1].trim().toLowerCase() : null;
      const socio = nombre
        ? personales.find((p) => p.key === nombre)
        : personales.find((p) => concepto.trim().toLowerCase().startsWith(p.key + " ") || concepto.trim().toLowerCase() === p.key);
      if (m) { concepto = m[2] || "Retiro socio"; retiroSocio = true; }
      if (socio) { grupoId = socio.id; grupoNombre = socio.name; operativa = false; }
      else if (m) { grupoId = "socio:" + nombre; grupoNombre = m[1].trim(); operativa = false; }
    }
    let g = porCuenta.get(grupoId);
    if (!g) {
      g = { accountId: grupoId, nombre: grupoNombre, operativa, total: 0, retiros: [] };
      porCuenta.set(grupoId, g);
    }
    g.total = round2(g.total + Math.abs(monto));
    g.retiros.push({ id: r.id, concepto, monto: Math.abs(monto), retiroSocio, fecha: toFecha(r.entry_date), notas: r.notes, wallet: r.treasury_adjustment_id != null, walletRevertido: r.wallet_status === "REVERTIDO", compensado: compensado.get(r.id) ?? 0 });
  }
  const retirosPorSocio = Array.from(porCuenta.values()).sort((a, b) => Number(a.operativa) - Number(b.operativa) || b.total - a.total);

  const gananciaNeta = round2(gananciaOperativa - totales.GASTO + totales.AJUSTE);
  // Sueldo de Manos: se descuenta una sola vez, el de cada período cerrado (no cuando se paga).
  const sueldosManos = round2(await totalSueldosPeriodosCerrados());
  const gananciaDisponibleSocios = round2(gananciaNeta - sueldosManos);
  const saldoDespuesRetiros = round2(gananciaDisponibleSocios - totales.RETIRO);

  return {
    gananciaOperativaHistorica: gananciaOperativa,
    retirosSocios: totales.RETIRO,
    retirosPorSocio,
    gastosOperativos: totales.GASTO,
    ingresosAjustes: totales.AJUSTE,
    gananciaNetaHistorica: gananciaNeta,
    sueldosManos,
    gananciaDisponibleSocios,
    saldoDespuesRetiros,
  };
}
