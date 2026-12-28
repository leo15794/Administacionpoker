import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { usd, num, dateShort } from "../fmt";
import { exportCsv } from "../csv";
import Modal from "../components/Modal";
import MovimientosHistorial from "../components/MovimientosHistorial";
import Loading from "../components/Loading";
import Ayuda, { Leyenda } from "../components/Ayuda";
import Cifra from "../components/Cifra";
import { Contexto, IconoSemana } from "../components/Identidad";
import { BarrasGanancia, CuentasAbiertas, TiraCifras } from "../components/LibroResumen";
import { useInterfaz } from "../interfaz";

// ================================================================================================
// Resumen ejecutivo -- rediseño visual/UX (25/09/2026, pedido de Leo: "mejorar visualmente y a
// nivel UX el dashboard... sin tocar las funciones que tiene"). TODA la lógica de acá abajo
// (filtros, cálculos, fórmulas, llamadas a la API, qué hace cada click) es EXACTAMENTE la misma
// que ya existía -- lo único que cambió es cómo se agrupa y se dibuja. Ver el comentario
// "PENDIENTE PARA UNA PRÓXIMA ETAPA" más abajo para lo que sí necesitaría backend nuevo.
// ================================================================================================

// Qué par agente+club cuenta para cada KPI, con el mismo signo que usa el balance: positivo =
// a favor del agente (le debemos), negativo = a favor nuestro (nos debe). Se usa tanto para las
// KPIs de arriba como para el filtro por signo de la tabla de abajo, así "hacer click en la KPI"
// y "ver el detalle que la compone" son siempre la misma cuenta.
type FiltroSigno = "todos" | "nosDeben" | "debemos";
// Win/Lose vs Prepago (24/09/2026, pedido de Leo: "faltaria hacerlo para los agentes") -- mismo
// criterio que el filtro por signo, aplicado a la tabla de saldos por agente+club.
type FiltroSistema = "todos" | "WIN_LOSE" | "PREPAGO";

function pasaFiltroSigno(amount: number, signo: FiltroSigno) {
  if (signo === "nosDeben") return amount < 0;
  if (signo === "debemos") return amount > 0;
  return true;
}

// "Fichas" que se ve para un balance PREPAGO (24/09/2026, aclaración de Leo: el número de
// Fichas mostrado tiene que SER la fórmula, no solo tenerla al lado como referencia) --
// balances.amount (lo único que hoy mueven Cargado/Descargado/ajustes manuales) + Fichas
// ganadas en mesas (b.total_fichas_ganadas_mesas, el resultado de mesas de los cierres PREPAGO,
// que nunca tocó el balance real -- ver repo/closings.ts). Para Win/Lose no cambia nada, sigue
// siendo el balance tal cual.
function fichasTotal(b: any): number {
  if (b.system === "PREPAGO") return Number(b.amount) + Number(b.total_fichas_ganadas_mesas || 0);
  return Number(b.amount);
}

// Variación vs. el período anterior -- SOLO se calcula cuando hay un dato histórico real para
// compararlo (ver historicoSemanal más abajo). Nunca se inventa: si no hay semana anterior
// "limpia" cargada, devuelve null y el componente de arriba simplemente no muestra flecha.
function variacionPct(actual: number, anterior: number | null | undefined): number | null {
  if (anterior == null || !Number.isFinite(anterior) || anterior === 0) return null;
  return (actual - anterior) / Math.abs(anterior);
}

function formatearHoraActualizacion(d: Date) {
  const hoy = new Date();
  const esHoy = d.toDateString() === hoy.toDateString();
  const hora = d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
  return esHoy ? `Hoy ${hora}` : `${dateShort(d.toISOString())} ${hora}`;
}

// Presentación de la tabla/tarjetas de "Saldos por agente y club" (19/10/2026) -- solo formato.
function numFicha(n: number | string) {
  const v = Number(n);
  if (Math.abs(v) < 0.5) return "0";
  return (v < 0 ? "−" : "") + Math.abs(v).toLocaleString("es-AR", { maximumFractionDigits: 0 });
}
function numFichaSigno(n: number | string) {
  const v = Number(n);
  if (Math.abs(v) < 0.5) return "0";
  return (v < 0 ? "−" : "+") + Math.abs(v).toLocaleString("es-AR", { maximumFractionDigits: 0 });
}
function SistemaDot({ system }: { system: string }) {
  return <span className={`acc-dot ${system === "PREPAGO" ? "prepago" : "winlose"}`}>{system === "PREPAGO" ? "Prepago" : "Win/Lose"}</span>;
}
function IconLapiz() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export default function Resumen() {
  const nav = useNavigate();
  const contable = useInterfaz() === "contable";
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [filtro, setFiltro] = useState("");
  const [filtroSigno, setFiltroSigno] = useState<FiltroSigno>("todos");
  const [filtroSistema, setFiltroSistema] = useState<FiltroSistema>("todos");
  // mostrarEnCero (30/09/2026, pedido de Leo: "si tenemos que hacer un ajuste o ver el saldo
  // que tiene en fichas, no lo podemos ver" -- después de la corrección de WIN_LOSE, varios
  // agentes quedaron con $0 de fichas de verdad, y como esta tabla ocultaba toda fila en $0 por
  // default, esos agentes directamente no aparecían ni buscándolos por nombre). Por defecto
  // sigue OFF para no llenar la tabla de filas vacías en el uso normal -- se prende para buscar
  // un agente puntual y ver/ajustar su saldo aunque esté en $0.
  const [mostrarEnCero, setMostrarEnCero] = useState(false);
  const [tabSaldoClub, setTabSaldoClub] = useState<"general" | "win_lose" | "prepago">("general");
  const [tabResultadoClub, setTabResultadoClub] = useState<"general" | "win_lose" | "prepago">("general");
  const [detalle, setDetalle] = useState<{ title: string; agentId?: string; clubId?: string } | null>(null);
  const tablaSaldosRef = useRef<HTMLDivElement>(null);
  // Edición manual de Fichas (24/09/2026, pedido de Leo, SOLO PREPAGO): "por temas internos" el
  // número de Fichas tiene que poder pisarse a mano. Se implementa como un AJUSTE de ledger por
  // la diferencia (nunca se pisa balances.amount directo) -- así queda auditado como cualquier
  // otro movimiento, ver POST /movements.
  const [editandoFichasId, setEditandoFichasId] = useState<string | null>(null);
  const [editandoFichasValor, setEditandoFichasValor] = useState("");
  const [guardandoFichas, setGuardandoFichas] = useState(false);
  const [actualizadoEn, setActualizadoEn] = useState<Date | null>(null);
  const [infoAbierta, setInfoAbierta] = useState(false);

  function cargar() {
    return api
      .resumen()
      .then((r: any) => {
        setData(r);
        setActualizadoEn(new Date());
      })
      .catch((e) => setError(e.message));
  }

  useEffect(() => {
    cargar();
  }, []);

  function empezarEdicionFichas(b: any) {
    setEditandoFichasId(b.id);
    setEditandoFichasValor(String(fichasTotal(b).toFixed(2)));
  }

  async function guardarFichas(b: any) {
    const nuevoValor = Number(editandoFichasValor);
    if (!Number.isFinite(nuevoValor)) {
      alert("Valor inválido.");
      return;
    }
    // El delta se aplica sobre balances.amount (lo único editable) -- "Fichas ganadas en mesas"
    // es histórico, no se puede tocar a mano, así que el ajuste absorbe toda la diferencia entre
    // el total mostrado (fichasTotal) y el nuevo valor que se quiere ver.
    const totalActual = fichasTotal(b);
    const delta = nuevoValor - totalActual;
    setEditandoFichasId(null);
    if (Math.abs(delta) < 0.005) return;
    setGuardandoFichas(true);
    try {
      await api.crearMovimiento({
        type: "AJUSTE",
        clubId: b.club_id,
        agentId: b.agent_id,
        amount: delta,
        occurredAt: new Date().toISOString(),
        observation: `Ajuste manual de fichas (PREPAGO, editado a mano en Resumen): ${usd(totalActual)} → ${usd(nuevoValor)}.`,
      });
      await cargar();
    } catch (e: any) {
      alert(e.message || "No se pudo guardar el ajuste.");
    } finally {
      setGuardandoFichas(false);
    }
  }

  if (error) return <div className="error">No se pudo cargar el resumen: {error}</div>;
  if (!data) return <Loading />;


  const balancesFiltrados = data.balances
    .filter((b: any) => mostrarEnCero || fichasTotal(b) !== 0)
    .filter((b: any) => pasaFiltroSigno(fichasTotal(b), filtroSigno))
    .filter((b: any) => filtroSistema === "todos" || b.system === filtroSistema)
    .filter((b: any) => {
      const q = filtro.trim().toLowerCase();
      if (!q) return true;
      return b.agent_name.toLowerCase().includes(q) || b.club_name.toLowerCase().includes(q);
    })
    .sort((a: any, b: any) => fichasTotal(b) - fichasTotal(a));

  // Contadores de los selectores (19/10/2026): cada grupo cuenta sobre el resto de los filtros
  // (búsqueda + "mostrar en 0" + el OTRO selector), así los números siempre cuadran con lo que
  // quedaría en la tabla al elegir esa opción.
  const baseBusqueda = data.balances
    .filter((b: any) => mostrarEnCero || fichasTotal(b) !== 0)
    .filter((b: any) => {
      const q = filtro.trim().toLowerCase();
      if (!q) return true;
      return b.agent_name.toLowerCase().includes(q) || b.club_name.toLowerCase().includes(q);
    });
  const cuentaSigno = (signo: FiltroSigno) =>
    baseBusqueda.filter((b: any) => filtroSistema === "todos" || b.system === filtroSistema).filter((b: any) => pasaFiltroSigno(fichasTotal(b), signo)).length;
  const cuentaSistema = (sistema: FiltroSistema) =>
    baseBusqueda.filter((b: any) => pasaFiltroSigno(fichasTotal(b), filtroSigno)).filter((b: any) => sistema === "todos" || b.system === sistema).length;
  const filasWinLose = balancesFiltrados.filter((b: any) => b.system === "WIN_LOSE");
  const filasPrepago = balancesFiltrados.filter((b: any) => b.system === "PREPAGO");
  const totalWinLose = filasWinLose.reduce((s: number, b: any) => s + fichasTotal(b), 0);
  const totalPrepago = filasPrepago.reduce((s: number, b: any) => s + fichasTotal(b), 0);
  const nWinLose = filasWinLose.length;
  const nPrepago = filasPrepago.length;

  // Se llama como función (no como <Componente/>) a propósito: definido adentro del render, un
  // componente se remontaría en cada tecla y el input perdería el foco.
  const editorFichas = (b: any) => {
    return (
      <div className="fichas-editor">
        <input
          type="number"
          step="0.01"
          autoFocus
          value={editandoFichasValor}
          onChange={(e) => setEditandoFichasValor(e.target.value)}
        />
        <button className="btn small" disabled={guardandoFichas} onClick={() => guardarFichas(b)}>
          Guardar
        </button>
        <button className="btn secondary small" disabled={guardandoFichas} onClick={() => setEditandoFichasId(null)}>
          Cancelar
        </button>
      </div>
    );
  }

  // Win/Lose vs Prepago para los KPIs "Agentes nos deben"/"Debemos a agentes" (30/09/2026,
  // corrección confirmada por Leo -- reemplaza el cálculo anterior con fichasTotal(data.balances),
  // que para WIN_LOSE mezclaba fichas operativas del club (no son del agente) con lo que de
  // verdad se le debe). Ahora usa data.saldoFinanciero (armado en routes/dashboard.ts desde
  // repo/ledger.ts listSaldoFinancieroPorAgenteClub -- ver ese archivo para la fórmula completa:
  // PREPAGO = fichas reales + pendiente; WIN_LOSE = solo pendiente). Acá NO se reimplementa la
  // fórmula -- se filtra y suma el `saldoFinanciero` que ya viene calculado del backend, así el
  // desglose de acá abajo SIEMPRE coincide con el total grande de arriba
  // (data.kpis.agentesNosDeben/debemosAAgentes), que sale del mismo array del lado del servidor.
  const nosDebenWinLose = data.saldoFinanciero.filter((f: any) => f.saldoFinanciero < 0 && f.system === "WIN_LOSE").reduce((s: number, f: any) => s - f.saldoFinanciero, 0);
  const nosDebenPrepago = data.saldoFinanciero.filter((f: any) => f.saldoFinanciero < 0 && f.system === "PREPAGO").reduce((s: number, f: any) => s - f.saldoFinanciero, 0);
  const debemosWinLose = data.saldoFinanciero.filter((f: any) => f.saldoFinanciero > 0 && f.system === "WIN_LOSE").reduce((s: number, f: any) => s + f.saldoFinanciero, 0);
  const debemosPrepago = data.saldoFinanciero.filter((f: any) => f.saldoFinanciero > 0 && f.system === "PREPAGO").reduce((s: number, f: any) => s + f.saldoFinanciero, 0);

  // "Por cobrar" / "Por pagar" (25/09/2026) -- exactamente los mismos totales que ya se
  // mostraban como "Total nos deben (con adelantos)" / "Total debemos (con garantías)", solo
  // que ahora son las tarjetas principales de "Resumen financiero" en vez de dos tarjetas más
  // en el medio de la grilla. Mismo cálculo, mismo destino de click.
  const porCobrar = Number(data.kpis.agentesNosDeben) + Number(data.kpis.adelantosPendientes);
  const porPagar = Number(data.kpis.debemosAAgentes) + Number(data.kpis.garantiasPendientes);

  // Variación de la Ganancia semanal vs. la semana anterior -- sale de historicoSemanal (ya
  // viene del backend, últimas hasta 8 semanas "limpias" en orden ascendente). El Rake NO tiene
  // esa misma serie histórica todavía (ver nota en EvolucionGananciaRake más abajo), así que acá
  // solo se calcula para Ganancia -- no se inventa una variación de Rake sin datos reales.
  const historico = (data.historicoSemanal ?? []) as { week_start: string; week_end: string; ganancia: number }[];
  const gananciaAnterior = historico.length >= 2 ? Number(historico[historico.length - 2].ganancia) : null;
  const variacionGanancia = data.kpis.gananciaSemana != null ? variacionPct(Number(data.kpis.gananciaSemana), gananciaAnterior) : null;

  const walletEstado = Number(data.kpis.saldoWallet) > 0 ? "pos" : Number(data.kpis.saldoWallet) < 0 ? "neg" : "neutral";
  const walletTexto = walletEstado === "pos" ? "Saldo positivo" : walletEstado === "neg" ? "Saldo negativo" : "Sin saldo";

  // ============================== Saldo por club ==============================
  // Antes eran 1 (General) + hasta 2 paneles más (Win/Lose, Prepago) apilados uno debajo
  // del otro. Pedido de Leo: agruparlos en pestañas para no alargar tanto la página --
  // mismos datos, mismos cálculos, solo cambia cómo se muestran.
  const panelSaldoClub = (
      <div className={`panel ${historico.length > 1 ? "mt-5" : "mt-8"}`} id="panel-saldo-por-club">
        <div className="topbar mb-4">
          <h3 className="m-0">Saldo neto por club</h3>
          <button
            className="btn secondary small"
            onClick={() =>
              exportCsv(
                "saldo_por_club.csv",
                data.porClub.map((c: any) => ({ club: c.club, agentes_con_saldo: c.agentes, saldo_neto: c.saldo_neto }))
              )
            }
          >
            Exportar CSV
          </button>
        </div>
        {data.porClubPorSistema && data.porClubPorSistema.length > 0 && (
          <div className="tabs mb-4">
            {([
              ["general", "General"],
              ["win_lose", "Win/Lose"],
              ["prepago", "Prepago"],
            ] as const).map(([key, label]) => (
              <button key={key} className={`btn secondary small ${tabSaldoClub === key ? "active" : ""}`} onClick={() => setTabSaldoClub(key)}>
                {label}
              </button>
            ))}
          </div>
        )}
        {tabSaldoClub === "general" && (
          <SaldoPorClubBarras porClub={data.porClub} onClickClub={(clubId, club) => setDetalle({ title: `Movimientos — ${club}`, clubId })} />
        )}
        {tabSaldoClub !== "general" && data.porClubPorSistema && (
          <SaldoPorClubPorSistema
            porClubPorSistema={data.porClubPorSistema}
            onClickClub={(clubId, club) => setDetalle({ title: `Movimientos — ${club}`, clubId })}
            sistema={tabSaldoClub === "win_lose" ? "WIN_LOSE" : "PREPAGO"}
          />
        )}
      </div>
  );

  const panelResultadoClub = data.resultadoPorClub && data.resultadoPorClub.length > 0 && (
        <div className="panel">
          <div className="topbar mb-4">
            <div>
              <h3 className="m-0">Resultado por club</h3>
              {data.kpis.gananciaSemanaInicio && (
                <div className="muted mt-05">
                  Semana {dateShort(data.kpis.gananciaSemanaInicio)} al {dateShort(data.kpis.gananciaSemanaFin)} — misma semana que "Ganancia/Rake de la semana"
                </div>
              )}
            </div>
            <button
              className="btn secondary small"
              onClick={() =>
                exportCsv(
                  "resultado_por_club.csv",
                  data.resultadoPorClub.map((c: any) => ({
                    club: c.club_name,
                    rake: c.rake_total,
                    ganancia_nuestra: c.ganancia,
                    cierre_agentes: c.cierre_agentes,
                  }))
                )
              }
            >
              Exportar CSV
            </button>
          </div>
          <div className="tabs mb-4">
            {([
              ["general", "General"],
              ["win_lose", "Win/Lose"],
              ["prepago", "Prepago"],
            ] as const).map(([key, label]) => (
              <button key={key} className={`btn secondary small ${tabResultadoClub === key ? "active" : ""}`} onClick={() => setTabResultadoClub(key)}>
                {label}
              </button>
            ))}
          </div>
          {tabResultadoClub === "general" && (
            <table>
              <thead>
                <tr><th>Club</th><th className="num">Rake</th><th className="num">Ganancia nuestra</th><th className="num">Cierre agentes</th></tr>
              </thead>
              <tbody>
                {data.resultadoPorClub.map((c: any) => (
                  <tr key={c.club_id}>
                    <td>{c.club_name}</td>
                    <td className="num money">{usd(c.rake_total)}</td>
                    <td className="num money">{usd(c.ganancia)}</td>
                    <td className="num"><span className={`badge et-monto ${Number(c.cierre_agentes) >= 0 ? "pos" : "neg"}`}>{usd(c.cierre_agentes)}</span></td>
                  </tr>
                ))}
              </tbody>
              {contable && (
                <tfoot>
                  <tr>
                    <td>Total</td>
                    {(["rake_total", "ganancia", "cierre_agentes"] as const).map((k) => (
                      <td key={k} className="num">{usd(data.resultadoPorClub.reduce((t: number, c: any) => t + Number(c[k]), 0))}</td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          )}
          {tabResultadoClub !== "general" && (
            <>
              <ResultadoPorClubPorSistema resultadoPorClub={data.resultadoPorClub} sistema={tabResultadoClub === "win_lose" ? "win_lose" : "prepago"} />
              <div className="muted text-xs mt-3">
                "Ganancia nuestra" acá es solo la parte atribuible al rake de cada agente — el rodeo del club, ventas y tasa fija (si el club los tiene) quedan afuera de este desglose y siguen en el total de la pestaña "General".
              </div>
            </>
          )}
        </div>
      );

  return (
    <div>
      {contable ? (
        <>
          <div className="topbar">
            <div>
              <h2>Resumen</h2>
              <div className="lr-sub">
                {historico.length > 0 && <>Semana del {dateShort(historico[historico.length - 1].week_start)} al {dateShort(historico[historico.length - 1].week_end)}</>}
                {actualizadoEn && <> · Actualizado: {formatearHoraActualizacion(actualizadoEn).toLowerCase()}</>}
              </div>
            </div>
          </div>
          <TiraCifras
            items={[
              {
                k: "Ganancia",
                color: Number(data.kpis.gananciaSemana) < 0 ? "rojo" : "verde",
                valor: data.kpis.gananciaSemana != null ? usd(data.kpis.gananciaSemana) : "—",
                nota: variacionGanancia != null && (
                  <><span className={variacionGanancia >= 0 ? "pos" : "neg"}>{variacionGanancia >= 0 ? "+" : "−"}{num(Math.abs(variacionGanancia * 100), 1)}%</span> vs. semana anterior</>
                ),
                title: "Ir a Cierres",
                onClick: () => nav("/dashboard/cierres"),
              },
              {
                k: "Rake",
                color: "azul",
                valor: data.kpis.rakeSemana != null ? usd(data.kpis.rakeSemana) : "—",
                nota: data.kpis.rakeSemanaWinLose != null && <>Win/Lose {num(data.kpis.rakeSemanaWinLose)} · Prepago {num(data.kpis.rakeSemanaPrepago)}</>,
                title: "Ir a Cierres",
                onClick: () => nav("/dashboard/cierres"),
              },
              { k: "Saldo Wallet", color: Number(data.kpis.saldoWallet) < 0 ? "rojo" : "violeta", valor: usd(data.kpis.saldoWallet), nota: walletTexto, title: "Ir a Wallet", onClick: () => nav("/dashboard/wallet") },
              { k: "Por cobrar", color: "ambar", valor: usd(porCobrar), nota: <>incluye adelantos {num(data.kpis.adelantosPendientes)}</>, title: "Ver Adelantos", onClick: () => nav("/dashboard/movimientos") },
              { k: "Por pagar", color: "rojo", valor: usd(porPagar), nota: <>incluye garantías {num(data.kpis.garantiasPendientes)}</>, title: "Ver Garantías", onClick: () => nav("/dashboard/garantias") },
            ]}
          />
        </>
      ) : (
        <>
      <div className="dash-header">
        <div>
          <h2 className="mb-1">Resumen</h2>
          <Contexto
            chips={[
              historico.length > 0 && {
                texto: `Semana ${dateShort(historico[historico.length - 1].week_start)} – ${dateShort(historico[historico.length - 1].week_end)}`,
                tono: "fuerte",
                icono: IconoSemana,
              },
              variacionGanancia != null && {
                texto: `Ganancia ${variacionGanancia >= 0 ? "▲" : "▼"} ${num(Math.abs(variacionGanancia) * 100, 1)}% vs. la anterior`,
                tono: variacionGanancia < 0 ? "alerta" : "",
              },
              porCobrar > 0.004 && { texto: `Por cobrar ${usd(porCobrar)}` },
            ]}
          />
        </div>
        <div className="dash-header-right">
          {actualizadoEn && (
            <div className="dash-updated-at">
              Última actualización
              <strong>{formatearHoraActualizacion(actualizadoEn)}</strong>
            </div>
          )}
        </div>
      </div>

      {/* ============================== Resumen financiero ============================== */}
      <div className="dash-section">
        <div className="dash-section-title">Resumen financiero</div>
        <div className="dash-section-subtitle">Se actualiza solo con cada movimiento cargado — nunca son números fijos.</div>
      </div>

      <div className="kpi-hero-grid">
        <div
          className="kpi-hero-card featured row-click"
          onClick={() => nav("/dashboard/cierres")}
          title={
            data.kpis.gananciaSemanaInicio
              ? `Semana ${dateShort(data.kpis.gananciaSemanaInicio)} - ${dateShort(data.kpis.gananciaSemanaFin)} — suma de la Ganancia Neta de cada club (ver Resumen por club), calculada en vivo desde los cierres cargados, ir a Cierres`
              : "Todavía no hay ningún cierre semanal real cargado"
          }
        >
          <div className="kpi-hero-label">Ganancia semanal</div>
          <div className={`kpi-hero-amount ${data.kpis.gananciaSemana == null ? "neutral" : Number(data.kpis.gananciaSemana) > 0 ? "pos" : Number(data.kpis.gananciaSemana) < 0 ? "neg" : "neutral"}`}>
            <Cifra texto={data.kpis.gananciaSemana != null ? usd(data.kpis.gananciaSemana) : "—"} />
          </div>
          <div className="kpi-hero-sub stack">
            {variacionGanancia != null && (
              <span className={`kpi-trend ${variacionGanancia >= 0 ? "up" : "down"}`}>
                {variacionGanancia >= 0 ? "↑" : "↓"} {num(Math.abs(variacionGanancia * 100), 1)}% vs semana anterior
              </span>
            )}
            {data.kpis.gananciaSemanaWinLose != null && (
              <span>Win/Lose {usd(data.kpis.gananciaSemanaWinLose)} · Prepago {usd(data.kpis.gananciaSemanaPrepago)}</span>
            )}
          </div>
        </div>

        <div
          className="kpi-hero-card row-click"
          onClick={() => nav("/dashboard/cierres")}
          title={
            data.kpis.gananciaSemanaInicio
              ? `Semana ${dateShort(data.kpis.gananciaSemanaInicio)} - ${dateShort(data.kpis.gananciaSemanaFin)} — suma del rake total de esa semana, ir a Cierres`
              : "Todavía no hay ningún cierre semanal real cargado"
          }
        >
          <div className="kpi-hero-label">Rake semanal</div>
          <div className="kpi-hero-amount neutral"><Cifra texto={data.kpis.rakeSemana != null ? usd(data.kpis.rakeSemana) : "—"} /></div>
          <div className="kpi-hero-sub stack">
            {data.kpis.rakeSemanaWinLose != null && (
              <span>Win/Lose {usd(data.kpis.rakeSemanaWinLose)} · Prepago {usd(data.kpis.rakeSemanaPrepago)}</span>
            )}
          </div>
        </div>

        <div className="kpi-hero-card row-click" onClick={() => nav("/dashboard/wallet")} title="Ir a Wallet — historial completo de movimientos">
          <div className="kpi-hero-label">Saldo Wallet</div>
          <div className={`kpi-hero-amount ${walletEstado}`}><Cifra texto={usd(data.kpis.saldoWallet)} /></div>
          <div className="kpi-hero-sub">
            <span className={`status-pill ${walletEstado}`}>{walletTexto}</span>
          </div>
        </div>

        <div
          className={`kpi-hero-card row-click${filtroSigno === "nosDeben" ? " kpi-active" : ""}`}
          onClick={() => nav("/dashboard/movimientos")}
          title="Agentes nos deben + adelantos de rakeback pendientes — comparable contra la fila 'Nos debe' de la planilla. Click para ver Adelantos."
        >
          <div className="kpi-hero-label">Por cobrar</div>
          <div className="kpi-hero-amount pos"><Cifra texto={usd(porCobrar)} /></div>
          <div className="kpi-hero-sub stack">
            <span>Win/Lose {usd(nosDebenWinLose)} · Prepago {usd(nosDebenPrepago)}</span>
            <span>Incluye adelantos {usd(data.kpis.adelantosPendientes)}</span>
          </div>
        </div>

        <div
          className={`kpi-hero-card row-click${filtroSigno === "debemos" ? " kpi-active" : ""}`}
          onClick={() => nav("/dashboard/garantias")}
          title="Debemos a agentes + garantías pendientes — comparable contra la fila 'Debemos' de la planilla. Click para ver Garantías."
        >
          <div className="kpi-hero-label">Por pagar</div>
          <div className="kpi-hero-amount neg"><Cifra texto={usd(porPagar)} /></div>
          <div className="kpi-hero-sub stack">
            <span>Win/Lose {usd(debemosWinLose)} · Prepago {usd(debemosPrepago)}</span>
            <span>Incluye garantías {usd(data.kpis.garantiasPendientes)}</span>
          </div>
        </div>
      </div>
        </>
      )}

      <button className="info-trigger mt-4" onClick={() => setInfoAbierta(true)}>
        ⓘ Cómo se calculan estos números
      </button>
      {infoAbierta && (
        <Modal title="Cómo se calculan estos números" onClose={() => setInfoAbierta(false)}>
          <div className="text-sm lh-relaxed">
            "Ganancia de la semana" / "Rake de la semana" salen de la última semana con cierres REALES cargados (no cuenta las semanas reconstruidas sin desglose, ver Cierres) — si viene vacío es porque la última semana cargada es una de esas. "Agentes nos deben" / "Debemos a agentes" son saldo de fichas y saldo pendiente por agente+club, neteado (un solo saldo por agente+club, como una cuenta corriente real). Sumando Adelantos/Garantías se arma el total comparable contra la planilla ("Por cobrar" / "Por pagar") — aun así puede quedar una diferencia chica cuando un mismo agente+club tiene a la vez una fila "debemos" y una "nos debe" en la planilla (ej. debe fichas pero tiene un pago pendiente): la planilla suma bruto por fila y nosotros neteamos, que es lo correcto para un saldo real. Hacé click en cualquier KPI para ver su detalle.
          </div>
        </Modal>
      )}

      {contable ? (
        <>
          {panelResultadoClub}
          <div className="lr-dos">
            {historico.length > 1 && (
              <div className="panel">
                <h3>Ganancia, últimas {historico.length} semanas <small>US$</small></h3>
                <BarrasGanancia semanas={historico} />
              </div>
            )}
            <div className="panel">
              <h3>Cuentas abiertas <small>US$</small></h3>
              <CuentasAbiertas saldos={data.saldoFinanciero} adelantos={Number(data.kpis.adelantosPendientes)} garantias={Number(data.kpis.garantiasPendientes)} />
            </div>
          </div>
          {panelSaldoClub}
        </>
      ) : (
        <>
          {historico.length > 1 && (
            <div className="panel mt-8">
              <EvolucionGananciaRake semanas={historico} />
            </div>
          )}
          {panelSaldoClub}
          {panelResultadoClub}
        </>
      )}

      {/* (19/10/2026, pedido de Leo: "mejorar visualmente" -- aprobado el mockup) Saldos por agente y
          club: MISMOS datos, filtros, edición manual y detalle que antes, solo cambia cómo se
          dibuja. En escritorio, tabla con "Fichas" como protagonista; en celular (<=768px), una
          tarjeta por cuenta (ver .saldos-table-wrap / .saldos-cards en index.css). */}
      {/* (21/10/2026, pedido de Leo: las tablas del Resumen tienen que reflejar los saldos de Supervisores y Agentes) Una fila por
          cuenta -- supervisores y agentes con cuenta propia --, con el mismo saldo que se ve en sus secciones. */}
      {data.cuentas && data.cuentas.length > 0 && (() => {
        const cuentas: any[] = [...data.cuentas].sort((a, b) => Math.abs(Number(b.saldo)) - Math.abs(Number(a.saldo)));
        const totalCuentas = cuentas.reduce((acc, c) => acc + Number(c.saldo), 0);
        const ir = (c: any) => nav(c.tipo === "SUPERVISOR" ? "/dashboard/supervisores" : "/dashboard/cuentas-agentes");
        return (
          <div className="panel">
            <div className="topbar mb-3 items-center">
              <div>
                <h3 className="m-0">Cuentas de supervisores y agentes</h3>
                <div className="cluster mt-2">
                  <Leyenda pos="Le debemos" neg="Nos debe" />
                  <Ayuda>Es el mismo saldo que ves en Supervisores y Agentes.</Ayuda>
                </div>
              </div>
              <button
                className="btn secondary small"
                onClick={() =>
                  exportCsv(
                    "cuentas_supervisores_y_agentes.csv",
                    cuentas.map((c: any) => ({ cuenta: c.name, tipo: c.tipo, sistema: c.system, fichas_reales: c.fichas, cuenta_corriente: c.cuentaCorriente, saldo: c.saldo }))
                  )
                }
              >
                Exportar CSV
              </button>
            </div>
            <div className="table-scroll">
              <table className="table-compact">
                <thead>
                  <tr><th>Cuenta</th><th>Tipo</th><th>Sistema</th><th className="num">Fichas reales</th><th className="num">Cuenta corriente</th><th className="num">Saldo</th></tr>
                </thead>
                <tbody>
                  {cuentas.map((c: any) => (
                    <tr key={c.id} className={`row-click ${Number(c.saldo) > 0.004 ? "row-pos" : Number(c.saldo) < -0.004 ? "row-neg" : ""}`} onClick={() => ir(c)}>
                      <td><div className="saldo-name">{c.name}</div>{c.tipo === "SUPERVISOR" && <div className="saldo-sub">{c.agentes} agente{Number(c.agentes) === 1 ? "" : "s"} a cargo</div>}</td>
                      <td>{c.tipo === "SUPERVISOR" ? "Supervisor" : "Agente"}</td>
                      <td>{c.system === "WIN_LOSE" ? "Win/Lose" : "Prepago"}</td>
                      <td className="num">{c.system === "PREPAGO" ? usd(c.fichas) : "—"}</td>
                      <td className="num">{usd(c.cuentaCorriente)}</td>
                      <td className="num"><span className={`badge ${Number(c.saldo) > 0.004 ? "pos" : Number(c.saldo) < -0.004 ? "neg" : "neutral"}`}>{usd(c.saldo)}</span></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="fw-bold"><td colSpan={5}>Total de las cuentas</td><td className="num">{usd(totalCuentas)}</td></tr>
                </tfoot>
              </table>
            </div>
          </div>
        );
      })()}

      <div className="panel" ref={tablaSaldosRef}>
        <div className="topbar mb-3 items-center">
          <div>
            <h3 className="m-0">Saldos por agente y club</h3>
            <div className="cluster mt-2">
              <Leyenda pos="A favor del agente" neg="A favor nuestro" />
              <Ayuda titulo="Cómo leer esta tabla">Positivo = a favor del agente (le debemos). Negativo = a favor nuestro (nos debe). Solo aparecen los agentes que no están dentro de la cuenta de un supervisor.</Ayuda>
            </div>
          </div>
          <div className="saldos-tools">
            <input
              className="search-input"
              placeholder="Buscar agente o club..."
              value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
            />
            <button
              className="btn secondary small"
              onClick={() =>
                exportCsv(
                  "saldos_por_agente_y_club.csv",
                  balancesFiltrados.map((b: any) => ({
                    agente: b.agent_name,
                    club: b.club_name,
                    sistema: b.system,
                    cierre_ultima_semana: b.system === "WIN_LOSE" ? b.ultimo_cierre_monto : "",
                    cargado: b.system === "PREPAGO" ? b.total_cargado : "",
                    descargado: b.system === "PREPAGO" ? b.total_descargado : "",
                    fichas_ganadas_mesas: b.system === "PREPAGO" ? b.total_fichas_ganadas_mesas : "",
                    fichas: fichasTotal(b),
                  }))
                )
              }
            >
              Exportar CSV
            </button>
          </div>
        </div>

        <div className="saldos-filters">
          <div className="seg">
            <button className={filtroSigno === "todos" ? "on" : ""} onClick={() => setFiltroSigno("todos")}>
              Todos<span className="n">{cuentaSigno("todos")}</span>
            </button>
            <button className={filtroSigno === "nosDeben" ? "on" : ""} onClick={() => setFiltroSigno("nosDeben")}>
              Nos deben<span className="n">{cuentaSigno("nosDeben")}</span>
            </button>
            <button className={filtroSigno === "debemos" ? "on" : ""} onClick={() => setFiltroSigno("debemos")}>
              Debemos<span className="n">{cuentaSigno("debemos")}</span>
            </button>
          </div>
          <div className="seg">
            <button className={filtroSistema === "todos" ? "on" : ""} onClick={() => setFiltroSistema("todos")}>
              Todos
            </button>
            <button className={filtroSistema === "WIN_LOSE" ? "on" : ""} onClick={() => setFiltroSistema("WIN_LOSE")}>
              Win/Lose<span className="n">{cuentaSistema("WIN_LOSE")}</span>
            </button>
            <button className={filtroSistema === "PREPAGO" ? "on" : ""} onClick={() => setFiltroSistema("PREPAGO")}>
              Prepago<span className="n">{cuentaSistema("PREPAGO")}</span>
            </button>
          </div>
          <span className="saldos-filters-spacer" />
          <label className="switch" title="Para buscar un agente y hacer un ajuste aunque no tenga fichas">
            <input type="checkbox" checked={mostrarEnCero} onChange={(e) => setMostrarEnCero(e.target.checked)} />
            <i />
            Mostrar saldos en US$ 0
          </label>
        </div>

        <div className="stat-row">
          <div className="stat-card">
            <div className="l">Fichas Prepago</div>
            <div className="v"><Cifra texto={usd(totalPrepago)} /></div>
            <div className="s">{nPrepago} cuenta{nPrepago === 1 ? "" : "s"}</div>
          </div>
          <div className="stat-card">
            <div className="l">Saldo Win/Lose</div>
            <div className="v"><Cifra texto={usd(totalWinLose)} /></div>
            <div className="s">{nWinLose} cuenta{nWinLose === 1 ? "" : "s"}</div>
          </div>
        </div>

        <div className="table-scroll saldos-table-wrap">
          <table className="table-compact table-saldo-accent saldos-table">
            <thead>
              <tr>
                <th>Agente · club</th>
                <th>Sistema</th>
                <th>Cierre últ. semana</th>
                <th className="num">Cargado</th>
                <th className="num op">− Descargado</th>
                <th className="num op">+ Mesas</th>
                <th className="num">= Fichas</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {balancesFiltrados.map((b: any) => {
                const f = fichasTotal(b);
                const pre = b.system === "PREPAGO";
                return (
                  <tr
                    key={b.id}
                    className={`row-click ${f > 0 ? "row-pos" : f < 0 ? "row-neg" : ""}`}
                    onClick={() => setDetalle({ title: `${b.agent_name} — ${b.club_name}`, agentId: b.agent_id, clubId: b.club_id })}
                  >
                    <td>
                      <div className="saldo-name">{b.agent_name}</div>
                      <div className="saldo-sub">{b.club_name}</div>
                    </td>
                    <td><SistemaDot system={b.system} /></td>
                    <td>
                      {/* Solo Win/Lose (24/09/2026, pedido de Leo: "Todos los agentes WIN/LOSE en su
                          resumen deberia aparecer el cierre final de la semana") -- el cierre de la
                          última semana cerrada de ESTE agente+club, puramente informativo: el saldo
                          ya lo tiene sumado y sigue moviéndose solo con lo que pase la semana que
                          viene (pagos/cobros/retiros), este número no. */}
                      {!pre && b.ultimo_cierre_monto !== null ? (
                        <span title={`Semana ${dateShort(b.ultimo_cierre_week_start)} - ${dateShort(b.ultimo_cierre_week_end)}`}>
                          <span className={`badge et-monto ${Number(b.ultimo_cierre_monto) > 0 ? "pos" : Number(b.ultimo_cierre_monto) < 0 ? "neg" : "neutral"}`}>
                            {usd(b.ultimo_cierre_monto)}
                          </span>
                          <span className="muted text-2xs ml-2">{dateShort(b.ultimo_cierre_week_end)}</span>
                        </span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    {/* Cargado - Descargado + Mesas = Fichas (24/09/2026, pedido de Leo). Solo
                        PREPAGO: ahí CARGA y DESCARGA son los ÚNICOS movimientos que tocan el
                        balance (ver repo/closings.ts y repo/rakebackPendiente.ts). Para WIN_LOSE el
                        balance también incluye el cierre semanal -- mostrar estas columnas ahí
                        confundiría más de lo que aclara, así que se dejan vacías. */}
                    <td className="num">{pre ? <span className="fx">{numFicha(b.total_cargado)}</span> : <span className="muted">—</span>}</td>
                    <td className="num">{pre ? <span className={`fx ${Number(b.total_descargado) !== 0 ? "neg" : ""}`}>{numFicha(-Math.abs(Number(b.total_descargado)))}</span> : <span className="muted">—</span>}</td>
                    <td className="num">{pre ? <span className={`fx ${Number(b.total_fichas_ganadas_mesas) < 0 ? "neg" : ""}`}>{numFichaSigno(b.total_fichas_ganadas_mesas)}</span> : <span className="muted">—</span>}</td>
                    <td className="num" onClick={(e) => e.stopPropagation()}>
                      {/* Fichas = balance + fichas ganadas en mesas para PREPAGO (24/09/2026,
                          aclaración de Leo: el número mostrado TIENE que ser la suma de las 3
                          columnas -- ver fichasTotal() arriba). 100% editable a mano SOLO para
                          PREPAGO (pedido de Leo: "por temas internos") -- guarda un AJUSTE por la
                          diferencia sobre el balance real, nunca pisa el número directo, así queda
                          auditado (ver guardarFichas() arriba). */}
                      {pre && editandoFichasId === b.id ? (
                        editorFichas(b)
                      ) : (
                        <span className={`saldo-big ${f > 0 ? "pos" : f < 0 ? "neg" : "neutral"}`}>{usd(f)}</span>
                      )}
                    </td>
                    <td className="saldo-edit-cell" onClick={(e) => e.stopPropagation()}>
                      {pre && editandoFichasId !== b.id && (
                        <button className="icon-btn" title="Editar fichas a mano" onClick={() => empezarEdicionFichas(b)}>
                          <IconLapiz />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {balancesFiltrados.length === 0 && (
                <tr><td colSpan={8} className="muted">Ninguna cuenta coincide con estos filtros.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="saldos-cards">
          {balancesFiltrados.map((b: any) => {
            const f = fichasTotal(b);
            const pre = b.system === "PREPAGO";
            return (
              <div
                key={b.id}
                className={`saldo-card ${f > 0 ? "is-pos" : f < 0 ? "is-neg" : ""}`}
                onClick={() => setDetalle({ title: `${b.agent_name} — ${b.club_name}`, agentId: b.agent_id, clubId: b.club_id })}
              >
                <div className="saldo-card-body">
                  <div className="saldo-card-top">
                    <div className="saldo-name">{b.agent_name}</div>
                    {pre && editandoFichasId === b.id ? null : (
                      <div className={`saldo-big ${f > 0 ? "pos" : f < 0 ? "neg" : "neutral"}`}>{usd(f)}</div>
                    )}
                  </div>
                  <div className="saldo-card-mid">
                    <div className="saldo-sub">
                      {b.club_name} · <SistemaDot system={b.system} />
                    </div>
                    {pre && editandoFichasId !== b.id && (
                      <button
                        className="icon-btn"
                        title="Editar fichas a mano"
                        onClick={(e) => {
                          e.stopPropagation();
                          empezarEdicionFichas(b);
                        }}
                      >
                        <IconLapiz />
                      </button>
                    )}
                  </div>
                  {pre && editandoFichasId === b.id && (
                    <div onClick={(e) => e.stopPropagation()} className="mt-2">
                      {editorFichas(b)}
                    </div>
                  )}
                  <div className="saldo-card-foot">
                    {pre ? (
                      <>
                        <span>Carg. <b className="fx">{numFicha(b.total_cargado)}</b></span>
                        <span>Desc. <b className="fx">{numFicha(b.total_descargado)}</b></span>
                        <span>Mesas <b className={`fx ${Number(b.total_fichas_ganadas_mesas) < 0 ? "neg" : ""}`}>{numFichaSigno(b.total_fichas_ganadas_mesas)}</b></span>
                      </>
                    ) : (
                      <span>
                        Cierre {b.ultimo_cierre_week_end ? dateShort(b.ultimo_cierre_week_end) : "—"}:{" "}
                        <b className="fx">{b.ultimo_cierre_monto !== null ? usd(b.ultimo_cierre_monto) : "—"}</b>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {balancesFiltrados.length === 0 && <div className="muted">Ninguna cuenta coincide con estos filtros.</div>}
        </div>
      </div>

      {detalle && (
        <Modal title={detalle.title} onClose={() => setDetalle(null)} wide>
          <MovimientosHistorial agentId={detalle.agentId} clubId={detalle.clubId} />
        </Modal>
      )}
    </div>
  );
}

// "Saldo neto por club" (25/09/2026) -- ordenado de mayor a menor saldo ABSOLUTO (antes: alfabético
// por nombre, ver la query original en repo/dashboard.ts que sigue trayendo el mismo orden; el
// reordenamiento es 100% client-side, no toca el backend) con una barra horizontal proporcional
// al saldo de cada club, para que salte a la vista cuál concentra más plata sin leer cada número.
// Barra divergente: crece desde un cero central hacia la derecha (saldo a favor del agente,
// verde) o hacia la izquierda (a favor nuestro, rojo) -- el cero real queda siempre visible
// como referencia en el medio, en vez de ser el borde de la barra (25/09/2026, pedido de Leo:
// "para saldos positivos y negativos por club, utilizá barras divergentes con un cero de
// referencia, manteniendo los importes visibles").
function SaldoPorClubBarras({ porClub, onClickClub }: { porClub: any[]; onClickClub: (clubId: string, club: string) => void }) {
  const ordenado = [...porClub].sort((a, b) => Math.abs(Number(b.saldo_neto)) - Math.abs(Number(a.saldo_neto)));
  const maxAbs = Math.max(...ordenado.map((c) => Math.abs(Number(c.saldo_neto))), 1);
  if (ordenado.length === 0) return <div className="muted">Sin clubes.</div>;
  return (
    <div>
      {ordenado.map((c) => {
        const saldo = Number(c.saldo_neto);
        const signo = saldo > 0 ? "pos" : saldo < 0 ? "neg" : "neutral";
        // Cada lado del cero tiene la mitad del ancho de la barra -- por eso el porcentaje es
        // sobre 50, no sobre 100.
        const anchoPct = Math.max((Math.abs(saldo) / maxAbs) * 50, saldo === 0 ? 0 : 1.5);
        return (
          <div key={c.club_id} className={`club-balance-row${c.club_id === "__cuentas_supervisores__" ? " no-click" : ""}`} onClick={c.club_id === "__cuentas_supervisores__" ? undefined : () => onClickClub(c.club_id, c.club)}>
            <div className="club-balance-name">{c.club}</div>
            <div className="club-balance-agentes">{c.agentes} {c.club_id === "__cuentas_supervisores__" ? "cuenta" : "agente"}{Number(c.agentes) === 1 ? "" : "s"}</div>
            <div className="club-balance-bar-outer">
              <div className="club-balance-bar-wrap">
                <div className="club-balance-bar-track" />
                <div className="club-balance-bar-zero" />
                <div className={`club-balance-bar-fill ${signo}`} style={{ width: `${anchoPct}%` }} />
              </div>
              <span className={`club-balance-amount ${signo === "neutral" ? "muted" : signo}`}>{usd(saldo)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// "Saldo neto por club" separado por sistema (24/09/2026, pedido de Leo: "necesito que los
// separes en resumen", extendido a Operación > Resumen). El sistema de un balance no viene
// guardado ahí (ver repo/dashboard.ts porClubPorSistema) -- se resuelve en vivo, así que un
// club sin ningún balance con ese sistema simplemente no tiene fila ahí (no se inventa un 0).
// Se muestra una sola tabla a la vez, la del sistema activo (ver pestañas General/Win-Lose/
// Prepago en el panel que la llama) -- antes eran dos paneles apilados, uno por sistema.
function SaldoPorClubPorSistema({
  porClubPorSistema,
  onClickClub,
  sistema,
}: {
  porClubPorSistema: any[];
  onClickClub: (clubId: string, club: string) => void;
  sistema: "WIN_LOSE" | "PREPAGO";
}) {
  const filas = porClubPorSistema.filter((c) => c.system === sistema);
  if (filas.length === 0) return <div className="muted">Sin saldos con este sistema.</div>;
  return (
    <table>
      <thead>
        <tr><th>Club</th><th>Agentes con saldo</th><th className="num">Saldo neto</th></tr>
      </thead>
      <tbody>
        {filas.map((c: any) => (
          <tr key={c.club_id} className={c.club_id === "__cuentas_supervisores__" ? "" : "row-click"} onClick={c.club_id === "__cuentas_supervisores__" ? undefined : () => onClickClub(c.club_id, c.club)}>
            <td>{c.club}</td>
            <td>{c.agentes}</td>
            <td className="num">
              <span className={`badge et-monto ${Number(c.saldo_neto) > 0 ? "pos" : Number(c.saldo_neto) < 0 ? "neg" : "neutral"}`}>
                {usd(c.saldo_neto)}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// "Resultado por club" separado por sistema (24/09/2026, pedido de Leo). Solo se puede separar
// lo que es atribuible a un agente puntual (rake, ganancia por rake, cierre) -- lo que es del
// CLUB entero (rodeo, ventas, tasa fija, override de Tiny) queda afuera de esta tabla, ya que
// no tiene sentido partirlo a la mitad; sigue estando en la tabla "Resultado por club" de la
// pestaña General (el total real). Por eso esta tabla NO suma exacto el total de esa pestaña en
// clubes con esos "otros ingresos" -- no es un error (la aclaración se muestra debajo, en el
// panel que llama a este componente). Una sola tabla a la vez, la del sistema activo.
function ResultadoPorClubPorSistema({ resultadoPorClub, sistema }: { resultadoPorClub: any[]; sistema: "win_lose" | "prepago" }) {
  const filas = resultadoPorClub.filter((c) => Number(c[`rake_total_${sistema}`]) !== 0 || Number(c[`cierre_agentes_${sistema}`]) !== 0);
  if (filas.length === 0) return <div className="muted">Sin cierres con este sistema esta semana.</div>;
  return (
    <table>
      <thead>
        <tr><th>Club</th><th className="num">Rake</th><th className="num">Ganancia nuestra</th><th className="num">Cierre agentes</th></tr>
      </thead>
      <tbody>
        {filas.map((c: any) => (
          <tr key={c.club_id}>
            <td>{c.club_name}</td>
            <td className="num money">{usd(c[`rake_total_${sistema}`])}</td>
            <td className="num money">{usd(c[`ganancia_${sistema}`])}</td>
            <td className="num"><span className={`badge et-monto ${Number(c[`cierre_agentes_${sistema}`]) >= 0 ? "pos" : "neg"}`}>{usd(c[`cierre_agentes_${sistema}`])}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Gráfico de evolución "Ganancia y Rake — últimas N semanas" (25/09/2026, pedido de Leo).
// SVG puro, sin librerías nuevas (mismo criterio que el gráfico de barras que reemplaza).
//
// PENDIENTE PARA UNA PRÓXIMA ETAPA (backend): hoy /dashboard/resumen -> historicoSemanal solo
// trae { week_start, week_end, ganancia } por semana (ver routes/dashboard.ts), NUNCA trajo el
// rake semana a semana -- ese dato jamás se calculó ni se guardó separado por semana, salvo el
// de LA semana actual (data.kpis.rakeSemana, un solo número). Así que la serie de Rake acá abajo
// NO se puede dibujar con datos reales todavía sin tocar esa consulta (agregarle
// SUM(wc.rake_total) al SELECT) -- lo que el pedido original decía explícitamente que había que
// dejar pendiente en vez de inventar. Por eso el gráfico dibuja SOLO la línea de Ganancia (dato
// 100% real) y deja la de Rake marcada como "próximamente" en la leyenda, en vez de fabricar
// una curva con datos que no existen. El selector de período limita a 4 u 8 semanas -- son las
// únicas cantidades que la consulta actual (LIMIT 8) puede cubrir con datos reales; "12 semanas"
// queda deshabilitado con la misma nota, ya que ampliar el LIMIT también es cambio de backend.
function EvolucionGananciaRake({ semanas }: { semanas: { week_start: string; week_end: string; ganancia: number }[] }) {
  const [periodo, setPeriodo] = useState<4 | 8 | 12>(Math.min(8, semanas.length) as 4 | 8);
  const visibles = semanas.slice(Math.max(0, semanas.length - periodo));

  const width = 100;
  const height = 130;
  const valores = visibles.map((s) => Number(s.ganancia));
  const max = Math.max(...valores, 0);
  const min = Math.min(...valores, 0);
  const rango = max - min || 1;
  const paso = visibles.length > 1 ? width / (visibles.length - 1) : 0;
  const puntoY = (v: number) => height - ((v - min) / rango) * height;
  const puntos = valores.map((v, i) => [i * paso, puntoY(v)] as const);
  const path = puntos.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
  const zeroY = puntoY(0);

  return (
    <div>
      <div className="chart-toolbar">
        <div>
          <h3 className="m-0 mb-1">Ganancia y Rake — últimas {periodo} semanas <Ayuda>Datos reales de los cierres semanales cargados. La línea de Rake semana a semana todavía no está disponible — la vamos a sumar más adelante.</Ayuda></h3>
        </div>
        <div className="cluster">
          {([4, 8, 12] as const).map((n) => {
            const disponible = n <= semanas.length;
            return (
              <button
                key={n}
                className={`chip${periodo === n ? " chip-active" : ""}`}
                disabled={!disponible}
                title={disponible ? undefined : "Por ahora solo se pueden ver hasta 8 semanas — vas a poder ver más semanas próximamente"}
                onClick={() => disponible && setPeriodo(n)}
              >
                {n} semanas
              </button>
            );
          })}
        </div>
      </div>

      <div className="chart-legend">
        <span className="chart-legend-item"><span className="chart-legend-dot ganancia" />Ganancia</span>
        <span className="chart-legend-item is-pending"><span className="chart-legend-dot rake" />Rake (próximamente)</span>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} preserveAspectRatio="none" className="chart-svg">
        <defs>
          <linearGradient id="evol-ganancia-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-2)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent-2)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {min < 0 && max > 0 && <line x1={0} y1={zeroY} x2={width} y2={zeroY} stroke="var(--border-strong)" strokeWidth={0.35} />}
        {puntos.length > 1 && (
          <path d={`${path} L ${puntos[puntos.length - 1][0]} ${height} L ${puntos[0][0]} ${height} Z`} fill="url(#evol-ganancia-area)" stroke="none" />
        )}
        {puntos.length > 1 && <path d={path} fill="none" stroke="var(--accent-2)" strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
        {puntos.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={1.6} fill="var(--accent-2)" stroke="var(--panel)" strokeWidth={0.6}>
            <title>
              Semana {dateShort(visibles[i].week_start)} al {dateShort(visibles[i].week_end)}
              {"\n"}Ganancia: {usd(valores[i])}
              {"\n"}Rake: no disponible todavía
            </title>
          </circle>
        ))}
      </svg>
      <div className="chart-axis muted">
        <span>{dateShort(visibles[0].week_start)}</span>
        <span>{dateShort(visibles[visibles.length - 1].week_end)}</span>
      </div>
    </div>
  );
}
