import { Fragment, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { usd } from "../fmt";
import Loading from "./Loading";
import ActionsMenu from "./ActionsMenu";
import Ayuda, { Leyenda } from "./Ayuda";
import {
  descargarHistorialCierresCsv,
  descargarHistorialCierresPdf,
  sumarCierres,
  filtrarPorClub,
  filtrarPorLinea,
  opcionesLinea,
  columnasExtra,
  clubesDe,
  pctLinea,
  type CierreHist,
  type HistorialCierres,
} from "../historialCierres";

// Pestaña "Historial de cierres" de una cuenta de supervisor / agente (17/12/2026, pedido de Leo: "historial de
// cierres, ejemplo Uriel, poder exportarlo y que sume los totales que marcamos; el PDF con Rake y Rakeback").
// Todas las semanas ya aplicadas a la cuenta, una fila por semana: se tildan las que interesan, abajo se ve la suma
// También la usa Proveedores (30/12/2026, pedido de Leo) con `proveedor`: cambian las columnas y los textos.
// de lo tildado y se exporta a PDF o Excel solo eso (sin nada tildado, la suma y la descarga son de todas).
const sig = (n: number) => `${n <= -0.5 ? "−" : ""}${usd(Math.abs(n))}`; // usd() redondea a pesos enteros: -0,21 se ve "US$ 0", sin signo.
const dm = (iso: string) => {
  const [, m, d] = String(iso).slice(0, 10).split("-");
  return `${d}/${m}`;
};
const anio = (iso: string) => String(iso).slice(0, 4);

export default function HistorialCierresCuenta({ cuentaId, proveedor = false, onVerSemana }: { cuentaId: string; proveedor?: boolean; onVerSemana?: (weekStart: string) => void }) {
  const [hTodo, setH] = useState<HistorialCierres | null>(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set());
  const [bajando, setBajando] = useState(false);
  const [club, setClub] = useState("");
  const [linea, setLinea] = useState("");
  const ultimo = useRef<string | null>(null);

  useEffect(() => {
    setH(null);
    setSel(new Set());
    setAbiertos(new Set());
    setError("");
    setClub("");
    setLinea("");
    (proveedor ? api.historialCierresProveedor(cuentaId) : api.historialCierresSupervisor(cuentaId)).then(setH).catch((e: any) => setError(e.message || "No se pudo cargar el historial."));
  }, [cuentaId, proveedor]);

  if (error) return <div className="error">{error}</div>;
  if (!hTodo) return <Loading />;
  if (hTodo.cierres.length === 0) return <div className="muted">{proveedor ? "Este proveedor todavía no tiene cierres aplicados." : "Todavía no se aplicó ningún cierre semanal a esta cuenta."}</div>;

  // Selector de club (17/12/2026, pedido de Leo): filtra tabla, suma y exportación; las semanas sin ese club no se muestran.
  const clubes = Array.from(new Set(hTodo.cierres.flatMap((c) => c.lineas.map((l) => l.club)))).sort((a, b) => a.localeCompare(b));
  const clubActivo = clubes.includes(club) ? club : "";
  const hClub = filtrarPorClub(hTodo, clubActivo);
  // Proveedores: además del club, qué líneas (club total, agentes, super agencias, ajustes). Solo las que existen en el club elegido.
  const gruposLinea = proveedor ? opcionesLinea(hClub) : [];
  const opsLinea = gruposLinea.flatMap((g) => g.ops);
  const lineaActiva = opsLinea.find((o) => o.k === linea);
  const h = filtrarPorLinea(hClub, lineaActiva);
  const cierres = h.cierres;
  const marcados = cierres.filter((c) => sel.has(c.id));
  const haySel = marcados.length > 0;
  const base = haySel ? marcados : cierres;
  const t = sumarCierres(base);
  const todos = marcados.length === cierres.length;
  const extras = columnasExtra(h, cierres);

  function tildar(id: string, conShift: boolean) {
    setSel((prev) => {
      const next = new Set(prev);
      const marcar = !prev.has(id);
      const a = ultimo.current ? cierres.findIndex((c) => c.id === ultimo.current) : -1;
      const b = cierres.findIndex((c) => c.id === id);
      if (conShift && a >= 0 && b >= 0) {
        for (const c of cierres.slice(Math.min(a, b), Math.max(a, b) + 1)) marcar ? next.add(c.id) : next.delete(c.id);
      } else if (marcar) next.add(id);
      else next.delete(id);
      return next;
    });
    ultimo.current = id;
  }
  function abrir(id: string) {
    setAbiertos((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }
  async function exportar(tipo: "PDF" | "CSV") {
    if (!h) return;
    setBajando(true);
    try {
      if (tipo === "PDF") await descargarHistorialCierresPdf(h, base);
      else descargarHistorialCierresCsv(h, base);
    } catch (e: any) {
      alert(e.message || "No se pudo descargar.");
    } finally {
      setBajando(false);
    }
  }

  const etiquetaExport = haySel ? `${marcados.length} marcada${marcados.length === 1 ? "" : "s"}` : `las ${cierres.length} semanas`;
  const nCols = 8 + extras.length;

  return (
    <>
      <div className="flex items-center gap-3 mb-3 flex-wrap">
        <h4 className="m-0">
          Historial de cierres <span className="muted">· {cierres.length} semana{cierres.length === 1 ? "" : "s"}{clubActivo ? ` en ${clubActivo}` : ""}{lineaActiva ? ` · ${lineaActiva.t}` : ""}</span>{" "}
          {proveedor ? (
            <Ayuda>Los cierres aplicados de este proveedor (los revertidos no aparecen). Tildá los que quieras y abajo se suman; Exportar baja solo los tildados (si no tildás ninguno, baja todos). Resultado, rake, rakeback, rebate y rodeo son los números de las mesas; ajustes y cierre total llevan el signo del saldo. En las líneas de club y super agencia el cierre es resultado + rakeback + rebate + rodeo dado vuelta; en las de agente va sin dar vuelta. Con los selectores elegís un club y también qué ver: club total, un agente, una super agencia o los ajustes; la suma y la descarga respetan lo elegido.</Ayuda>
          ) : <Ayuda>Las semanas que ya se aplicaron a esta cuenta (las desaplicadas no aparecen). Tildá las que quieras y abajo se suman; Exportar baja solo las tildadas (si no tildás ninguna, baja todas). El PDF trae el rake y el rakeback de cada semana y el detalle por agente.</Ayuda>}
        </h4>
        <span className="flex-1" />
        {clubes.length > 1 && (
          <select className="wm-in" value={clubActivo} onChange={(e) => setClub(e.target.value)} aria-label="Club" style={{ width: "auto" }}>
            <option value="">Todos los clubes</option>
            {clubes.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
        {opsLinea.length > 1 && (
          <select className="wm-in" value={lineaActiva?.k ?? ""} onChange={(e) => setLinea(e.target.value)} aria-label="Clubes y agentes" style={{ width: "auto" }}>
            <option value="">Clubes y agentes</option>
            {gruposLinea.map((g) => (
              <optgroup key={g.grupo} label={g.grupo}>
                {g.ops.map((o) => <option key={o.k} value={o.k}>{o.t}</option>)}
              </optgroup>
            ))}
          </select>
        )}
        <ActionsMenu
          label={bajando ? "Preparando…" : `⬇ Exportar ${etiquetaExport} ▾`}
          title="Descargá el historial de cierres con sus totales"
          items={[
            { label: "PDF", onClick: () => exportar("PDF"), disabled: bajando },
            { label: "Excel (CSV)", onClick: () => exportar("CSV"), disabled: bajando },
          ]}
        />
      </div>

      {proveedor && <div className="mb-3"><Leyenda pos="A favor del proveedor (le debemos)" neg="A favor nuestro (nos debe)" /></div>}

      <div style={{ overflowX: "auto" }}>
        <table className="saldos-table hc-tabla">
          <thead>
            <tr>
              <th className="cz-chk" style={{ width: 36 }}>
                <input
                  type="checkbox"
                  aria-label="Marcar todas las semanas"
                  checked={todos}
                  ref={(el) => { if (el) el.indeterminate = haySel && !todos; }}
                  onChange={() => setSel(todos ? new Set() : new Set(cierres.map((c) => c.id)))}
                />
              </th>
              <th>Semana</th>
              {proveedor ? <th>Clubes</th> : <th className="num">Agentes</th>}
              <th className="num">Resultado de mesas</th>
              <th className="num">Rake</th>
              <th className="num">Rakeback</th>
              {extras.map((x) => <th key={x.k} className="num">{x.t}</th>)}
              <th className="num">Cierre total</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {cierres.map((c: CierreHist, i) => {
              const abierto = abiertos.has(c.id);
              const nuevoAnio = i > 0 && anio(cierres[i - 1].weekStart) !== anio(c.weekStart);
              return (
                <Fragment key={c.id}>
                  <tr className={`row-click${sel.has(c.id) ? " sel" : ""}${nuevoAnio ? " hc-anio" : ""}`} onClick={() => abrir(c.id)}>
                    <td className="cz-chk" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Marcar la semana del ${dm(c.weekStart)}`}
                        checked={sel.has(c.id)}
                        onChange={() => {}}
                        onClick={(e) => tildar(c.id, e.shiftKey)}
                      />
                    </td>
                    <td>
                      <div className="saldo-name"><span className="mr-2" style={{ color: "var(--text-faint)" }}>{abierto ? "▾" : "▸"}</span>{dm(c.weekStart)} al {dm(c.weekEnd)} <span className="muted text-xs">{anio(c.weekStart)}</span></div>
                    </td>
                    {proveedor ? <td className="muted">{clubesDe(c)}</td> : <td className="num muted">{c.agentes}</td>}
                    <td className={`num ${c.resultado < -0.004 ? "neg" : ""}`}>{sig(c.resultado)}</td>
                    <td className="num">{usd(c.rake)}</td>
                    <td className="num">{usd(c.rakeback)}</td>
                    {extras.map((x) => <td key={x.k} className="num muted">{sig(c[x.k] ?? 0)}</td>)}
                    <td className={`num ${c.total > 0.004 ? "pos" : c.total < -0.004 ? "neg" : ""}`}><b>{sig(c.total)}</b></td>
                    <td className="text-right" onClick={(e) => e.stopPropagation()}>
                      {onVerSemana && (
                        <a className="text-sm cursor-pointer" style={{ color: "var(--accent)" }} onClick={() => onVerSemana(c.weekStart)}>Ver semana</a>
                      )}
                    </td>
                  </tr>
                  {abierto && (
                    <tr>
                      <td colSpan={nCols} className="pt-3 pr-4 pb-4 pl-10" style={{ background: "var(--panel-2)" }}>
                        <table className="m-0">
                          <thead>
                            <tr><th>{proveedor ? "Concepto" : "Agente"}</th><th>Club</th><th className="num">Resultado de mesas</th><th className="num">Rake</th><th className="num">% rakeback</th><th className="num">Rakeback</th>{extras.map((x) => <th key={x.k} className="num">{x.t}</th>)}<th className="num">Cierre total</th></tr>
                          </thead>
                          <tbody>
                            {c.lineas.map((l, j) => (
                              <tr key={j}>
                                <td>{l.agente}</td>
                                <td className="muted">{l.club}</td>
                                <td className={`num ${l.resultado < -0.004 ? "neg" : ""}`}>{sig(l.resultado)}</td>
                                <td className="num">{usd(l.rake)}</td>
                                <td className="num muted">{pctLinea(l)}</td>
                                <td className="num">{usd(l.rakeback)}</td>
                                {extras.map((x) => <td key={x.k} className="num muted">{sig(l[x.k] ?? 0)}</td>)}
                                <td className="num"><b>{sig(l.total)}</b></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        <div className="saldo-sub mt-2">
                          Aplicado el {new Date(c.aplicadoEl).toLocaleDateString("es-AR")}{c.aplicadoPor ? ` por ${c.aplicadoPor}` : ""}{proveedor ? (c.notas ? ` · ${c.notas}` : "") : <> · {clubActivo ? `lo de ${clubActivo} movió en la cuenta:` : "movió en la cuenta:"}{" "}
                          {h.sistema === "WIN_LOSE" ? <>cuenta corriente <b>{sig(c.aCuentaCorriente)}</b></> : <>fichas reales <b>{sig(c.aFichas)}</b> · cuenta corriente <b>{sig(c.aCuentaCorriente)}</b></>}</>}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="fw-bold">
              <td />
              <td colSpan={2}>{haySel ? `Total de las ${marcados.length} marcada${marcados.length === 1 ? "" : "s"}` : "Total de todas las semanas"}</td>
              <td className={`num ${t.resultado < -0.004 ? "neg" : ""}`}>{sig(t.resultado)}</td>
              <td className="num">{usd(t.rake)}</td>
              <td className="num">{usd(t.rakeback)}</td>
              {extras.map((x) => <td key={x.k} className="num">{sig(t[x.k] ?? 0)}</td>)}
              <td className={`num ${t.total > 0.004 ? "pos" : t.total < -0.004 ? "neg" : ""}`}>{sig(t.total)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      {haySel && (
        <div className="cz-barra" role="status">
          <div className="cz-barra-n">
            <b>{marcados.length}</b> semana{marcados.length === 1 ? "" : "s"} marcada{marcados.length === 1 ? "" : "s"}
          </div>
          <div className="cz-barra-v"><span>Rake</span><b>{usd(t.rake)}</b></div>
          <div className="cz-barra-v"><span>Rakeback</span><b>{usd(t.rakeback)}</b></div>
          <div className="cz-barra-v"><span>Resultado de mesas</span><b className={t.resultado < -0.004 ? "r" : ""}>{sig(t.resultado)}</b></div>
          <div className="cz-barra-v fin"><span>Cierre total</span><b className={t.total > 0.004 ? "p" : t.total < -0.004 ? "r" : ""}>{sig(t.total)}</b></div>
          <div className="cz-barra-acc">
            <button type="button" className="wm-in wm-btn" disabled={bajando} onClick={() => exportar("PDF")}>Exportar PDF</button>
            <button type="button" className="wm-in wm-btn" disabled={bajando} onClick={() => exportar("CSV")}>Excel</button>
            <button type="button" className="wm-in wm-btn" onClick={() => setSel(new Set())}>Quitar selección</button>
          </div>
        </div>
      )}
    </>
  );
}
