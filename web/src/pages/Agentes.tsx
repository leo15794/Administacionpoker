import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type AccountType } from "../api";
import { usd, pct, dateShort } from "../fmt";
import { exportCsv } from "../csv";
import Modal from "../components/Modal";
import EstadoCuentaAgente from "../components/EstadoCuentaAgente";
import ActionsMenu from "../components/ActionsMenu";
import DarDeBajaAgente from "../components/DarDeBajaAgente";
import { Contexto, ParaHacer, BarraSaldo, Portada, type ItemParaHacer } from "../components/Identidad";
import { useConfirmDialog } from "../components/ConfirmProvider";
import Loading from "../components/Loading";
import Ayuda from "../components/Ayuda";
import SelectorSuperAgencia from "../components/SelectorSuperAgencia";
import { usePaginado, WmPaginacion, WmTabs, WmSaldoCard, WmConteos } from "../components/ListaWm";

const ACCOUNT_TYPES: AccountType[] = ["PREPAGO", "WIN_LOSE", "BANCADO", "INTERNO", "SUPERVISOR", "UNION"];
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  PREPAGO: "Prepago",
  WIN_LOSE: "Win/Lose",
  BANCADO: "Bancado",
  INTERNO: "Interno DigiPlayers",
  SUPERVISOR: "Supervisor",
  UNION: "Unión",
};

function TipoDot({ a }: { a: any }) {
  const tipo = (a.account_type as AccountType) ?? a.default_system;
  const dotClass = tipo === "PREPAGO" ? "prepago" : tipo === "WIN_LOSE" ? "winlose" : "";
  return <span className={"acc-dot " + dotClass}>{ACCOUNT_TYPE_LABELS[tipo as AccountType] ?? a.account_type}</span>;
}

const CLAVE_TAM_AGENTES = "dp_agentes_tamano";

function iniciales(nombre: string): string {
  const p = nombre.trim().split(/\s+/).filter(Boolean);
  if (p.length === 0) return "?";
  return ((p[0][0] ?? "") + (p.length > 1 ? p[1][0] ?? "" : p[0][1] ?? "")).toUpperCase();
}

function DealsChip({ n }: { n: number }) {
  return n > 0 ? (
    <span className="pill" title="Ver/editar los deals de este agente">{n} {n === 1 ? "club" : "clubes"}</span>
  ) : (
    <span className="pill a" title="Sin deal propio en ningún club — usa el default de cada club. Click para asignarle uno.">Sin deal</span>
  );
}

export default function Agentes() {
  const { confirmDialog, alertDialog } = useConfirmDialog();
  const [agentes, setAgentes] = useState<any[]>([]);
  const [clubes, setClubes] = useState<any[]>([]);
  // Todos los deals vigentes, agrupados por agente — para pintar el % en la lista principal
  // (BIT-nueva: "así sabés de un vistazo cuáles tienen % asignado y cuáles no").
  const [dealsPorAgente, setDealsPorAgente] = useState<Record<string, any[]>>({});
  const [selected, setSelected] = useState<any | null>(null);
  const [deals, setDeals] = useState<any[]>([]);
  const [cargandoDeals, setCargandoDeals] = useState(false);
  const [errorDeals, setErrorDeals] = useState<string | null>(null);
  // AGREGADO 05/10/2026 (pedido de Leo, item 4 del análisis de Administración): el backend ya
  // versiona los deals (upsertDeal cierra el anterior con valid_to en vez de pisarlo), pero
  // hasta ahora no había forma de verlo acá -- esta pantalla solo mostraba el vigente. Se pide
  // aparte (no junto a "deals") para no traer de arranque filas extra que casi nunca se
  // necesitan ver.
  const [historialDeals, setHistorialDeals] = useState<any[] | null>(null);
  const [editandoDeal, setEditandoDeal] = useState<any | "new" | null>(null);
  const [tab, setTab] = useState<"lista" | "nuevo-agente" | "nuevo-club" | "clubes" | "deal" | "reglas" | "arbol">("lista");
  const [filtro, setFiltro] = useState("");
  // "Dar de baja" nunca borra nada, pero antes desaparecían de la lista sin forma de volver a
  // verlos, reactivarlos o borrarlos de verdad si eran duplicados de prueba — este toggle los
  // trae de vuelta (atenuados) con esas dos acciones.
  const [verDadosDeBaja, setVerDadosDeBaja] = useState(false);
  // AGREGADO 05/10/2026 (rediseno visual de Administracion, pedido de Leo): filtro rapido
  // para las tarjetas resumen de arriba -- no agrega filas nuevas a la tabla, solo acota
  // las que ya estaban.
  // Vista de la lista (19/10/2026, mockup aprobado): "Con saldo" por defecto -- antes la lista era
  // alfabética y más de la mitad de las filas estaban en US$ 0, así que los que tienen plata quedaban
  // enterrados. Reemplaza al filtro "solo sin deal" de las tarjetas resumen de antes.
  const [vista, setVista] = useState<"todos" | "conSaldo" | "sinDeal" | "sinId" | "baja">("conSaldo");
  const [orden, setOrden] = useState<"saldo" | "nombre" | "supervisor">("saldo");
  const [ordenAsc, setOrdenAsc] = useState(false);
  // Lista con el estilo de la Wallet (23/10/2026, pedido de Leo, mockup aprobado): filtros extra, pestañas y paginación.
  const [supFiltro, setSupFiltro] = useState("");
  const [tipoFiltro, setTipoFiltro] = useState("");
  const [saFiltro, setSaFiltro] = useState("");
  const [minimo, setMinimo] = useState("");
  const [maximo, setMaximo] = useState("");
  const [masFiltros, setMasFiltros] = useState(false);

  const [historialAgent, setHistorialAgent] = useState<{ id: string; name: string } | null>(null);
  const [editando, setEditando] = useState<any | null>(null);
  const [configurandoClub, setConfigurandoClub] = useState<any | null>(null);
  const [reglasAgent, setReglasAgent] = useState<{ id: string; name: string } | null>(null);

  // Catálogo de super agencias, para elegir la de cada deal (02/12/2026: puede ser distinta por club).
  const [superAgenciasCat, setSuperAgenciasCat] = useState<any[]>([]);
  function refresh() {
    api.superAgencias().then(setSuperAgenciasCat).catch(() => {});
    api.agentes(verDadosDeBaja).then((lista: any[]) => {
      setAgentes(lista);
      // Mantener el agente abierto al día (ej. sus super agencias después de cambiar la de un club).
      setSelected((sel: any) => (sel ? lista.find((x) => x.id === sel.id) ?? sel : sel));
    });
    api.clubes().then(setClubes);
    api.todosLosDeals().then((deals: any[]) => {
      const map: Record<string, any[]> = {};
      for (const d of deals) {
        (map[d.agent_id] ??= []).push(d);
      }
      setDealsPorAgente(map);
    });
  }

  useEffect(() => {
    refresh();
  }, [verDadosDeBaja]);

  useEffect(() => {
    setVerDadosDeBaja(vista === "baja");
  }, [vista]);

  async function reactivarAgente(a: any) {
    try {
      await api.editarAgente(a.id, { active: true });
      refresh();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo reactivar al agente.");
    }
  }

  // Borrado real — el backend lo rechaza si tiene cualquier rastro (jugadores, movimientos,
  // deals, etc.), así que este botón nunca puede tirar abajo un agente con historial real; el
  // confirm es solo para evitar un click accidental sobre un agente que sí se puede borrar.
  async function eliminarAgente(a: any) {
    if (!(await confirmDialog(`¿Borrar definitivamente a "${a.name}"? Esto NO se puede deshacer. Solo funciona si el agente no tiene ningún historial real (si lo tiene, el sistema va a rechazar el borrado y te va a decir por qué).`))) return;
    try {
      await api.eliminarAgente(a.id);
      refresh();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo borrar al agente.");
    }
  }

  // Pedido más reciente de deals: si se abre otro agente antes de que llegue la respuesta del anterior, se descarta la vieja
  const pedidoDeals = useRef(0);
  async function cargarDeals(agentId: string) {
    const n = ++pedidoDeals.current;
    setCargandoDeals(true);
    setErrorDeals(null);
    setDeals([]);
    try {
      const r = await api.agentDeals(agentId);
      if (n === pedidoDeals.current) setDeals(r);
    } catch (err: any) {
      if (n === pedidoDeals.current) setErrorDeals(err?.message ?? "No se pudieron cargar los deals");
    } finally {
      if (n === pedidoDeals.current) setCargandoDeals(false);
    }
  }

  async function open(agent: any) {
    setSelected(agent);
    setEditandoDeal(null);
    setHistorialDeals(null);
    setTab("lista");
    await cargarDeals(agent.id);
  }

  async function verHistorialDeals() {
    if (!selected) return;
    setHistorialDeals(await api.agentDeals(selected.id, true));
  }

  // Dar de baja: NUNCA borra nada — el agente/club deja de listarse como activo (no puede
  // recibir cierres/movimientos nuevos), pero su historial ya cargado queda intacto.
  // (19/11/2026, mockup 99) con el modal que revisa que tenga todo en 0.
  const [bajaPara, setBajaPara] = useState<{ id: string; name: string } | null>(null);
  function darDeBajaAgente(a: any) {
    setBajaPara({ id: a.id, name: a.name });
  }

  async function darDeBajaClub(c: any) {
    if (!(await confirmDialog(`¿Dar de baja el club "${c.name}"? Deja de estar disponible para cargar cierres nuevos, pero su historial se conserva igual.`))) return;
    try {
      await api.configurarClub(c.id, { active: false });
      refresh();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo dar de baja al club.");
    }
  }

  const q = filtro.trim().toLowerCase();
  const tieneSaldo = (a: any) => Math.abs(Number(a.saldo_total ?? 0)) >= 0.005;
  const sinDealDe = (a: any) => (dealsPorAgente[a.id]?.length ?? 0) === 0;
  const activos = agentes.filter((a) => a.active !== false);
  const supervisores = [...new Set(activos.map((a) => a.supervisor).filter(Boolean) as string[])].sort((x, y) => x.localeCompare(y));
  const sasDe = (a: any): string[] => a.super_agencias ?? (a.super_agencia ? [a.super_agencia] : []);
  const superAgenciasUsadas = [...new Set(activos.flatMap(sasDe))].sort((x, y) => x.localeCompare(y));
  const tipoDe = (a: any) => (a.account_type as string) ?? a.default_system;
  const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));
  const min = num(minimo);
  const max = num(maximo);
  const base = agentes.filter(
    (a) =>
      (vista === "baja" ? a.active === false : a.active !== false) &&
      (q === "" || a.name.toLowerCase().includes(q) || String(a.external_id ?? "").toLowerCase().includes(q) || String(a.supervisor ?? "").toLowerCase().includes(q) || sasDe(a).some((s) => s.toLowerCase().includes(q))) &&
      (supFiltro === "" || (supFiltro === "__ninguno__" ? !a.supervisor : a.supervisor === supFiltro)) &&
      (tipoFiltro === "" || tipoDe(a) === tipoFiltro) &&
      (saFiltro === "" || (saFiltro === "__ninguna__" ? sasDe(a).length === 0 : sasDe(a).includes(saFiltro))) &&
      (min === null || Number(a.saldo_total ?? 0) >= min) &&
      (max === null || Number(a.saldo_total ?? 0) <= max)
  );
  // Contadores de las pestañas (sobre la búsqueda y los filtros actuales, así siempre cuadran con lo que se ve).
  const cuentas = {
    todos: base.length,
    conSaldo: base.filter(tieneSaldo).length,
    sinDeal: base.filter(sinDealDe).length,
    sinId: base.filter((a) => !a.external_id).length,
  };
  const dir = ordenAsc ? 1 : -1;
  const agentesFiltrados = base
    .filter((a) => (vista === "conSaldo" ? tieneSaldo(a) : vista === "sinDeal" ? sinDealDe(a) : vista === "sinId" ? !a.external_id : true))
    .sort((a, b) => {
      const porNombre = a.name.localeCompare(b.name);
      if (orden === "nombre") return dir * porNombre;
      if (orden === "supervisor") return dir * String(a.supervisor ?? "").localeCompare(String(b.supervisor ?? "")) || porNombre;
      return dir * (Math.abs(Number(a.saldo_total ?? 0)) - Math.abs(Number(b.saldo_total ?? 0))) || porNombre;
    });
  const saldoNetoTotal = activos.reduce((acc, a) => acc + Number(a.saldo_total ?? 0), 0);
  const saldoFiltrado = agentesFiltrados.reduce((acc, a) => acc + Number(a.saldo_total ?? 0), 0);
  // (06/11/2026, mockup 83) lo pendiente de Administración y el tope para la barra de saldo
  const enRojo = activos.filter((a) => Number(a.saldo_total ?? 0) < -0.004);
  const maxSaldoAg = Math.max(0, ...activos.map((a) => Math.abs(Number(a.saldo_total ?? 0))));
  const resumen = {
    conSaldo: activos.filter(tieneSaldo).length,
    enCero: activos.filter((a) => !tieneSaldo(a)).length,
    sinDeal: activos.filter(sinDealDe).length,
    sinId: activos.filter((a) => !a.external_id).length,
  };
  const hayGarantia = agentesFiltrados.some((a) => a.garantia_monto != null);
  const pg = usePaginado(agentesFiltrados, CLAVE_TAM_AGENTES, [vista, filtro, supFiltro, tipoFiltro, saFiltro, minimo, maximo, orden, ordenAsc]);
  const recorte = pg.recorte;
  function ordenarPor(k: "saldo" | "nombre" | "supervisor") {
    if (orden === k) setOrdenAsc((v) => !v);
    else { setOrden(k); setOrdenAsc(k !== "saldo"); }
  }
  const flecha = (k: string) => (orden === k ? (ordenAsc ? " ↑" : " ↓") : "");

  // "sin ID de plataforma" es clickeable: abre la edición para cargarlo (igual que antes).
  const subLineaAgente = (a: any, conSup = true) => (
    <>
      {a.external_id ? (
        <>ID {a.external_id}</>
      ) : (
        <span className="cursor-pointer"
          style={{ opacity: 0.75 }}
          title="Sin ID de plataforma cargado: si el nombre del archivo no matchea exacto, la importación puede no reconocer a este agente o crear uno duplicado. Click para cargarlo."
          onClick={(e) => {
            e.stopPropagation();
            setEditando(a);
          }}
        >
          sin ID de plataforma
        </span>
      )}
      {sasDe(a).map((s) => <span key={s}> · <span className="sa-tag" title="Super agencia (informativo)">{s}</span></span>)}
      {conSup && a.supervisor ? " · Sup. " + a.supervisor : ""}
    </>
  );

  const itemsAgente = (a: any) => [
    { label: "Ver deals", onClick: () => open(a) },
    { label: "Reglas especiales", onClick: () => setReglasAgent({ id: a.id, name: a.name }) },
    { label: "Estado de cuenta", onClick: () => setHistorialAgent({ id: a.id, name: a.name }) },
    { label: "Editar", onClick: () => setEditando(a) },
    ...(a.active === false
      ? [
          { label: "Reactivar", onClick: () => reactivarAgente(a) },
          { label: "Eliminar", onClick: () => eliminarAgente(a), danger: true },
        ]
      : [{ label: "Dar de baja", onClick: () => darDeBajaAgente(a) }]),
  ];

  const paraHacerAg: ItemParaHacer[] = [
    ...(enRojo.length > 0
      ? [{
          clave: "rojo",
          tipo: "deuda" as const,
          titulo: `${enRojo.length} agente${enRojo.length === 1 ? "" : "s"} en rojo`,
          sub: [...enRojo].sort((x, y) => Number(x.saldo_total) - Number(y.saldo_total)).slice(0, 3).map((a) => a.name).join(", ") + (enRojo.length > 3 ? "…" : ""),
          monto: usd(Math.abs(enRojo.reduce((acc, a) => acc + Number(a.saldo_total ?? 0), 0))),
          montoNeg: true,
          accion: { texto: "Ver", onClick: () => { setTab("lista"); setVista("conSaldo"); } },
        }]
      : []),
    ...(resumen.sinDeal > 0
      ? [{ clave: "sindeal", tipo: "urgente" as const, icono: "%", titulo: `${resumen.sinDeal} sin deal`, sub: "no se les puede calcular el cierre", accion: { texto: "Cargar", onClick: () => { setTab("lista"); setVista("sinDeal"); } } }]
      : []),
    ...(resumen.sinId > 0
      ? [{ clave: "sinid", tipo: "info" as const, icono: "#", titulo: `${resumen.sinId} sin ID de plataforma`, sub: "no se cruzan al importar", accion: { texto: "Ver", onClick: () => { setTab("lista"); setVista("sinId"); } } }]
      : []),
  ];

  return (
    <div>
      <div className="topbar mb-4">
        <div>
          <h2>Administración</h2>
          <Contexto
            chips={[
              { texto: `${activos.length} agentes activos · ${clubes.length} clubes`, title: "Catálogo abierto: cualquier agente puede operar en cualquier club activo (BIT-050)." },
              resumen.sinDeal > 0 && { texto: `${resumen.sinDeal} sin deal`, tono: "alerta", onClick: () => { setTab("lista"); setVista("sinDeal"); } },
              resumen.sinId > 0 && { texto: `${resumen.sinId} sin ID de plataforma`, onClick: () => { setTab("lista"); setVista("sinId"); } },
            ]}
          />
        </div>
        {/* "+ Nuevo club" / "+ Nuevo agente" separadas de las pestañas (05/10/2026). En celular el club va
            dentro de un menú ⋯ para que el encabezado no ocupe media pantalla. */}
        <div className="ag-head-actions">
          <ActionsMenu
            label="Configuración ▾"
            items={[
              { label: "Configurar clubes", onClick: () => setTab("clubes") },
              { label: "Asignar % a agente", onClick: () => setTab("deal") },
              { label: "Reglas especiales", onClick: () => setTab("reglas") },
              { label: "Árbol de clubes", onClick: () => setTab("arbol") },
            ]}
          />
          <button className="btn secondary small solo-desktop" onClick={() => setTab(tab === "nuevo-club" ? "lista" : "nuevo-club")}>+ Nuevo club</button>
          <button className="btn small" onClick={() => setTab(tab === "nuevo-agente" ? "lista" : "nuevo-agente")}>+ Nuevo agente</button>
          <span className="solo-mobile">
            <ActionsMenu items={[{ label: "+ Nuevo club", onClick: () => setTab(tab === "nuevo-club" ? "lista" : "nuevo-club") }]} />
          </span>
        </div>
      </div>

      {tab !== "lista" && (
        <div className="flex items-center gap-3 mb-4">
          <button className="btn secondary small" onClick={() => setTab("lista")}>← Volver a la lista</button>
          <b>
            {tab === "clubes" ? "Configurar clubes" : tab === "deal" ? "Asignar % a agente" : tab === "reglas" ? "Reglas especiales" : tab === "arbol" ? "Árbol de clubes" : tab === "nuevo-club" ? "Nuevo club" : "Nuevo agente"}
          </b>
        </div>
      )}

      {tab === "nuevo-agente" && <NuevoAgente onCreated={refresh} agentes={agentes} />}
      {tab === "nuevo-club" && <NuevoClub onCreated={refresh} />}
      {tab === "clubes" && <ClubesConfig clubes={clubes} onEdit={setConfigurandoClub} onDarDeBaja={darDeBajaClub} />}
      {tab === "deal" && <NuevoDeal agentes={agentes} clubes={clubes} onCreated={refresh} />}
      {tab === "reglas" && <ReglasGlobal agentes={agentes} clubes={clubes} />}
      {tab === "arbol" && <ArbolClubes agentes={agentes} clubes={clubes} />}

      {tab === "lista" && (
        <>
          {/* (19/10/2026, pedido de Leo, mockup aprobado) Lista de agentes: vista "Con saldo" por defecto
              y ordenada por saldo (antes alfabética, con más de la mitad de las filas en US$ 0), filtros
              con contadores en lugar de las tarjetas resumen, supervisor visible en la fila, deals en un
              cajón lateral (hoja inferior en celular) y tarjetas por agente en celular. Mismas acciones,
              mismos datos. */}
          <div className="wm">
            <Portada lado={<ParaHacer items={paraHacerAg} />}>
            <WmSaldoCard etiqueta="SALDO NETO TOTAL" monto={usd(saldoNetoTotal)} signo={saldoNetoTotal > 0.004 ? "pos" : saldoNetoTotal < -0.004 ? "neg" : ""} sub={`${activos.length} agentes activos`}>
              <WmConteos items={[
                { etiqueta: "CON SALDO", valor: resumen.conSaldo },
                { etiqueta: "EN US$ 0", valor: resumen.enCero },
                { etiqueta: "SIN DEAL", valor: resumen.sinDeal },
                { etiqueta: "SIN ID DE PLATAFORMA", valor: resumen.sinId },
              ]} />
            </WmSaldoCard>
            </Portada>

            <div className="wm-card">
              <div className="wm-cab">
                <div className="wm-h">Agentes <span className="wm-n">{agentesFiltrados.length}</span></div>
                <div className="wm-fil">
                  <input className="wm-in" placeholder="Buscar agente, ID o supervisor..." value={filtro} onChange={(e) => setFiltro(e.target.value)} />
                  <select className="wm-in" value={supFiltro} onChange={(e) => setSupFiltro(e.target.value)} aria-label="Supervisor">
                    <option value="">Supervisor: todos</option>
                    <option value="__ninguno__">Sin supervisor</option>
                    {supervisores.map((x) => <option key={x} value={x}>{x}</option>)}
                  </select>
                  <button type="button" className={`wm-in wm-btn ${masFiltros || tipoFiltro || minimo || maximo ? "on" : ""}`} onClick={() => setMasFiltros((v) => !v)}>⚲ Más filtros ▾</button>
                  <button
                    type="button"
                    className="wm-in wm-btn"
                    onClick={() =>
                      exportCsv(
                        "agentes.csv",
                        agentesFiltrados.map((a) => ({
                          nombre: a.name,
                          sistema: a.default_system,
                          saldo_total: a.saldo_total,
                          garantia_monto: a.garantia_monto ?? "",
                          garantia_consumida: a.garantia_consumida ?? "",
                        }))
                      )
                    }
                  >
                    Exportar CSV
                  </button>
                </div>
              </div>
              {(masFiltros || tipoFiltro || saFiltro || minimo || maximo) && (
                <div className="wm-mas">
                  <label>Tipo de cuenta
                    <select className="wm-in" value={tipoFiltro} onChange={(e) => setTipoFiltro(e.target.value)}>
                      <option value="">Todos</option>
                      {ACCOUNT_TYPES.map((t) => <option key={t} value={t}>{ACCOUNT_TYPE_LABELS[t]}</option>)}
                    </select>
                  </label>
                  <label>Super agencia
                    <select className="wm-in" value={saFiltro} onChange={(e) => setSaFiltro(e.target.value)}>
                      <option value="">Todas</option>
                      <option value="__ninguna__">Sin super agencia</option>
                      {superAgenciasUsadas.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </label>
                  <label>Saldo desde<input className="wm-in" inputMode="decimal" value={minimo} onChange={(e) => setMinimo(e.target.value)} placeholder="Sin piso" /></label>
                  <label>Saldo hasta<input className="wm-in" inputMode="decimal" value={maximo} onChange={(e) => setMaximo(e.target.value)} placeholder="Sin tope" /></label>
                </div>
              )}
              <WmTabs
                actual={vista}
                onChange={setVista}
                tabs={[
                  { k: "conSaldo", t: "Con saldo", n: cuentas.conSaldo },
                  { k: "todos", t: "Todos", n: cuentas.todos },
                  { k: "sinDeal", t: "Sin deal", n: cuentas.sinDeal, title: "Sin deal propio: usan el default de cada club" },
                  { k: "sinId", t: "Sin ID de plataforma", n: cuentas.sinId, title: "Sin ID de plataforma: si el nombre del archivo no matchea exacto, la importación puede no reconocerlos" },
                  { k: "baja", t: "Dados de baja", title: "Los dados de baja no reciben cierres nuevos, pero conservan su historial" },
                ]}
              />

              <div className="ag-table-wrap">
                <div className={`ag-th ${hayGarantia ? "g" : ""}`}>
                  <button type="button" className="wm-ord" onClick={() => ordenarPor("nombre")}>AGENTE{flecha("nombre")}</button>
                  <button type="button" className="wm-ord" onClick={() => ordenarPor("supervisor")}>SUPERVISOR{flecha("supervisor")}</button>
                  <span>DEALS</span>
                  {hayGarantia && <span className="text-right">GARANTÍA</span>}
                  <button type="button" className="wm-ord text-right" onClick={() => ordenarPor("saldo")}>SALDO TOTAL{flecha("saldo")}</button>
                  <span />
                </div>
                {recorte.map((a) => {
                  const saldo = Number(a.saldo_total);
                  const tipo = tipoDe(a);
                  return (
                    <div key={a.id} className={`ag-fila ${hayGarantia ? "g" : ""} ${a.active !== false && saldo < 0 ? "rojo" : ""}`} style={a.active === false ? { opacity: 0.55 } : undefined} onClick={() => open(a)}>
                      <div className="who">
                        <span className={`av ${saldo < 0 ? "n" : ""}`}>{iniciales(a.name)}</span>
                        <div>
                          <b>
                            {a.name}
                            {a.active === false && <span className="pill et-anu ml-2">Dado de baja</span>}
                          </b>
                          <span>
                            {subLineaAgente(a, false)}
                            {tipo && tipo !== "PREPAGO" && <> · <TipoDot a={a} /></>}
                          </span>
                        </div>
                      </div>
                      <span className={`sup ${a.supervisor ? "" : "no"}`}>{a.supervisor || "—"}</span>
                      <span><DealsChip n={dealsPorAgente[a.id]?.length ?? 0} /></span>
                      {hayGarantia && (
                        <span className="muted text-sm text-right">
                          {a.garantia_monto != null ? `${usd(a.garantia_consumida)} / ${usd(a.garantia_monto)}` : "—"}
                        </span>
                      )}
                      <span className={`sl ${saldo > 0 ? "p" : saldo < 0 ? "n" : ""}`}><BarraSaldo valor={saldo} max={maxSaldoAg}>{usd(a.saldo_total)}</BarraSaldo></span>
                      <div className="text-right" onClick={(e) => e.stopPropagation()}>
                        <ActionsMenu items={itemsAgente(a)} />
                      </div>
                    </div>
                  );
                })}
                {agentesFiltrados.length === 0 && <div className="muted py-4 px-2">Ningún agente coincide con estos filtros.</div>}
              </div>

            <div className="ag-cards">
              {recorte.map((a) => {
                const saldo = Number(a.saldo_total);
                return (
                  <div key={a.id} className={`saldo-card ${a.active === false ? "" : saldo > 0 ? "is-pos" : saldo < 0 ? "is-neg" : ""}`} style={a.active === false ? { opacity: 0.55 } : undefined} onClick={() => open(a)}>
                    <div className="saldo-card-body">
                      <div className="saldo-card-top">
                        <div className="saldo-name">
                          {a.name}
                          {a.active === false && <span className="pill et-anu ml-2">Baja</span>}
                        </div>
                        <div className={`saldo-big ${saldo > 0 ? "pos" : saldo < 0 ? "neg" : "neutral"}`}>{usd(a.saldo_total)}</div>
                      </div>
                      <div className="saldo-card-mid">
                        <div className="saldo-sub flex gap-2 items-center flex-wrap">
                          <TipoDot a={a} />
                          <DealsChip n={dealsPorAgente[a.id]?.length ?? 0} />
                          {a.supervisor && <span>Sup. {a.supervisor}</span>}
                        </div>
                        <div onClick={(e) => e.stopPropagation()}>
                          <ActionsMenu items={itemsAgente(a)} />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
              {agentesFiltrados.length === 0 && <div className="muted">Ningún agente coincide con estos filtros.</div>}
            </div>
              <div className="wm-pie">
                <div className="wm-tot">
                  <span>Saldo de los agentes filtrados <b className={saldoFiltrado >= 0 ? "in" : "out"}>{usd(saldoFiltrado)}</b></span>
                  <small>{agentesFiltrados.length} agente{agentesFiltrados.length === 1 ? "" : "s"}</small>
                </div>
              </div>
              <WmPaginacion p={pg} unidad="agentes" />
            </div>
          </div>

          {/* Deals del agente elegido: cajón lateral (hoja inferior en celular) que se abre ENCIMA de la
              lista -- antes era un panel fijo de 420 px al costado que ensanchaba la página más allá de
              la pantalla y en celular aplastaba la lista. */}
          {selected && (
            <>
              <div className="deals-veil" onClick={() => setSelected(null)} />
              <aside className="deals-drawer">
                <div className="deals-head">
                  <div>
                    <div className="deals-eyebrow">Deals de</div>
                    <div className="deals-name">{selected.name}</div>
                    <div className="saldo-sub mt-1">
                      <TipoDot a={selected} />
                      {selected.external_id ? ` · ID ${selected.external_id}` : ""}
                      {sasDe(selected).map((s) => <span key={s}> · <span className="sa-tag">{s}</span></span>)} · saldo{" "}
                      <b style={{ color: Number(selected.saldo_total) < 0 ? "var(--red)" : "var(--green)" }}>{usd(selected.saldo_total)}</b>
                    </div>
                  </div>
                  <button className="icon-btn" onClick={() => setSelected(null)} aria-label="Cerrar">✕</button>
                </div>

                {editandoDeal && (
                  <div className="mb-4">
                    <NuevoDeal
                      agentes={agentes}
                      clubes={clubes}
                      fixedAgentId={selected.id}
                      initial={editandoDeal === "new" ? undefined : editandoDeal}
                      onCreated={async () => { setEditandoDeal(null); await cargarDeals(selected.id); }}
                    />
                    <button className="btn secondary small mt-2" onClick={() => setEditandoDeal(null)}>Cancelar</button>
                  </div>
                )}

                {cargandoDeals && <div className="pt-empty mb-3">Cargando deals…</div>}
                {errorDeals && !cargandoDeals && (
                  <div className="error mb-3">
                    ⚠ {errorDeals} <button className="btn secondary small ml-2" onClick={() => cargarDeals(selected.id)}>Reintentar</button>
                  </div>
                )}
                {deals.length === 0 && !editandoDeal && !cargandoDeals && !errorDeals && (
                  <div className="pt-empty mb-3">Sin deal propio en ningún club: usa el default de cada club. Agregá uno con "+ Agregar deal".</div>
                )}
                {deals.map((d) => (
                  <div key={d.id} className="dealc">
                    <div className="t">
                      <span className="n">{d.club_name}</span>
                      <button className="btn secondary small" onClick={() => setEditandoDeal(d)}>Editar</button>
                    </div>
                    <div className="p">
                      <div>Rakeback<b>{pct(d.rakeback_pct)}</b></div>
                      <div>Rebate<b style={Number(d.rebate_pct) < 0 ? { color: "var(--red)" } : undefined}>{pct(d.rebate_pct)}</b></div>
                      <div>Sistema<b className="text-sm mt-1">{d.system === "PREPAGO" ? "Prepago" : "Win/Lose"}</b></div>
                    </div>
                    <DealSuperAgencia
                      deal={d}
                      general={selected.super_agencia ?? null}
                      superAgencias={superAgenciasCat}
                      onCambio={async () => { await cargarDeals(selected.id); refresh(); }}
                    />
                    {d.notes && <div className="muted mt-2 text-xs">{d.notes}</div>}
                  </div>
                ))}

                <div className="flex gap-2 m-0 mt-2 mb-1">
                  <button className="btn small flex-1" onClick={() => setEditandoDeal("new")}>+ Agregar deal</button>
                  {historialDeals === null ? (
                    <button className="btn secondary small flex-1" onClick={verHistorialDeals}>Ver historial completo</button>
                  ) : (
                    <button className="btn secondary small flex-1" onClick={() => setHistorialDeals(null)}>Ocultar historial</button>
                  )}
                </div>

                {historialDeals !== null && (
                  <div className="mt-4">
                    <h4 className="m-0 mb-2">Historial completo</h4>
                    {historialDeals.filter((d) => d.valid_to).length === 0 ? (
                      <div className="muted text-sm">Este agente no tiene deals cerrados anteriores -- el de arriba es el único que tuvo.</div>
                    ) : (
                      <div style={{ overflowX: "auto" }}>
                        <table>
                          <thead><tr><th>Club</th><th>Sistema</th><th>% RB</th><th>% Rebate</th><th>Vigente desde</th><th>Vigente hasta</th></tr></thead>
                          <tbody>
                            {historialDeals.map((d) => (
                              <tr key={d.id} style={d.valid_to ? { opacity: 0.6 } : undefined}>
                                <td>{d.club_name}</td>
                                <td className="muted text-xs">{d.system === "PREPAGO" ? "Prepago" : "Win/Lose"}</td>
                                <td>{pct(d.rakeback_pct)}</td>
                                <td>{pct(d.rebate_pct)}</td>
                                <td>{dateShort(d.valid_from)}</td>
                                <td>{d.valid_to ? dateShort(d.valid_to) : <span className="muted">Vigente</span>}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </aside>
            </>
          )}
        </>
      )}

      {bajaPara && (
        <DarDeBajaAgente
          agentId={bajaPara.id}
          name={bajaPara.name}
          onClose={() => setBajaPara(null)}
          onDone={() => {
            setBajaPara(null);
            refresh();
          }}
        />
      )}
      {historialAgent && (
        <Modal title={`Estado de cuenta — ${historialAgent.name}`} onClose={() => setHistorialAgent(null)} wide>
          <EstadoCuentaAgente agentId={historialAgent.id} />
        </Modal>
      )}

      {editando && (
        <Modal title={`Editar agente — ${editando.name}`} onClose={() => setEditando(null)}>
          <EditarAgente
            agente={editando}
            agentes={agentes}
            dealsDelAgente={dealsPorAgente[editando.id] ?? []}
            onSaved={() => {
              setEditando(null);
              refresh();
            }}
          />
        </Modal>
      )}

      {reglasAgent && (
        <Modal title={`Reglas especiales — ${reglasAgent.name}`} onClose={() => setReglasAgent(null)} wide>
          <ReglasAgente agentId={reglasAgent.id} clubes={clubes} />
        </Modal>
      )}

      {configurandoClub && (
        <Modal title={`Configurar club — ${configurandoClub.name}`} onClose={() => setConfigurandoClub(null)} wide>
          <ConfigurarClub
            club={configurandoClub}
            onSaved={() => {
              setConfigurandoClub(null);
              refresh();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

function EditarAgente({
  agente,
  agentes,
  dealsDelAgente,
  onSaved,
}: {
  agente: any;
  agentes: any[];
  // AGREGADO 05/10/2026 (pedido de Leo, item 5 del análisis de Administración): el "Sistema por
  // defecto" acá abajo es solo un dato de encabezado -- en TODOS los cálculos reales (cierres,
  // saldos, Resumen) siempre gana el sistema del deal vigente de cada club si existe (ver
  // resolverConfigVigente). O sea que si no coinciden no se rompe ni se calcula mal nada, pero
  // puede confundir ver acá "Win/Lose" en un agente que en la práctica se liquida como Prepago
  // en algún club. Es solo un aviso informativo, nunca bloquea guardar.
  dealsDelAgente: any[];
  onSaved: () => void;
}) {
  const [name, setName] = useState(agente.name);
  const [defaultSystem, setDefaultSystem] = useState<"PREPAGO" | "WIN_LOSE">(agente.default_system);
  const [supervisor, setSupervisor] = useState(agente.supervisor ?? "");
  const [accountType, setAccountType] = useState<AccountType>((agente.account_type as AccountType) ?? agente.default_system);
  const [personKey, setPersonKey] = useState(agente.person_key ?? "");
  const [externalId, setExternalId] = useState(agente.external_id ?? "");
  const [usaCuentaConsolidada, setUsaCuentaConsolidada] = useState<boolean>(!!agente.usa_cuenta_consolidada);
  const [modeloCuenta, setModeloCuenta] = useState<"PREPAGO" | "WIN_LOSE">((agente.modelo_cuenta as any) ?? agente.default_system);
  const [exigirAgenteEnMovimientos, setExigirAgenteEnMovimientos] = useState<boolean>(agente.exigir_agente_en_movimientos !== false);
  const [consolidarCierres, setConsolidarCierres] = useState<boolean>(agente.consolidar_cierres !== false);
  const [soloReferencia, setSoloReferencia] = useState<boolean>(!!agente.solo_referencia);
  const [superAgenciaId, setSuperAgenciaId] = useState<string>(agente.super_agencia_id ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  // Deals vigentes cuyo sistema NO coincide con el "Sistema por defecto" elegido acá -- se
  // recalcula en cada cambio de defaultSystem, así el aviso desaparece solo si el admin lo
  // corrige para que coincida. Puramente informativo (ver comentario del prop arriba).
  const dealsConOtroSistema = dealsDelAgente.filter((d) => d.system !== defaultSystem);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!name.trim()) return setMsg({ ok: false, text: "El nombre es obligatorio." });
    setLoading(true);
    try {
      await api.editarAgente(agente.id, {
        name: name.trim(),
        defaultSystem,
        supervisor: supervisor.trim() || null,
        accountType,
        personKey: personKey.trim() || null,
        externalId: externalId.trim() || null,
        usaCuentaConsolidada,
        modeloCuenta: usaCuentaConsolidada ? modeloCuenta : null,
        exigirAgenteEnMovimientos,
        consolidarCierres,
        soloReferencia,
        superAgenciaId: superAgenciaId || null,
      });
      onSaved();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo guardar el agente." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="muted mb-4">
        Corrige los datos del agente. No borra ni recalcula nada del historial — para cambiar % de rakeback/rebate usá "Asignar % a agente".
      </div>
      <div className="form-grid">
        <div className="field">
          <label>Nombre</label>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label>Sistema por defecto</label>
          <select value={defaultSystem} onChange={(e) => setDefaultSystem(e.target.value as any)}>
            <option value="WIN_LOSE">Win/Lose</option>
            <option value="PREPAGO">Prepago</option>
          </select>
          {dealsConOtroSistema.length > 0 && (
            <div className="muted text-xs mt-1" style={{ color: "#b26a00" }}>
              ⚠ No coincide con el deal vigente en {dealsConOtroSistema.map((d) => `${d.club_name} (${d.system === "PREPAGO" ? "Prepago" : "Win/Lose"})`).join(", ")}.
              Es solo un dato de referencia -- los cierres y saldos de ese club siguen usando el sistema del deal, no este campo.
            </div>
          )}
        </div>
        <div className="field">
          <label>Tipo de cuenta</label>
          <select value={accountType} onChange={(e) => setAccountType(e.target.value as AccountType)}>
            {ACCOUNT_TYPES.map((t) => <option key={t} value={t}>{ACCOUNT_TYPE_LABELS[t]}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Supervisor (opcional)</label>
          <select value={supervisor} onChange={(e) => setSupervisor(e.target.value)}>
            <option value="">— Ninguno —</option>
            {agentes
              .filter((a) => a.id !== agente.id)
              .map((a) => (
                <option key={a.id} value={a.name}>
                  {a.name}{a.usa_cuenta_consolidada ? " (cuenta consolidada)" : ""}
                </option>
              ))}
          </select>
        </div>
        <div className="field">
          <label>Super agencia general (opcional)</label>
          <SelectorSuperAgencia value={superAgenciaId} onChange={setSuperAgenciaId} />
          <div className="muted text-xs mt-1">Vale para todos sus clubes. Si en un club juega para otra super agencia, cambiala en ese deal (Deals del agente).</div>
        </div>
        <div className="field">
          <label>ID en la plataforma (opcional)</label>
          <input
            value={externalId}
            onChange={(e) => setExternalId(e.target.value)}
            placeholder="Ej: 91 (Agent ID del reporte)"
          />
          <div className="muted text-xs mt-1">
            El "Agent ID" que trae el archivo de la plataforma (Suprema, Tiny, etc.). Si se
            carga acá, la importación reconoce a este agente por ese ID aunque el nombre del
            archivo venga distinto, con typos o espacios de más — evita que se le asigne el %
            equivocado (default) o que se cree un agente duplicado por error. Si se deja vacío,
            se completa solo la primera vez que el nombre matchee bien.
          </div>
        </div>
        <div className="field">
          <label>Cuenta de socio (opcional)</label>
          <input
            value={personKey}
            onChange={(e) => setPersonKey(e.target.value)}
            placeholder="Ej: Juan"
          />
          <div className="muted text-xs mt-1">
            Solo para identidades de un socio (ej. Juan y sus 4 mesas de club). Si se completa,
            los cierres de este agente dejan de tocarle balance propio y se rutean enteros a esa
            cuenta en "Cuentas de socios" (tiene que existir con ese mismo nombre).
          </div>
        </div>
      </div>

      <div className="muted mt-5 mb-2 fw-semibold">
        Solo referencia
      </div>
      <div className="field">
        <label>
          <input className="mr-2" type="checkbox" checked={soloReferencia} onChange={(e) => setSoloReferencia(e.target.checked)} />
          Solo referencia (no suma ni resta saldo)
        </label>
        <div className="muted text-xs mt-1">
          Para agentes que se usan solo como referencia (por ejemplo, el sistema de referidos de TeamBack Afiliados). El cierre semanal se carga igual
          (queda la fila de la semana), pero con todos los importes en cero: no suma ni resta a ninguna ganancia, rake, saldo ni cuenta, y no genera pendiente.
          Los valores del reporte quedan anotados en la observación del cierre. No aparece para activarle una cuenta en Agentes.
        </div>
      </div>

      <div className="muted mt-5 mb-2 fw-semibold">
        Cuenta consolidada (supervisor)
      </div>
      <div className="form-grid">
        <div className="field">
          <label>
            <input className="mr-2"
              type="checkbox"
              checked={usaCuentaConsolidada}
              onChange={(e) => setUsaCuentaConsolidada(e.target.checked)}
             
            />
            Usa cuenta consolidada
          </label>
          <div className="muted text-xs mt-1">
            Si se activa, este agente pasa a ser un supervisor con cuenta única: todos los
            agentes que tengan "Supervisor" = este nombre dejan de acumular saldo/cierre
            propio, y todo se aplica una sola vez acá.
          </div>
        </div>
        {usaCuentaConsolidada && (
          <>
            <div className="field">
              <label>Modelo de la cuenta</label>
              <select value={modeloCuenta} onChange={(e) => setModeloCuenta(e.target.value as any)}>
                <option value="PREPAGO">Prepago</option>
                <option value="WIN_LOSE">Win/Lose</option>
              </select>
            </div>
            <div className="field">
              <label>
                <input className="mr-2"
                  type="checkbox"
                  checked={exigirAgenteEnMovimientos}
                  onChange={(e) => setExigirAgenteEnMovimientos(e.target.checked)}
                 
                />
                Exigir agente en Cargas/Descargas
              </label>
              <div className="muted text-xs mt-1">
                Si está prendido, al cargar una carga/descarga manual sobre esta cuenta hay que
                elegir cuál de sus agentes la originó (queda solo como dato informativo, nunca
                genera saldo propio para ese agente). Si está apagado, ese campo es opcional.
              </div>
            </div>
            <div className="field">
              <label>
                <input className="mr-2"
                  type="checkbox"
                  checked={consolidarCierres}
                  onChange={(e) => setConsolidarCierres(e.target.checked)}
                 
                />
                Consolidar cierres semanales
              </label>
              <div className="muted text-xs mt-1">
                Si está prendido, el cierre semanal de cada agente a cargo se suma automático al
                cierre único de esta cuenta. Si está apagado, por ahora esta cuenta solo recibe
                movimientos manuales (cargas/descargas), sin consolidar cierres todavía.
              </div>
            </div>
          </>
        )}
      </div>

      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button className="btn" disabled={loading}>{loading ? "Guardando..." : "Guardar cambios"}</button>
    </form>
  );
}

function NuevoAgente({ onCreated, agentes }: { onCreated: () => void; agentes: any[] }) {
  const [name, setName] = useState("");
  const [defaultSystem, setDefaultSystem] = useState<"PREPAGO" | "WIN_LOSE">("WIN_LOSE");
  const [supervisor, setSupervisor] = useState("");
  const [accountType, setAccountType] = useState<AccountType | "">("");
  const [superAgenciaId, setSuperAgenciaId] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!name.trim()) return setMsg({ ok: false, text: "El nombre es obligatorio." });
    setLoading(true);
    try {
      await api.crearAgente({
        name: name.trim(),
        defaultSystem,
        supervisor: supervisor.trim() || undefined,
        accountType: accountType || undefined,
        superAgenciaId: superAgenciaId || undefined,
      });
      setMsg({ ok: true, text: `Agente "${name}" creado.` });
      setName("");
      setSupervisor("");
      setAccountType("");
      setSuperAgenciaId("");
      onCreated();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo crear el agente." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="panel">
      <h3>Nuevo agente</h3>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <div className="field">
            <label>Nombre</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: nuevo_agente" />
          </div>
          <div className="field">
            <label>Sistema por defecto</label>
            <select value={defaultSystem} onChange={(e) => setDefaultSystem(e.target.value as any)}>
              <option value="WIN_LOSE">Win/Lose</option>
              <option value="PREPAGO">Prepago</option>
            </select>
          </div>
          <div className="field">
            <label>Tipo de cuenta (opcional)</label>
            <select value={accountType} onChange={(e) => setAccountType(e.target.value as AccountType | "")}>
              <option value="">Igual al sistema ({defaultSystem === "PREPAGO" ? "Prepago" : "Win/Lose"})</option>
              {ACCOUNT_TYPES.map((t) => <option key={t} value={t}>{ACCOUNT_TYPE_LABELS[t]}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Supervisor (opcional)</label>
            <select value={supervisor} onChange={(e) => setSupervisor(e.target.value)}>
              <option value="">— Ninguno —</option>
              {agentes.map((a) => (
                <option key={a.id} value={a.name}>
                  {a.name}{a.usa_cuenta_consolidada ? " (cuenta consolidada)" : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Super agencia (opcional)</label>
            <SelectorSuperAgencia value={superAgenciaId} onChange={setSuperAgenciaId} />
          </div>
        </div>
        {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
        <button className="btn" disabled={loading}>{loading ? "Creando..." : "Crear agente"}</button>
      </form>
    </div>
  );
}

function NuevoClub({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState<"USD" | "USDT" | "FICHAS">("USD");
  const [currentRate, setCurrentRate] = useState("1");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!name.trim()) return setMsg({ ok: false, text: "El nombre es obligatorio." });
    setLoading(true);
    try {
      await api.crearClub({ name: name.trim(), unit, currentRate: Number(currentRate) || 1 });
      setMsg({ ok: true, text: `Club "${name}" creado.` });
      setName("");
      onCreated();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo crear el club." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="panel">
      <h3>Nuevo club</h3>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          <div className="field">
            <label>Nombre</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: Fénix GG" />
          </div>
          <div className="field">
            <label>Unidad</label>
            <select value={unit} onChange={(e) => setUnit(e.target.value as any)}>
              <option value="USD">USD</option>
              <option value="USDT">USDT</option>
              <option value="FICHAS">Fichas</option>
            </select>
          </div>
          {unit === "FICHAS" && (
            <div className="field">
              <label>Tasa fichas → USD</label>
              <input value={currentRate} onChange={(e) => setCurrentRate(e.target.value)} type="number" step="0.01" />
            </div>
          )}
        </div>
        {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
        <button className="btn" disabled={loading}>{loading ? "Creando..." : "Crear club"}</button>
      </form>
    </div>
  );
}

const RULE_LABELS: Record<string, string> = {
  MANZUR_75_RAKE: "75% del rake total (ignora el rakeback genérico)",
};

function ReglasAgente({ agentId, clubes }: { agentId: string; clubes: any[] }) {
  const { confirmDialog, alertDialog } = useConfirmDialog();
  const [reglas, setReglas] = useState<any[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [terminando, setTerminando] = useState<string | null>(null);

  function refresh() {
    api.agentRules(agentId).then(setReglas);
  }

  useEffect(() => {
    refresh();
  }, [agentId]);

  async function terminar(regla: any) {
    if (!(await confirmDialog(`¿Terminar la regla "${RULE_LABELS[regla.rule_key] ?? regla.rule_key}"? El agente vuelve a la fórmula genérica desde ahora (no borra el historial).`))) return;
    setTerminando(regla.id);
    try {
      await api.terminarRegla(regla.id);
      refresh();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo terminar la regla.");
    } finally {
      setTerminando(null);
    }
  }

  return (
    <div>
      <div className="muted mb-4">
        Reglas especiales versionadas: reemplazan la fórmula genérica de cierre para este agente (en un club específico, o global). Nunca
        se hardcodea en el código — esto es exactamente lo que hace que el cierre de Manzur (75% del rake) se aplique solo, sin que nadie
        tenga que calcularlo a mano.
      </div>
      <div className="topbar mb-3">
        <h4 className="m-0">Historial de reglas</h4>
        <button className="btn secondary small" onClick={() => setShowForm((v) => !v)}>{showForm ? "Cerrar" : "+ Nueva regla"}</button>
      </div>

      {showForm && <NuevaRegla agentId={agentId} clubes={clubes} onCreated={() => { setShowForm(false); refresh(); }} />}

      {reglas.length === 0 ? (
        <div className="muted">Este agente no tiene reglas especiales — se liquida siempre con la fórmula genérica.</div>
      ) : (
        <table>
          <thead><tr><th>Regla</th><th>Alcance</th><th>Vigencia</th><th>Descripción</th><th></th></tr></thead>
          <tbody>
            {reglas.map((r) => {
              const vigente = !r.valid_to;
              return (
                <tr key={r.id} style={vigente ? undefined : { opacity: 0.55 }}>
                  <td>{RULE_LABELS[r.rule_key] ?? r.rule_key}</td>
                  <td>{r.club_name ?? "Global (todos los clubes)"}</td>
                  <td className="muted text-sm">
                    {new Date(r.valid_from).toLocaleDateString("es-AR")} — {vigente ? <strong>vigente</strong> : new Date(r.valid_to).toLocaleDateString("es-AR")}
                  </td>
                  <td className="muted text-sm">{r.description}</td>
                  <td>
                    {vigente && (
                      <button className="btn secondary small" disabled={terminando === r.id} onClick={() => terminar(r)}>
                        {terminando === r.id ? "..." : "Terminar"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function NuevaRegla({ agentId, clubes, onCreated }: { agentId: string; clubes: any[]; onCreated: () => void }) {
  const [ruleKey, setRuleKey] = useState<"MANZUR_75_RAKE">("MANZUR_75_RAKE");
  const [clubId, setClubId] = useState("");
  const [pctRake, setPctRake] = useState("75");
  const [description, setDescription] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!description.trim()) return setMsg({ ok: false, text: "Contá brevemente por qué existe esta regla (para el historial)." });
    setLoading(true);
    try {
      await api.crearRegla(agentId, {
        ruleKey,
        params: { pctRake: (Number(pctRake) || 0) / 100 },
        description: description.trim(),
        clubId: clubId || null,
      });
      onCreated();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo guardar la regla." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="panel mb-4">
      <div className="form-grid">
        <div className="field">
          <label>Regla</label>
          <select value={ruleKey} onChange={(e) => setRuleKey(e.target.value as any)}>
            <option value="MANZUR_75_RAKE">{RULE_LABELS.MANZUR_75_RAKE}</option>
          </select>
        </div>
        <div className="field">
          <label>Club (opcional)</label>
          <select value={clubId} onChange={(e) => setClubId(e.target.value)}>
            <option value="">Global (todos los clubes)</option>
            {clubes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>% del rake</label>
          <input value={pctRake} onChange={(e) => setPctRake(e.target.value)} type="number" step="0.01" />
        </div>
      </div>
      <div className="field">
        <label>Descripción (por qué existe esta regla)</label>
        <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ej: acuerdo especial con el agente en Fénix GG" />
      </div>
      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button className="btn" disabled={loading}>{loading ? "Guardando..." : "Activar regla"}</button>
    </form>
  );
}

// Vista global de reglas especiales: todos los agentes juntos, sin tener que entrar uno por uno
// a buscar cuáles tienen algo activo. Misma lógica que ReglasAgente/NuevaRegla (versionado,
// nunca se edita en el lugar), solo que acá el agente también se elige en el formulario.
function ReglasGlobal({ agentes, clubes }: { agentes: any[]; clubes: any[] }) {
  const { confirmDialog, alertDialog } = useConfirmDialog();
  const [reglas, setReglas] = useState<any[]>([]);
  const [cargando, setCargando] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [terminando, setTerminando] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"todas" | "vigentes">("vigentes");

  function refresh() {
    setCargando(true);
    api.todasLasReglas().then(setReglas).finally(() => setCargando(false));
  }

  useEffect(() => {
    refresh();
  }, []);

  async function terminar(regla: any) {
    if (!(await confirmDialog(`¿Terminar la regla "${RULE_LABELS[regla.rule_key] ?? regla.rule_key}" de ${regla.agent_name}? Vuelve a la fórmula genérica desde ahora (no borra el historial).`))) return;
    setTerminando(regla.id);
    try {
      await api.terminarRegla(regla.id);
      refresh();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo terminar la regla.");
    } finally {
      setTerminando(null);
    }
  }

  const visibles = filtro === "vigentes" ? reglas.filter((r) => !r.valid_to) : reglas;

  return (
    <div>
      <div className="muted mb-4">
        Todas las reglas especiales de todos los agentes en un solo lugar — versionadas igual que desde "Reglas
        especiales" en cada agente (nunca se edita en el lugar: terminar una regla la cierra y una nueva queda vigente
        desde ese momento, sin perder el historial para recalcular cierres viejos).
      </div>
      <div className="topbar mb-3">
        <div className="flex gap-2">
          <button className={filtro === "vigentes" ? "btn small" : "btn secondary small"} onClick={() => setFiltro("vigentes")}>Vigentes</button>
          <button className={filtro === "todas" ? "btn small" : "btn secondary small"} onClick={() => setFiltro("todas")}>Todas (con historial)</button>
        </div>
        <button className="btn secondary small" onClick={() => setShowForm((v) => !v)}>{showForm ? "Cerrar" : "+ Nueva regla"}</button>
      </div>

      {showForm && <NuevaReglaGlobal agentes={agentes} clubes={clubes} onCreated={() => { setShowForm(false); refresh(); }} />}

      {cargando ? (
        <Loading />
      ) : visibles.length === 0 ? (
        <div className="muted">{filtro === "vigentes" ? "Ningún agente tiene una regla especial vigente." : "No hay reglas cargadas todavía."}</div>
      ) : (
        <table>
          <thead><tr><th>Agente</th><th>Regla</th><th>Alcance</th><th>Vigencia</th><th>Descripción</th><th></th></tr></thead>
          <tbody>
            {visibles.map((r) => {
              const vigente = !r.valid_to;
              return (
                <tr key={r.id} style={vigente ? undefined : { opacity: 0.55 }}>
                  <td>{r.agent_name}</td>
                  <td>{RULE_LABELS[r.rule_key] ?? r.rule_key}</td>
                  <td>{r.club_name ?? "Global (todos los clubes)"}</td>
                  <td className="muted text-sm">
                    {new Date(r.valid_from).toLocaleDateString("es-AR")} — {vigente ? <strong>vigente</strong> : new Date(r.valid_to).toLocaleDateString("es-AR")}
                  </td>
                  <td className="muted text-sm">{r.description}</td>
                  <td>
                    {vigente && (
                      <button className="btn secondary small" disabled={terminando === r.id} onClick={() => terminar(r)}>
                        {terminando === r.id ? "..." : "Terminar"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function NuevaReglaGlobal({ agentes, clubes, onCreated }: { agentes: any[]; clubes: any[]; onCreated: () => void }) {
  const [agentId, setAgentId] = useState("");
  const [ruleKey, setRuleKey] = useState<"MANZUR_75_RAKE">("MANZUR_75_RAKE");
  const [clubId, setClubId] = useState("");
  const [pctRake, setPctRake] = useState("75");
  const [description, setDescription] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!agentId) return setMsg({ ok: false, text: "Elegí a qué agente corresponde esta regla." });
    if (!description.trim()) return setMsg({ ok: false, text: "Contá brevemente por qué existe esta regla (para el historial)." });
    setLoading(true);
    try {
      await api.crearRegla(agentId, {
        ruleKey,
        params: { pctRake: (Number(pctRake) || 0) / 100 },
        description: description.trim(),
        clubId: clubId || null,
      });
      onCreated();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo guardar la regla." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="panel mb-4">
      <div className="form-grid">
        <div className="field">
          <label>Agente</label>
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">Elegir agente...</option>
            {agentes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Regla</label>
          <select value={ruleKey} onChange={(e) => setRuleKey(e.target.value as any)}>
            <option value="MANZUR_75_RAKE">{RULE_LABELS.MANZUR_75_RAKE}</option>
          </select>
        </div>
        <div className="field">
          <label>Club (opcional)</label>
          <select value={clubId} onChange={(e) => setClubId(e.target.value)}>
            <option value="">Global (todos los clubes)</option>
            {clubes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>% del rake</label>
          <input value={pctRake} onChange={(e) => setPctRake(e.target.value)} type="number" step="0.01" />
        </div>
      </div>
      <div className="field">
        <label>Descripción (por qué existe esta regla)</label>
        <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ej: acuerdo especial con el agente en Fénix GG" />
      </div>
      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button className="btn" disabled={loading}>{loading ? "Guardando..." : "Activar regla"}</button>
    </form>
  );
}

// Árbol Club -> Agentes -> Jugadores. El agente es editable acá — mismo upsertDeal de siempre
// (versiona, nunca pisa en el lugar). Los jugadores, además de poder borrarse, pueden tener un
// "subagente" propio (23/09/2026): un % de rakeback distinto al del agente, agrupado por nombre
// (ver schema.sql players.subagente_name/subagente_rakeback_pct) — se usa en el "Resumen por
// agente" para liquidar ese jugador aparte. Se piden on-demand al expandir cada agente, para no
// traer de una una lista gigante que capaz nadie abre.
// Mismas claves/labels que la pestaña de plataforma del importador (Cierres.tsx) — un club
// puede aparecer bajo más de una si ya se importó desde más de una plataforma.
const PLATFORM_LABELS: Record<string, string> = { SUPREMA: "SupremaPoker", GG: "GG Poker", XPOKER: "X-Poker" };
const PLATFORM_ORDER = ["SUPREMA", "GG", "XPOKER"];

function ArbolClubes({ agentes, clubes }: { agentes: any[]; clubes: any[] }) {
  const { confirmDialog, alertDialog } = useConfirmDialog();
  const [arbol, setArbol] = useState<any[]>([]);
  const [cargando, setCargando] = useState(true);
  const [clubesAbiertos, setClubesAbiertos] = useState<Record<string, boolean>>({});
  const [agentesAbiertos, setAgentesAbiertos] = useState<Record<string, boolean>>({}); // `${clubId}|${agentId}`
  const [jugadoresPorAgente, setJugadoresPorAgente] = useState<Record<string, any[]>>({});
  const [cargandoJugadores, setCargandoJugadores] = useState<string | null>(null);
  const [editando, setEditando] = useState<{ clubId: string; agentId: string; agentName: string } | null>(null);
  const [eliminandoJugador, setEliminandoJugador] = useState<string | null>(null);
  // Edición de subagente (23/09/2026): % de rakeback propio de un jugador puntual, distinto al
  // de su agente — ver schema.sql (players.subagente_name/subagente_rakeback_pct).
  const [editandoSubagente, setEditandoSubagente] = useState<string | null>(null); // playerId
  const [subagenteNombre, setSubagenteNombre] = useState("");
  const [subagentePct, setSubagentePct] = useState("");
  const [guardandoSubagente, setGuardandoSubagente] = useState(false);
  const [errorSubagente, setErrorSubagente] = useState("");
  const [cambiandoPlataforma, setCambiandoPlataforma] = useState<string | null>(null);
  const [moviendoAgente, setMoviendoAgente] = useState<string | null>(null);

  function refresh() {
    setCargando(true);
    api.arbolClubes().then(setArbol).finally(() => setCargando(false));
  }

  useEffect(() => {
    refresh();
  }, []);

  async function toggleAgente(clubId: string, agentId: string) {
    const clave = `${clubId}|${agentId}`;
    setAgentesAbiertos((s) => ({ ...s, [clave]: !s[clave] }));
    if (!jugadoresPorAgente[clave] && !agentesAbiertos[clave]) {
      setCargandoJugadores(clave);
      try {
        const jugadores = await api.jugadoresDeAgenteEnClub(clubId, agentId);
        setJugadoresPorAgente((s) => ({ ...s, [clave]: jugadores }));
      } finally {
        setCargandoJugadores(null);
      }
    }
  }

  function abrirEdicionSubagente(j: any) {
    setEditandoSubagente(j.id);
    setSubagenteNombre(j.subagente_name ?? "");
    setSubagentePct(j.subagente_rakeback_pct != null ? String(Number(j.subagente_rakeback_pct) * 100) : "");
    setErrorSubagente("");
  }

  async function guardarSubagente(clave: string, playerId: string) {
    const nombre = subagenteNombre.trim();
    const pctNum = subagentePct.trim() ? Number(subagentePct) / 100 : null;
    if (nombre && (pctNum === null || !(pctNum >= 0 && pctNum <= 1))) {
      setErrorSubagente("El % de rakeback propio es obligatorio (0 a 100) si se pone un nombre de subagente.");
      return;
    }
    setGuardandoSubagente(true);
    setErrorSubagente("");
    try {
      const r = await api.setSubagenteJugador(playerId, nombre || null, pctNum);
      setJugadoresPorAgente((s) => ({
        ...s,
        [clave]: (s[clave] ?? []).map((j: any) => (j.id === playerId ? { ...j, subagente_name: r.subagente_name, subagente_rakeback_pct: r.subagente_rakeback_pct } : j)),
      }));
      setEditandoSubagente(null);
    } catch (err: any) {
      setErrorSubagente(err.message || "No se pudo guardar.");
    } finally {
      setGuardandoSubagente(false);
    }
  }

  async function eliminarJugador(clave: string, playerId: string, nombre: string) {
    if (!(await confirmDialog(`¿Eliminar a "${nombre}" de este club? No borra ningún cierre ni movimiento, solo la ficha del jugador — se puede recargar a mano después.`))) return;
    setEliminandoJugador(playerId);
    try {
      await api.eliminarJugador(playerId);
      setJugadoresPorAgente((s) => ({ ...s, [clave]: (s[clave] ?? []).filter((j: any) => j.id !== playerId) }));
      refresh(); // recalcula el conteo de jugadores del agente (y puede desaparecer si quedó en 0)
    } finally {
      setEliminandoJugador(null);
    }
  }

  async function moverAgente(clubId: string, agentId: string, agentName: string, toClubId: string) {
    if (!toClubId) return;
    const clubDestino = clubes.find((c) => c.id === toClubId)?.name ?? toClubId;
    if (!(await confirmDialog(`¿Mover TODOS los jugadores de "${agentName}" a "${clubDestino}"? No toca ningún cierre ni movimiento de plata, solo el club del jugador en el catálogo.`))) return;
    setMoviendoAgente(`${clubId}|${agentId}`);
    try {
      const r = await api.moverAgenteDeClub(clubId, agentId, toClubId);
      if (r.saltados > 0) {
        await alertDialog(`Se movieron ${r.movidos} de ${r.total} jugadores. ${r.saltados} se saltearon porque ya existía un jugador con ese mismo ID en "${clubDestino}" — revisalos a mano.`);
      }
      refresh();
    } finally {
      setMoviendoAgente(null);
    }
  }

  async function cambiarPlataforma(clubId: string, platform: string) {
    setCambiandoPlataforma(clubId);
    try {
      await api.configurarClub(clubId, { importPlatform: platform || null });
      refresh();
    } finally {
      setCambiandoPlataforma(null);
    }
  }

  const editandoAgente = editando ? agentes.find((a) => a.id === editando.agentId) : null;
  const editandoClub = editando ? clubes.find((c) => c.id === editando.clubId) : null;
  const dealActualParaEditar =
    editando && editandoClub
      ? (() => {
          const nodo = arbol.find((c) => c.clubId === editando.clubId)?.agentes.find((a: any) => a.agentId === editando.agentId);
          return nodo ? { club_id: editando.clubId, system: nodo.system, rakeback_pct: nodo.rakebackPct, rebate_pct: nodo.rebatePct } : undefined;
        })()
      : undefined;

  // Primero por plataforma (un mismo club real puede tener actividad en más de una a la vez,
  // ej. TeamBack en Suprema y en GG), y adentro de cada una, por club como ya se venía haciendo.
  const grupos = [...PLATFORM_ORDER.map((key) => ({ key, label: PLATFORM_LABELS[key], clubes: arbol.filter((c) => c.platform === key) })),
    { key: "SIN_PLATAFORMA", label: "Sin plataforma asignada", clubes: arbol.filter((c) => !c.platform || !PLATFORM_ORDER.includes(c.platform)) },
  ].filter((g) => g.clubes.length > 0);

  return (
    <div>
      <div className="muted mb-4">
        Primero por plataforma (Suprema / GG Poker / X-Poker) y adentro los clubes activos con los agentes que ya tienen
        jugadores cargados ahí (por import o carga manual) y su % vigente. El % es editable por acá mismo — versiona el
        deal anterior, igual que en "Ver deals". Cada jugador puede tener además su propio "subagente" (% de rakeback
        propio, para liquidarlo aparte) — "Sin plataforma asignada" son clubes que todavía no se cargaron desde ningún importador.
      </div>

      {editando && editandoAgente && (
        <div className="mb-4">
          <NuevoDeal
            agentes={agentes}
            clubes={clubes}
            fixedAgentId={editando.agentId}
            initial={dealActualParaEditar}
            onCreated={() => { setEditando(null); refresh(); }}
          />
          <button className="btn secondary small mt-2" onClick={() => setEditando(null)}>Cancelar</button>
        </div>
      )}

      {cargando ? (
        <Loading />
      ) : (
        grupos.map((grupo) => (
          <div className="mb-6" key={grupo.key}>
            <h3 className="mb-2">{grupo.label}</h3>
            {grupo.clubes.map((club) => {
          const abierto = !!clubesAbiertos[club.clubId];
          return (
            <div key={club.clubId} className="panel mb-3">
              <div className="flex justify-between items-center cursor-pointer"
               
                onClick={() => setClubesAbiertos((s) => ({ ...s, [club.clubId]: !s[club.clubId] }))}
              >
                <h4 className="m-0">{abierto ? "▾" : "▸"} {club.clubName}</h4>
                <div className="flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                  <span className="muted text-sm">{club.agentes.length} agente(s)</span>
                  <select className="text-xs"
                    value={club.platform ?? ""}
                    disabled={cambiandoPlataforma === club.clubId}
                    title="Mover este club a otra plataforma (o sacarlo de todas)"
                    onChange={(e) => cambiarPlataforma(club.clubId, e.target.value)}
                   
                  >
                    <option value="">Sin plataforma</option>
                    {PLATFORM_ORDER.map((key) => (
                      <option key={key} value={key}>{PLATFORM_LABELS[key]}</option>
                    ))}
                  </select>
                </div>
              </div>

              {abierto && (
                club.agentes.length === 0 ? (
                  <div className="muted mt-3">Todavía no tiene ningún agente con jugadores cargados.</div>
                ) : (
                  <table className="mt-3">
                    <thead><tr><th></th><th>Agente</th><th>Jugadores</th><th>% Rakeback</th><th>% Rebate</th><th>Config</th><th></th><th></th></tr></thead>
                    <tbody>
                      {club.agentes.map((ag: any) => {
                        const clave = `${club.clubId}|${ag.agentId}`;
                        const agAbierto = !!agentesAbiertos[clave];
                        return (
                          <Fragment key={clave}>
                            <tr>
                              <td className="cursor-pointer" onClick={() => toggleAgente(club.clubId, ag.agentId)}>{agAbierto ? "▾" : "▸"}</td>
                              <td>{ag.agentName}</td>
                              <td>{ag.jugadores}</td>
                              <td>{pct(ag.rakebackPct)}</td>
                              <td>{pct(ag.rebatePct)}</td>
                              <td className="muted text-xs">{ag.configSource === "deal" ? "propio" : "default club"}</td>
                              <td>
                                <button className="btn secondary small" onClick={() => setEditando({ clubId: club.clubId, agentId: ag.agentId, agentName: ag.agentName })}>
                                  Editar %
                                </button>
                              </td>
                              <td>
                                <select className="text-xs"
                                  value=""
                                  disabled={moviendoAgente === clave}
                                  title="Mover TODOS los jugadores de este agente a otro club"
                                  onChange={(e) => moverAgente(club.clubId, ag.agentId, ag.agentName, e.target.value)}
                                 
                                >
                                  <option value="">{moviendoAgente === clave ? "Moviendo..." : "Mover a..."}</option>
                                  {clubes.filter((c) => c.id !== club.clubId).map((c) => (
                                    <option key={c.id} value={c.id}>{c.name}</option>
                                  ))}
                                </select>
                              </td>
                            </tr>
                            {agAbierto && (
                              <tr>
                                <td></td>
                                <td colSpan={7}>
                                  {cargandoJugadores === clave ? (
                                    <span className="muted">Cargando jugadores...</span>
                                  ) : (
                                    <div className="flex flex-col gap-2">
                                      {(jugadoresPorAgente[clave] ?? []).map((j: any) => (
                                        <div className="flex items-center gap-2 flex-wrap" key={j.id}>
                                          <span className="muted text-sm">{j.display_name ?? j.external_id}</span>
                                          {editandoSubagente === j.id ? (
                                            <>
                                              <input className="text-xs"
                                                value={subagenteNombre}
                                                onChange={(e) => setSubagenteNombre(e.target.value)}
                                                placeholder="Sin subagente"
                                                style={{ width: 120 }}
                                              />
                                              <input className="text-xs"
                                                value={subagentePct}
                                                onChange={(e) => setSubagentePct(e.target.value)}
                                                placeholder="% RB propio"
                                                type="number"
                                                step="0.01"
                                                style={{ width: 90 }}
                                              />
                                              <button className="btn small" disabled={guardandoSubagente} onClick={() => guardarSubagente(clave, j.id)}>
                                                {guardandoSubagente ? "..." : "Guardar"}
                                              </button>
                                              <button className="btn secondary small" onClick={() => setEditandoSubagente(null)}>Cancelar</button>
                                            </>
                                          ) : (
                                            <>
                                              {j.subagente_name ? (
                                                <span className="badge text-2xs">
                                                  Subagente "{j.subagente_name}" · {pct(Number(j.subagente_rakeback_pct))}
                                                </span>
                                              ) : j.subagente_rakeback_pct != null ? (
                                                <span className="badge text-2xs">
                                                  % propio: {pct(Number(j.subagente_rakeback_pct))}
                                                </span>
                                              ) : (
                                                <span className="muted text-2xs">Sin subagente</span>
                                              )}
                                              <button className="btn secondary small text-2xs" onClick={() => abrirEdicionSubagente(j)}>
                                                Editar subagente
                                              </button>
                                            </>
                                          )}
                                          <button
                                            className="btn secondary small py-0 px-2 text-2xs"
                                           
                                            disabled={eliminandoJugador === j.id}
                                            title="Eliminar este jugador de este club (para recargarlo a mano en el club correcto)"
                                            onClick={() => eliminarJugador(clave, j.id, j.display_name ?? j.external_id)}
                                          >
                                            {eliminandoJugador === j.id ? "..." : "✕"}
                                          </button>
                                        </div>
                                      ))}
                                      {editandoSubagente && errorSubagente && <div className="error text-xs">{errorSubagente}</div>}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                )
              )}
            </div>
          );
            })}
          </div>
        ))
      )}
    </div>
  );
}

// Fila de agente (o supervisor) expandible: al abrirla trae TODOS sus jugadores, en cualquier
// club, on-demand (mismo patrón lazy que ArbolClubes, para no traer un roster gigante de una si
// nadie lo abre).
// Exportado: se reusa desde Usuarios y permisos (panel de Supervisor) — la vieja pestaña
// "Supervisores" de acá se sacó, quedó todo unificado en Usuarios (16/09/2026).
export function FilaAgenteConJugadores({ agente, extraCols }: { agente: any; extraCols: ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  const [jugadores, setJugadores] = useState<any[] | null>(null);
  const [cargando, setCargando] = useState(false);

  async function toggle() {
    setAbierto((v) => !v);
    if (jugadores === null && !abierto) {
      setCargando(true);
      try {
        setJugadores(await api.jugadoresDeAgente(agente.id));
      } finally {
        setCargando(false);
      }
    }
  }

  return (
    <>
      <tr>
        <td>
          <button className="btn secondary small mr-2" onClick={toggle}>
            {abierto ? "▾" : "▸"}
          </button>
          {agente.name}
        </td>
        {extraCols}
      </tr>
      {abierto && (
        <tr>
          <td className="pt-0 pb-4" colSpan={99} style={{ background: "rgba(255,255,255,0.015)" }}>
            {cargando ? (
              <div className="muted text-sm">Cargando jugadores...</div>
            ) : !jugadores || jugadores.length === 0 ? (
              <div className="muted text-sm">Sin jugadores cargados.</div>
            ) : (
              <table className="ml-5" style={{ width: "calc(100% - 20px)" }}>
                <thead><tr><th>Jugador</th><th>ID</th><th>Club</th><th></th></tr></thead>
                <tbody>
                  {jugadores.map((j: any) => (
                    <tr key={j.id}>
                      <td>{j.display_name ?? <span className="muted">Sin nombre</span>}</td>
                      <td className="muted">{j.external_id}</td>
                      <td>{j.club_name}</td>
                      <td>{j.bancado && <span className="badge neutral">Bancado</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function ClubesConfig({
  clubes,
  onEdit,
  onDarDeBaja,
}: {
  clubes: any[];
  onEdit: (club: any) => void;
  onDarDeBaja: (club: any) => void;
}) {
  return (
    <div className="panel">
      <h3>Configuración por club ({clubes.length}) <Ayuda>Cada agente necesita su propio deal por club (Asignar % a agente) — ya no hay un % default de club de respaldo (18/09/2026: se sacó porque tapaba agentes sin configurar en vez de avisar).</Ayuda></h3>
      <table>
        <thead>
          <tr><th>Club</th><th>Unidad</th><th>Destino rebate</th><th></th></tr>
        </thead>
        <tbody>
          {clubes.map((c) => (
            <tr key={c.id}>
              <td>{c.name}</td>
              <td>{c.unit}</td>
              <td>{c.rebate_destino === "RAKEBACK_SUPERVISOR" ? "Rakeback supervisor" : c.rebate_destino === "SALDO_OPERATIVO" ? "Saldo operativo" : "—"}</td>
              <td className="row-actions">
                <button className="btn secondary small" onClick={() => onEdit(c)}>Configurar</button>
                <button className="btn secondary small" onClick={() => onDarDeBaja(c)}>Dar de baja</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ConfigurarClub({ club, onSaved }: { club: any; onSaved: () => void }) {
  const [name, setName] = useState(club.name ?? "");
  const [unit, setUnit] = useState<"USD" | "USDT" | "FICHAS">(club.unit ?? "USD");
  const [currentRate, setCurrentRate] = useState(String(club.current_rate ?? 1));
  const [rebateDestino, setRebateDestino] = useState<"SALDO_OPERATIVO" | "RAKEBACK_SUPERVISOR" | "">(club.rebate_destino ?? "");
  const [feePct, setFeePct] = useState(club.fee_pct != null ? String(Number(club.fee_pct) * 100) : "");
  const [platformPct, setPlatformPct] = useState(club.platform_pct != null ? String(Number(club.platform_pct) * 100) : "");
  const [unionPct, setUnionPct] = useState(club.union_pct != null ? String(Number(club.union_pct) * 100) : "");
  const [notes, setNotes] = useState(club.notes ?? "");
  const [importPlatform, setImportPlatform] = useState<string>(club.import_platform ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!name.trim()) return setMsg({ ok: false, text: "El nombre es obligatorio." });
    setLoading(true);
    try {
      await api.configurarClub(club.id, {
        name: name.trim(),
        unit,
        currentRate: Number(currentRate) || 1,
        rebateDestino: rebateDestino || undefined,
        feePct: feePct === "" ? undefined : Number(feePct) / 100,
        platformPct: platformPct === "" ? undefined : Number(platformPct) / 100,
        unionPct: unionPct === "" ? undefined : Number(unionPct) / 100,
        notes: notes.trim() || null,
        importPlatform: importPlatform || null,
      });
      onSaved();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo guardar la configuración del club." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="muted mb-4">
        Cada agente necesita su propio deal en este club (Asignar % a agente) — ya no hay un % default de respaldo.
      </div>
      <div className="form-grid">
        <div className="field">
          <label>Nombre</label>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label>Unidad</label>
          <select value={unit} onChange={(e) => setUnit(e.target.value as any)}>
            <option value="USD">USD</option>
            <option value="USDT">USDT</option>
            <option value="FICHAS">Fichas</option>
          </select>
        </div>
        {unit === "FICHAS" && (
          <div className="field">
            <label>Tasa fichas → USD</label>
            <input value={currentRate} onChange={(e) => setCurrentRate(e.target.value)} type="number" step="0.01" />
          </div>
        )}
        <div className="field">
          <label>Destino del rebate</label>
          <select value={rebateDestino} onChange={(e) => setRebateDestino(e.target.value as any)}>
            <option value="">Sin definir</option>
            <option value="SALDO_OPERATIVO">Saldo operativo del agente</option>
            <option value="RAKEBACK_SUPERVISOR">Rakeback del supervisor</option>
          </select>
        </div>
        <div className="field">
          <label>% Fee del club</label>
          <input value={feePct} onChange={(e) => setFeePct(e.target.value)} type="number" step="0.01" />
        </div>
        <div className="field">
          <label>% Plataforma</label>
          <input value={platformPct} onChange={(e) => setPlatformPct(e.target.value)} type="number" step="0.01" />
        </div>
        <div className="field">
          <label>% Unión</label>
          <input value={unionPct} onChange={(e) => setUnionPct(e.target.value)} type="number" step="0.01" />
        </div>
      </div>
      <div className="field">
        <label>Plataforma de origen (informativo, opcional)</label>
        <select value={importPlatform} onChange={(e) => setImportPlatform(e.target.value)}>
          <option value="">Sin especificar</option>
          <option value="SUPREMA">SupremaPoker</option>
          <option value="TINY_GG">Tiny GG</option>
        </select>
        <div className="muted text-xs mt-1">
          Para la mayoría de los clubes esto es solo informativo. Para Tiny GG es <strong>obligatorio</strong> ponerlo en
          "Tiny GG" — el sistema usa este campo (no el nombre del club) para saber que a este club le corresponde el
          cálculo especial de Tiny (panel "Tiny · Cierre semanal", Ganancia Neta por Settlement). Normalmente se
          completa solo la primera vez que se importa un archivo de Tiny para este club, pero si un club quedó creado
          antes de eso (o el archivo no se llegó a asociar bien), hay que elegirlo acá a mano.
          Un mismo club real que opera en más de una red (ej. "Fénix" en GG y en Suprema) se maneja como un registro de
          club separado por plataforma, así el importador nunca mezcla cierres de redes distintas.
        </div>
      </div>
      <div className="field">
        <label>Notas (opcional)</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button className="btn" disabled={loading}>{loading ? "Guardando..." : "Guardar configuración"}</button>
    </form>
  );
}

// fixedAgentId: cuando se usa desde el panel "Deals de {agente}" el agente ya está elegido y no
// hace falta mostrar el selector. initial: para editar un deal existente (precarga club/sistema/%,
// el submit sigue siendo un upsertDeal normal — versiona el anterior, nunca lo pisa en el lugar).
function NuevoDeal({
  agentes,
  clubes,
  onCreated,
  fixedAgentId,
  initial,
}: {
  agentes: any[];
  clubes: any[];
  onCreated: () => void;
  fixedAgentId?: string;
  initial?: { club_id: string; system: "PREPAGO" | "WIN_LOSE"; rakeback_pct: number; rebate_pct: number; notes?: string | null; valid_from?: string | null };
}) {
  const [agentId, setAgentId] = useState(fixedAgentId ?? "");
  const [clubId, setClubId] = useState(initial?.club_id ?? "");
  const [system, setSystem] = useState<"PREPAGO" | "WIN_LOSE">(initial?.system ?? "WIN_LOSE");
  const [rakebackPct, setRakebackPct] = useState(initial ? String(Number(initial.rakeback_pct) * 100) : "70");
  const [rebatePct, setRebatePct] = useState(initial ? String(Number(initial.rebate_pct) * 100) : "0");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  // Por defecto hoy — pero se puede atrasar (backdatear) para que el deal aplique a un cierre de
  // una semana pasada. Sin esto, un deal cargado hoy para una semana anterior no se toma al
  // hacer el cierre (resolverConfigVigente filtra por valid_from <= fin de semana del cierre).
  // Al editar un deal puntual arranca con la fecha desde la que ya rige ese deal; sin deal previo, hoy.
  const [validFrom, setValidFrom] = useState(() => (initial?.valid_from ? String(initial.valid_from).slice(0, 10) : new Date().toISOString().slice(0, 10)));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);
  // "deal" = este agente YA tiene un % propio cargado para este club (se está mostrando su
  // valor real) — "sin_configurar" = todavía no tiene NADA cargado para este club (ya no hay
  // default de club de respaldo, 18/09/2026): el 0/0 que se precarga es solo un punto de
  // partida en blanco, no un valor real.
  const [configSource, setConfigSource] = useState<"deal" | "sin_configurar" | null>(null);

  // Antes esto solo miraba el default DEL CLUB al elegir club, nunca si el agente ya tenía un
  // deal propio cargado — por eso, al reabrir "Asignar % a agente" para un agente que ya tenía
  // su % puesto, la pantalla mostraba 0/el default del club en vez de lo que ya tenía guardado,
  // y parecía que la carga anterior "había desaparecido". Ahora, apenas hay agente Y club
  // elegidos, se pide la config vigente real (deal propio si existe, si no el default) y se
  // precarga eso — nunca se vuelve a mostrar un formulario "vacío" para algo que ya está cargado.
  useEffect(() => {
    if (initial) return; // editando un deal puntual ya elegido — no pisar con la vigente
    if (!agentId || !clubId) { setConfigSource(null); return; }
    let cancelado = false;
    api.configVigente(agentId, clubId).then((cfg) => {
      if (cancelado) return;
      setSystem(cfg.system);
      setRakebackPct(String(Number(cfg.rakebackPct) * 100));
      setRebatePct(String(Number(cfg.rebatePct) * 100));
      setConfigSource(cfg.source);
    }).catch(() => { if (!cancelado) setConfigSource(null); });
    return () => { cancelado = true; };
  }, [agentId, clubId, initial]);

  function elegirClub(id: string) {
    setClubId(id);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!agentId || !clubId) return setMsg({ ok: false, text: "Elegí agente y club." });
    setLoading(true);
    try {
      await api.crearDeal({
        agentId,
        clubId,
        system,
        rakebackPct: Number(rakebackPct) / 100,
        rebatePct: Number(rebatePct) / 100,
        notes: notes.trim() || undefined,
        validFrom: validFrom || undefined,
      });
      setMsg({ ok: true, text: initial ? "Deal actualizado desde ahora (el anterior queda en el historial)." : "Deal guardado. Reemplaza cualquier % anterior para ese agente+club a partir de ahora." });
      onCreated();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo guardar el deal." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="panel">
      <h3>{initial ? "Editar deal" : "Asignar % de rakeback/rebate a un agente en un club"} <Ayuda>Esto no borra el historial: versiona el deal anterior (queda con fecha de fin) y crea uno nuevo vigente.</Ayuda></h3>
      <form onSubmit={onSubmit}>
        <div className="form-grid">
          {!fixedAgentId && (
            <div className="field">
              <label>Agente</label>
              <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                <option value="">Elegir...</option>
                {agentes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          )}
          <div className="field">
            <label>Club</label>
            <select value={clubId} onChange={(e) => elegirClub(e.target.value)}>
              <option value="">Elegir...</option>
              {clubes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Sistema</label>
            <select value={system} onChange={(e) => setSystem(e.target.value as any)}>
              <option value="WIN_LOSE">Win/Lose</option>
              <option value="PREPAGO">Prepago</option>
            </select>
          </div>
          <div className="field">
            <label>
              % Rakeback{" "}
              {configSource === "deal" && <span className="badge pos text-2xs">Deal propio ya cargado</span>}
              {configSource === "sin_configurar" && <span className="badge neg et-ate text-2xs">Sin configurar — no tiene ningún % cargado todavía</span>}
            </label>
            <input
              value={rakebackPct}
              onChange={(e) => { setRakebackPct(e.target.value); setConfigSource(null); }}
              type="number"
              step="0.01"
            />
          </div>
          <div className="field">
            <label>% Rebate</label>
            <input
              value={rebatePct}
              onChange={(e) => { setRebatePct(e.target.value); setConfigSource(null); }}
              type="number"
              step="0.01"
              placeholder="Ej: -10 (negativo si se resta)"
            />
          </div>
        </div>
        <div className="field">
          <label>Notas (opcional)</label>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <div className="field">
          <label>Vigente desde</label>
          <input value={validFrom} onChange={(e) => setValidFrom(e.target.value)} type="date" />
          <div className="muted text-xs mt-1">
            Por defecto es hoy (o la fecha actual del deal, si lo estás editando). Atrasala si este % ya se venía usando antes (por ejemplo, para que
            aplique a un cierre de una semana anterior a hoy) — si no, el cierre de esa semana no
            va a tomar este deal aunque ya esté cargado.
          </div>
        </div>
        {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
        <button className="btn" disabled={loading}>{loading ? "Guardando..." : "Guardar deal"}</button>
      </form>
    </div>
  );
}

// Super agencia de un deal (02/12/2026, pedido de Leo: "legolaaz12 en Fénix GG es de una super agencia y en TeamBack GG de otra").
// "General" = la que tiene el agente en Administración; se puede cambiar solo para este club o dejarlo sin ninguna.
function DealSuperAgencia({ deal, general, superAgencias, onCambio }: { deal: any; general: string | null; superAgencias: any[]; onCambio: () => Promise<void> }) {
  const { alertDialog } = useConfirmDialog();
  const [guardando, setGuardando] = useState(false);
  const valor = deal.sa_propia ? deal.super_agencia_id ?? "__ninguna__" : "general";
  async function cambiar(v: string) {
    setGuardando(true);
    try {
      await api.asignarSuperAgenciaClub(deal.agent_id, deal.club_id, v === "general" ? "general" : v === "__ninguna__" ? null : v);
      await onCambio();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo cambiar la super agencia.");
    } finally {
      setGuardando(false);
    }
  }
  return (
    <div className="deal-sa">
      <span>Super agencia en {deal.club_name}</span>
      <select value={valor} disabled={guardando} onChange={(e) => cambiar(e.target.value)}>
        <option value="general">{general ? `La general (${general})` : "La general (ninguna)"}</option>
        <option value="__ninguna__">Ninguna en este club</option>
        {superAgencias.map((sa) => <option key={sa.id} value={sa.id}>Solo acá: {sa.name}</option>)}
      </select>
    </div>
  );
}
