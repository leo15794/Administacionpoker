import { useEffect, useState } from "react";
import { api } from "../api";
import { useRetirosNuevos } from "../components/CartelRetiros";
import { cargarLibreriasPdf } from "../pdfLibs";
import { usd, usdCents, pct, dateShort } from "../fmt";
import Modal from "../components/Modal";
import ActionsMenu from "../components/ActionsMenu";
import Loading from "../components/Loading";
import Ayuda, { Leyenda } from "../components/Ayuda";
import { Contexto } from "../components/Identidad";
import { exportCsv } from "../csv";
import { usePaginado, WmPaginacion, WmTabs, WmSaldoCard, WmConteos, type WmTab } from "../components/ListaWm";
import Cifra from "../components/Cifra";
import { PcImporte, PcTotal, PcLista, PcSeg, PcResumen, fmtPc, numPc } from "../components/PagoPiezas";
import RodeoProveedorDesglose from "../components/RodeoProveedorDesglose";
import HistorialCierresCuenta from "../components/HistorialCierresCuenta";
import ComisionEditForm from "../components/ComisionEditForm";

// Sección "Proveedores" (22/09/2026, pedido de Leo) -- entidad separada de Agentes/Clubes,
// a propósito no comparte pantallas ni datos con esas ("no mezclarlo con lo que ya tenemos").
// Caso original: Manzur como "unión" en Fénix GG, que nos entrega el 75% del rake TOTAL del
// club (no un agente al 75% de sus propios jugadores -- eso sigue siendo Cierres/Liquidaciones
// normal, Manzur convive con las dos cuentas al mismo tiempo).

const GARANTIA_TIPO_LABEL: Record<string, string> = {
  ALTA: "Alta",
  AUMENTO: "Aumento",
  REDUCCION: "Reducción",
  CONSUMO: "Consumo",
  BAJA: "Baja",
};

// Dos formas de garantía (29/12/2026, pedido de Leo): a favor = plata nuestra en poder del
// proveedor (nos la debe); en contra = plata del proveedor en poder nuestro (se la debemos).
type SentidoGarantia = "A_FAVOR" | "EN_CONTRA";
const SENTIDO_LABEL: Record<SentidoGarantia, string> = { A_FAVOR: "A favor", EN_CONTRA: "En contra" };
const garantiaPendiente = (garantias: any[] | null, sentido: SentidoGarantia, proveedorId?: string) =>
  (garantias ?? [])
    .filter((g) => g.sentido === sentido && (!proveedorId || g.proveedor_id === proveedorId))
    .reduce((s, g) => s + Number(g.amount) - Number(g.consumed), 0);

type Tab = "resumen" | "saldos" | "cierres" | "hcierres" | "pagos" | "garantias" | "config";

export default function Proveedores() {
  const [tab, setTab] = useState<Tab>("cierres");
  const [verRevertidos, setVerRevertidos] = useState(false);
  // Comisión de un pago/cobro (27/11/2026): editar o quitar desde el ⋯ del pago.
  const [comisionDe, setComisionDe] = useState<any | null>(null);
  const [proveedores, setProveedores] = useState<any[] | null>(null);
  const [clubes, setClubes] = useState<any[]>([]);
  const [agentes, setAgentes] = useState<any[]>([]);
  const [autoCierreClubesTodos, setAutoCierreClubesTodos] = useState<any[]>([]);
  const [saldos, setSaldos] = useState<any[] | null>(null);
  // Listas de TODOS los proveedores; las que se muestran en las pestañas (cierres, pagos, garantias...) se filtran más abajo por el proveedor elegido.
  const [cierresTodos, setCierres] = useState<any[] | null>(null);
  const [pagosTodos, setPagos] = useState<any[] | null>(null);
  const [garantiasTodas, setGarantias] = useState<any[] | null>(null);
  const [garantiasHistTodas, setGarantiasHistorial] = useState<any[] | null>(null);
  // Proveedor elegido (21/10/2026, pedido de Leo, mockup aprobado): "" = vista general de todos.
  const [provSel, setProvSel] = useState("");
  // Cierres y pagos con el estilo de la Wallet (23/10/2026, pedido de Leo, mockup aprobado): buscador, revertidos, totales y paginación.
  const [busca, setBusca] = useState("");
  const [error, setError] = useState("");
  // Solicitudes de retiro/pago de los proveedores (16/10/2026, pedido de Leo: "necesito todo
  // esto mismo para la sección de proveedores") -- siempre visible arriba de todo, no depende
  // de ninguna pestaña (ver repo/proveedores.ts listSolicitudesRetiroPendientesTodasProveedor).
  const [solicitudes, setSolicitudes] = useState<any[] | null>(null);

  const [showNuevoProveedor, setShowNuevoProveedor] = useState(false);
  const [editandoProveedor, setEditandoProveedor] = useState<any | null>(null);
  const [showCierre, setShowCierre] = useState(false);
  const [showPago, setShowPago] = useState(false);
  // Ajuste manual (30/09/2026, pedido de Leo: "necesitamos hacer varios ajuste manuales sobre
  // los proveedores... que esos ajuste los podamos hacer desde aca adentro") -- separado del
  // modal de Pago/Cobro porque es un concepto distinto (una corrección suelta, no el cobro de
  // un cierre puntual) aunque use el mismo endpoint por abajo (origen: "AJUSTE").
  const [showAjuste, setShowAjuste] = useState(false);
  const [showGarantiaAjuste, setShowGarantiaAjuste] = useState<{ proveedorId?: string; sentido?: SentidoGarantia } | null>(null);
  const [showLiquidacion, setShowLiquidacion] = useState(false);

  // Sube con cada recarga de datos, así el "Historial de cierres" abierto también se actualiza.
  const [version, setVersion] = useState(0);

  function refresh() {
    setError("");
    setVersion((v) => v + 1);
    api.proveedores().then(setProveedores).catch((e) => setError(e.message));
    api.saldosProveedores().then(setSaldos).catch(() => {});
    api.cierresProveedor().then(setCierres).catch(() => {});
    api.pagosProveedor().then(setPagos).catch(() => {});
    api.garantiasProveedores().then(setGarantias).catch(() => {});
    api.garantiasProveedoresHistorial().then(setGarantiasHistorial).catch(() => {});
    api.autoCierreClubesTodos().then(setAutoCierreClubesTodos).catch(() => {});
  }

  function refreshSolicitudes() {
    api.solicitudesRetiroPendientesProveedor().then(setSolicitudes);
  }
  useRetirosNuevos(refreshSolicitudes);

  useEffect(() => {
    refresh();
    api.proveedoresClubes().then(setClubes);
    api.agentesProveedores().then(setAgentes);
    refreshSolicitudes();
  }, []);

  const provSelNombre = provSel ? (proveedores ?? []).find((x) => x.id === provSel)?.name : undefined;
  const delSel = (rows: any[] | null) => (rows && provSel ? rows.filter((x) => x.proveedor_id === provSel || (x.proveedor_id === undefined && x.proveedor_name === provSelNombre)) : rows ?? []);
  const qb = busca.trim().toLowerCase();
  const cierresVis = delSel(cierresTodos).filter(
    (c) => (verRevertidos || c.status !== "REVERTIDO") && (qb === "" || `${dateShort(c.week_start)} ${dateShort(c.week_end)} ${c.proveedor_name} ${c.notes ?? ""}`.toLowerCase().includes(qb))
  );
  const pagosVis = delSel(pagosTodos).filter(
    (p) => (verRevertidos || p.status !== "REVERTIDO") && (qb === "" || `${p.club_name} ${p.proveedor_name} ${p.medio} ${dateShort(p.occurred_at)}`.toLowerCase().includes(qb))
  );
  const pgCierres = usePaginado(cierresVis, "dp_prov_cierres_tamano", [verRevertidos, busca, provSel]);
  const pgPagos = usePaginado(pagosVis, "dp_prov_pagos_tamano", [verRevertidos, busca, provSel]);

  if (error) {
    return (
      <div className="error">
        No se pudo cargar Proveedores: {error}
        <div className="mt-3">
          <button className="btn secondary small" onClick={refresh}>Reintentar</button>
        </div>
      </div>
    );
  }
  if (!proveedores) return <Loading />;

  // Separado en dos KPIs en vez de un solo neto (22/09/2026, pedido de Leo: "esta mal lo de
  // saldo total a favor del proveedor... ese dinero es para nosotros" -- un total neto puede
  // dar negativo cuando la mayoría de los clubes nos deben a nosotros, y el cartel decía
  // siempre "a favor del proveedor" sin importar el signo real. Con dos números separados no
  // hay ambigüedad posible.
  const sel = provSel ? proveedores.find((x) => x.id === provSel) ?? null : null;
  const delProveedor = (rows: any[] | null) =>
    rows && sel ? rows.filter((r) => r.proveedor_id === sel.id || (r.proveedor_id === undefined && r.proveedor_name === sel.name)) : rows;
  const cierres = delProveedor(cierresTodos);
  const pagos = delProveedor(pagosTodos);
  const garantias = delProveedor(garantiasTodas);
  const garantiasHistorial = delProveedor(garantiasHistTodas);
  const saldosSel = sel ? (saldos ?? []).filter((x) => x.proveedor_id === sel.id) : [];
  const elegirProveedor = (id: string) => {
    setProvSel(id);
    setTab(id ? "resumen" : "cierres");
  };

  // Deuda total por proveedor (30/09/2026, pedido de Leo: "necesito que en proveedores
  // aparezca la deuda de manzur") -- deuda operativa (todos sus clubes) + garantía a favor − garantía en contra,
  // el mismo TOTAL CONTROLADO que ya calcula el PDF de Liquidación (ver generarLiquidacionPdf
  // más abajo) -- acá se muestra directo en la fila de la tabla, sin tener que armar un PDF.
  function deudaTotalProveedor(proveedorId: string): number {
    const deudaOperativa = -(saldos ?? [])
      .filter((s) => s.proveedor_id === proveedorId)
      .reduce((s, x) => s + Number(x.amount), 0);
    return deudaOperativa + garantiaPendiente(garantiasTodas, "A_FAVOR", proveedorId) - garantiaPendiente(garantiasTodas, "EN_CONTRA", proveedorId);
  }
  // Totales de arriba = suma de los netos de las tarjetas (29/12/2026, pedido de Leo): cada proveedor
  // se netea entre sus clubes y con sus garantías antes de caer en "nos deben" o "les debemos".
  const netos = proveedores.map((x) => deudaTotalProveedor(x.id));
  const totalAFavorNuestro = netos.reduce((s, d) => s + Math.max(d, 0), 0);
  const totalAFavorProveedor = netos.reduce((s, d) => s + Math.max(-d, 0), 0);
  // Lo que explica la diferencia entre el total y los clubes. Vacío si no hay garantías pendientes.
  function textoGarantias(proveedorId: string): string {
    const favor = garantiaPendiente(garantiasTodas, "A_FAVOR", proveedorId);
    const contra = garantiaPendiente(garantiasTodas, "EN_CONTRA", proveedorId);
    return [favor > 0.004 && `Garantía a favor ${usd(favor)}`, contra > 0.004 && `Garantía en contra ${usd(contra)}`].filter(Boolean).join(" · ");
  }

  async function onRevertirCierre(id: string) {
    if (!confirm("¿Revertir este cierre? Solo funciona si no hay pagos/cierres más nuevos encima.")) return;
    try {
      await api.revertirCierreProveedor(id);
      refresh();
    } catch (err: any) {
      alert(err.message || "No se pudo revertir.");
    }
  }

  async function onRevertirPago(id: string) {
    if (!confirm("¿Revertir este pago? Solo funciona si no hay movimientos más nuevos encima.")) return;
    try {
      await api.revertirPagoProveedor(id);
      refresh();
    } catch (err: any) {
      alert(err.message || "No se pudo revertir.");
    }
  }

  async function onRecalcularCierre(id: string) {
    if (!confirm("¿Recalcular este cierre con los datos actuales? Equivale a revertirlo y volver a aplicar las mismas líneas -- solo funciona si no hay pagos/cierres más nuevos encima.")) return;
    try {
      await api.recalcularCierreProveedor(id);
      refresh();
    } catch (err: any) {
      alert(err.message || "No se pudo recalcular.");
    }
  }

  async function onEliminarCierre(id: string) {
    if (!confirm("¿Eliminar este cierre DEL TODO? No se puede deshacer (a diferencia de \"Revertir\", esto lo saca del historial).")) return;
    try {
      await api.eliminarCierreProveedorDefinitivo(id);
      refresh();
    } catch (err: any) {
      alert(err.message || "No se pudo eliminar.");
    }
  }

  async function onEliminarPago(id: string) {
    if (!confirm("¿Eliminar este pago DEL TODO? No se puede deshacer.")) return;
    try {
      await api.eliminarPagoProveedorDefinitivo(id);
      refresh();
    } catch (err: any) {
      alert(err.message || "No se pudo eliminar.");
    }
  }

  async function onEliminarGarantia(id: string) {
    if (!confirm("¿Eliminar esta garantía DEL TODO, junto con su historial? No se puede deshacer.")) return;
    try {
      await api.eliminarGarantiaProveedorDefinitivo(id);
      refresh();
    } catch (err: any) {
      alert(err.message || "No se pudo eliminar.");
    }
  }

  async function onEliminarProveedor(id: string, nombre: string) {
    if (!confirm(`¿Eliminar a "${nombre}" DEL TODO -- saldos, cierres, pagos y garantías? No se puede deshacer.`)) return;
    try {
      await api.eliminarProveedorDefinitivo(id);
      refresh();
    } catch (err: any) {
      alert(err.message || "No se pudo eliminar.");
    }
  }

  // ---- Pantalla (19/10/2026, mockup aprobado): cierres y pagos con revertidos ocultos, menú ⋯ por fila ----
  const medioPagoTxt = (m: string) => ({ SIN_TESORERIA: "Sin tesorería", OTRO: "Otro", USDT: "USDT", EFECTIVO: "Efectivo", ZELLE: "Zelle" } as Record<string, string>)[m] ?? m;
  const esPagoReal = (p: any) => p.status !== "REVERTIDO" && (p.origen ?? "PAGO_COBRO") !== "AJUSTE";
  async function onQuitarComisionPago(p: any) {
    if (!confirm(`¿Quitar la comisión de ${usd(p.comision_monto)}? Se saca el gasto de Socios y el saldo con el proveedor vuelve a moverse solo por el importe. La tesorería queda igual.`)) return;
    try {
      await api.editarComisionPagoProveedor(p.id, { comisionPct: 0 });
      refresh();
    } catch (err: any) {
      alert(err.message || "No se pudo quitar la comisión.");
    }
  }
  const itemsPago = (p: any) => [
    ...(esPagoReal(p) ? [{ label: Number(p.comision_monto) > 0 ? "Editar comisión" : "Agregar comisión", onClick: () => setComisionDe(p) }] : []),
    ...(esPagoReal(p) && Number(p.comision_monto) > 0 ? [{ label: "Quitar comisión", onClick: () => onQuitarComisionPago(p) }] : []),
    ...(p.status !== "REVERTIDO" ? [{ label: "Revertir", onClick: () => onRevertirPago(p.id) }] : []),
    { label: "Eliminar (borrado real)…", onClick: () => onEliminarPago(p.id), danger: true },
  ];

  return (
    <div className="wm">
      <div className="topbar flex-wrap gap-3">
        <div>
          <h2>Proveedores <Ayuda>Cuentas separadas de Agentes: alguien nos entrega un % del rake TOTAL de un club (no de sus propios
            jugadores), ej. Manzur en Fénix GG.</Ayuda></h2>
          <Contexto
            chips={[
              proveedores && { texto: `${proveedores.length} proveedor${proveedores.length === 1 ? "" : "es"}` },
              solicitudes && solicitudes.length > 0 && {
                texto: `${solicitudes.length} retiro${solicitudes.length === 1 ? "" : "s"} pendiente${solicitudes.length === 1 ? "" : "s"}`,
                tono: "alerta",
              },
              solicitudes && solicitudes.length === 0 && { texto: "Sin retiros pendientes" },
            ]}
          />
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          {!sel && (
            <>
              <button className="btn secondary" onClick={() => setShowPago(true)} disabled={proveedores.length === 0}>+ Pago / cobro</button>
              <button className="btn" onClick={() => setShowCierre(true)} disabled={proveedores.length === 0}>+ Cierre semanal</button>
            </>
          )}
          <ActionsMenu
            title="Más acciones"
            items={[
              { label: "+ Nuevo proveedor", onClick: () => setShowNuevoProveedor(true) },
              ...(sel
                ? []
                : [
                    { label: "+ Ajuste manual", onClick: () => setShowAjuste(true), disabled: proveedores.length === 0 },
                    { label: "+ Liquidación PDF", onClick: () => setShowLiquidacion(true), disabled: proveedores.length === 0 },
                  ]),
            ]}
          />
        </div>
      </div>

      {solicitudes && solicitudes.length > 0 && (
        <div className="panel" id="solicitudes-retiro-proveedor" style={{ borderColor: "var(--gold)" }}>
          <h3>Solicitudes de retiro pendientes <Ayuda>Lo que piden los proveedores desde "Mi proveedor". Al marcarla como enviada se registra
            el Pago de siempre en el club elegido (misma mecánica que "+ Pago / cobro" de arriba)
            con el link de pago asentado, para que puedan ver el trackeo reflejado en su propia
            pantalla.</Ayuda></h3>
          <div className="ag-table-wrap d-block" style={{ overflowX: "auto" }}>
            <table>
              <thead><tr><th>Proveedor</th><th>Monto solicitado</th><th>Nota</th><th>Fecha</th><th></th></tr></thead>
              <tbody>
                {solicitudes.map((s) => (
                  <SolicitudRetiroProveedorRow
                    key={s.id}
                    solicitud={s}
                    clubes={clubes}
                    onDone={() => {
                      refreshSolicitudes();
                      refresh();
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Selector de proveedor (21/10/2026, pedido de Leo, mockup aprobado): "Todos" = la vista general de siempre; un proveedor = su cuenta. */}
      <div className="flex gap-3 flex-wrap m-0 mt-2 mb-4">
        <div
          className="panel m-0 py-3 px-4 cursor-pointer"
          onClick={() => elegirProveedor("")}
          style={{ minWidth: 190, ...(!sel ? { outline: "2px solid var(--accent)", outlineOffset: -2 } : {}) }}
        >
          <div className="text-lg" style={{ fontWeight: 750 }}>Todos los proveedores</div>
          <div className="saldo-sub">vista general de {proveedores.length}</div>
        </div>
        {proveedores.map((x) => {
          const d = deudaTotalProveedor(x.id);
          return (
            <div
              key={x.id}
              className="panel m-0 py-3 px-4 cursor-pointer"
              onClick={() => elegirProveedor(x.id)}
              style={{ minWidth: 190, ...(sel?.id === x.id ? { outline: "2px solid var(--accent)", outlineOffset: -2 } : {}) }}
            >
              <div className="text-lg" style={{ fontWeight: 750 }}>{x.name}</div>
              <div className="flex justify-between gap-3" style={{ alignItems: "baseline" }}>
                <span className="saldo-sub m-0">{d > 0.004 ? "nos debe" : d < -0.004 ? "le debemos" : "al día"}</span>
                <b className="text-lg" style={{ color: d > 0.004 ? "var(--amber)" : d < -0.004 ? "var(--red)" : "var(--text-dim)" }}>{usd(Math.abs(d))}</b>
              </div>
            </div>
          );
        })}
      </div>

      {!sel && (
      <>
      <WmSaldoCard etiqueta="NOS DEBEN · PROVEEDORES" monto={usd(totalAFavorNuestro)} color="var(--amber)" sub={`neto de cada proveedor, con garantías · ${proveedores.length} proveedor${proveedores.length === 1 ? "" : "es"} activo${proveedores.length === 1 ? "" : "s"}`}>
        <WmConteos
          items={[
            { etiqueta: "LES DEBEMOS", valor: usd(totalAFavorProveedor) },
            { etiqueta: "PROVEEDORES ACTIVOS", valor: proveedores.length },
            { etiqueta: "AUTO-CIERRE", valor: `${autoCierreClubesTodos.length} club${autoCierreClubesTodos.length === 1 ? "" : "es"}` },
          ]}
        />
      </WmSaldoCard>

      <div className="pv-grid">
        {proveedores.map((p) => {
          const deuda = deudaTotalProveedor(p.id);
          const saldosDelProv = (saldos ?? []).filter((s) => s.proveedor_id === p.id);
          const autos = autoCierreClubesTodos.filter((c) => c.proveedorId === p.id);
          return (
            <div key={p.id} className="panel m-0 p-4">
              <div className="flex justify-between gap-3" style={{ alignItems: "flex-start" }}>
                <div style={{ minWidth: 0 }}>
                  <div className="text-xl" style={{ fontWeight: 750, letterSpacing: "-0.01em" }}>{p.name}</div>
                  <div className="saldo-sub mt-05" title={p.notes || undefined}>
                    {p.notes ? `${p.notes} · ` : ""}
                    {saldosDelProv.length > 0 ? `${saldosDelProv.length} club${saldosDelProv.length === 1 ? "" : "es"} con saldo` : "sin movimientos todavía"}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right" title="Deuda operativa (todos sus clubes) + garantía a favor − garantía en contra">
                    <div className="saldo-big text-2xl" style={{ color: deuda > 0.004 ? "var(--amber)" : deuda < -0.004 ? "var(--red)" : "var(--text-dim)" }}>
                      {usd(Math.abs(deuda))}
                    </div>
                    <div className="saldo-sub">{deuda > 0.004 ? "nos debe" : deuda < -0.004 ? "le debemos" : "al día"}</div>
                  </div>
                  <ActionsMenu
                    items={[
                      { label: "Editar", onClick: () => setEditandoProveedor(p) },
                      { label: "Eliminar…", onClick: () => onEliminarProveedor(p.id, p.name), danger: true },
                    ]}
                  />
                </div>
              </div>
              <div className="flex gap-2 flex-wrap my-3 mx-0 items-center">
                <span className="saldo-sub m-0 mr-1">Auto-cierre</span>
                {autos.length === 0 ? (
                  <span className="muted text-xs">sin auto-cierre</span>
                ) : (
                  autos.map((c) => <span key={c.id} className="pill gold et-ficha">{c.clubName} · {pct(c.rakebackPct)}</span>)
                )}
              </div>
              {textoGarantias(p.id) && <div className="saldo-sub m-0 mb-3">{textoGarantias(p.id)}</div>}
              {saldosDelProv.length > 0 && (
                <div style={{ borderTop: "1px solid var(--border)" }}>
                  {saldosDelProv.map((s) => <ClubSaldoRow key={s.id} saldo={s} />)}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="m-0 mt-3 mb-4 flex items-center gap-2 flex-wrap">
        <Leyenda pos="A favor del proveedor (le debemos)" neg="A favor nuestro (nos debe)" />
        <Ayuda>Los saldos se actualizan solos con cada cierre semanal y cada pago/cobro -- nunca se editan a mano. Tocá un club para ver los movimientos que arman ese saldo.</Ayuda>
      </div>

      </>
      )}

      {sel && (
        <div className="panel p-4 mb-3">
          <div className="flex justify-between gap-3 flex-wrap" style={{ alignItems: "flex-start" }}>
            <div>
              <div className="deals-eyebrow">Cuenta del proveedor</div>
              <div className="text-2xl" style={{ fontWeight: 750, letterSpacing: "-0.01em" }}>{sel.name}</div>
              <div className="saldo-sub flex gap-2 flex-wrap items-center">
                {sel.notes ? `${sel.notes} · ` : ""}Auto-cierre:
                {autoCierreClubesTodos.filter((c) => c.proveedorId === sel.id).length === 0
                  ? " sin auto-cierre"
                  : autoCierreClubesTodos.filter((c) => c.proveedorId === sel.id).map((c) => <span key={c.id} className="pill gold et-ficha">{c.clubName} · {pct(c.rakebackPct)}</span>)}
              </div>
            </div>
            <div className="flex gap-2 items-center flex-wrap">
              <button className="btn" onClick={() => setShowCierre(true)}>+ Cierre semanal</button>
              <button className="btn secondary" onClick={() => setShowPago(true)}>+ Pago / cobro</button>
              <button className="btn secondary" onClick={() => setShowAjuste(true)}>+ Ajuste</button>
              <button className="btn secondary" onClick={() => setShowLiquidacion(true)}>Liquidación PDF</button>
              <ActionsMenu
                items={[
                  { label: "Editar", onClick: () => setEditandoProveedor(sel) },
                  { label: "Eliminar…", onClick: () => onEliminarProveedor(sel.id, sel.name), danger: true },
                ]}
              />
            </div>
          </div>
          {(() => {
            const d = deudaTotalProveedor(sel.id);
            return (
              <div className="mt-4" title="Deuda operativa (todos sus clubes) + garantía a favor − garantía en contra">
                <div className="saldo-sub m-0">Saldo total · {d > 0.004 ? "nos debe" : d < -0.004 ? "le debemos" : "al día"}</div>
                <div className="saldo-big text-3xl" style={{ color: d > 0.004 ? "var(--amber)" : d < -0.004 ? "var(--red)" : "var(--text-dim)" }}><Cifra texto={usd(Math.abs(d))} /></div>
                {textoGarantias(sel.id) && <div className="saldo-sub">Incluye: {textoGarantias(sel.id)}</div>}
              </div>
            );
          })()}
        </div>
      )}

      <div className="wm-card">
        <div className="wm-cab">
          <div className="wm-h">Movimientos{sel ? ` · ${sel.name}` : ""}</div>
          {(tab === "cierres" || tab === "pagos") && (
            <div className="wm-fil">
              <input className="wm-in" placeholder={tab === "cierres" ? "Buscar semana, proveedor o nota..." : "Buscar club, proveedor o medio..."} value={busca} onChange={(e) => setBusca(e.target.value)} />
              <button type="button" className={`wm-in wm-btn ${verRevertidos ? "on" : ""}`} onClick={() => setVerRevertidos((v) => !v)}>Mostrar revertidos</button>
              <button
                type="button"
                className="wm-in wm-btn"
                onClick={() =>
                  tab === "cierres"
                    ? exportCsv("proveedores-cierres.csv", cierresVis.map((c) => ({ semana_desde: c.week_start, semana_hasta: c.week_end, proveedor: c.proveedor_name, estado: c.status, cierre: c.cierre, saldo_resultante: c.saldo_nuevo, notas: c.notes ?? "" })))
                    : exportCsv("proveedores-pagos.csv", pagosVis.map((p) => ({ fecha: p.occurred_at, proveedor: p.proveedor_name, club: p.club_name, tipo: p.direction, medio: p.medio, monto: p.amount, saldo_resultante: p.saldo_nuevo, estado: p.status })))
                }
              >
                Exportar CSV
              </button>
            </div>
          )}
        </div>
        <WmTabs
          actual={tab}
          onChange={setTab}
          tabs={
            [
              ...(sel ? [{ k: "resumen", t: "Resumen" }] : []),
              { k: "cierres", t: "Cierres", n: cierres?.length ?? 0 },
              ...(sel ? [{ k: "hcierres", t: "Historial de cierres" }] : []),
              { k: "pagos", t: "Pagos / cobros", n: pagos?.length ?? 0 },
              { k: "garantias", t: "Garantías", n: garantias?.length ?? 0 },
              ...(sel ? [{ k: "config", t: "Configuración" }] : []),
            ] as WmTab<Tab>[]
          }
        />

        {tab === "resumen" && sel && (
          <>
            <h4 className="m-0 mb-2">Saldo por club <Ayuda>Tocá un club para ver los movimientos que arman ese saldo.</Ayuda></h4>
            <div className="mb-3"><Leyenda pos="A favor del proveedor (le debemos)" neg="A favor nuestro (nos debe)" /></div>
            {saldosSel.length === 0 ? (
              <div className="muted">Todavía no tiene movimientos.</div>
            ) : (
              <>
                {saldosSel.map((x) => <ClubSaldoRow key={x.id} saldo={x} />)}
                <div className="flex justify-between py-3 px-05 fw-bold" style={{ borderTop: "1px solid var(--border)" }}>
                  <span>Total de los clubes</span>
                  <span>{(() => { const t = saldosSel.reduce((a, x) => a + Number(x.amount), 0); return (t < 0 ? "−" : "") + usd(Math.abs(t)); })()}</span>
                </div>
              </>
            )}
          </>
        )}

        {tab === "cierres" && (
          <>
            <div className="muted text-xs mb-3">
              Un cierre puede tener varias líneas (club y/o agente) -- tocá una fila para ver el detalle.
            </div>
            {!cierres ? (
              <Loading />
            ) : cierres.length === 0 ? (
              <div className="muted">Todavía no hay cierres cargados.</div>
            ) : (
              <>
                <div className="ag-table-wrap">
                  <table className="saldos-table">
                    <thead>
                      <tr><th>Semana</th><th>Estado</th><th className="num">Cierre</th><th className="num">Saldo resultante</th><th></th></tr>
                    </thead>
                    <tbody>
                      {pgCierres.recorte.map((c) => (
                        <CierreRow key={c.id} cierre={c} onRevertir={onRevertirCierre} onRecalcular={onRecalcularCierre} onEliminar={onEliminarCierre} />
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="ag-cards">
                  {pgCierres.recorte.map((c) => (
                    <CierreCard key={c.id} cierre={c} onRevertir={onRevertirCierre} onRecalcular={onRecalcularCierre} onEliminar={onEliminarCierre} />
                  ))}
                </div>
                <div className="wm-pie">
                  <div className="wm-tot">
                    <span>Cierres filtrados <b className={cierresVis.reduce((a, c) => a + Number(c.cierre), 0) >= 0 ? "in" : "out"}>{(() => { const t = cierresVis.reduce((a, c) => a + Number(c.cierre), 0); return (t < 0 ? "−" : "") + usd(Math.abs(t)); })()}</b></span>
                    <small>
                      {cierresVis.length} cierre{cierresVis.length === 1 ? "" : "s"}
                      {!verRevertidos && cierres.length > cierresVis.length && !busca ? ` · ${cierres.length - cierresVis.length} revertido${cierres.length - cierresVis.length === 1 ? "" : "s"} oculto${cierres.length - cierresVis.length === 1 ? "" : "s"}` : ""}
                    </small>
                  </div>
                </div>
                <WmPaginacion p={pgCierres} unidad="cierres" />
              </>
            )}
          </>
        )}

        {tab === "hcierres" && sel && <HistorialCierresCuenta key={`${sel.id}-${version}`} cuentaId={sel.id} proveedor />}

        {tab === "pagos" && (
          <>
            {!pagos ? (
              <Loading />
            ) : pagos.length === 0 ? (
              <div className="muted">Todavía no hay pagos/cobros cargados.</div>
            ) : (
              <>
                <div className="ag-table-wrap">
                  <table className="saldos-table">
                    <thead>
                      <tr><th>Fecha</th><th>Proveedor · club</th><th>Tipo</th><th>Medio</th><th className="num">Monto</th><th className="num">Saldo resultante</th><th>Link</th><th></th></tr>
                    </thead>
                    <tbody>
                      {pgPagos.recorte.map((p) => (
                        <tr key={p.id} className={p.status === "REVERTIDO" ? "fila-rev" : undefined}>
                          <td className="muted">{dateShort(p.occurred_at)}</td>
                          <td>
                            <div className="saldo-name">{p.club_name}</div>
                            <div className="saldo-sub">{p.proveedor_name}</div>
                          </td>
                          <td>
                            <span className={`pill et-tipo ${p.direction === "PAGO" ? "a" : "g"}`}>{p.direction === "PAGO" ? "Pago · le dimos" : "Cobro · nos dio"}</span>
                            {p.status === "REVERTIDO" && <span className="pill r et-anu ml-2">Revertido</span>}
                            <ComisionPago p={p} />
                          </td>
                          <td className="muted">{medioPagoTxt(p.medio)}</td>
                          <td className="num"><span className={`saldo-big ${p.direction === "COBRO" ? "pos" : "neg"}`}>{p.direction === "COBRO" ? "+" : "−"}{usd(p.amount)}</span></td>
                          <td className="num money">{usd(p.saldo_nuevo)}</td>
                          <td className="muted text-xs">
                            {p.payment_link ? <a className="link-pago" href={p.payment_link} target="_blank" rel="noreferrer">Ver pago ↗</a> : "—"}
                          </td>
                          <td className="text-right" style={{ width: 60 }}><ActionsMenu items={itemsPago(p)} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="ag-cards">
                  {pgPagos.recorte.map((p) => (
                    <div key={p.id} className={`saldo-card ${p.direction === "COBRO" ? "is-pos" : "is-neg"}${p.status === "REVERTIDO" ? " fila-rev" : ""}`}>
                      <div className="saldo-card-body">
                        <div className="saldo-card-top">
                          <div className="saldo-name">{p.club_name}</div>
                          <div className={`saldo-big ${p.direction === "COBRO" ? "pos" : "neg"}`}>{p.direction === "COBRO" ? "+" : "−"}{usd(p.amount)}</div>
                        </div>
                        <div className="saldo-card-mid">
                          <div className="saldo-sub flex gap-2 items-center flex-wrap">
                            <span className={`pill et-tipo ${p.direction === "PAGO" ? "a" : "g"}`}>{p.direction === "PAGO" ? "Pago · le dimos" : "Cobro · nos dio"}</span>
                            {p.status === "REVERTIDO" && <span className="pill r et-anu">Revertido</span>}
                            {medioPagoTxt(p.medio)} · {dateShort(p.occurred_at)}
                            <ComisionPago p={p} />
                          </div>
                          <ActionsMenu items={itemsPago(p)} />
                        </div>
                        <div className="saldo-card-foot">
                          <span>{p.proveedor_name} · saldo resultante <b>{usd(p.saldo_nuevo)}</b></span>
                          {p.payment_link && <a className="link-pago" href={p.payment_link} target="_blank" rel="noreferrer">Ver pago ↗</a>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="wm-pie">
                  <div className="wm-tot">
                    <span>Neto de los pagos / cobros filtrados <b className={pagosVis.filter((p) => p.status !== "REVERTIDO").reduce((a, p) => a + (p.direction === "COBRO" ? 1 : -1) * Number(p.amount), 0) >= 0 ? "in" : "out"}>{(() => { const t = pagosVis.filter((p) => p.status !== "REVERTIDO").reduce((a, p) => a + (p.direction === "COBRO" ? 1 : -1) * Number(p.amount), 0); return (t < 0 ? "−" : "+") + usd(Math.abs(t)); })()}</b></span>
                    <small>{pagosVis.length} movimiento{pagosVis.length === 1 ? "" : "s"}</small>
                  </div>
                </div>
                <WmPaginacion p={pgPagos} unidad="pagos / cobros" />
              </>
            )}
          </>
        )}

        {tab === "garantias" && (
          <>
            <div className="stat-row">
              <div className="stat-card">
                <div className="l">Garantía a favor</div>
                <div className="v"><Cifra texto={usd(garantiaPendiente(garantias, "A_FAVOR"))} /></div>
                <div className="saldo-sub">plata nuestra que tiene el proveedor · nos la debe</div>
              </div>
              <div className="stat-card">
                <div className="l">Garantía en contra</div>
                <div className="v"><Cifra texto={usd(garantiaPendiente(garantias, "EN_CONTRA"))} /></div>
                <div className="saldo-sub">plata del proveedor que tenemos nosotros · se la debemos</div>
              </div>
            </div>
            <div className="flex justify-between items-center mb-2">
              <h3 className="m-0">Garantías activas</h3>
              <button className="btn secondary small" onClick={() => setShowGarantiaAjuste({ proveedorId: sel?.id })}>+ Ajustar garantía</button>
            </div>
            {!garantias ? (
              <Loading />
            ) : garantias.length === 0 ? (
              <div className="muted">Todavía no hay garantías activas.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table>
                  <thead><tr><th>Proveedor</th><th>Forma</th><th>Garantizado</th><th>Consumido</th><th>Pendiente</th><th>Notas</th><th></th></tr></thead>
                  <tbody>
                    {garantias.map((g) => (
                      <tr key={g.id}>
                        <td>{g.proveedor_name}</td>
                        <td style={{ whiteSpace: "nowrap" }}>{SENTIDO_LABEL[g.sentido as SentidoGarantia]}</td>
                        <td>{usd(g.amount)}</td>
                        <td>{usd(g.consumed)}</td>
                        <td><span className="badge neutral et-monto">{usd(Number(g.amount) - Number(g.consumed))}</span></td>
                        <td className="muted text-xs" title={g.notes || undefined}>{g.notes || "—"}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button className="btn secondary small" onClick={() => setShowGarantiaAjuste({ proveedorId: g.proveedor_id, sentido: g.sentido })}>Ajustar</button>{" "}
                          <button className="btn danger small" onClick={() => onEliminarGarantia(g.id)}>Eliminar</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <h3 className="m-0 mt-5 mb-2">Historial de garantías</h3>
            {!garantiasHistorial ? (
              <Loading />
            ) : garantiasHistorial.length === 0 ? (
              <div className="muted">Todavía no hay movimientos.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table>
                  <thead><tr><th>Fecha</th><th>Proveedor</th><th>Forma</th><th>Tipo</th><th>Monto</th><th>Resultante</th><th>Consumido</th><th>Notas</th></tr></thead>
                  <tbody>
                    {garantiasHistorial.map((m) => (
                      <tr key={m.id}>
                        <td>{dateShort(m.occurred_at)}</td>
                        <td>{m.proveedor_name}</td>
                        <td style={{ whiteSpace: "nowrap" }}>{SENTIDO_LABEL[m.sentido as SentidoGarantia]}</td>
                        <td><span className="badge neutral">{GARANTIA_TIPO_LABEL[m.type] ?? m.type}</span></td>
                        <td>{m.type === "BAJA" ? "—" : usd(m.amount)}</td>
                        <td>{usd(m.resulting_amount)}</td>
                        <td>{usd(m.resulting_consumed)}</td>
                        <td className="muted text-xs" title={m.notes || undefined}>{m.notes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
        {tab === "config" && sel && (
          <>
            <h4 className="m-0 mb-1">Auto-cierre por club <Ayuda>Cada vez que se guarda "Ingreso por ventas" en Resumen por club de uno de estos clubes, el cierre semanal de {sel.name} se aplica solo con ese % de rakeback.</Ayuda></h4>
            <AutoCierreClubesEditor proveedorId={sel.id} clubes={clubes} />
            <div className="flex gap-2 mt-5">
              <button className="btn secondary" onClick={() => setEditandoProveedor(sel)}>Editar nombre y notas</button>
            </div>
          </>
        )}
      </div>

      {comisionDe && (
        <Modal title={Number(comisionDe.comision_monto) > 0 ? "Editar comisión" : "Agregar comisión"} onClose={() => setComisionDe(null)}>
          <ComisionEditForm
            descripcion={`${comisionDe.direction === "PAGO" ? "Pago a" : "Cobro de"} ${comisionDe.proveedor_name} · ${comisionDe.club_name} · ${usd(comisionDe.amount)} · ${dateShort(comisionDe.occurred_at)}`}
            importe={Number(comisionDe.amount)}
            pctInicial={Number(comisionDe.comision_monto) > 0 ? Number(comisionDe.comision_pct) : 0}
            quienInicial={comisionDe.comision_quien === "ELLOS" ? "ELLOS" : "NOSOTROS"}
            nota="Cambia el gasto operativo en Socios y el saldo con el proveedor (se descuenta importe ± comisión). La tesorería queda igual. Solo se puede si es el último movimiento de ese club."
            onCancel={() => setComisionDe(null)}
            onGuardar={async (pct, quien) => {
              await api.editarComisionPagoProveedor(comisionDe.id, { comisionPct: pct, comisionQuien: quien });
              setComisionDe(null);
              refresh();
            }}
          />
        </Modal>
      )}

      {showNuevoProveedor && (
        <Modal title="Nuevo proveedor" onClose={() => setShowNuevoProveedor(false)}>
          <NuevoProveedorForm clubes={clubes} onDone={() => { setShowNuevoProveedor(false); refresh(); }} />
        </Modal>
      )}
      {editandoProveedor && (
        <Modal title={`Editar ${editandoProveedor.name}`} onClose={() => setEditandoProveedor(null)}>
          <NuevoProveedorForm
            proveedor={editandoProveedor}
            clubes={clubes}
            onDone={() => { setEditandoProveedor(null); refresh(); }}
          />
        </Modal>
      )}
      {showCierre && (
        <Modal title="Cierre semanal de proveedor" onClose={() => setShowCierre(false)}>
          <CierreForm
            proveedores={proveedores}
            clubes={clubes}
            agentes={agentes}
            proveedorInicial={sel?.id}
            onDone={() => { setShowCierre(false); refresh(); }}
          />
        </Modal>
      )}
      {showPago && (
        <Modal title={sel ? `Pago / cobro a ${sel.name}` : "Pago / cobro a proveedor"} onClose={() => setShowPago(false)}>
          <PagoForm
            proveedores={proveedores}
            clubes={clubes}
            saldos={saldos ?? []}
            proveedorInicial={sel?.id}
            onDone={() => { setShowPago(false); refresh(); }}
            onCancel={() => setShowPago(false)}
          />
        </Modal>
      )}
      {showAjuste && (
        <Modal title="Ajuste manual de proveedor" onClose={() => setShowAjuste(false)}>
          <AjusteForm
            proveedores={proveedores}
            clubes={clubes}
            proveedorInicial={sel?.id}
            onDone={() => { setShowAjuste(false); refresh(); }}
          />
        </Modal>
      )}
      {showGarantiaAjuste && (
        <Modal title="Ajustar garantía de proveedor" onClose={() => setShowGarantiaAjuste(null)}>
          <GarantiaAjusteForm
            proveedores={proveedores}
            garantias={garantiasTodas ?? []}
            preselectProveedorId={showGarantiaAjuste.proveedorId}
            preselectSentido={showGarantiaAjuste.sentido}
            onDone={() => { setShowGarantiaAjuste(null); refresh(); }}
          />
        </Modal>
      )}
      {showLiquidacion && (
        <Modal title="Liquidación PDF de proveedor" onClose={() => setShowLiquidacion(false)}>
          <LiquidacionProveedorForm
            proveedores={proveedores}
            saldos={saldos ?? []}
            garantias={garantiasTodas ?? []}
            proveedorInicial={sel?.id}
            onDone={() => setShowLiquidacion(false)}
          />
        </Modal>
      )}
    </div>
  );
}

// Fila de club dentro de la tarjeta de un proveedor (22/09/2026, pedido de Leo: "en algun lado
// tendria que tener el saldo que van sumando y restando, porque asi queda muy mezclado") -- al
// tocarla, trae el historial de movimientos (cierres de club/agente + pagos/cobros) de ESE
// proveedor+club puntual, con el saldo antes/después de cada uno, para ver de dónde sale el número.
function ClubSaldoRow({ saldo }: { saldo: any }) {
  const [abierto, setAbierto] = useState(false);
  const [movimientos, setMovimientos] = useState<any[] | null>(null);

  function toggle() {
    const next = !abierto;
    setAbierto(next);
    if (next && !movimientos) {
      api.movimientosSaldoProveedor(saldo.proveedor_id, saldo.club_id).then(setMovimientos).catch(() => setMovimientos([]));
    }
  }

  const monto = Number(saldo.amount);
  return (
    <div style={{ borderTop: "1px solid var(--border)" }}>
      <div className="flex justify-between items-center py-2 px-05 cursor-pointer" onClick={toggle}>
        <div>
          <div className="saldo-name fw-semibold">{saldo.club_name}</div>
          <div className="saldo-sub">
            actualizado {dateShort(saldo.updated_at)}
            {saldo.memoria_rodeo !== null && saldo.memoria_rodeo !== undefined && (
              Number(saldo.memoria_rodeo) > 0.004
                ? <span className="pill r ml-2">Memoria rodeo {usdCents(saldo.memoria_rodeo)}</span>
                : <span className="pill g ml-2">Rodeo sin memoria</span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`saldo-big ${monto > 0 ? "pos" : monto < 0 ? "neg" : "neutral"}`}>{monto < 0 ? "−" : ""}{usd(Math.abs(monto))}</span>
          <span className="text-xs" style={{ color: "var(--text-faint)" }}>{abierto ? "▴" : "▾"}</span>
        </div>
      </div>
      {abierto && (
        <div className="p-2" style={{ background: "rgba(255,255,255,0.02)", overflowX: "auto" }}>
          {!movimientos ? (
            <div className="muted text-xs p-2">Cargando movimientos...</div>
          ) : movimientos.length === 0 ? (
            <div className="muted text-xs p-2">Sin movimientos registrados para este club.</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Fecha</th><th>Movimiento</th><th>Delta</th><th>Saldo antes</th><th>Saldo después</th><th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {movimientos.map((m) => (
                  <tr key={m.id} className={m.status === "REVERTIDO" ? "fila-rev fila-rev-50" : undefined}>
                    <td className="muted">{dateShort(m.fecha)}</td>
                    <td>{m.label}</td>
                    <td>
                      <span className={`badge ${m.delta > 0 ? "pos" : m.delta < 0 ? "neg" : "neutral"}`}>{usd(m.delta)}</span>
                    </td>
                    <td className="muted">{usd(m.saldoAnterior)}</td>
                    <td className="muted">{usd(m.saldoNuevo)}</td>
                    <td className="muted">{m.status === "REVERTIDO" ? "Revertido" : "Aplicado"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

function EstadoCierre({ status }: { status: string }) {
  return status === "REVERTIDO" ? <span className="pill r et-anu">Revertido</span> : <span className="pill g">Aplicado</span>;
}

function LineasCierre({ lineas }: { lineas: any[] | null }) {
  if (!lineas) return <div className="muted text-xs p-2">Cargando líneas...</div>;
  if (lineas.length === 0) return <div className="muted text-xs p-2">Sin líneas registradas (cierre del formato anterior).</div>;
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="my-1 mx-0">
        <thead>
          <tr>
            <th>Tipo</th><th>Club</th><th>Agente</th><th>Resultado</th><th>Rake</th><th>%</th>
            <th>Rebate club</th><th>Rodeo</th><th>Monto bruto</th><th>Aplicado al saldo</th>
          </tr>
        </thead>
        <tbody>
          {lineas.map((l) => {
            // Las líneas tipo AGENTE no guardan su propio resultado/rake/rakeback/rodeo
            // (solo el weekly_closing_id de referencia) -- listLineasCierreProveedor
            // trae ese desglose con un LEFT JOIN a weekly_closings (wc_*), se muestra
            // tal cual quedó aplicado en Cierres semanales, nunca se recalcula acá.
            const esAgente = l.tipo === "AGENTE";
            const resultado = esAgente ? l.wc_result : l.resultado_total;
            const rakeTotal = esAgente ? l.wc_rake_total : l.rake_total;
            const rodeo = esAgente ? l.wc_rodeo : l.impacto_rodeo;
            return (
              <tr key={l.id}>
                <td>{l.tipo === "CLUB" ? "Club total" : l.tipo === "SUPER_AGENCIA" ? `Super agencia ${l.super_agencia_name ?? ""}`.trim() : l.tipo === "AJUSTE" ? `Ajuste${l.notes ? `: ${l.notes}` : ""}` : "Agente"}</td>
                <td>{l.club_name}</td>
                <td>{l.agent_name ?? "—"}</td>
                <td>{resultado !== null && resultado !== undefined ? usd(resultado) : "—"}</td>
                <td>{rakeTotal !== null && rakeTotal !== undefined ? usd(rakeTotal) : "—"}</td>
                <td>{(esAgente ? l.wc_rakeback_pct : l.rakeback_pct) !== null && (esAgente ? l.wc_rakeback_pct : l.rakeback_pct) !== undefined ? pct(esAgente ? l.wc_rakeback_pct : l.rakeback_pct) : "—"}</td>
                <td>{l.club_rebate !== null ? usd(l.club_rebate) : "—"}</td>
                <td style={{ minWidth: l.rodeo_detalle ? 190 : undefined }}>
                  {rodeo !== null && rodeo !== undefined ? usd(rodeo) : "—"}
                  {!esAgente && <RodeoProveedorDesglose detalle={l.rodeo_detalle} compacto />}
                </td>
                <td>{usd(l.monto_crudo)}</td>
                <td><b>{usd(l.monto_aplicado)}</b></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type CierreProps = {
  cierre: any;
  onRevertir: (id: string) => void;
  onRecalcular: (id: string) => void;
  onEliminar: (id: string) => void;
};

function itemsCierreProveedor({ cierre, onRevertir, onRecalcular, onEliminar }: CierreProps) {
  return [
    ...(cierre.status !== "REVERTIDO"
      ? [
          { label: "Recalcular", onClick: () => onRecalcular(cierre.id) },
          { label: "Revertir", onClick: () => onRevertir(cierre.id) },
        ]
      : []),
    { label: "Eliminar (borrado real)…", onClick: () => onEliminar(cierre.id), danger: true },
  ];
}

function useLineasCierre(cierreId: string) {
  const [abierto, setAbierto] = useState(false);
  const [lineas, setLineas] = useState<any[] | null>(null);
  function toggle() {
    const next = !abierto;
    setAbierto(next);
    if (next && !lineas) {
      api.lineasCierreProveedor(cierreId).then(setLineas).catch(() => setLineas([]));
    }
  }
  return { abierto, lineas, toggle };
}

function CierreRow(props: CierreProps) {
  const { cierre } = props;
  const { abierto, lineas, toggle } = useLineasCierre(cierre.id);
  const monto = Number(cierre.cierre);
  return (
    <>
      <tr className={`cursor-pointer${cierre.status === "REVERTIDO" ? " fila-rev" : ""}`} onClick={toggle}>
        <td>
          <div className="wm-who">
            <span className={`wm-av ${monto < -0.004 ? "n" : ""}`}>{String(dateShort(cierre.week_start)).slice(0, 2)}</span>
            <div>
              <div className="saldo-name">{dateShort(cierre.week_start)} - {dateShort(cierre.week_end)}</div>
              <div className="saldo-sub">{cierre.proveedor_name}{cierre.notes ? ` · ${cierre.notes}` : ""}</div>
            </div>
          </div>
        </td>
        <td><EstadoCierre status={cierre.status} /></td>
        <td className="num"><span className={`saldo-big ${monto > 0 ? "pos" : monto < 0 ? "neg" : "neutral"}`}>{monto < 0 ? "−" : ""}{usd(Math.abs(monto))}</span></td>
        <td className="num money">{usd(cierre.saldo_nuevo)}</td>
        <td className="text-right" style={{ width: 60 }} onClick={(e) => e.stopPropagation()}>
          <ActionsMenu items={itemsCierreProveedor(props)} />
        </td>
      </tr>
      {abierto && (
        <tr>
          <td colSpan={5} style={{ background: "rgba(255,255,255,0.02)" }}>
            <LineasCierre lineas={lineas} />
          </td>
        </tr>
      )}
    </>
  );
}

function CierreCard(props: CierreProps) {
  const { cierre } = props;
  const { abierto, lineas, toggle } = useLineasCierre(cierre.id);
  const monto = Number(cierre.cierre);
  return (
    <div className={`saldo-card ${monto > 0 ? "is-pos" : monto < 0 ? "is-neg" : ""}${cierre.status === "REVERTIDO" ? " fila-rev" : ""}`} onClick={toggle}>
      <div className="saldo-card-body">
        <div className="saldo-card-top">
          <div className="saldo-name">{dateShort(cierre.week_start)} - {dateShort(cierre.week_end)}</div>
          <div className={`saldo-big ${monto > 0 ? "pos" : monto < 0 ? "neg" : "neutral"}`}>{monto < 0 ? "−" : ""}{usd(Math.abs(monto))}</div>
        </div>
        <div className="saldo-card-mid">
          <div className="saldo-sub flex gap-2 items-center">{cierre.proveedor_name} <EstadoCierre status={cierre.status} /></div>
          <div onClick={(e) => e.stopPropagation()}><ActionsMenu items={itemsCierreProveedor(props)} /></div>
        </div>
        <div className="saldo-card-foot">
          <span>Saldo antes <b>{usd(cierre.saldo_anterior)}</b></span>
          <span>Saldo después <b>{usd(cierre.saldo_nuevo)}</b></span>
        </div>
        {abierto && <div className="mt-2" onClick={(e) => e.stopPropagation()}><LineasCierre lineas={lineas} /></div>}
      </div>
    </div>
  );
}

// Sirve para crear Y para editar (pasando `proveedor`). El auto-cierre (qué clubes cierran
// solos cuando se guarda "Resumen por club") vive en una tabla aparte con N clubes por
// proveedor (22/09/2026, caso Manzur: M CHOCO Y Fénix GG a la vez, no uno solo) -- se edita
// con AutoCierreClubesEditor más abajo, y solo cuando el proveedor ya existe (necesita su id).
function NuevoProveedorForm({
  proveedor,
  clubes,
  onDone,
}: {
  proveedor?: any;
  clubes: any[];
  onDone: () => void;
}) {
  const [name, setName] = useState(proveedor?.name ?? "");
  const [notes, setNotes] = useState(proveedor?.notes ?? "");
  const [rodeoAFavor, setRodeoAFavor] = useState(proveedor?.rodeo_a_favor_nuestro === true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!name.trim()) return setMsg({ ok: false, text: "El nombre es obligatorio." });
    setLoading(true);
    const payload = { name: name.trim(), notes: notes.trim() || undefined };
    try {
      if (proveedor) {
        await api.actualizarProveedor(proveedor.id, { ...payload, rodeoAFavorNuestro: rodeoAFavor });
      } else {
        await api.crearProveedor(payload);
      }
      onDone();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo guardar el proveedor." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <form onSubmit={onSubmit}>
        <div className="field">
          <label>Nombre</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Manzur (unión Fénix GG)" />
        </div>
        <div className="field">
          <label>Notas (opcional)</label>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Descripción de la relación, referencia, etc." />
        </div>
        {proveedor && (
          <label className="flex gap-2 m-0 mt-2 mb-3 text-md" style={{ alignItems: "flex-start" }}>
            <input className="mt-1" type="checkbox" checked={rodeoAFavor} onChange={(e) => setRodeoAFavor(e.target.checked)} />
            <span>El rodeo es a favor nuestro <span className="muted">(en el cierre de club, el rodeo baja lo que le debemos al proveedor en vez de sumarle)</span></span>
          </label>
        )}
        {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
        <button className="btn" disabled={loading}>{loading ? "Guardando..." : proveedor ? "Guardar cambios" : "Crear"}</button>
      </form>
      {proveedor && <AutoCierreClubesEditor proveedorId={proveedor.id} clubes={clubes} />}
      {!proveedor && (
        <div className="muted text-xs mt-3">
          Después de crear el proveedor podés volver a "Editar" para configurar los clubes de auto-cierre.
        </div>
      )}
    </>
  );
}

// Lista de clubes configurados para auto-cierre de este proveedor, con alta y baja (22/09/2026,
// pedido de Leo: "que se haga automaticamente en proveedores, asi no tenemos que cargar de
// nuevo todo" -- ahora soporta cualquier cantidad de clubes por proveedor, no solo uno. Cada
// vez que se guarda el resumen semanal de uno de estos clubes en "Resumen por club", se aplica
// (o se agrega, si el proveedor ya tiene cierre esa semana por otro club) solo el cierre de
// este proveedor para ese club, sin tener que volver acá.
function AutoCierreClubesEditor({ proveedorId, clubes }: { proveedorId: string; clubes: any[] }) {
  const [configs, setConfigs] = useState<any[] | null>(null);
  const [clubId, setClubId] = useState("");
  const [rakebackPct, setRakebackPct] = useState("75");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  function refresh() {
    api.autoCierreClubesProveedor(proveedorId).then(setConfigs).catch(() => setConfigs([]));
  }
  useEffect(refresh, [proveedorId]);

  async function onAgregar() {
    setMsg(null);
    if (!clubId) return setMsg({ ok: false, text: "Elegí un club." });
    if (!(Number(rakebackPct) > 0)) return setMsg({ ok: false, text: "El % de rakeback tiene que ser mayor a 0." });
    setLoading(true);
    try {
      await api.agregarAutoCierreClub(proveedorId, { clubId, rakebackPct: Number(rakebackPct) / 100 });
      setClubId("");
      setRakebackPct("75");
      refresh();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo agregar el club." });
    } finally {
      setLoading(false);
    }
  }

  async function onQuitar(configId: string) {
    if (!confirm("¿Quitar este club del auto-cierre? El cierre semanal de este club para este proveedor va a pasar a cargarse a mano.")) return;
    try {
      await api.eliminarAutoCierreClub(configId);
      refresh();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo quitar." });
    }
  }

  const clubesDisponibles = clubes.filter((c) => !(configs ?? []).some((cfg) => cfg.clubId === c.id));

  return (
    <div className="mt-4 pt-4" style={{ borderTop: "1px solid var(--border, #333)" }}>
      <label className="fw-semibold text-sm">Clubes de auto-cierre</label>
      <div className="muted text-xs m-0 mt-1 mb-3">
        Cada club de esta lista cierra solo (con el % fijo indicado) cada vez que se guarda el resumen semanal de ese
        club en "Resumen por club" -- sin tener que volver a esta pantalla.
      </div>
      {configs === null ? (
        <Loading />
      ) : configs.length === 0 ? (
        <div className="muted text-sm mb-3">Sin clubes configurados -- este proveedor se cierra a mano.</div>
      ) : (
        <table className="mb-3">
          <thead><tr><th>Club</th><th>% rakeback</th><th></th></tr></thead>
          <tbody>
            {configs.map((cfg) => (
              <tr key={cfg.id}>
                <td>{cfg.clubName}</td>
                <td>{pct(cfg.rakebackPct)}</td>
                <td><button type="button" className="btn danger small" onClick={() => onQuitar(cfg.id)}>Quitar</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="form-grid">
        <div className="field">
          <label>Agregar club</label>
          <select value={clubId} onChange={(e) => setClubId(e.target.value)}>
            <option value="">Elegir club...</option>
            {clubesDisponibles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>% rakeback fijo</label>
          <input value={rakebackPct} onChange={(e) => setRakebackPct(e.target.value)} type="number" step="0.01" />
        </div>
      </div>
      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button type="button" className="btn secondary small" disabled={loading} onClick={onAgregar}>
        {loading ? "Agregando..." : "+ Agregar club"}
      </button>
    </div>
  );
}

// Un cierre de proveedor cubre UNA semana y puede tener varias líneas (22/09/2026, pedido de
// Leo, caso Manzur: línea CLUB para Fénix GG donde es "la unión" + línea AGENTE para M CHOCO
// en Fénix Suprema, que ya tiene su cierre normal en Cierres semanales). Línea CLUB: el total
// del club (nunca se re-tipea, sale de "Resumen por club"), se guarda invertido -- esa
// inversión es exclusiva de acá. Línea AGENTE: el cierre YA APLICADO de un agente puntual en
// Cierres semanales, tal cual, sin invertir.
// Línea SUPER_AGENCIA (02/12/2026, pedido de Leo): elegís una super agencia del proveedor y su %; se calcula como un "Club total"
// pero solo con los agentes de esa super agencia, y esos agentes salen del Club total del mismo cierre (Leo eligió no contarlos dos veces).
type LineaTipo = "CLUB" | "AGENTE" | "SUPER_AGENCIA";
interface LineaState {
  key: number;
  tipo: LineaTipo;
  clubId: string;
  rakebackPct: string; // solo CLUB (el de cada super agencia se define en el paso previo al cierre, ver SaCierre)
  agentId: string; // solo AGENTE
  superAgenciaId: string; // solo SUPER_AGENCIA
}

// Ajuste manual del popup de confirmación del cierre (27/10/2026): signo + monto + motivo, se guarda como una línea tipo AJUSTE.
interface AjusteState {
  key: number;
  signo: "+" | "-";
  motivo: string;
  monto: string;
  clubId: string;
}
let ajusteSeq = 1;

// Paso previo al cierre (22/12/2026, pedido de Leo: "poder setear el % de rakeback [de la super agencia], ya que va cambiando"):
// una fila por super agencia del cierre, las nuevas y las que ya estaban aplicadas esa semana. El % arranca vacío a propósito
// (antes venía 75 y podía pasar de largo); las que ya estaban arrancan con el % con el que se aplicaron.
interface SaCierre {
  id: string;
  name: string;
  clubes: { clubId: string; clubName: string; resultado: number; rake: number }[];
  ultimo: { pct: number; weekStart: string } | null;
  pct: string;
  pctAplicado: string | null; // null = todavía no estaba en el cierre
}
const pctNumero = (fraccion: number) => String(Math.round(fraccion * 10000) / 100);
const pctValido = (p: string) => p.trim() !== "" && Number(p) >= 0 && Number(p) <= 100;
// Misma cuenta que calcularLineaSuperAgenciaPreview (repo/proveedores.ts): (resultado + rake × %) invertido.
const montoSa = (c: { resultado: number; rake: number }, p: string) => -(Number(c.resultado) + Number(c.rake) * ((Number(p) || 0) / 100));

// Regla confirmada por Leo el 22/12/2026: si resultado + 75% del rake da negativo se cierra al 75%; si no, al 60%.
// Es solo una sugerencia: el campo sigue vacío hasta que se elige y se puede poner cualquier otro %.
const saldoAl75 = (sa: SaCierre) => sa.clubes.reduce((t, c) => t - montoSa(c, "75"), 0);
const pctSugerido = (sa: SaCierre) => (saldoAl75(sa) < 0 ? "75" : "60");

let lineaKeySeq = 1;
function nuevaLinea(): LineaState {
  return { key: lineaKeySeq++, tipo: "CLUB", clubId: "", rakebackPct: "75", agentId: "", superAgenciaId: "" };
}

function LineaClubEditor({
  linea,
  clubes,
  weekStart,
  proveedorId,
  excluirSa,
  onChange,
  onRemove,
  soloUna,
}: {
  linea: LineaState;
  clubes: any[];
  weekStart: string;
  proveedorId: string;
  excluirSa: string[];
  onChange: (l: LineaState) => void;
  onRemove: () => void;
  soloUna: boolean;
}) {
  const [preview, setPreview] = useState<any | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPreview(null);
    setError(null);
    if (linea.tipo !== "CLUB" || !linea.clubId || !weekStart) return;
    const pctNum = (Number(linea.rakebackPct) || 0) / 100;
    setCargando(true);
    api
      .cierreClubPreview(linea.clubId, weekStart, pctNum, proveedorId, excluirSa)
      .then(setPreview)
      .catch((err) => setError(err.message || "No se pudo calcular el preview."))
      .finally(() => setCargando(false));
  }, [linea.tipo, linea.clubId, linea.rakebackPct, weekStart, proveedorId, excluirSa.join(",")]);

  const resumen = preview?.resumen ?? null;

  return (
    <div className="panel mb-3" style={{ background: "rgba(255,255,255,0.02)" }}>
      <div className="form-grid">
        <div className="field">
          <label>Club</label>
          <select value={linea.clubId} onChange={(e) => onChange({ ...linea, clubId: e.target.value })}>
            <option value="">Elegir...</option>
            {clubes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>% rakeback sobre el rake total del club</label>
          <input value={linea.rakebackPct} onChange={(e) => onChange({ ...linea, rakebackPct: e.target.value })} type="number" step="0.01" />
        </div>
      </div>
      {cargando && <div className="muted text-xs">Calculando...</div>}
      {error && <div className="error text-xs">{error}</div>}
      {preview && resumen && !error && (
        <div className="muted text-xs mt-2">
          Resultado: {usd(resumen.resultadoTotal)} (de {resumen.agentesConCierre} agente{Number(resumen.agentesConCierre) === 1 ? "" : "s"}) · Rake:{" "}
          {usd(resumen.rakeTotal)} · Participación rake: {usd(preview.participacionRake)}
          {Number(preview.clubRebate) !== 0 && <> · Rebate del club: {usd(preview.clubRebate)}</>}
          {Number(preview.impactoRodeo) !== 0 && <> · Rodeo: {usd(preview.impactoRodeo)}</>}
          {" "}· Cierre bruto = {usd(preview.montoCrudo)} · Se guarda invertido: <b>{usd(preview.montoAplicado)}</b>
          {preview.excluido && (
            <div className="mt-1">
              Sin {preview.excluido.agentes.join(", ")} (resultado {usd(preview.excluido.resultado)}, rake {usd(preview.excluido.rake)}): se liquidan en su línea de super agencia.
            </div>
          )}
        </div>
      )}
      {preview && resumen && !error && preview.rodeo && (Math.abs(Number(preview.rodeo.netoClub)) > 0.004 || Number(preview.rodeo.memoriaAnterior) > 0.004) && (
        <div className="mt-2" style={{ maxWidth: 360 }}>
          <div className="muted text-xs mb-1" style={{ fontWeight: 650 }}>RODEO CON MEMORIA DEL PROVEEDOR</div>
          <RodeoProveedorDesglose detalle={preview.rodeo} />
        </div>
      )}
      {!soloUna && (
        <button type="button" className="btn secondary small mt-2" onClick={onRemove}>Quitar línea</button>
      )}
    </div>
  );
}

function LineaSuperAgenciaEditor({
  linea,
  opciones,
  weekStart,
  onChange,
  onRemove,
  soloUna,
}: {
  linea: LineaState;
  opciones: any[];
  weekStart: string;
  onChange: (l: LineaState) => void;
  onRemove: () => void;
  soloUna: boolean;
}) {
  const [preview, setPreview] = useState<any | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPreview(null);
    setError(null);
    if (!linea.superAgenciaId || !weekStart) return;
    setCargando(true);
    api
      .cierreSuperAgenciaPreview(linea.superAgenciaId, weekStart, 0)
      .then(setPreview)
      .catch((err) => setError(err.message || "No se pudo calcular."))
      .finally(() => setCargando(false));
  }, [linea.superAgenciaId, weekStart]);

  return (
    <div className="panel mb-3" style={{ background: "rgba(255,255,255,0.02)" }}>
      <div className="form-grid">
        <div className="field">
          <label>Super agencia</label>
          <select value={linea.superAgenciaId} onChange={(e) => onChange({ ...linea, superAgenciaId: e.target.value })}>
            <option value="">Elegir...</option>
            {opciones.map((sa) => <option key={sa.id} value={sa.id}>{sa.name}</option>)}
          </select>
        </div>
      </div>
      {opciones.length === 0 && (
        <div className="muted text-xs">Este proveedor no tiene super agencias asignadas. Se asignan en Finanzas › Super agencias.</div>
      )}
      {cargando && <div className="muted text-xs">Calculando...</div>}
      {error && <div className="error text-xs">{error}</div>}
      {preview && !error && (
        <div className="muted text-xs mt-2">
          {preview.clubes.map((c: any) => (
            <div key={c.clubId}>
              {c.clubName} ({c.agentes.map((a: any) => a.agentName).join(", ")}): resultado <b>{usd(c.resultado)}</b> · rake <b>{usd(c.rake)}</b>
            </div>
          ))}
          <div className="mt-1">El % de rakeback se define en el paso siguiente, antes de aplicar. Sus agentes salen del Club total de este cierre para no contarlos dos veces. Sin rodeo ni rebate del club.</div>
        </div>
      )}
      {!soloUna && (
        <button type="button" className="btn secondary small mt-2" onClick={onRemove}>Quitar línea</button>
      )}
    </div>
  );
}

function LineaAgenteEditor({
  linea,
  clubes,
  agentes,
  weekStart,
  onChange,
  onRemove,
  soloUna,
}: {
  linea: LineaState;
  clubes: any[];
  agentes: any[];
  weekStart: string;
  onChange: (l: LineaState) => void;
  onRemove: () => void;
  soloUna: boolean;
}) {
  const [preview, setPreview] = useState<any | null>(null);
  const [cargando, setCargando] = useState(false);
  const [noEncontrado, setNoEncontrado] = useState(false);

  useEffect(() => {
    setPreview(null);
    setNoEncontrado(false);
    if (linea.tipo !== "AGENTE" || !linea.clubId || !linea.agentId || !weekStart) return;
    setCargando(true);
    api
      .cierreAgentePreview(linea.agentId, linea.clubId, weekStart)
      .then((r) => {
        if (!r) setNoEncontrado(true);
        setPreview(r);
      })
      .catch(() => setNoEncontrado(true))
      .finally(() => setCargando(false));
  }, [linea.tipo, linea.clubId, linea.agentId, weekStart]);

  return (
    <div className="panel mb-3" style={{ background: "rgba(255,255,255,0.02)" }}>
      <div className="form-grid">
        <div className="field">
          <label>Club</label>
          <select value={linea.clubId} onChange={(e) => onChange({ ...linea, clubId: e.target.value })}>
            <option value="">Elegir...</option>
            {clubes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Agente</label>
          <select value={linea.agentId} onChange={(e) => onChange({ ...linea, agentId: e.target.value })}>
            <option value="">Elegir...</option>
            {agentes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
      </div>
      {cargando && <div className="muted text-xs">Buscando el cierre del agente...</div>}
      {noEncontrado && !cargando && linea.clubId && linea.agentId && (
        <div className="error text-xs">
          Este agente no tiene un cierre aplicado en ese club para esa semana -- cargalo primero en "Cierres semanales".
        </div>
      )}
      {preview && (
        <div className="muted text-xs mt-2">
          {preview.referencia ? (
            <>Referencia {preview.agent_name} en {preview.club_name}: resultado {usd(preview.ref_resultado)} + rake {usd(preview.ref_rake)} x {Math.round(preview.ref_pct * 100)}% = {usd(preview.ref_resultado + preview.ref_rake * preview.ref_pct)}, invertido como una linea de club: <b>{usd(preview.final_closing)}</b>.</>
          ) : (
            <>Cierre de {preview.agent_name} en {preview.club_name}: <b>{usd(preview.final_closing)}</b> -- se agrega tal cual (sin invertir).</>
          )}
        </div>
      )}
      {!soloUna && (
        <button type="button" className="btn secondary small mt-2" onClick={onRemove}>Quitar línea</button>
      )}
    </div>
  );
}

// Una línea ya calculada del cierre. Las de super agencia no llevan monto fijo: sale del % que se elija en el paso previo.
type LineaCalculada = { label: string; monto: number; clubId?: string } | { saId: string; previa: boolean };

function PasoPctSuperAgencias({
  sas,
  onPct,
}: {
  sas: SaCierre[];
  onPct: (id: string, p: string) => void;
}) {
  // Las que ya estaban en el cierre conservan su %: "Usar los sugeridos" no las toca.
  const nuevas = sas.filter((sa) => sa.pctAplicado == null);
  return (
    <>
      {sas.map((sa, i) => {
        const ok = pctValido(sa.pct);
        const sugerido = pctSugerido(sa);
        const al75 = saldoAl75(sa);
        const total = sa.clubes.reduce((t, c) => t + montoSa(c, sa.pct), 0);
        return (
          <div className="sa-pct" key={sa.id}>
            <div className="sa-pct-quien">
              <b className="text-lg">{sa.name}</b>
              {sa.clubes.map((c) => (
                <div className="muted text-xs" key={c.clubId}>{c.clubName}: <span>resultado {usd(c.resultado)}</span> · <span>rake {usd(c.rake)}</span></div>
              ))}
              <div className="muted text-xs">Resultado + 75% del rake: {usd(al75)}</div>
              {sa.ultimo && <div className="muted text-xs">Última vez: {pctNumero(sa.ultimo.pct)}% (semana del {dateShort(sa.ultimo.weekStart)})</div>}
              {sa.pctAplicado != null && <div className="muted text-xs">Ya estaba en el cierre con {sa.pctAplicado}%</div>}
            </div>
            <div className="sa-pct-campo">
              <label className="sa-pct-input">
                <input
                  type="number" step="0.01" min="0" max="100" inputMode="decimal"
                  aria-label={`% de rakeback de ${sa.name}`}
                  autoFocus={i === 0}
                  value={sa.pct}
                  onChange={(e) => onPct(sa.id, e.target.value)}
                />
                <span>%</span>
              </label>
              <button type="button" className="sa-pct-sugerido" disabled={sa.pct === sugerido} onClick={() => onPct(sa.id, sugerido)}>
                Sugerido: {sugerido}%
              </button>
            </div>
            <div className="sa-pct-monto">
              <div className="saldo-sub m-0">Va al saldo</div>
              <b className="text-lg">{ok ? usd(total) : "—"}</b>
            </div>
          </div>
        );
      })}
      {nuevas.length > 1 && (
        <button type="button" className="btn secondary small mt-3" onClick={() => nuevas.forEach((sa) => onPct(sa.id, pctSugerido(sa)))}>
          Usar los sugeridos
        </button>
      )}
    </>
  );
}

function CierreForm({
  proveedores,
  clubes,
  agentes,
  proveedorInicial,
  onDone,
}: {
  proveedores: any[];
  clubes: any[];
  agentes: any[];
  proveedorInicial?: string;
  onDone: () => void;
}) {
  const [proveedorId, setProveedorId] = useState(proveedorInicial ?? "");
  const [weekStart, setWeekStart] = useState("");
  const [notes, setNotes] = useState("");
  const [lineas, setLineas] = useState<LineaState[]>([nuevaLinea()]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [calculo, setCalculo] = useState<LineaCalculada[] | null>(null);
  const [sas, setSas] = useState<SaCierre[]>([]);
  // Pasos antes de aplicar: 1) % de cada super agencia (solo si el cierre tiene alguna), 2) revisión y ajustes manuales.
  const [paso, setPaso] = useState<"pct" | "revision" | null>(null);
  const [ajustes, setAjustes] = useState<AjusteState[]>([]);
  const [superAgencias, setSuperAgencias] = useState<any[]>([]);
  // Cierre que el proveedor ya tiene esa semana (ej. el automático de Fénix GG): las líneas nuevas se le suman.
  const [existente, setExistente] = useState<{ id: string; cierre: number } | null>(null);

  useEffect(() => {
    api.superAgencias().then(setSuperAgencias).catch(() => {});
  }, []);
  const saDelProveedor = superAgencias.filter((sa) => sa.proveedor_id && sa.proveedor_id === proveedorId);
  const saElegidas = lineas.filter((l) => l.tipo === "SUPER_AGENCIA" && l.superAgenciaId).map((l) => l.superAgenciaId);

  function actualizarLinea(idx: number, l: LineaState) {
    setLineas((prev) => prev.map((x, i) => (i === idx ? l : x)));
  }
  function quitarLinea(idx: number) {
    setLineas((prev) => prev.filter((_, i) => i !== idx));
  }
  function agregarLinea() {
    setLineas((prev) => [...prev, nuevaLinea()]);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!proveedorId) return setMsg({ ok: false, text: "Elegí un proveedor." });
    if (!weekStart) return setMsg({ ok: false, text: "Elegí la semana." });
    for (const l of lineas) {
      if (l.tipo === "SUPER_AGENCIA") {
        if (!l.superAgenciaId) return setMsg({ ok: false, text: "Elegí la super agencia de cada línea de super agencia." });
        continue;
      }
      if (!l.clubId) return setMsg({ ok: false, text: "Todas las líneas necesitan un club." });
      if (l.tipo === "CLUB" && !(Number(l.rakebackPct) >= 0)) {
        return setMsg({ ok: false, text: "El % de rakeback de cada línea de club tiene que ser un número." });
      }
      if (l.tipo === "AGENTE" && !l.agentId) {
        return setMsg({ ok: false, text: "Todas las líneas de agente necesitan un agente." });
      }
    }
    // Antes de aplicar: popup "¿querés agregar algo más?" con lo calculado de cada línea y los ajustes manuales
    // (27/10/2026, pedido de Leo). Se calcula con los mismos previews que ya muestra cada línea.
    if (new Set(saElegidas).size !== saElegidas.length) return setMsg({ ok: false, text: "Elegiste la misma super agencia dos veces." });
    setLoading(true);
    try {
      // ¿Ya hay un cierre de este proveedor esa semana? (02/12/2026) Entonces el cálculo es el de antes + lo nuevo, todo junto, igual
      // que lo va a guardar el servidor (una línea nueva del mismo club/agente/super agencia reemplaza a la vieja).
      const cierres: any[] = await api.cierresProveedor(proveedorId);
      const ex = cierres.find((c) => c.status !== "REVERTIDO" && String(c.week_start).slice(0, 10) === weekStart) ?? null;
      const previas: LineaState[] = [];
      const pctAplicadoSa = new Map<string, string>();
      const ajustesPrevios: Array<{ label: string; monto: number; clubId?: string }> = [];
      if (ex) {
        const filas: any[] = await api.lineasCierreProveedor(ex.id);
        const clave = (l: { tipo: string; clubId: string; agentId: string; superAgenciaId: string }) =>
          l.tipo === "CLUB" ? `C:${l.clubId}` : l.tipo === "AGENTE" ? `A:${l.agentId}:${l.clubId}` : `S:${l.superAgenciaId}`;
        const nuevas = new Set(lineas.map(clave));
        const vistas = new Set<string>();
        for (const f of filas) {
          if (f.tipo === "SUPER_AGENCIA" && f.super_agencia_id && f.rakeback_pct != null) pctAplicadoSa.set(f.super_agencia_id, pctNumero(Number(f.rakeback_pct)));
          if (f.tipo === "AJUSTE") {
            ajustesPrevios.push({ label: `Ajuste ya cargado: ${f.notes ?? ""}`, monto: Number(f.monto_aplicado), clubId: f.club_id });
            continue;
          }
          const l: LineaState = {
            key: -1,
            tipo: f.tipo,
            clubId: f.club_id,
            rakebackPct: f.rakeback_pct != null ? String(Math.round(Number(f.rakeback_pct) * 10000) / 100) : "",
            agentId: f.agent_id ?? "",
            superAgenciaId: f.super_agencia_id ?? "",
          };
          const k = clave(l);
          if (nuevas.has(k) || vistas.has(k)) continue;
          vistas.add(k);
          previas.push(l);
        }
      }
      setExistente(ex ? { id: ex.id, cierre: Number(ex.cierre) } : null);
      const todas = [...previas.map((l) => ({ l, previa: true })), ...lineas.map((l) => ({ l, previa: false }))];
      const excluir = Array.from(new Set(todas.filter((x) => x.l.tipo === "SUPER_AGENCIA").map((x) => x.l.superAgenciaId)));
      const listaSas: SaCierre[] = [];
      const lineasCalculadas = (
        await Promise.all(
          todas.map(async ({ l, previa }): Promise<LineaCalculada[]> => {
            const ya = previa ? " (ya estaba)" : "";
            const club = clubes.find((c) => c.id === l.clubId)?.name ?? "Club";
            if (l.tipo === "CLUB") {
              const pv: any = await api.cierreClubPreview(l.clubId, weekStart, (Number(l.rakebackPct) || 0) / 100, proveedorId, excluir);
              return [{ label: `${club} · club total (rakeback ${Number(l.rakebackPct) || 0}%)${pv.excluido ? ` sin ${pv.excluido.agentes.join(", ")}` : ""}${ya}`, monto: Number(pv.montoAplicado), clubId: l.clubId }];
            }
            if (l.tipo === "SUPER_AGENCIA") {
              const pv: any = await api.cierreSuperAgenciaPreview(l.superAgenciaId, weekStart, 0);
              const aplicado = previa ? l.rakebackPct : pctAplicadoSa.get(l.superAgenciaId) ?? null;
              listaSas.push({
                id: l.superAgenciaId,
                name: pv.superAgenciaName,
                clubes: pv.clubes,
                ultimo: pv.ultimo ?? null,
                // Al volver al formulario y seguir de nuevo se conserva lo que ya se había escrito.
                pct: sas.find((x) => x.id === l.superAgenciaId)?.pct || aplicado || "",
                pctAplicado: aplicado,
              });
              return [{ saId: l.superAgenciaId, previa: aplicado != null }];
            }
            const pv: any = await api.cierreAgentePreview(l.agentId, l.clubId, weekStart);
            if (!pv) throw new Error(`${agentes.find((a) => a.id === l.agentId)?.name ?? "El agente"} no tiene un cierre aplicado en ${club} para esa semana -- cargalo primero en "Cierres semanales".`);
            return [{ label: `${club} · agente ${pv.agent_name ?? ""}${ya}`.trim(), monto: Number(pv.final_closing), clubId: l.clubId }];
          })
        )
      ).flat();
      setAjustes([]);
      // Promise.all termina en cualquier orden: las super agencias se muestran en el orden de las líneas.
      const orden = todas.map((x) => x.l.superAgenciaId);
      listaSas.sort((a, b) => orden.indexOf(a.id) - orden.indexOf(b.id));
      setSas(listaSas);
      setCalculo([...lineasCalculadas, ...ajustesPrevios]);
      setPaso(listaSas.length ? "pct" : "revision");
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo calcular el cierre." });
    } finally {
      setLoading(false);
    }
  }

  // Líneas con su monto: las de super agencia salen del % elegido en el paso previo.
  const revision = (calculo ?? []).flatMap((r): Array<{ label: string; monto: number; clubId?: string }> => {
    if (!("saId" in r)) return [r];
    const sa = sas.find((x) => x.id === r.saId);
    if (!sa) return [];
    const ya = !r.previa ? "" : sa.pct === sa.pctAplicado ? " (ya estaba)" : ` (antes ${sa.pctAplicado}%)`;
    return sa.clubes.map((c) => ({ label: `${c.clubName} · super agencia ${sa.name} (${Number(sa.pct) || 0}%)${ya}`, monto: montoSa(c, sa.pct), clubId: c.clubId }));
  });
  const saSinPct = sas.filter((sa) => !pctValido(sa.pct));

  function agregarAjuste() {
    setAjustes((prev) => [...prev, { key: ++ajusteSeq, signo: "+", motivo: "", monto: "", clubId: clubesDelCierre[0] ?? "" }]);
  }
  function actualizarAjuste(key: number, patch: Partial<AjusteState>) {
    setAjustes((prev) => prev.map((a) => (a.key === key ? { ...a, ...patch } : a)));
  }

  const montoAjuste = (a: AjusteState) => (a.signo === "-" ? -1 : 1) * (Math.abs(Number(a.monto)) || 0);
  const ajustesCargados = ajustes.filter((a) => Math.abs(Number(a.monto)) > 0);
  const calculado = revision.reduce((acc, r) => acc + r.monto, 0);
  const totalAjustes = ajustesCargados.reduce((acc, a) => acc + montoAjuste(a), 0);
  const clubesDelCierre = Array.from(new Set(revision.map((r) => r.clubId).filter(Boolean) as string[]));

  async function aplicar(conAjustes: boolean) {
    const validos = conAjustes ? ajustesCargados : [];
    if (saSinPct.length) return setMsg({ ok: false, text: `Falta el % de ${saSinPct.map((sa) => sa.name).join(", ")}.` });
    if (validos.some((a) => !a.motivo.trim())) {
      return setMsg({ ok: false, text: "Cada ajuste necesita un motivo (para que quede rastreable)." });
    }
    setMsg(null);
    setLoading(true);
    try {
      await api.aplicarCierreProveedor({
        proveedorId,
        weekStart,
        lineas: [
          ...lineas.filter((l) => l.tipo !== "SUPER_AGENCIA").map((l) =>
            l.tipo === "CLUB"
              ? { tipo: "CLUB" as const, clubId: l.clubId, rakebackPct: (Number(l.rakebackPct) || 0) / 100 }
              : { tipo: "AGENTE" as const, clubId: l.clubId, agentId: l.agentId }
          ),
          // Todas las super agencias del cierre con su %; las que ya estaban reemplazan a su línea anterior (sumarAlExistente).
          ...sas.map((sa) => ({ tipo: "SUPER_AGENCIA" as const, clubId: "", superAgenciaId: sa.id, rakebackPct: Number(sa.pct) / 100 })),
          ...validos.map((a) => ({ tipo: "AJUSTE" as const, clubId: a.clubId || clubesDelCierre[0], monto: montoAjuste(a), notes: a.motivo.trim() })),
        ],
        notes: notes.trim() || undefined,
        sumarAlExistente: !!existente,
      });
      onDone();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo aplicar el cierre." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
    {paso === "pct" && (
      <Modal title="% de cada super agencia" onClose={() => setPaso(null)}>
        <p className="muted m-0 mb-3 text-md">
          {proveedores.find((p) => p.id === proveedorId)?.name ?? "Proveedor"} · semana del {dateShort(weekStart)}. Definí el % de rakeback de esta semana. Se sugiere 75% si resultado + 75% del rake da negativo, y 60% si da positivo. Todavía no se aplica nada.
        </p>
        <form onSubmit={(e) => { e.preventDefault(); if (!saSinPct.length) { setMsg(null); setPaso("revision"); } }}>
          <PasoPctSuperAgencias sas={sas} onPct={(id, p) => setSas((prev) => prev.map((x) => (x.id === id ? { ...x, pct: p } : x)))} />
          <div className="flex gap-3 mt-4 flex-wrap items-center" style={{ justifyContent: "flex-end" }}>
            {saSinPct.length > 0 && <span className="muted text-sm flex-1">Falta el % de {saSinPct.map((sa) => sa.name).join(", ")}.</span>}
            <button type="button" className="btn secondary" onClick={() => setPaso(null)}>Volver</button>
            <button className="btn" disabled={saSinPct.length > 0}>Continuar</button>
          </div>
        </form>
      </Modal>
    )}
    {paso === "revision" && (
      <Modal title="Antes de aplicar el cierre" onClose={() => !loading && setPaso(null)}>
        <p className="muted m-0 mb-3 text-md">
          {proveedores.find((p) => p.id === proveedorId)?.name ?? "Proveedor"} · semana del {dateShort(weekStart)}. ¿Querés agregar algo más? Podés sumar o restar ajustes manuales.
        </p>
        {existente && (
          <div className="aviso-ic warn mb-3">
            Este proveedor ya tiene el cierre de esa semana ({usd(existente.cierre)}). Al aplicar, se vuelve a calcular junto con lo nuevo: queda un solo cierre con todas las líneas de abajo.
          </div>
        )}
        <div className="py-3 px-4 mb-4" style={{ background: "var(--panel-2)", borderRadius: 14 }}>
          {revision.map((r, i) => (
            <div className="flex justify-between gap-3 text-md py-1 px-0" key={i}>
              <span className="muted">{r.label}</span><b style={{ whiteSpace: "nowrap" }}>{usd(r.monto)}</b>
            </div>
          ))}
          <div className="flex justify-between text-md p-0 pt-2 pb-05 mt-1" style={{ borderTop: "1px solid var(--border)" }}>
            <span className="muted">Cierre calculado</span><b>{usd(calculado)}</b>
          </div>
        </div>
        <div className="saldo-sub text-2xs m-0 mb-2" style={{ fontWeight: 800, letterSpacing: ".08em" }}>AJUSTES MANUALES (OPCIONAL)</div>
        {ajustes.map((a) => (
          <div className="gap-2 items-center mb-2" key={a.key} style={{ display: "grid", gridTemplateColumns: `88px ${clubesDelCierre.length > 1 ? "110px " : ""}1fr 110px 28px` }}>
            <div className="flex" style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
              {(["+", "-"] as const).map((s) => (
                <button className="flex-1 py-2 px-0 text-lg cursor-pointer"
                  key={s}
                  type="button"
                  onClick={() => actualizarAjuste(a.key, { signo: s })}
                  style={{ border: 0, fontWeight: 800, background: a.signo === s ? (s === "+" ? "#167a32" : "#c23744") : "transparent", color: a.signo === s ? "#fff" : "var(--text-dim)" }}
                >
                  {s === "-" ? "−" : "+"}
                </button>
              ))}
            </div>
            {clubesDelCierre.length > 1 && (
              <select value={a.clubId} onChange={(e) => actualizarAjuste(a.key, { clubId: e.target.value })}>
                {clubesDelCierre.map((id) => <option key={id} value={id}>{clubes.find((c) => c.id === id)?.name ?? "Club"}</option>)}
              </select>
            )}
            <input placeholder="Motivo" value={a.motivo} onChange={(e) => actualizarAjuste(a.key, { motivo: e.target.value })} />
            <input type="number" step="0.01" min="0" placeholder="0,00" value={a.monto} onChange={(e) => actualizarAjuste(a.key, { monto: e.target.value })} />
            <button type="button" className="modal-close" aria-label="Quitar ajuste" onClick={() => setAjustes((prev) => prev.filter((x) => x.key !== a.key))}>×</button>
          </div>
        ))}
        <button type="button" className="btn secondary small" onClick={agregarAjuste}>+ Agregar {ajustes.length ? "otro " : "un "}ajuste</button>
        <div className="flex justify-between mt-4 pt-4" style={{ alignItems: "flex-end", borderTop: "1px solid var(--border)" }}>
          <div>
            <div className="saldo-sub m-0 text-2xs" style={{ fontWeight: 800, letterSpacing: ".1em" }}>CIERRE FINAL</div>
            {ajustesCargados.length > 0 && (
              <div className="muted text-sm">
                {usd(calculado)}{ajustesCargados.map((a) => ` ${a.signo === "-" ? "−" : "+"} ${usd(Math.abs(Number(a.monto)))}`).join("")}
              </div>
            )}
          </div>
          <div className={`saldo-big ${calculado + totalAjustes > 0 ? "pos" : calculado + totalAjustes < 0 ? "neg" : "neutral"} text-3xl`}>
            <Cifra texto={usd(calculado + totalAjustes)} />
          </div>
        </div>
        {msg && !msg.ok && <div className="error mt-3">{msg.text}</div>}
        <div className="flex gap-3 mt-4 flex-wrap" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn secondary" disabled={loading} onClick={() => { setMsg(null); setPaso(sas.length ? "pct" : null); }}>Volver</button>
          {ajustesCargados.length > 0 && <button type="button" className="btn secondary" disabled={loading} onClick={() => aplicar(false)}>Aplicar sin ajustes</button>}
          <button type="button" className="btn" disabled={loading} onClick={() => aplicar(true)}>{loading ? "Aplicando..." : "Aplicar cierre"}</button>
        </div>
      </Modal>
    )}
    <form onSubmit={onSubmit}>
      <div className="form-grid">
        <div className="field">
          <label>Proveedor</label>
          <select value={proveedorId} onChange={(e) => setProveedorId(e.target.value)}>
            <option value="">Elegir...</option>
            {proveedores.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Semana (lunes de inicio)</label>
          <input value={weekStart} onChange={(e) => setWeekStart(e.target.value)} type="date" />
        </div>
      </div>

      <div className="mt-3 mb-2 fw-semibold text-sm">Líneas del cierre</div>
      {lineas.map((l, idx) => (
        <div key={l.key}>
          <div className="field" style={{ maxWidth: 260 }}>
            <label>Tipo de línea</label>
            <select value={l.tipo} onChange={(e) => actualizarLinea(idx, { ...l, tipo: e.target.value as LineaTipo })}>
              <option value="CLUB">Club total (ej. "es la unión")</option>
              <option value="AGENTE">Cierre de un agente puntual</option>
              <option value="SUPER_AGENCIA">Super agencia</option>
            </select>
          </div>
          {l.tipo === "SUPER_AGENCIA" ? (
            <LineaSuperAgenciaEditor
              linea={l}
              opciones={saDelProveedor.filter((sa) => sa.id === l.superAgenciaId || !saElegidas.includes(sa.id))}
              weekStart={weekStart}
              onChange={(nl) => actualizarLinea(idx, nl)}
              onRemove={() => quitarLinea(idx)}
              soloUna={lineas.length === 1}
            />
          ) : l.tipo === "CLUB" ? (
            <LineaClubEditor
              linea={l}
              clubes={clubes}
              weekStart={weekStart}
              proveedorId={proveedorId}
              excluirSa={saElegidas}
              onChange={(nl) => actualizarLinea(idx, nl)}
              onRemove={() => quitarLinea(idx)}
              soloUna={lineas.length === 1}
            />
          ) : (
            <LineaAgenteEditor
              linea={l}
              clubes={clubes}
              agentes={agentes}
              weekStart={weekStart}
              onChange={(nl) => actualizarLinea(idx, nl)}
              onRemove={() => quitarLinea(idx)}
              soloUna={lineas.length === 1}
            />
          )}
        </div>
      ))}
      <button type="button" className="btn secondary small mb-3" onClick={agregarLinea}>
        + Agregar línea
      </button>

      <div className="field">
        <label>Notas (opcional)</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Referencia, etc." />
      </div>

      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button className="btn" disabled={loading}>{loading ? "Calculando..." : saElegidas.length ? "Continuar" : "Aplicar cierre"}</button>
    </form>
    </>
  );
}

// Pago/Cobro (30/09/2026, rediseñado a pedido de Leo: "en pago/cobro deberiamos poder elegir
// varios clubes y elegir el cierre el cual pago"). Dos modos:
//  - "Por línea" (default): elegís proveedor, se listan TODAS sus líneas de cierre con saldo
//    pendiente (de cualquier club/semana, ver listLineasPendientesProveedor), tildás las que
//    estás pagando/cobrando ahora -- pueden ser de clubes y semanas distintas -- y un solo
//    envío registra un pago por cada línea tildada, cada uno atado a su línea (así queda el
//    rastro de qué línea puntual ya se saldó).
//  - "Suelto" (comportamiento de siempre): un pago directo contra el saldo total de un
//    proveedor+club, sin atarlo a ninguna línea -- para casos sin una línea que matchee (o
//    cierres viejos, de antes de este cambio, que no tienen nada que trackear todavía).
// Pago / cobro a proveedor con el diseño unificado (04/11/2026, mockup 68 aprobado por Leo): mismas piezas que
// "Pagar a" de Supervisores. Sin pestañas: tildando líneas de cierre se completa cada una sola con su disponible (se
// puede corregir para pagar una parte) y el total es la suma; sin tildar nada es un pago/cobro suelto contra un club.
function PagoForm({ proveedores, clubes, saldos, proveedorInicial, onDone, onCancel }: {
  proveedores: any[];
  clubes: any[];
  saldos: any[];
  proveedorInicial?: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [proveedorId, setProveedorId] = useState(proveedorInicial ?? "");
  const [medio, setMedio] = useState<"USDT" | "EFECTIVO" | "ZELLE" | "OTRO">("USDT");
  const [custodio, setCustodio] = useState("");
  const [notes, setNotes] = useState("");
  const [paymentLink, setPaymentLink] = useState("");
  // Comisión (27/11/2026, mismo criterio que Supervisores / mockup 100).
  const [comisionPct, setComisionPct] = useState("");
  const [comisionQuien, setComisionQuien] = useState<"NOSOTROS" | "ELLOS">("NOSOTROS");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const [lineas, setLineas] = useState<any[] | null>(null);
  const [sel, setSel] = useState<Record<string, string>>({});
  const [completadas, setCompletadas] = useState<Record<string, boolean>>({});
  const [verTodas, setVerTodas] = useState(false);

  // Suelto (nada tildado)
  const [clubId, setClubId] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<"PAGO" | "COBRO">("PAGO");

  useEffect(() => {
    setLineas(null);
    setSel({});
    setCompletadas({});
    if (!proveedorId) return;
    api.lineasPendientesProveedor(proveedorId).then(setLineas).catch(() => setLineas([]));
  }, [proveedorId]);

  const proveedor = proveedores.find((p) => p.id === proveedorId);
  const nombreProv = proveedor?.name ?? "el proveedor";
  const tildadas = Object.keys(sel);
  const hayLineas = tildadas.length > 0;
  const lineaDe = (id: string) => (lineas ?? []).find((l) => l.id === id);
  const dirLinea = (l: any): "PAGO" | "COBRO" => (Number(l.disponible) >= 0 ? "PAGO" : "COBRO");

  // Movimientos que se van a registrar: uno por línea tildada, o uno suelto.
  const movs: { clubId: string; dir: "PAGO" | "COBRO"; monto: number; lineaId?: string }[] = hayLineas
    ? tildadas.map((id) => {
        const l = lineaDe(id);
        return { clubId: l?.club_id, dir: l ? dirLinea(l) : "PAGO", monto: numPc(sel[id]), lineaId: id };
      })
    : clubId
      ? [{ clubId, dir: direction, monto: numPc(amount) }]
      : [];
  const valido = movs.length > 0 && movs.every((m) => Number.isFinite(m.monto) && m.monto > 0);
  const totalPago = movs.filter((m) => m.dir === "PAGO").reduce((t, m) => t + (m.monto > 0 ? m.monto : 0), 0);
  const totalCobro = movs.filter((m) => m.dir === "COBRO").reduce((t, m) => t + (m.monto > 0 ? m.monto : 0), 0);
  const mixto = totalPago > 0 && totalCobro > 0;
  const neto = Math.round((totalCobro - totalPago) * 100) / 100; // + entra, − sale
  const totalMostrado = mixto ? Math.abs(neto) : totalPago + totalCobro;
  const verbo = mixto ? "Registrar" : totalCobro > 0 ? "Cobrar" : "Pagar";
  // Comisión: una por cada movimiento. Lo que suma a la tesorería: la que pagamos sale de más (o entra de menos); la que nos pagan, al revés.
  const pctNum = comisionPct.trim() === "" ? 0 : numPc(comisionPct);
  const pctValido = Number.isFinite(pctNum) && pctNum >= 0 && pctNum < 100;
  const r2c = (n: number) => Math.round(n * 100) / 100;
  const comisionDe = (m: { monto: number }) => (pctValido && pctNum > 0 && m.monto > 0 ? r2c((m.monto * pctNum) / 100) : 0);
  const comisionTotal = valido ? r2c(movs.reduce((t, m) => t + comisionDe(m), 0)) : 0;

  const mueveTesoreria = medio === "USDT" || medio === "EFECTIVO" || medio === "ZELLE";

  const saldoClub = (cid: string) => Number((saldos ?? []).find((x) => x.proveedor_id === proveedorId && x.club_id === cid)?.amount ?? 0);
  const clubesAfectados = [...new Set(movs.map((m) => m.clubId).filter(Boolean))];
  const nombreClub = (cid: string) => clubes.find((c) => c.id === cid)?.name ?? lineas?.find((l) => l.club_id === cid)?.club_name ?? "club";

  function toggleLinea(id: string, on: boolean) {
    const l = lineaDe(id);
    setSel((prev) => {
      const n = { ...prev };
      if (on) n[id] = l ? Math.abs(Number(l.disponible)).toFixed(2) : "";
      else delete n[id];
      return n;
    });
    setCompletadas((prev) => ({ ...prev, [id]: on && !!l }));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!proveedorId) return setMsg({ ok: false, text: "Elegí el proveedor." });
    if (!hayLineas && !clubId) return setMsg({ ok: false, text: "Tildá alguna línea de cierre o elegí el club." });
    if (!valido) return setMsg({ ok: false, text: hayLineas ? "Cada línea tildada necesita un monto mayor a 0." : "El importe tiene que ser mayor a 0." });
    if (medio === "EFECTIVO" && !custodio.trim()) return setMsg({ ok: false, text: "Un pago/cobro en efectivo requiere custodio (BIT-051/052)." });
    if (!pctValido) return setMsg({ ok: false, text: "El % de comisión tiene que estar entre 0 y 100." });
    setLoading(true);
    // Uno por línea, uno atrás del otro. Si alguno falla, los ya registrados se sacan de la selección para no repetirlos.
    const hechos: string[] = [];
    try {
      for (const m of movs) {
        await api.registrarPagoProveedor({
          proveedorId,
          clubId: m.clubId,
          amount: m.monto,
          medio,
          direction: m.dir,
          notes: notes.trim() || undefined,
          cierreLineaId: m.lineaId,
          custodian: medio === "EFECTIVO" ? custodio.trim() : undefined,
          paymentLink: paymentLink.trim() || null,
          comisionPct: pctNum > 0 ? pctNum : null,
          comisionQuien: pctNum > 0 ? comisionQuien : null,
        });
        if (m.lineaId) hechos.push(m.lineaId);
      }
      onDone();
    } catch (err: any) {
      if (hechos.length > 0) {
        setSel((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !hechos.includes(id))));
        api.lineasPendientesProveedor(proveedorId).then(setLineas).catch(() => {});
        setMsg({ ok: false, text: `Se registraron ${hechos.length} de ${movs.length}; falló el siguiente: ${err.message || "error desconocido"}. Los ya registrados se sacaron de la lista.` });
      } else {
        setMsg({ ok: false, text: err.message || "No se pudo registrar el pago." });
      }
    } finally {
      setLoading(false);
    }
  }

  const LIMITE = 4;
  const lineasVisibles = (lineas ?? []).filter((l, i) => verTodas || i < LIMITE || l.id in sel);
  const ocultas = (lineas?.length ?? 0) - lineasVisibles.length;
  const saldoSuelto = clubId ? saldoClub(clubId) : 0;

  return (
    <form onSubmit={onSubmit}>
      {!proveedorInicial && (
        <div className="field">
          <label>Proveedor</label>
          <select value={proveedorId} onChange={(e) => setProveedorId(e.target.value)}>
            <option value="">Elegir...</option>
            {proveedores.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      )}

      {proveedorId && (
        <>
          <div className="saldo-sub mb-3">
            Tildá las líneas de cierre que se pagan o cobran; si no tildás ninguna, va como pago suelto contra un club.
          </div>

          {hayLineas ? (
            <PcTotal
              label={mixto ? "Total" : totalCobro > 0 ? "Total a cobrar" : "Total a pagar"}
              monto={totalMostrado}
              sub={mixto ? `cobrás ${fmtPc(totalCobro)} · pagás ${fmtPc(totalPago)}` : `${tildadas.length} línea${tildadas.length === 1 ? "" : "s"} tildada${tildadas.length === 1 ? "" : "s"}`}
            />
          ) : (
            <>
              <div className="field">
                <label>Tipo</label>
                <PcSeg
                  opciones={[{ value: "PAGO", label: "Le pagamos" }, { value: "COBRO", label: "Nos paga" }]}
                  value={direction}
                  onChange={setDirection}
                />
              </div>
              <PcImporte
                label="Importe"
                value={amount}
                onChange={setAmount}
                chips={[
                  ...(clubId && ((direction === "COBRO" && saldoSuelto < -0.004) || (direction === "PAGO" && saldoSuelto > 0.004))
                    ? [{ label: `Todo (${fmtPc(Math.abs(saldoSuelto))})`, value: Math.abs(saldoSuelto).toFixed(2) }]
                    : []),
                  { label: "500", value: "500" },
                  { label: "1.000", value: "1000" },
                ]}
              />
            </>
          )}

          <div className="field">
            <label>
              Líneas de cierre pendientes
              {!hayLineas && <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 500 }}> (opcional)</span>}
            </label>
            {!lineas ? (
              <div className="muted">Cargando líneas pendientes...</div>
            ) : lineas.length === 0 ? (
              <div className="muted">No tiene líneas de cierre con saldo pendiente: va como pago suelto.</div>
            ) : (
              <>
                <PcLista
                  filas={lineasVisibles.map((l) => {
                    const d = Number(l.disponible);
                    return {
                      id: l.id,
                      titulo: `${l.club_name} · ${l.tipo === "AGENTE" ? (l.agent_name ?? "Agente") : l.tipo === "AJUSTE" ? "Ajuste manual" : "Total club"}`,
                      detalle: (
                        <>
                          {dateShort(l.week_start)} – {dateShort(l.week_end)} · {d >= 0 ? "le debemos" : "nos debe"}{" "}
                          <b className={d >= 0 ? "pos" : "neg"}>{fmtPc(Math.abs(d))}</b>
                        </>
                      ),
                    };
                  })}
                  sel={sel}
                  completadas={completadas}
                  onToggle={toggleLinea}
                  onMonto={(id, v) => {
                    setSel((prev) => ({ ...prev, [id]: v }));
                    setCompletadas((prev) => ({ ...prev, [id]: false }));
                  }}
                />
                {ocultas > 0 && (
                  <button type="button" className="pc-mas" onClick={() => setVerTodas(true)}>
                    Ver {ocultas} línea{ocultas === 1 ? "" : "s"} más ▾
                  </button>
                )}
              </>
            )}
          </div>

          {!hayLineas && (
            <div className="field">
              <label>Club</label>
              <select value={clubId} onChange={(e) => setClubId(e.target.value)}>
                <option value="">Elegir...</option>
                {clubes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}

          <div className="field">
            <label>Medio</label>
            <PcSeg
              opciones={[{ value: "USDT", label: "USDT" }, { value: "EFECTIVO", label: "Efectivo" }, { value: "ZELLE", label: "Zelle" }, { value: "OTRO", label: "Otro" }]}
              value={medio}
              onChange={setMedio}
            />
          </div>
          {medio === "EFECTIVO" && (
            <div className="field">
              <label>Custodio</label>
              <input value={custodio} onChange={(e) => setCustodio(e.target.value)} placeholder="Quién tiene la plata físicamente" />
            </div>
          )}
          <div className="field">
            <label>Link de pago (opcional)</label>
            <input value={paymentLink} onChange={(e) => setPaymentLink(e.target.value)} placeholder="usdt.tx/..." />
          </div>
          <div className="field">
            <label>Observación</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Referencia, hash, etc." />
          </div>
          <div className="form-grid">
            <div className="field">
              <label>% comisión (opcional)</label>
              <input value={comisionPct} onChange={(e) => setComisionPct(e.target.value)} inputMode="decimal" placeholder="Ej. 2" />
              {comisionTotal > 0 && <div className="saldo-sub mt-1">= <b>{fmtPc(comisionTotal)}</b></div>}
            </div>
            <div className="field">
              <label>¿Quién paga la comisión?</label>
              <PcSeg
                opciones={[{ value: "NOSOTROS", label: "Nosotros" }, { value: "ELLOS", label: "Nos la pagan" }]}
                value={comisionQuien}
                onChange={setComisionQuien}
              />
            </div>
          </div>

          {valido && (
            <PcResumen
              filas={[
                ...(comisionTotal > 0
                  ? [
                      {
                        label: "Gasto operativo (Socios)",
                        valor: <b className={comisionQuien === "NOSOTROS" ? "neg" : "pos"}>{comisionQuien === "NOSOTROS" ? "+" : "−"}{fmtPc(comisionTotal)}</b>,
                      },
                    ]
                  : []),
                ...clubesAfectados.map((cid) => {
                  const antes = saldoClub(cid);
                  const delta = movs.filter((m) => m.clubId === cid).reduce((t, m) => { const mag = m.monto + (comisionQuien === "NOSOTROS" ? comisionDe(m) : -comisionDe(m)); return t + (m.dir === "PAGO" ? -mag : mag); }, 0);
                  return { label: `Saldo con ${nombreProv} en ${nombreClub(cid)}`, antes, despues: Math.round((antes + delta) * 100) / 100 };
                }),
                {
                  label: medio === "USDT" ? "Wallet Manos" : medio === "EFECTIVO" ? "Caja de efectivo" : medio === "ZELLE" ? "Zelle" : "Tesorería",
                  valor:
                    mueveTesoreria ? (
                      <>
                        <b className={neto < 0 ? "neg" : "pos"}>{neto < 0 ? "sale " : "entra "}{fmtPc(Math.abs(neto))}</b>
                      </>
                    ) : (
                      <span className="muted">no se mueve</span>
                    ),
                },
              ]}
            />
          )}
        </>
      )}

      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <div className="pc-botones">
        <button type="button" className="btn secondary" onClick={onCancel}>Cancelar</button>
        <button className="btn" disabled={loading || !valido}>
          {loading ? "Guardando..." : `${verbo}${valido ? " " + fmtPc(totalMostrado) : ""}${comisionTotal > 0 ? " · comisión " + fmtPc(comisionTotal) : ""}`}
        </button>
      </div>
    </form>
  );
}

// Ajuste manual (30/09/2026, pedido de Leo: "necesitamos hacer varios ajuste manuales sobre los
// proveedores asi que necesitaria que esos ajuste los podamos hacer desde aca adentro") --
// misma mecánica que un pago/cobro (mismo endpoint, mismo delta sobre el saldo proveedor+club),
// pero marcado con origen "AJUSTE" para que se muestre distinto en el historial (nunca como si
// fuera plata real de tesorería -- medio se fuerza a SIN_TESORERIA del lado del servidor) y sin
// atar a ninguna línea de cierre (es una corrección suelta, no el cobro de un cierre puntual).
// Como usa el mismo saldo de proveedor_saldos que ya suma el PDF de Liquidación, el ajuste
// entra solo al total -- no hace falta tocar nada ahí aparte de mostrarlo desglosado.
function AjusteForm({ proveedores, clubes, proveedorInicial, onDone }: { proveedores: any[]; clubes: any[]; proveedorInicial?: string; onDone: () => void }) {
  const [proveedorId, setProveedorId] = useState(proveedorInicial ?? "");
  const [clubId, setClubId] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<"PAGO" | "COBRO">("PAGO");
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!proveedorId || !clubId) return setMsg({ ok: false, text: "Elegí proveedor y club." });
    if (!(Number(amount) > 0)) return setMsg({ ok: false, text: "El monto tiene que ser mayor a 0." });
    if (!notes.trim()) return setMsg({ ok: false, text: "Un ajuste manual necesita un motivo en las notas." });
    setLoading(true);
    try {
      await api.registrarPagoProveedor({
        proveedorId,
        clubId,
        amount: Number(amount),
        medio: "SIN_TESORERIA",
        direction,
        notes: notes.trim(),
        origen: "AJUSTE",
      });
      onDone();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo registrar el ajuste." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="muted text-xs mb-3">
        Corrección suelta del saldo -- no mueve tesorería de verdad, ni queda atada a ningún cierre puntual. Para
        pagarle/cobrarle de verdad a un proveedor usá "Pago / cobro".
      </div>
      <div className="form-grid">
        <div className="field">
          <label>Proveedor</label>
          <select value={proveedorId} onChange={(e) => setProveedorId(e.target.value)}>
            <option value="">Elegir...</option>
            {proveedores.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Club</label>
          <select value={clubId} onChange={(e) => setClubId(e.target.value)}>
            <option value="">Elegir...</option>
            {clubes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Efecto</label>
          <select value={direction} onChange={(e) => setDirection(e.target.value as any)}>
            <option value="PAGO">Resta del saldo (a favor nuestro)</option>
            <option value="COBRO">Suma al saldo (a favor del proveedor)</option>
          </select>
        </div>
        <div className="field">
          <label>Monto (USD)</label>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" step="0.01" min="0" />
        </div>
      </div>
      <div className="field">
        <label>Motivo (obligatorio)</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Por qué se hace este ajuste" />
      </div>
      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button className="btn" disabled={loading}>{loading ? "Guardando..." : "Registrar ajuste"}</button>
    </form>
  );
}

// Genera el PDF "REPORTE ACTUAL DE <proveedor>" (22/09/2026, formato exacto del ejemplo que
// mandó Leo). Convención de ESTE reporte es la OPUESTA a la interna del sistema (acá positivo
// = <proveedor> nos debe, para que se lea como estado de cuenta) -- se invierte al armar el
// reporte, nunca se toca la convención interna (positivo = a favor del proveedor) en ningún
// otro lado. "Cierre línea" = monto_crudo tal cual quedó guardado en cada línea (para CLUB ya
// es el crudo sin invertir; para AGENTE es el final_closing del agente, nunca se invierte).
// "Impacto <proveedor>" = -monto_aplicado (la vuelta de tuerca de este reporte en particular).
async function generarLiquidacionPdf(input: {
  proveedorName: string;
  weekStart: string;
  weekEnd: string;
  lineasSeleccionadas: any[];
  // ajustes manuales de esta semana (30/09/2026, ver comentario en onGenerar más arriba) --
  // ya están adentro de saldoActualTotal, esto es solo para mostrarlos desglosados aparte.
  ajustes: any[];
  saldoActualTotal: number; // convención interna: positivo = a favor del proveedor
  garantiaAFavor: number;
  garantiaEnContra: number;
  nota: string;
}) {
  const { jsPDF, autoTable } = await cargarLibreriasPdf();
  const doc = new jsPDF();
  const margen = 14;
  let y = 18;

  doc.setFillColor(40, 50, 90);
  doc.rect(0, 0, 210, 14, "F");
  doc.setTextColor(255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(`REPORTE ACTUAL DE ${input.proveedorName.toUpperCase()}`, 105, 9.5, { align: "center" });
  doc.setTextColor(0);
  y = 22;

  doc.setFontSize(10);
  doc.setFont("helvetica", "bold");
  doc.text("Semana", margen, y);
  doc.setFont("helvetica", "normal");
  doc.text(`${dateShort(input.weekStart)} al ${dateShort(input.weekEnd)}`, margen + 22, y);
  y += 6;
  doc.setFont("helvetica", "bold");
  doc.text("Proveedor / Unión", margen, y);
  doc.setFont("helvetica", "normal");
  doc.text(input.proveedorName, margen + 32, y);
  y += 8;

  const mostrarRebate = input.lineasSeleccionadas.some((l) => Number(l.club_rebate || 0) !== 0);

  function datosLinea(l: any) {
    const esAgente = l.tipo === "AGENTE";
    const resultado = esAgente ? Number(l.wc_result || 0) : Number(l.resultado_total || 0);
    const rakeTotal = esAgente ? Number(l.wc_rake_total || 0) : Number(l.rake_total || 0);
    const rakeback = esAgente ? Number(l.wc_rakeback || 0) : rakeTotal * Number(l.rakeback_pct || 0);
    const rebateClub = Number(l.club_rebate || 0);
    const rodeo = esAgente ? Number(l.wc_rodeo || 0) : Number(l.impacto_rodeo || 0);
    const cierreLinea = Number(l.monto_crudo);
    const impacto = -Number(l.monto_aplicado);
    return { esAgente, resultado, rakeTotal, rakeback, rebateClub, rodeo, cierreLinea, impacto };
  }

  const head = [
    "Agente / Línea", "Club", "Resultado", "Rake", "Rakeback",
    ...(mostrarRebate ? ["Rebate club"] : []),
    "Rodeo", "Cierre línea", `Impacto ${input.proveedorName}`,
  ];
  const body = input.lineasSeleccionadas.map((l) => {
    const d = datosLinea(l);
    const label = d.esAgente
      ? (l.agent_name ?? "?")
      : l.tipo === "SUPER_AGENCIA"
        ? `SUPER AGENCIA ${(l.super_agencia_name ?? "?").toUpperCase()}`
        : `TOTAL ${(l.club_name ?? "?").toUpperCase()}`;
    return [
      label, l.club_name, usd(d.resultado), usd(d.rakeTotal), usd(d.rakeback),
      ...(mostrarRebate ? [usd(d.rebateClub)] : []),
      usd(d.rodeo), usd(d.cierreLinea), usd(d.impacto),
    ];
  });
  const sum = (fn: (d: ReturnType<typeof datosLinea>) => number) =>
    input.lineasSeleccionadas.reduce((s, l) => s + fn(datosLinea(l)), 0);
  const totalImpacto = sum((d) => d.impacto);
  const foot = [
    "TOTAL CIERRE", "", usd(sum((d) => d.resultado)), usd(sum((d) => d.rakeTotal)), usd(sum((d) => d.rakeback)),
    ...(mostrarRebate ? [usd(sum((d) => d.rebateClub))] : []),
    usd(sum((d) => d.rodeo)), "", usd(totalImpacto),
  ];

  autoTable(doc, {
    startY: y,
    margin: { left: margen, right: margen },
    head: [head],
    body,
    foot: [foot],
    styles: { fontSize: 8 },
    headStyles: { fillColor: [40, 50, 90] },
    footStyles: { fillColor: [230, 230, 236], textColor: 0, fontStyle: "bold" },
  });
  y = (doc as any).lastAutoTable.finalY + 10;

  // Ajustes manuales de esta semana (30/09/2026, pedido de Leo: "en la liquidacion PDF, todo
  // se deberia sumar y restar de estos ajuste manuales") -- desglosados en su propia tabla,
  // mismo signo/convención que "Impacto <proveedor>" de la tabla de arriba (-delta interno).
  if (input.ajustes.length > 0) {
    const impactoAjuste = (a: any) => (a.direction === "PAGO" ? Number(a.amount) : -Number(a.amount));
    autoTable(doc, {
      startY: y,
      margin: { left: margen, right: margen },
      head: [["Ajuste manual", "Club", "Fecha", "Motivo", "Impacto"]],
      body: input.ajustes.map((a: any) => [
        a.direction === "PAGO" ? "Resta (a favor nuestro)" : "Suma (a favor del proveedor)",
        a.club_name,
        dateShort(String(a.occurred_at).slice(0, 10)),
        a.notes || "—",
        usd(impactoAjuste(a)),
      ]),
      foot: [["TOTAL AJUSTES", "", "", "", usd(input.ajustes.reduce((s: number, a: any) => s + impactoAjuste(a), 0))]],
      styles: { fontSize: 8 },
      headStyles: { fillColor: [40, 50, 90] },
      footStyles: { fillColor: [230, 230, 236], textColor: 0, fontStyle: "bold" },
    });
    y = (doc as any).lastAutoTable.finalY + 10;
  }

  // Estado de cuenta -- ver comentario de convención arriba: acá SIEMPRE se combinan TODOS los
  // clubes del proveedor (el estado de cuenta completo), no solo las líneas tildadas para el
  // reporte. Refleja el saldo/garantía de HOY, no una reconstrucción histórica de esa semana.
  const deudaActualReporte = -input.saldoActualTotal;
  const saldoAnteriorReporte = deudaActualReporte - totalImpacto;
  const totalControlado = deudaActualReporte + input.garantiaAFavor - input.garantiaEnContra;
  const hayEnContra = input.garantiaEnContra > 0.004;

  autoTable(doc, {
    startY: y,
    margin: { left: margen, right: margen },
    head: [["Estado de cuenta", "Importe", "Detalle"]],
    body: [
      ["Saldo operativo anterior", usd(saldoAnteriorReporte), ""],
      ["Cierre semanal actual", usd(totalImpacto), "Impacto neto de las líneas incluidas en este reporte"],
      ["Deuda operativa actual", usd(deudaActualReporte), deudaActualReporte >= 0 ? `${input.proveedorName} nos debe` : `Le debemos a ${input.proveedorName}`],
      ["Garantía a favor", usd(input.garantiaAFavor), `Plata nuestra en poder de ${input.proveedorName}`],
      ...(hayEnContra ? [["Garantía en contra", usd(-input.garantiaEnContra), `Plata de ${input.proveedorName} en poder nuestro`]] : []),
      ["TOTAL CONTROLADO", usd(totalControlado), `Deuda operativa actual + garantía a favor${hayEnContra ? " − garantía en contra" : ""}`],
    ],
    styles: { fontSize: 9 },
    headStyles: { fillColor: [40, 50, 90] },
    didParseCell: (data: any) => {
      if (data.row.section === "body" && (data.row.index === 2 || data.row.index === (hayEnContra ? 5 : 4))) {
        data.cell.styles.fontStyle = "bold";
      }
    },
  });
  y = (doc as any).lastAutoTable.finalY + 10;

  doc.setFillColor(40, 50, 90);
  doc.rect(margen, y, 182, 10, "F");
  doc.setTextColor(255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(`TOTAL FINAL ${input.proveedorName.toUpperCase()}: ${usd(totalControlado)}`, margen + 3, y + 7);
  doc.setTextColor(0);
  y += 16;

  const notaSignos = input.lineasSeleccionadas
    .map((l) => {
      const d = datosLinea(l);
      return d.esAgente
        ? `En ${l.club_name} el cierre de ${l.agent_name ?? "el agente"} se invierte para obtener el impacto en ${input.proveedorName}.`
        : `En ${l.club_name} el signo se mantiene.`;
    })
    .join(" ");
  const notaCompleta = [notaSignos, "La garantía se conserva separada del saldo operativo.", input.nota.trim()]
    .filter(Boolean)
    .join(" ");
  if (notaCompleta) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8);
    doc.setTextColor(90);
    const lineas = doc.splitTextToSize(`Nota: ${notaCompleta}`, 182);
    doc.text(lineas, margen, y);
    doc.setTextColor(0);
  }

  const nombreArchivo = `Cierre_${input.proveedorName.replace(/[^a-z0-9]+/gi, "-")}_${input.weekStart}.pdf`;
  doc.save(nombreArchivo);
}

// Formulario del modal "+ Liquidación PDF" (22/09/2026, pedido de Leo: "tenemos que poder
// elegir en este caso al proveedor y a los clubes que tiene, no que salga de a uno") -- elige
// proveedor, después semana (de sus cierres ya aplicados), y tilda qué líneas (club y/o
// agente) van en el reporte -- por defecto todas tildadas. El saldo/garantía del estado de
// cuenta salen de los mismos `saldos`/`garantias` ya cargados en la página principal (filtrados
// por proveedor acá), nunca se recalculan.
function LiquidacionProveedorForm({
  proveedores,
  saldos,
  garantias,
  proveedorInicial,
  onDone,
}: {
  proveedores: any[];
  saldos: any[];
  garantias: any[];
  proveedorInicial?: string;
  onDone: () => void;
}) {
  const [proveedorId, setProveedorId] = useState(proveedorInicial ?? "");
  const [cierresProveedor, setCierresProveedor] = useState<any[] | null>(null);
  const [cierreId, setCierreId] = useState("");
  const [lineas, setLineas] = useState<any[] | null>(null);
  const [seleccion, setSeleccion] = useState<Record<string, boolean>>({});
  const [nota, setNota] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [cargandoCierres, setCargandoCierres] = useState(false);
  const [generando, setGenerando] = useState(false);

  useEffect(() => {
    setCierreId("");
    setLineas(null);
    if (!proveedorId) { setCierresProveedor(null); return; }
    setCargandoCierres(true);
    api
      .cierresProveedor(proveedorId)
      .then((rows: any[]) => setCierresProveedor(rows.filter((c) => c.status !== "REVERTIDO")))
      .catch(() => setCierresProveedor([]))
      .finally(() => setCargandoCierres(false));
  }, [proveedorId]);

  useEffect(() => {
    if (!cierreId) { setLineas(null); return; }
    api
      .lineasCierreProveedor(cierreId)
      .then((rows: any[]) => {
        setLineas(rows);
        const sel: Record<string, boolean> = {};
        rows.forEach((l) => { sel[l.id] = true; });
        setSeleccion(sel);
      })
      .catch(() => setLineas([]));
  }, [cierreId]);

  const proveedor = proveedores.find((p) => p.id === proveedorId);
  const cierre = (cierresProveedor ?? []).find((c) => c.id === cierreId);

  async function onGenerar() {
    setMsg(null);
    if (!proveedor || !cierre || !lineas) return;
    const lineasSeleccionadas = lineas.filter((l) => seleccion[l.id]);
    if (lineasSeleccionadas.length === 0) return setMsg({ ok: false, text: "Elegí al menos una línea." });
    setGenerando(true);
    try {
      const saldoActualTotal = saldos
        .filter((s) => s.proveedor_id === proveedorId)
        .reduce((s, x) => s + Number(x.amount), 0);
      // Ajustes manuales de esta semana (30/09/2026, pedido de Leo: "en la liquidacion PDF,
      // todo se deberia sumar y restar de estos ajuste manuales") -- ya están adentro de
      // saldoActualTotal (mismo saldo que ya suma todo), esto es solo para desglosarlos aparte
      // en el reporte en vez de que queden escondidos dentro del número final.
      const todosLosPagos: any[] = await api.pagosProveedor(proveedorId);
      const ajustes = todosLosPagos.filter(
        (p) =>
          p.origen === "AJUSTE" &&
          p.status !== "REVERTIDO" &&
          String(p.occurred_at).slice(0, 10) >= cierre.week_start &&
          String(p.occurred_at).slice(0, 10) <= cierre.week_end
      );
      await generarLiquidacionPdf({
        proveedorName: proveedor.name,
        weekStart: cierre.week_start,
        weekEnd: cierre.week_end,
        lineasSeleccionadas,
        ajustes,
        saldoActualTotal,
        garantiaAFavor: garantiaPendiente(garantias, "A_FAVOR", proveedorId),
        garantiaEnContra: garantiaPendiente(garantias, "EN_CONTRA", proveedorId),
        nota,
      });
      onDone();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo generar el PDF." });
    } finally {
      setGenerando(false);
    }
  }

  return (
    <div>
      <div className="form-grid">
        <div className="field">
          <label>Proveedor</label>
          <select value={proveedorId} onChange={(e) => setProveedorId(e.target.value)}>
            <option value="">Elegir...</option>
            {proveedores.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Semana</label>
          <select value={cierreId} onChange={(e) => setCierreId(e.target.value)} disabled={!proveedorId || cargandoCierres}>
            <option value="">{cargandoCierres ? "Cargando..." : "Elegir..."}</option>
            {(cierresProveedor ?? []).map((c) => (
              <option key={c.id} value={c.id}>{dateShort(c.week_start)} - {dateShort(c.week_end)}</option>
            ))}
          </select>
        </div>
      </div>

      {proveedorId && cierresProveedor && cierresProveedor.length === 0 && (
        <div className="muted text-xs">Este proveedor todavía no tiene cierres semanales aplicados.</div>
      )}

      {cierreId && !lineas && <div className="muted">Cargando líneas...</div>}

      {lineas && lineas.length > 0 && (
        <div className="field">
          <label>Líneas a incluir en el reporte</label>
          <div className="flex gap-2 mb-1">
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setSeleccion(Object.fromEntries(lineas.map((l) => [l.id, true])))}
            >
              Seleccionar todos
            </button>
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setSeleccion(Object.fromEntries(lineas.map((l) => [l.id, false])))}
            >
              Deseleccionar todos
            </button>
          </div>
          {lineas.map((l) => (
            <label className="flex items-center gap-2 py-1 px-0 text-sm" key={l.id}>
              <input
                type="checkbox"
                checked={!!seleccion[l.id]}
                onChange={(e) => setSeleccion((prev) => ({ ...prev, [l.id]: e.target.checked }))}
              />
              {l.tipo === "AGENTE" ? `${l.agent_name ?? "?"} (agente) -- ${l.club_name}` : l.tipo === "AJUSTE" ? `Ajuste manual -- ${l.club_name}` : l.tipo === "SUPER_AGENCIA" ? `Super agencia ${l.super_agencia_name ?? "?"} -- ${l.club_name}` : `Club total -- ${l.club_name}`}
              <span className="muted">({usd(l.monto_aplicado)})</span>
            </label>
          ))}
        </div>
      )}

      <div className="field">
        <label>Nota (opcional)</label>
        <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Aclaración extra para el pie del PDF" />
      </div>

      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button className="btn" disabled={!lineas || lineas.length === 0 || generando} onClick={onGenerar}>
        {generando ? "Generando..." : "Generar PDF"}
      </button>
    </div>
  );
}

function GarantiaAjusteForm({
  proveedores,
  garantias,
  preselectProveedorId,
  preselectSentido,
  onDone,
}: {
  proveedores: any[];
  garantias: any[];
  preselectProveedorId?: string;
  preselectSentido?: SentidoGarantia;
  onDone: () => void;
}) {
  const tieneActiva = (id: string, forma: SentidoGarantia) => garantias.some((g) => g.proveedor_id === id && g.sentido === forma);
  const [proveedorId, setProveedorId] = useState(preselectProveedorId ?? "");
  const [sentido, setSentido] = useState<SentidoGarantia>(preselectSentido ?? "A_FAVOR");
  const [type, setType] = useState<"ALTA" | "AUMENTO" | "REDUCCION" | "CONSUMO" | "BAJA">(tieneActiva(proveedorId, sentido) ? "AUMENTO" : "ALTA");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const tieneGarantiaActiva = tieneActiva(proveedorId, sentido);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!proveedorId) return setMsg({ ok: false, text: "Elegí un proveedor." });
    const monto = Number(amount) || 0;
    if (type !== "BAJA" && monto <= 0) return setMsg({ ok: false, text: "El monto tiene que ser mayor a 0." });
    setLoading(true);
    try {
      await api.ajustarGarantiaProveedor({ proveedorId, sentido, type, amount: monto, notes: notes.trim() || undefined });
      onDone();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo aplicar el ajuste." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="form-grid">
        <div className="field">
          <label>Proveedor</label>
          <select
            value={proveedorId}
            onChange={(e) => {
              const nextId = e.target.value;
              setProveedorId(nextId);
              setType(tieneActiva(nextId, sentido) ? "AUMENTO" : "ALTA");
            }}
            disabled={!!preselectProveedorId}
          >
            <option value="">Elegir...</option>
            {proveedores.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Forma</label>
          <select
            value={sentido}
            onChange={(e) => {
              const nueva = e.target.value as SentidoGarantia;
              setSentido(nueva);
              setType(tieneActiva(proveedorId, nueva) ? "AUMENTO" : "ALTA");
            }}
            disabled={!!preselectSentido}
          >
            <option value="A_FAVOR">Garantía a favor</option>
            <option value="EN_CONTRA">Garantía en contra</option>
          </select>
          <div className="saldo-sub">
            {sentido === "A_FAVOR" ? "Plata nuestra que tiene el proveedor: suma a lo que nos debe." : "Plata del proveedor que tenemos nosotros: suma a lo que le debemos."}
          </div>
        </div>
        <div className="field">
          <label>Tipo de movimiento</label>
          <select value={type} onChange={(e) => setType(e.target.value as any)}>
            <option value="ALTA" disabled={tieneGarantiaActiva}>Alta (nueva)</option>
            <option value="AUMENTO" disabled={!tieneGarantiaActiva}>Aumento</option>
            <option value="REDUCCION" disabled={!tieneGarantiaActiva}>Reducción</option>
            <option value="CONSUMO" disabled={!tieneGarantiaActiva}>Consumo</option>
            <option value="BAJA" disabled={!tieneGarantiaActiva}>Baja</option>
          </select>
        </div>
        {type !== "BAJA" && (
          <div className="field">
            <label>Monto (USD)</label>
            <input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" step="0.01" min="0" />
          </div>
        )}
      </div>
      <div className="field">
        <label>Notas (opcional)</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Motivo del ajuste, referencia, etc." />
      </div>
      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button className="btn" disabled={loading}>{loading ? "Guardando..." : "Aplicar"}</button>
    </form>
  );
}

// Fila de resolución de una solicitud de retiro pendiente (ver panel "Solicitudes de retiro
// pendientes" más arriba) -- mismo mecanismo de siempre (registrarPagoProveedor medio USDT
// direction PAGO, vía marcarSolicitudRetiroEnviadaProveedor en repo/proveedores.ts), con el
// link de pago quedando asentado para que el proveedor lo vea en su propio historial. A
// diferencia de Supervisor, acá el admin SÍ elige el club (el saldo del proveedor está
// separado por club, no es un pool único).
function SolicitudRetiroProveedorRow({
  solicitud,
  clubes,
  onDone,
}: {
  solicitud: any;
  clubes: any[];
  onDone: () => void;
}) {
  const [clubId, setClubId] = useState("");
  const [paymentLink, setPaymentLink] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [rechazando, setRechazando] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function onEnviar() {
    setMsg(null);
    if (!clubId) return setMsg({ ok: false, text: "Elegí el club." });
    if (!paymentLink.trim()) return setMsg({ ok: false, text: "Pegá el link de pago." });
    setEnviando(true);
    try {
      await api.marcarSolicitudRetiroEnviadaProveedor(solicitud.id, { clubId, paymentLink: paymentLink.trim() });
      onDone();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo marcar como enviado." });
    } finally {
      setEnviando(false);
    }
  }

  async function onRechazar() {
    const motivo = prompt(
      `¿Rechazar la solicitud de ${usd(Number(solicitud.amount))} de ${solicitud.proveedor_name}? Motivo (opcional):`
    );
    if (motivo === null) return;
    setRechazando(true);
    try {
      await api.rechazarSolicitudRetiroProveedor(solicitud.id, motivo || undefined);
      onDone();
    } catch (err: any) {
      alert(err.message || "No se pudo rechazar la solicitud.");
    } finally {
      setRechazando(false);
    }
  }

  return (
    <tr className="fila-pendiente">
      <td className="fw-semibold">{solicitud.proveedor_name}</td>
      <td><span className="badge neutral et-monto">{usd(Number(solicitud.amount))}</span></td>
      <td className="muted text-sm">{solicitud.nota || "—"}</td>
      <td className="muted">{dateShort(solicitud.requested_at)}</td>
      <td style={{ minWidth: 360 }}>
        <div className="flex gap-2 flex-wrap items-center">
          <select className="text-sm" value={clubId} onChange={(e) => setClubId(e.target.value)}>
            <option value="">Club...</option>
            {clubes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input className="flex-1 text-sm"
            placeholder="Pegá el link de pago (tx) acá..."
            value={paymentLink}
            onChange={(e) => setPaymentLink(e.target.value)}
            style={{ minWidth: 160 }}
          />
          <button className="btn small" disabled={enviando} onClick={onEnviar}>
            {enviando ? "..." : "Marcar como enviado"}
          </button>
          <button className="btn danger small" disabled={rechazando} onClick={onRechazar}>
            {rechazando ? "..." : "Rechazar"}
          </button>
        </div>
        {msg && <div className={`${msg.ok ? "success" : "error"} text-xs mt-1`}>{msg.text}</div>}
      </td>
    </tr>
  );
}

// Comisión de un pago/cobro debajo del tipo, en el historial (27/11/2026, mismo criterio que Supervisores / mockup 100).
function ComisionPago({ p }: { p: any }) {
  if (!(Number(p.comision_monto) > 0)) return null;
  return (
    <span className="d-block text-2xs fw-bold mt-1" style={{ color: "var(--amber)" }}>
      comisión {String(Number(p.comision_pct)).replace(".", ",")}% · {usdCents(Number(p.comision_monto))} ({p.comision_quien === "ELLOS" ? "nos la pagan" : "nosotros"}) · al saldo {usdCents(Number(p.amount) + (p.comision_quien === "ELLOS" ? -1 : 1) * Number(p.comision_monto))}
    </span>
  );
}
