import { Router } from "express";
import { asegurarSchemaSuperAgencias, resumenSuperAgencias } from "../repo/superAgencias.js";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { listAllBalances, listSaldoFinancieroPorAgenteClub, getSaldoHistorico } from "../repo/ledger.js";
import { getRakebackPendienteEnFechas } from "../repo/rakebackPendiente.js";
import { getAdelantoRakebackEnFechas } from "../repo/advances.js";
import { listClosings } from "../repo/closings.js";
import { registrarAjusteTesoreria, registrarPaseEntreCuentas, revertirAjusteTesoreria } from "../repo/treasury.js";
import { listarComisionesReferidos, pagarComisionesReferido } from "../repo/supervisorReferidos.js";
import { requireAuth, requireAdmin, type AuthedRequest } from "../lib/auth.js";
import { getResumenClubSemanal, listSemanasConCierres, upsertClubWeeklyExtras } from "../repo/clubResumen.js";
import { aplicarCierresAutomaticosParaClub } from "../repo/proveedores.js";
import { getResumenTinyExtra, guardarTinyRebateUnion } from "../repo/tinyResumen.js";
import { getResumenFinanciero, computeGananciaCierresYBancadosPorSemanas } from "../repo/resumenFinanciero.js";
import { agentesEnCuentasDeSupervisor, listCuentasParaResumen } from "../repo/supervisores.js";

// club_id de la fila que junta lo de las cuentas de supervisores en "Saldo neto por club" (un supervisor tiene un solo
// saldo de fichas, no por club): el front la dibuja pero no abre movimientos al tocarla.
const CLUB_CUENTAS_SUPERVISORES = "__cuentas_supervisores__";

export const dashboardRouter = Router();

// "Fichas" real de un balance para PREPAGO = balances.amount + fichas ganadas en mesas
// (24/09/2026, pedido de Leo: los KPIs de arriba -- "Agentes nos deben"/"Debemos a agentes" --
// tenían que mostrar 392.33 en vez de 2011.71 para un caso PREPAGO, porque sumaban
// b.amount crudo en vez de la fórmula completa que ya se usa en el desglose de abajo y en
// la tabla de Resumen (ver web/src/pages/Resumen.tsx fichasTotal). Mismo criterio acá, para que
// el total grande siempre coincida con la suma del desglose Win/Lose + Prepago.
function fichasTotal(b: any): number {
  if (b.system === "PREPAGO") return Number(b.amount) + Number(b.total_fichas_ganadas_mesas || 0);
  return Number(b.amount);
}

dashboardRouter.get("/resumen", requireAuth, requireAdmin, async (_req, res) => {
  // RENDIMIENTO (30/11/2026): las lecturas de este endpoint se hacían una tras otra (~15 awaits
  // en serie). Ahora van en dos tandas con Promise.all: (1) todo lo que no depende de nada, y
  // (2) lo que necesita algo de la tanda 1 (enCuentaSup, la semana de gananciaSemana, las
  // semanas limpias). Son las mismas queries con los mismos parámetros, así que la respuesta es
  // idéntica; solo cambia que no se esperan entre sí. El pool tiene max 3 conexiones en
  // producción: lo que no entra espera turno en la cola del pool, no se pierde.
  const [
    enCuentaSup,
    cuentas,
    todosLosBalances,
    saldoFinanciero,
    clubsCount,
    agentsCount,
    garantias,
    adelantos,
    gananciaSemana,
    wallet,
    semanasLimpiasHistorico,
  ] = await Promise.all([
    // 21/10/2026 (pedido de Leo: las tablas del Resumen tienen que reflejar los saldos de Supervisores y Agentes): los agentes que
    // están dentro de la cuenta de un supervisor ya no se cuentan por separado -- su saldo es el de la cuenta, que va en
    // "cuentas" y en la fila "Supervisores" de Saldo neto por club. Los agentes con cuenta propia siguen acá: sus fichas
    // por club se reflejan en balances, así que coinciden con su cuenta.
    agentesEnCuentasDeSupervisor(),
    listCuentasParaResumen(),
    listAllBalances(),

    // KPI financiero "Agentes nos deben"/"Debemos a agentes" (30/09/2026, corrección confirmada
    // por Leo -- ver repo/ledger.ts listSaldoFinancieroPorAgenteClub): YA NO se calcula con
    // fichasTotal(balances) -- ese cálculo mezclaba fichas operativas de WIN_LOSE (que no son del
    // agente) con lo que de verdad se le debe. Ahora se arma primero el saldo financiero NETO por
    // agente+club (PREPAGO: fichas reales + pendiente; WIN_LOSE: solo pendiente) y RECIÉN
    // DESPUÉS se clasifica en nos deben / debemos -- nunca sumar positivos y negativos por
    // separado antes de netear. web/src/pages/Resumen.tsx usa el mismo array (saldoFinanciero,
    // más abajo en la respuesta) para su desglose Win/Lose vs Prepago, así los dos lados
    // (backend y frontend) muestran siempre el mismo total -- no hay una segunda fórmula del
    // lado del cliente que se pueda desincronizar.
    listSaldoFinancieroPorAgenteClub(),

    pool.query(`SELECT COUNT(*)::int as n FROM clubs WHERE active = true`),
    pool.query(`SELECT COUNT(*)::int as n FROM agents WHERE active = true`),

    // Garantías: monto activo pendiente (amount - consumed) por agente. Se muestran aparte
    // del saldo de fichas/saldo-pendiente (igual que en la planilla, que las separa por
    // "Concepto") para poder comparar el total general contra la planilla sin mezclar cosas.
    pool.query(
      `SELECT COALESCE(SUM(amount - consumed), 0) as pendiente, COUNT(*)::int as cantidad
       FROM guarantees WHERE active = true`
    ),

    // Adelantos de rakeback: mismo criterio que garantías (separados del saldo operativo,
    // BIT-034), pero por agente+club — ver repo/advances.ts. kind='RAKEBACK' (01/10/2026, caso
    // cajerouy): un adelanto kind='FICHAS_PENDIENTE' ya está restado de balances.amount (ver
    // deltaParaBalance en repo/ledger.ts, y la nota en catalog.ts /agents/:id/cuenta) -- sin este
    // filtro este KPI sumaba esa deuda DE NUEVO sobre "agentesNosDeben" (que ya la trae adentro
    // del balance negativo), inflando "porCobrar" más abajo.
    pool.query(
      `SELECT COALESCE(SUM(amount - consumed), 0) as pendiente, COUNT(*)::int as cantidad
       FROM rakeback_advances WHERE active = true AND kind = 'RAKEBACK'`
    ),

    // Ganancia / rake de la última semana con cierre REAL cargado (no de los cierres
    // "RECONSTRUIDO_SIN_DESGLOSE" — esos tienen rake_total/rakeback en 0 porque no son datos
    // reales, así que si se los dejara entrar acá la ganancia mostrada sería falsa). Ganancia =
    // lo que efectivamente nos quedó del rake, después de devolver rakeback y rebate a los
    // agentes — equivalente a "GANANCIA SEMANAL" de la planilla, pero calculado en vivo desde
    // nuestros propios cierres en vez de una celda pegada a mano.
    pool.query(
      `SELECT wc.week_start, wc.week_end,
              COALESCE(SUM(wc.rake_total), 0) as rake_total,
              COALESCE(SUM(wc.rake_total - wc.rakeback - wc.rebate), 0) as ganancia
       FROM weekly_closings wc
       WHERE wc.status <> 'REVERTIDO'
         AND NOT EXISTS (
           SELECT 1 FROM weekly_closings wc2
           WHERE wc2.week_start = wc.week_start AND wc2.status <> 'REVERTIDO'
             AND wc2.rule_applied = 'RECONSTRUIDO_SIN_DESGLOSE'
         )
       GROUP BY wc.week_start, wc.week_end
       ORDER BY wc.week_end DESC
       LIMIT 1`
    ),

    // Wallet (tesorería) neta: mismo cálculo que /tesoreria, para poder mostrar el saldo de
    // wallet junto al resto de los KPIs ejecutivos sin tener que ir a otra pantalla.
    pool.query(
      `SELECT COALESCE(SUM(CASE WHEN direction='INGRESO' THEN amount ELSE -amount END), 0) as neto
       FROM (
         SELECT direction, amount FROM treasury_entries WHERE ledger = 'WALLET_MANOS'
         UNION ALL
         SELECT direction, amount FROM treasury_adjustments WHERE ledger = 'WALLET_MANOS'
       ) t`
    ),

    // Últimas 8 semanas "limpias" (mismo criterio que arriba: si una semana tiene algún cierre
    // RECONSTRUIDO_SIN_DESGLOSE se descarta entera, no solo esa fila) — para el gráfico de
    // tendencia del Resumen. Chico a propósito: es un vistazo rápido, no reemplaza Cierres.
    // FIX 05/10/2026 (item 1 del análisis de Resumen, confirmado por Leo): esta query calculaba
    // la ganancia de cada semana con la fórmula genérica rake-rakeback-rebate -- la misma fórmula
    // "vieja" que "Ganancia de la semana" tenía antes del fix del 24/09/2026, que no respeta el
    // ratio de plataforma propio de cada club y que ignora lo que aporta Bancado esa semana. Por
    // eso el gráfico de tendencia y la variación semana a semana podían no coincidir con la
    // "Ganancia de la semana" de los KPIs de arriba. Ahora usa la misma fórmula oficial que ya
    // usan el período de ganancias (profitPeriods.ts) y el resto de Resumen --
    // computeGananciaCierresYBancadosPorSemanas -- semana por semana (la función suma TODO el
    // array de semanas que recibe junto, así que para tener el desglose por semana hay que
    // llamarla una vez por cada una).
    pool.query(
      `SELECT DISTINCT wc.week_start, wc.week_end
       FROM weekly_closings wc
       WHERE wc.status <> 'REVERTIDO'
         AND NOT EXISTS (
           SELECT 1 FROM weekly_closings wc2
           WHERE wc2.week_start = wc.week_start AND wc2.status <> 'REVERTIDO'
             AND wc2.rule_applied = 'RECONSTRUIDO_SIN_DESGLOSE'
         )
       ORDER BY wc.week_start DESC
       LIMIT 8`
    ),
  ]);

  const balances = todosLosBalances.filter((b: any) => !enCuentaSup.includes(b.agent_id));
  const totalAFavorAgentes = saldoFinanciero.filter((f) => f.saldoFinanciero > 0).reduce((s, f) => s + f.saldoFinanciero, 0);
  const totalAFavorNuestro = saldoFinanciero.filter((f) => f.saldoFinanciero < 0).reduce((s, f) => s + f.saldoFinanciero, 0);

  const semanaGanancia = gananciaSemana.rows[0];

  // Tanda 2: lo que depende de la tanda 1, también en paralelo entre sí.
  const [porClub, porClubPorSistema, resultadoPorClub, historicoSemanal] = await Promise.all([
    // FIX 05/10/2026 (bug encontrado en análisis, confirmado por Leo): esta query sumaba
    // balances.amount crudo -- para un agente PREPAGO eso es INCOMPLETO, falta sumarle
    // total_fichas_ganadas_mesas (el resultado de mesas de sus cierres semanales, que a propósito
    // nunca toca balances.amount -- ver repo/ledger.ts listAllBalances y fichasTotal() en
    // web/src/pages/Resumen.tsx). Antes de este fix, un club con agentes Prepago con fichas
    // ganadas en mesa mostraba acá un "saldo neto" que no coincidía con sumar a mano la columna
    // Fichas de la tabla "Saldos por agente y club" de la misma pantalla -- mismo tipo de bug que
    // Leo encontró el 30/09/2026 en Agentes (saldo_total), corregido ahí pero no acá. Mismo patrón
    // de JOIN LATERAL que listAllBalances, para no reimplementar la fórmula con otra forma.
    pool.query(
      `SELECT c.id as club_id, c.name as club, COUNT(DISTINCT b.agent_id) as agentes,
              COALESCE(SUM(b.amount + COALESCE(mesas.total_fichas_ganadas_mesas, 0)),0) as saldo_neto
       FROM clubs c
       LEFT JOIN balances b ON b.club_id = c.id AND NOT (b.agent_id = ANY($1::text[]))
       LEFT JOIN LATERAL (
         SELECT COALESCE(SUM(wc.result), 0) as total_fichas_ganadas_mesas
         FROM weekly_closings wc
         WHERE wc.agent_id = b.agent_id AND wc.club_id = b.club_id AND wc.status <> 'REVERTIDO'
           AND wc.system = 'PREPAGO'
       ) mesas ON true
       GROUP BY c.id, c.name ORDER BY c.name`,
      [enCuentaSup]
    ),

    // Mismo "Saldo neto por club", pero separado por sistema (24/09/2026, pedido de Leo). El
    // sistema de un balance no se guarda en la tabla balances (no es un dato snapshot -- un
    // balance es la foto ACTUAL, no de un momento puntual), así que se resuelve en vivo con el
    // mismo criterio que en todo el resto del sistema: el deal vigente agente↔club si existe, si
    // no el default_system del agente (ver repo/catalog.ts resolverConfigVigente / repo/
    // accountStock.ts listRaw). Solo entran clubes que SÍ tienen algún balance distinto de 0 con
    // ese sistema -- un club sin nada no aparece en ninguna de las dos listas, igual que ya hace
    // Stock consolidado con "Sin cuentas con este sistema".
    // FIX 05/10/2026 (item 2/3 del análisis de Resumen, mismo bug y mismo fix que porClub arriba):
    // sumaba b.amount crudo, así que un agente PREPAGO con fichas ganadas en mesa pero
    // balances.amount = 0 quedaba afuera de las dos listas (ni nos debe ni le debemos) y además
    // el saldo neto por sistema no coincidía con porClub. Mismo JOIN LATERAL que arriba, y el
    // WHERE ahora filtra por el total YA sumado (amount + mesas), no por amount solo -- si no,
    // seguía desapareciendo ese caso.
    pool.query(
      `SELECT c.id as club_id, c.name as club,
              COALESCE(
                (SELECT d.system FROM agent_club_deals d
                 WHERE d.agent_id = b.agent_id AND d.club_id = b.club_id AND d.valid_to IS NULL
                 ORDER BY d.valid_from DESC LIMIT 1),
                a.default_system
              ) as system,
              COUNT(DISTINCT b.agent_id) as agentes,
              COALESCE(SUM(b.amount + COALESCE(mesas.total_fichas_ganadas_mesas, 0)),0) as saldo_neto
       FROM balances b
       JOIN clubs c ON c.id = b.club_id
       JOIN agents a ON a.id = b.agent_id
       LEFT JOIN LATERAL (
         SELECT COALESCE(SUM(wc.result), 0) as total_fichas_ganadas_mesas
         FROM weekly_closings wc
         WHERE wc.agent_id = b.agent_id AND wc.club_id = b.club_id AND wc.status <> 'REVERTIDO'
           AND wc.system = 'PREPAGO'
       ) mesas ON true
       WHERE (b.amount + COALESCE(mesas.total_fichas_ganadas_mesas, 0)) <> 0
         AND NOT (b.agent_id = ANY($1::text[]))
       GROUP BY c.id, c.name, system
       ORDER BY c.name, system`,
      [enCuentaSup]
    ),

    // "Resultado por club" (equivalente a la tabla del mismo nombre en DASHBOARD_EJECUTIVO de la
    // planilla) — misma semana "limpia" de arriba, pero desglosado por club en vez de sumado en
    // un total único. A diferencia de la planilla (que arma esto pegando valores a mano en
    // RESUMEN_GENERAL — encontramos que ese pegado se olvidó del todo del club TINY y dejó una
    // fila de X-Poker vieja/inconsistente), esto sale en vivo de nuestros propios cierres, así
    // que nunca le puede faltar un club ni quedar con un número de otra semana.
    //
    // "ganancia" de cada fila es la GANANCIA NETA real del club (misma fórmula que "Resumen por
    // club": rake × ratio de plataforma del club − rakeback, más Rodeo Club + Ingreso por ventas
    // + tasa semanal fija) — no el cálculo genérico rake−rakeback−rebate de antes, que ignoraba
    // el ratio propio de cada club y esos tres datos. La "Ganancia de la semana" de los KPIs de
    // arriba es la suma de esta ganancia neta de todos los clubes de la semana (ver más abajo).
    // Los clubes se resuelven en paralelo (getResumenClubSemanal es solo lectura) y se mantiene
    // el orden de clubesSemana antes del sort final, igual que el for en serie de antes.
    (async () => {
      if (!semanaGanancia) return [] as any[];
      const clubesSemana = await pool.query(
        `SELECT DISTINCT wc.club_id FROM weekly_closings wc
         WHERE wc.status <> 'REVERTIDO' AND wc.week_start = $1 AND wc.week_end = $2`,
        [semanaGanancia.week_start, semanaGanancia.week_end]
      );
      const resumenes = await Promise.all(
        clubesSemana.rows.map(({ club_id }) => getResumenClubSemanal(club_id, semanaGanancia.week_start))
      );
      const filas: any[] = [];
      for (const r of resumenes) {
        if (!r) continue;
        filas.push({
          club_id: r.clubId,
          club_name: r.clubName,
          rake_total: r.rakeTotal,
          ganancia: r.gananciaNeta,
          cierre_agentes: r.cierreTotalAgentes,
          // Desglose por sistema (24/09/2026, pedido de Leo: "necesito que separemos los
          // win/lose de los prepagos", también en el Resumen de Operación) -- ver el comentario
          // en repo/clubResumen.ts sobre qué SÍ se puede separar (rake/ganancia por
          // rake/cierre, por agente) y qué no (rodeo del club, ventas, tasa fija, y el
          // override de Tiny, que quedan como "otros ingresos del club" sin dividir).
          rake_total_win_lose: r.rakeTotalWinLose,
          rake_total_prepago: r.rakeTotalPrepago,
          ganancia_win_lose: r.gananciaPorRakeWinLose,
          ganancia_prepago: r.gananciaPorRakePrepago,
          cierre_agentes_win_lose: r.cierreTotalAgentesWinLose,
          cierre_agentes_prepago: r.cierreTotalAgentesPrepago,
        });
      }
      return filas;
    })(),

    Promise.all(
      semanasLimpiasHistorico.rows.map(async (r) => {
        const { gananciaOperativa } = await computeGananciaCierresYBancadosPorSemanas([r.week_start]);
        return { week_start: r.week_start, week_end: r.week_end, ganancia: gananciaOperativa };
      })
    ),
  ]);

  const supPrepago = cuentas.filter((c) => c.tipo === "SUPERVISOR" && c.system === "PREPAGO");
  const fichasSupervisores = Math.round(supPrepago.reduce((s, c) => s + c.fichas, 0) * 100) / 100;
  const filasSupervisores =
    Math.abs(fichasSupervisores) > 0.004
      ? [{ club_id: CLUB_CUENTAS_SUPERVISORES, club: "Supervisores (cuentas, sin club)", agentes: supPrepago.length, saldo_neto: fichasSupervisores }]
      : [];

  resultadoPorClub.sort((a, b) => a.club_name.localeCompare(b.club_name));
  const gananciaNetaSemana = resultadoPorClub.reduce((s, c) => s + Number(c.ganancia), 0);
  const gananciaNetaSemanaWinLose = resultadoPorClub.reduce((s, c) => s + Number(c.ganancia_win_lose), 0);
  const gananciaNetaSemanaPrepago = resultadoPorClub.reduce((s, c) => s + Number(c.ganancia_prepago), 0);
  const rakeSemanaWinLose = resultadoPorClub.reduce((s, c) => s + Number(c.rake_total_win_lose), 0);
  const rakeSemanaPrepago = resultadoPorClub.reduce((s, c) => s + Number(c.rake_total_prepago), 0);

  res.json({
    kpis: {
      agentesNosDeben: Math.abs(totalAFavorNuestro),
      debemosAAgentes: totalAFavorAgentes,
      clubesActivos: clubsCount.rows[0].n,
      agentesActivos: agentsCount.rows[0].n,
      garantiasPendientes: Number(garantias.rows[0].pendiente),
      garantiasCantidad: garantias.rows[0].cantidad,
      adelantosPendientes: Number(adelantos.rows[0].pendiente),
      adelantosCantidad: adelantos.rows[0].cantidad,
      saldoWallet: Number(wallet.rows[0].neto),
      gananciaSemana: gananciaSemana.rows[0] ? gananciaNetaSemana : null,
      rakeSemana: gananciaSemana.rows[0] ? Number(gananciaSemana.rows[0].rake_total) : null,
      gananciaSemanaInicio: gananciaSemana.rows[0]?.week_start ?? null,
      gananciaSemanaFin: gananciaSemana.rows[0]?.week_end ?? null,
      // Win/Lose vs Prepago (24/09/2026, pedido de Leo) -- ganancia/rake atribuibles a cada
      // sistema, sumado desde resultadoPorClub (ver ahí qué queda sin dividir: rodeo del club,
      // ventas, tasa fija, override de Tiny). gananciaSemanaWinLose + gananciaSemanaPrepago NO
      // suma exacto gananciaSemana salvo que ningún club tenga esos "otros ingresos" -- la
      // diferencia es justamente eso, no un error.
      gananciaSemanaWinLose: gananciaSemana.rows[0] ? gananciaNetaSemanaWinLose : null,
      gananciaSemanaPrepago: gananciaSemana.rows[0] ? gananciaNetaSemanaPrepago : null,
      rakeSemanaWinLose: gananciaSemana.rows[0] ? rakeSemanaWinLose : null,
      rakeSemanaPrepago: gananciaSemana.rows[0] ? rakeSemanaPrepago : null,
    },
    porClub: [...porClub.rows, ...filasSupervisores],
    porClubPorSistema: [...porClubPorSistema.rows, ...filasSupervisores.map((f) => ({ ...f, system: "PREPAGO" }))],
    cuentas,
    resultadoPorClub,
    historicoSemanal: historicoSemanal.reverse(),
    balances,
    // (30/09/2026) Para el desglose Win/Lose vs Prepago de los KPIs financieros en
    // web/src/pages/Resumen.tsx -- ver comentario más arriba, mismo array usado para el total
    // grande de arriba (agentesNosDeben/debemosAAgentes).
    saldoFinanciero,
  });
});

dashboardRouter.get("/cierres", requireAuth, requireAdmin, async (req, res) => {
  const week = typeof req.query.week === "string" ? req.query.week : undefined;
  res.json(await listClosings(week));
});

// includeInactive=true: también trae los dados de baja (atenuados en la UI) — "dar de baja"
// nunca borra nada, pero sin este flag el agente desaparecía de la lista sin forma de volver a
// verlo, reactivarlo o borrarlo de verdad si era un duplicado de prueba.
dashboardRouter.get("/agentes", requireAuth, requireAdmin, async (req, res) => {
  const includeInactive = req.query.includeInactive === "true";
  await asegurarSchemaSuperAgencias();
  // saldo_total (30/09/2026, bug encontrado por Leo: este número no coincidía con la columna
  // "Fichas" de Resumen -> Saldos por agente y club, ej. E Carlos yba mostraba US$ 1.309,82 acá
  // pero US$ 0,05 en Resumen) -- este SUM(b.amount) crudo solo cuenta lo que movieron cargas/
  // descargas/ajustes manuales, y para un agente PREPAGO eso es INCOMPLETO: el resultado de
  // mesas de sus cierres semanales nunca toca balances.amount (queda aparte a propósito, ver
  // fichasTotal() en web/src/pages/Resumen.tsx y calcularSaldoFinanciero en repo/ledger.ts), así
  // que había que sumarlo acá también para que sea EL MISMO número que ya se ve en Resumen, no
  // uno "parecido". Para WIN_LOSE no cambia nada (el join de mesas da 0, weekly_closings.system
  // nunca es 'PREPAGO' para esos cierres).
  const r = await pool.query(
    `SELECT a.*, sa.name as super_agencia,
            -- Super agencias que valen en sus clubes (02/12/2026: pueden ser distintas por club). Sin deals vigentes, la general.
            CASE WHEN EXISTS (SELECT 1 FROM agent_club_deals d WHERE d.agent_id = a.id AND d.valid_to IS NULL)
                 THEN (SELECT COALESCE(array_agg(DISTINCT s2.name ORDER BY s2.name), '{}') FROM agent_club_deals d
                       LEFT JOIN agent_club_super_agencia sac ON sac.agent_id = d.agent_id AND sac.club_id = d.club_id
                       JOIN super_agencias s2 ON s2.id = (CASE WHEN sac.agent_id IS NOT NULL THEN sac.super_agencia_id ELSE a.super_agencia_id END)
                       WHERE d.agent_id = a.id AND d.valid_to IS NULL)
                 WHEN sa.name IS NOT NULL THEN ARRAY[sa.name] ELSE '{}' END as super_agencias,
            COALESCE(bal.saldo_balance,0) + COALESCE(mesas.total_mesas,0) as saldo_total,
            (SELECT amount FROM guarantees g WHERE g.agent_id = a.id AND g.active = true ORDER BY g.updated_at DESC LIMIT 1) as garantia_monto,
            (SELECT consumed FROM guarantees g WHERE g.agent_id = a.id AND g.active = true ORDER BY g.updated_at DESC LIMIT 1) as garantia_consumida
     FROM agents a
     LEFT JOIN super_agencias sa ON sa.id = a.super_agencia_id
     LEFT JOIN (SELECT agent_id, SUM(amount) as saldo_balance FROM balances GROUP BY agent_id) bal ON bal.agent_id = a.id
     LEFT JOIN (
       SELECT agent_id, SUM(result) as total_mesas FROM weekly_closings
       WHERE system = 'PREPAGO' AND status <> 'REVERTIDO'
       GROUP BY agent_id
     ) mesas ON mesas.agent_id = a.id
     ${includeInactive ? "" : "WHERE a.active = true"}
     ORDER BY a.active DESC, a.name`
  );
  res.json(r.rows);
});

// "Cómo quedan las super agencias" (02/12/2026, pedido de Leo): solo lectura, ver repo/superAgencias.ts.
dashboardRouter.get("/super-agencias", requireAuth, requireAdmin, async (req, res) => {
  const weekStart = typeof req.query.weekStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.weekStart) ? req.query.weekStart : undefined;
  res.json(await resumenSuperAgencias(weekStart));
});

// Módulo de bancados (punto 6 del documento de rediseño): memoria (deuda eterna) pendiente por
// agente+club, para ver de un vistazo qué bancados están "en rojo" con el rakeback.
dashboardRouter.get("/bancados", requireAuth, requireAdmin, async (_req, res) => {
  const r = await pool.query(
    `SELECT bd.agent_id, bd.club_id, bd.debt, bd.updated_at, a.name as agent_name, c.name as club_name,
            COALESCE(b.amount, 0) as saldo_agente_club
     FROM bancado_debts bd
     JOIN agents a ON a.id = bd.agent_id
     JOIN clubs c ON c.id = bd.club_id
     LEFT JOIN balances b ON b.agent_id = bd.agent_id AND b.club_id = bd.club_id
     WHERE a.active = true
     ORDER BY bd.debt DESC, a.name`
  );
  res.json(r.rows);
});

// Módulo de supervisores (punto 5 del documento de rediseño): jerarquía supervisor -> agentes
// a cargo, con el saldo propio del supervisor (incluye el rakeback centralizado que le llega
// vía cierres con rebate_destino=RAKEBACK_SUPERVISOR) y el detalle de cada agente a cargo.
dashboardRouter.get("/supervisores", requireAuth, requireAdmin, async (_req, res) => {
  const supervisores = await pool.query(
    `SELECT a.id, a.name, COALESCE(SUM(b.amount),0) as saldo_total
     FROM agents a
     LEFT JOIN balances b ON b.agent_id = a.id
     WHERE a.active = true AND a.account_type = 'SUPERVISOR'
     GROUP BY a.id, a.name
     ORDER BY a.name`
  );
  const agentesPorSupervisor = await pool.query(
    `SELECT a.id, a.name, a.supervisor, a.account_type, COALESCE(SUM(b.amount),0) as saldo_total
     FROM agents a
     LEFT JOIN balances b ON b.agent_id = a.id
     WHERE a.active = true AND a.supervisor IS NOT NULL AND a.supervisor <> ''
     GROUP BY a.id, a.name, a.supervisor, a.account_type
     ORDER BY a.supervisor, a.name`
  );
  const rakebackAcreditado = await pool.query(
    `SELECT wc.supervisor_agent_id, COALESCE(SUM(wc.rebate),0) as total
     FROM weekly_closings wc
     WHERE wc.supervisor_agent_id IS NOT NULL AND wc.status <> 'REVERTIDO'
     GROUP BY wc.supervisor_agent_id`
  );

  const result = supervisores.rows.map((s) => ({
    ...s,
    agentes: agentesPorSupervisor.rows.filter((a) => a.supervisor === s.name),
    rakeback_centralizado_acreditado: rakebackAcreditado.rows.find((r) => r.supervisor_agent_id === s.id)?.total ?? 0,
  }));

  // Agentes que tienen un supervisor cargado como texto pero que no matchea a ningún agente
  // con account_type=SUPERVISOR activo — esto es exactamente el caso que hoy bloqueamos al
  // aplicar un cierre con rebate_destino=RAKEBACK_SUPERVISOR, así que conviene que se vea acá.
  const nombresSupervisoresValidos = new Set(supervisores.rows.map((s) => s.name));
  const supervisoresInvalidos = agentesPorSupervisor.rows.filter((a) => !nombresSupervisoresValidos.has(a.supervisor));

  res.json({ supervisores: result, supervisoresInvalidos });
});

// Pantalla dedicada "Comisiones por referido" (18/09/2026): antes había que entrar a editar
// cada usuario supervisor en Usuarios y permisos para ver esto — quedaba incómodo para algo que
// se consulta seguido. Acá se ve TODO junto (todos los supervisores con comisión activa) y se
// puede pagar de una, cruzando el total contra Wallet.
dashboardRouter.get("/comisiones-referidos", requireAuth, requireAdmin, async (_req, res) => {
  res.json(await listarComisionesReferidos());
});

dashboardRouter.post("/comisiones-referidos/:userId/pagar", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const r = await pagarComisionesReferido(req.params.userId, req.user?.email ?? null);
    res.json(r);
  } catch (err: any) {
    res.status(400).json({ error: err.message || "No se pudo registrar el pago." });
  }
});

// Super agencia de cada deal (02/12/2026): la propia del club si la tiene (sa_propia = true, aunque sea "ninguna"), si no la general del agente.
const SA_DEAL = `(sac.agent_id IS NOT NULL) AS sa_propia,
  (CASE WHEN sac.agent_id IS NOT NULL THEN sac.super_agencia_id ELSE ag.super_agencia_id END) AS super_agencia_id,
  (SELECT name FROM super_agencias s WHERE s.id = (CASE WHEN sac.agent_id IS NOT NULL THEN sac.super_agencia_id ELSE ag.super_agencia_id END)) AS super_agencia_name`;
const SA_DEAL_JOIN = `JOIN agents ag ON ag.id = d.agent_id
  LEFT JOIN agent_club_super_agencia sac ON sac.agent_id = d.agent_id AND sac.club_id = d.club_id`;

dashboardRouter.get("/agentes/:id/deals", requireAuth, requireAdmin, async (req, res) => {
  await asegurarSchemaSuperAgencias();
  // FIX 05/10/2026 (pedido de Leo, item 4 del análisis de Administración): el versionado de
  // deals ya existía en el backend (upsertDeal cierra el deal anterior con valid_to en vez de
  // pisarlo), pero esta pantalla solo mostraba el vigente -- no había forma de ver qué % tenía
  // un agente antes. Con ?incluirHistorial=true se devuelven también los cerrados, del más
  // nuevo al más viejo; sin el parámetro el comportamiento queda idéntico al de siempre.
  const incluirHistorial = req.query.incluirHistorial === "true";
  const r = await pool.query(
    incluirHistorial
      ? `SELECT d.*, c.name as club_name, ${SA_DEAL} FROM agent_club_deals d JOIN clubs c ON c.id = d.club_id ${SA_DEAL_JOIN}
         WHERE d.agent_id = $1 ORDER BY c.name, d.valid_from DESC`
      : `SELECT d.*, c.name as club_name, ${SA_DEAL} FROM agent_club_deals d JOIN clubs c ON c.id = d.club_id ${SA_DEAL_JOIN}
         WHERE d.agent_id = $1 AND d.valid_to IS NULL ORDER BY c.name`,
    [req.params.id]
  );
  res.json(r.rows);
});

// Drill-down: historial de movimientos que arman un saldo. Filtra por agente y/o club
// (club matchea tanto origen como destino, para que una transferencia aparezca en ambos).
dashboardRouter.get("/movimientos", requireAuth, requireAdmin, async (req, res) => {
  const { agentId, clubId, type, desde, hasta } = req.query;
  const conditions: string[] = [];
  const values: any[] = [];
  let i = 1;

  if (typeof agentId === "string" && agentId) {
    conditions.push(`m.agent_id = $${i++}`);
    values.push(agentId);
  }
  if (typeof clubId === "string" && clubId) {
    conditions.push(`(m.club_id = $${i} OR m.club_destino_id = $${i})`);
    values.push(clubId);
    i++;
  }
  // (29/09/2026, pedido de Leo: "faltarian filtros para poder rastrear un movimiento") -- tipo y
  // rango de fechas, mismo criterio que el resto de los filtros de acá (todos opcionales, AND
  // entre sí).
  if (typeof type === "string" && type) {
    conditions.push(`m.type = $${i++}`);
    values.push(type);
  }
  if (typeof desde === "string" && desde) {
    conditions.push(`m.occurred_at::date >= $${i++}::date`);
    values.push(desde);
  }
  if (typeof hasta === "string" && hasta) {
    conditions.push(`m.occurred_at::date <= $${i++}::date`);
    values.push(hasta);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = Math.min(Number(req.query.limit) || 300, 1000);
  values.push(limit);

  const r = await pool.query(
    `SELECT m.*, a.name as agent_name, c.name as club_name, cd.name as club_destino_name
     FROM ledger_movements m
     JOIN agents a ON a.id = m.agent_id
     JOIN clubs c ON c.id = m.club_id
     LEFT JOIN clubs cd ON cd.id = m.club_destino_id
     ${where}
     ORDER BY m.occurred_at DESC
     LIMIT $${i}`,
    values
  );
  res.json(r.rows);
});

// Evolucion del saldo acumulado (30/09/2026, pedido de Leo: "ver como se va construyendo el
// saldo, con los dias que yo elija libremente -- no atado a la semana de cierre -- y poder
// sumar varios agentes juntos") -- ver getSaldoHistorico en repo/ledger.ts para el detalle del
// calculo. agentIds es obligatorio (uno o varios, separados por coma); clubId es opcional (si
// no se pasa, suma todos los clubes de esos agentes).
dashboardRouter.get("/movimientos/saldo-historico", requireAuth, requireAdmin, async (req, res) => {
  const { agentIds, clubId, desde, hasta } = req.query;
  const ids = typeof agentIds === "string" && agentIds ? agentIds.split(",").filter(Boolean) : [];
  if (ids.length === 0) {
    return res.status(400).json({ error: "Falta agentIds (al menos un agente)." });
  }
  const club = typeof clubId === "string" && clubId ? clubId : null;
  const d = typeof desde === "string" && desde ? desde : undefined;
  const h = typeof hasta === "string" && hasta ? hasta : undefined;
  try {
    const saldo = await getSaldoHistorico(ids, club, d, h);

    // Rakeback pendiente (30/09/2026, pedido de Leo: "necesito poder recrear ese valor... no
    // hay forma de que hagas la funcion del rakeback para saber lo que tienen pendiente" -- ver
    // getRakebackPendienteEnFechas en repo/rakebackPendiente.ts). Se suma AL LADO del saldo del
    // ledger, no adentro -- son dos cosas separadas en la base (ver comentario ahí), y mezclarlas
    // en un solo numero sin mostrar el desglose haria mas dificil, no mas facil, verificar que
    // este bien.
    const fechaAntes = d ? new Date(new Date(d + "T00:00:00Z").getTime() - 86400000).toISOString().slice(0, 10) : null;
    const fechaFinal = h || new Date().toISOString().slice(0, 10);
    const fechasBuckets = [...new Set([...saldo.porDia.map((f) => f.periodo), ...saldo.porSemana.map((f) => f.periodo)])];
    const fechasTotales = [...new Set([...(fechaAntes ? [fechaAntes] : []), fechaFinal, ...fechasBuckets])];

    // Adelanto de rakeback (30/09/2026, mismo pedido): plata YA entregada a cuenta de rakeback
    // futuro -- resta de lo que en definitiva se le debe al agente (ver
    // getAdelantoRakebackEnFechas en repo/advances.ts, que ya excluye los adelantos de FICHAS
    // porque esos ya están adentro del saldo del ledger).
    const [pendientePorFecha, adelantoPorFecha] = await Promise.all([
      getRakebackPendienteEnFechas(ids, fechasTotales, club),
      getAdelantoRakebackEnFechas(ids, fechasTotales),
    ]);

    const rakebackPendienteInicial = fechaAntes ? (pendientePorFecha[fechaAntes] ?? 0) : 0;
    const rakebackPendienteFinal = pendientePorFecha[fechaFinal] ?? 0;
    const adelantoRakebackInicial = fechaAntes ? (adelantoPorFecha[fechaAntes] ?? 0) : 0;
    const adelantoRakebackFinal = adelantoPorFecha[fechaFinal] ?? 0;

    function combinar(f: { periodo: string; saldoCierre: number }) {
      const pendiente = pendientePorFecha[f.periodo] ?? 0;
      const adelanto = adelantoPorFecha[f.periodo] ?? 0;
      return {
        ...f,
        rakebackPendiente: pendiente,
        adelantoRakeback: adelanto,
        saldoTotal: f.saldoCierre + pendiente - adelanto,
      };
    }

    res.json({
      ...saldo,
      rakebackPendienteInicial,
      rakebackPendienteFinal,
      adelantoRakebackInicial,
      adelantoRakebackFinal,
      saldoTotalInicial: saldo.saldoInicial + rakebackPendienteInicial - adelantoRakebackInicial,
      saldoTotalFinal: saldo.saldoFinal + rakebackPendienteFinal - adelantoRakebackFinal,
      porDia: saldo.porDia.map(combinar),
      porSemana: saldo.porSemana.map(combinar),
    });
  } catch (err: any) {
    res.status(400).json({ error: err.message || "No se pudo calcular el saldo historico." });
  }
});

// Tesorería real: agrega treasury_entries (automáticas, generadas por movimientos de
// agentes) + treasury_adjustments (manuales, cargadas a mano acá) por ledger y por
// custodio, para saber cuánto hay circulando y con quién sin tener que buscarlo a mano.
// Resumen financiero (18/09/2026): ganancias generadas + ingresos/egresos reales, filtrable
// por rango de fechas — ver repo/resumenFinanciero.ts para el detalle de qué junta y por qué.
const resumenFinancieroSchema = z.object({
  desde: z.string().min(1),
  hasta: z.string().min(1),
});
dashboardRouter.get("/resumen-financiero", requireAuth, requireAdmin, async (req, res) => {
  const parsed = resumenFinancieroSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Faltan las fechas del rango (desde/hasta)." });
  try {
    const r = await getResumenFinanciero(parsed.data.desde, parsed.data.hasta);
    res.json(r);
  } catch (err: any) {
    res.status(400).json({ error: err.message || "No se pudo calcular el resumen financiero." });
  }
});

dashboardRouter.get("/tesoreria", requireAuth, requireAdmin, async (req, res) => {
  // Filtro opcional por ledger (ej. ?ledger=WALLET_MANOS para la pestaña de Wallet, que
  // necesita ver todo el historial real importado y no solo los últimos 150 de golpe).
  const ledgerFiltro = req.query.ledger === "WALLET_MANOS" || req.query.ledger === "CAJA_EFECTIVO" || req.query.ledger === "ZELLE" ? req.query.ledger : null;
  const limiteMovimientos = ledgerFiltro ? 600 : 150;

  const [porLedgerAuto, porLedgerAjuste, porCustodioAuto, porCustodioAjuste, movsAuto, ajustes] = await Promise.all([
    pool.query(
      `SELECT ledger,
              COALESCE(SUM(CASE WHEN direction='INGRESO' THEN amount ELSE -amount END),0) as neto,
              COUNT(*)::int as movimientos
       FROM treasury_entries GROUP BY ledger`
    ),
    pool.query(
      `SELECT ledger,
              COALESCE(SUM(CASE WHEN direction='INGRESO' THEN amount ELSE -amount END),0) as neto,
              COUNT(*)::int as movimientos
       FROM treasury_adjustments GROUP BY ledger`
    ),
    pool.query(
      `SELECT COALESCE(custodian, '(sin asignar)') as custodio, ledger,
              COALESCE(SUM(CASE WHEN direction='INGRESO' THEN amount ELSE -amount END),0) as neto,
              COUNT(*)::int as movimientos
       FROM treasury_entries WHERE ledger = 'CAJA_EFECTIVO' GROUP BY custodian, ledger`
    ),
    pool.query(
      `SELECT COALESCE(custodian, '(sin asignar)') as custodio, ledger,
              COALESCE(SUM(CASE WHEN direction='INGRESO' THEN amount ELSE -amount END),0) as neto,
              COUNT(*)::int as movimientos
       FROM treasury_adjustments WHERE ledger = 'CAJA_EFECTIVO' GROUP BY custodian, ledger`
    ),
    pool.query(
      // Excluye los treasury_entries automáticos que quedaron redundantes con el
      // historial real de Wallet Manos que importamos aparte (import:wallet-historial):
      // esos movimientos de agentes con medio de pago USDT ya generaron un treasury_entry
      // automático en su momento, y el mismo evento real también entró en el historial
      // importado (con su fecha real de la planilla). El saldo/KPI ya está bien (el ancla
      // del import neutraliza el duplicado en la suma), pero en el LISTADO se veían los
      // dos: uno automático (sin fecha real, con la fecha en que se cargó acá) y uno
      // "[HISTÓRICO]" con la fecha real. Se oculta el automático viejo y se deja el
      // histórico, que tiene el detalle y la fecha correctos.
      `SELECT t.id, t.ledger, t.direction, t.amount, t.custodian, t.occurred_at,
              m.type, m.observation, m.status as movimiento_status, a.name as agent_name
       FROM treasury_entries t
       JOIN ledger_movements m ON m.id = t.movement_id
       JOIN agents a ON a.id = m.agent_id
       WHERE NOT (t.ledger = 'WALLET_MANOS' AND COALESCE(m.created_by, '') = 'import:historial-automatizacion')
       ${ledgerFiltro ? "AND t.ledger = $2" : ""}
       ORDER BY t.occurred_at DESC LIMIT $1`,
      ledgerFiltro ? [limiteMovimientos, ledgerFiltro] : [limiteMovimientos]
    ),
    pool.query(
      `SELECT id, ledger, direction, amount, custodian, occurred_at, reason, created_by, status, pase_id
       FROM treasury_adjustments
       ${ledgerFiltro ? "WHERE ledger = $2" : ""}
       ORDER BY occurred_at DESC LIMIT $1`,
      ledgerFiltro ? [limiteMovimientos, ledgerFiltro] : [limiteMovimientos]
    ),
  ]);

  // Combina automático + manual por clave (ledger, o custodio+ledger).
  function merge(auto: any[], manual: any[], key: (r: any) => string) {
    const map = new Map<string, any>();
    for (const r of auto) map.set(key(r), { ...r, neto: Number(r.neto), movimientos: Number(r.movimientos) });
    for (const r of manual) {
      const k = key(r);
      const prev = map.get(k);
      if (prev) {
        prev.neto += Number(r.neto);
        prev.movimientos += Number(r.movimientos);
      } else {
        map.set(k, { ...r, neto: Number(r.neto), movimientos: Number(r.movimientos) });
      }
    }
    return [...map.values()];
  }

  const porLedger = merge(porLedgerAuto.rows, porLedgerAjuste.rows, (r) => r.ledger);
  const porCustodio = merge(porCustodioAuto.rows, porCustodioAjuste.rows, (r) => `${r.custodio}|${r.ledger}`).sort(
    (a, b) => b.neto - a.neto
  );

  const ultimosMovimientos = [
    ...movsAuto.rows.map((m) => ({ ...m, source: "movimiento" as const })),
    ...ajustes.rows.map((a) => ({
      ...a,
      type: "AJUSTE_TESORERIA",
      observation: a.reason,
      agent_name: null,
      source: "ajuste" as const,
    })),
  ]
    .sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime())
    .slice(0, limiteMovimientos);

  res.json({ porLedger, porCustodio, ultimosMovimientos });
});

// Revierte un ajuste manual/histórico de tesorería (Wallet o Caja) cargado por error o
// duplicado. LEDGER INMUTABLE: no lo borra — inserta un ajuste opuesto y marca el original
// como REVERTIDO (ver revertirAjusteTesoreria). No afecta saldos de agentes (los ajustes son
// independientes de eso). Exclusivo de administrador.
dashboardRouter.delete("/tesoreria/ajuste/:id", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const motivo = typeof req.body?.motivo === "string" ? req.body.motivo : undefined;
    const r = await revertirAjusteTesoreria(req.params.id, motivo, req.user?.email ?? null);
    if (!r.found) return res.status(404).json({ error: "No se encontró ese ajuste." });
    res.json(r);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

const ajusteSchema = z.object({
  ledger: z.enum(["WALLET_MANOS", "CAJA_EFECTIVO", "ZELLE"]),
  direction: z.enum(["INGRESO", "EGRESO"]),
  amount: z.number().positive(),
  custodian: z.string().optional(),
  reason: z.string().min(3, "Contá brevemente el motivo del ajuste."),
  occurredAt: z.string().optional(),
});

// Ajuste manual de tesorería: plata que entra o sale de la wallet/caja SIN venir de un
// movimiento de agente (aporte propio, retiro de socio, diferencia de arqueo). Queda
// registrado en treasury_adjustments, separado de los movimientos automáticos, y siempre
// visible como "ajuste manual" en /tesoreria — nunca se pierde ni se confunde con un cobro
// o pago real de un agente.
dashboardRouter.post("/tesoreria/ajuste", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = ajusteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  if (parsed.data.ledger === "CAJA_EFECTIVO" && !parsed.data.custodian) {
    return res.status(400).json({ error: "Un ajuste en efectivo requiere custodio." });
  }
  try {
    const r = await registrarAjusteTesoreria({
      ...parsed.data,
      occurredAt: parsed.data.occurredAt ? new Date(parsed.data.occurredAt) : undefined,
      createdBy: req.user?.email ?? null,
    });
    res.status(201).json(r);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Mover plata entre USDT y Zelle (13/11/2026, mockup 93): ver registrarPaseEntreCuentas en repo/treasury.ts.
const paseSchema = z.object({
  desde: z.enum(["WALLET_MANOS", "ZELLE"]),
  hacia: z.enum(["WALLET_MANOS", "ZELLE"]),
  montoSale: z.number().positive("Poné cuánto sale."),
  montoEntra: z.number().positive("Poné cuánto entra."),
  motivo: z.string().optional(),
  occurredAt: z.string().optional(),
});

dashboardRouter.post("/tesoreria/pase", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = paseSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const r = await registrarPaseEntreCuentas({
      ...parsed.data,
      occurredAt: parsed.data.occurredAt ? new Date(parsed.data.occurredAt) : undefined,
      createdBy: req.user?.email ?? null,
    });
    res.status(201).json(r);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============ Resumen semanal por club ============
// Reproduce el bloque "RESUMEN DEL CLUB" de la planilla "automatizacion clubes" (ver
// repo/clubResumen.ts para la explicacion completa de la formula unificada).
dashboardRouter.get("/resumen-club/semanas", requireAuth, requireAdmin, async (req, res) => {
  const clubId = typeof req.query.clubId === "string" ? req.query.clubId : undefined;
  res.json(await listSemanasConCierres(clubId));
});

dashboardRouter.get("/resumen-club", requireAuth, requireAdmin, async (req, res) => {
  const clubId = req.query.clubId;
  const weekStart = req.query.weekStart;
  if (typeof clubId !== "string" || typeof weekStart !== "string") {
    return res.status(400).json({ error: "Falta clubId o weekStart." });
  }
  const resumen = await getResumenClubSemanal(clubId, weekStart);
  if (!resumen) return res.status(404).json({ error: "Club no encontrado." });
  res.json(resumen);
});

const extrasSchema = z.object({
  clubId: z.string(),
  weekStart: z.string(),
  weekEnd: z.string(),
  ingresoPorVentas: z.number().default(0),
  observaciones: z.string().optional(),
});

// Carga manual de "Ingreso por ventas" — el unico dato de este resumen que de verdad no sale
// de ningun cierre de agente (Rodeo se calcula solo, ver repo/clubResumen.ts).
dashboardRouter.post("/resumen-club/extras", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = extrasSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const r = await upsertClubWeeklyExtras({ ...parsed.data, createdBy: req.user?.email ?? null });
    // Auto-cierre de proveedores (22/09/2026, pedido de Leo): guardar el resumen del club es
    // el único paso explícito de "esta semana ya está cargada" en esta pantalla -- se aprovecha
    // ese mismo guardado para aplicar solo el cierre de cualquier proveedor asociado a este
    // club, sin que haga falta ir a la pestaña Proveedores. Nunca hace fallar el guardado del
    // resumen del club si algo de esto falla.
    let proveedoresCerrados: Awaited<ReturnType<typeof aplicarCierresAutomaticosParaClub>> = [];
    try {
      proveedoresCerrados = await aplicarCierresAutomaticosParaClub(parsed.data.clubId, parsed.data.weekStart, req.user?.email);
    } catch {
      proveedoresCerrados = [];
    }
    res.status(201).json({ ...r, proveedoresCerrados });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ============ Resumen de club para Tiny GG (18/09/2026) ============
// Ver repo/tinyResumen.ts para la explicacion completa de las formulas (Settlement, Rebate
// Union, Rake share) -- este resumen no reemplaza al de arriba, lo COMPLEMENTA: el desglose por
// agente y el total de "Cierre total agentes" siguen viniendo de /resumen-club de siempre.
dashboardRouter.get("/resumen-club/tiny-extra", requireAuth, requireAdmin, async (req, res) => {
  const clubId = req.query.clubId;
  const weekStart = req.query.weekStart;
  if (typeof clubId !== "string" || typeof weekStart !== "string") {
    return res.status(400).json({ error: "Falta clubId o weekStart." });
  }
  const extra = await getResumenTinyExtra(clubId, weekStart);
  res.json(extra); // null si no hay cierres esa semana -- el frontend lo trata como "sin datos"
});

const tinyRebateUnionSchema = z.object({
  clubId: z.string(),
  weekStart: z.string(),
  weekEnd: z.string(),
  items: z.array(
    z.object({
      fileName: z.string(),
      superAgentNickname: z.string().nullable(),
      rgPreRakeExclJp: z.number().nullable(),
      rebateUnionCalculado: z.number(),
      rebateUnionTiny: z.number().nullable(),
      rakeTotalRingGame: z.number().nullable(),
      ratePct: z.number().nullable(),
      rakeShare: z.number().nullable(),
      weeklySettlementOficial: z.number().nullable(),
    })
  ),
});

// Se llama UNA VEZ por club, justo despues de aplicar todos los cierres de una corrida de
// importacion de Tiny (ver Cierres.tsx::aplicarTodo) -- reusa exactamente los mismos datos que
// ya se calcularon y se muestran en el panel "Rebate Union de Tiny" de esa pantalla, asi no hay
// que volver a leer ningun archivo. Idempotente (upsert por club+semana+archivo).
dashboardRouter.post("/resumen-club/tiny-rebate-union", requireAuth, requireAdmin, async (req, res) => {
  const parsed = tinyRebateUnionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    await guardarTinyRebateUnion(parsed.data.clubId, parsed.data.weekStart, parsed.data.weekEnd, parsed.data.items);
    res.status(201).json({ ok: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});
