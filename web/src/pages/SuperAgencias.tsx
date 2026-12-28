import { useEffect, useState } from "react";
import { api } from "../api";
import { usd, dateShort } from "../fmt";
import Loading from "../components/Loading";
import Ayuda from "../components/Ayuda";
import { Contexto } from "../components/Identidad";
import Cifra from "../components/Cifra";

// "Super agencias" (02/12/2026, pedido de Leo: "una sección de cómo quedan las superagencias"). SOLO LECTURA: por super agencia,
// los números de la semana de sus agentes (los mismos de "Resumen por club", filtrados) y el saldo actual de esos agentes.
// Ganancia por rake y proveedor (22/12/2026): con el % real del cierre de esa semana; si todavía no se cerró, estimado. Ver repo/superAgencias.ts.
const color = (n: number) => (n > 0.004 ? "var(--green)" : n < -0.004 ? "var(--red)" : "var(--text-dim)");
// Un agente puede ser de una super agencia en un club y de otra en otro (02/12/2026): en ese caso se nombran los clubes de esta.
const nombreAg = (a: any) => (a.parcial ? `${a.name} (${a.clubes.join(", ")})` : a.name);
const pctTxt = (p: number | null) => (p == null ? "" : `${Math.round(p * 10000) / 100}%`);
// % con los que se calculó (casi siempre uno solo; puede haber más si la super agencia juega en varios clubes).
const pcts = (filas: any[]) => [...new Set(filas.filter((f) => f.pctProveedor != null).map((f) => pctTxt(f.pctProveedor)))].join(" / ");

function Detalle({ sa }: { sa: any }) {
  const s = sa.semana;
  const conCierre = new Set(s.filas.map((f: any) => f.agentId));
  const sinCierre = sa.agentes.filter((a: any) => !conCierre.has(a.id));
  return (
    <div className="rd-det">
      {s.filas.length === 0 ? (
        <div className="muted py-2">Ningún agente de {sa.name} tiene cierre cargado esa semana.</div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="saldos-table" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th>Agente</th><th>Club</th><th className="num">Resultado</th><th className="num">Rake</th>
                <th className="num">Rakeback agente</th><th className="num">Cierre del agente</th><th className="num">{s.cerrado ? "Ganancia por rake" : "Ganancia por rake (est.)"}</th>
                <th className="num">{s.cerrado ? "Cierre con el proveedor" : "Estimado con el proveedor"}</th>
              </tr>
            </thead>
            <tbody>
              {s.filas.map((f: any) => (
                <tr key={`${f.agentId}_${f.clubId}`}>
                  <td><b>{f.agentName}</b>{f.system === "PREPAGO" && <span className="pill ml-1">Prepago</span>}</td>
                  <td>{f.clubName}</td>
                  <td className="num" style={{ color: color(f.resultado) }}>{usd(f.resultado)}</td>
                  <td className="num">{usd(f.rake)}</td>
                  <td className="num muted">{usd(f.rakebackAgente)}</td>
                  <td className="num"><b>{usd(f.cierreAgente)}</b></td>
                  <td className="num" style={{ color: color(f.gananciaPorRake) }}>{usd(f.gananciaPorRake)}</td>
                  <td className="num">
                    {f.montoProveedor == null ? <span className="muted">sin %</span> : <>{usd(f.montoProveedor)} <span className="muted text-xs">({pctTxt(f.pctProveedor)}{!s.cerrado && f.cerrado ? ", cerrado" : ""})</span></>}
                  </td>
                </tr>
              ))}
            </tbody>
            {s.filas.length > 1 && (
              <tfoot>
                <tr className="fw-bold">
                  <td>Total</td><td></td>
                  <td className="num">{usd(s.resultado)}</td><td className="num">{usd(s.rake)}</td><td className="num">{usd(s.rakebackAgentes)}</td>
                  <td className="num">{usd(s.cierreAgentes)}</td><td className="num">{usd(s.gananciaPorRake)}</td>
                  <td className="num">{s.montoProveedor == null ? "—" : usd(s.montoProveedor)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      {s.filas.length > 0 && (
        <div className="saldo-sub m-0 mt-3" style={{ whiteSpace: "normal" }}>
          {s.cerrado ? (
            <><b>Con el % real del cierre ({pcts(s.filas)}).</b> Ganancia por rake = rake × % − rakeback del agente. </>
          ) : (
            <><b>Estimado: todavía no se cerró con el proveedor esa semana.</b> Se calcula con el último % usado ({pcts(s.filas) || "sin %"}) y se corrige solo al cerrarla en Proveedores. Ganancia por rake = rake × % − rakeback del agente. </>
          )}
          Proveedor = (resultado + rake × %) invertido, sin rodeo ni rebate del club; positivo = a favor del proveedor.
        </div>
      )}
      {sinCierre.length > 0 && (
        <div className="saldo-sub m-0 mt-2">
          Sin cierre esa semana: {sinCierre.map((a: any) => `${nombreAg(a)}${a.active ? "" : " (inactivo)"} · saldo ${usd(a.saldo)}`).join(" · ")}
        </div>
      )}
    </div>
  );
}

export default function SuperAgencias() {
  const [data, setData] = useState<any | null>(null);
  const [weekStart, setWeekStart] = useState("");
  const [error, setError] = useState("");
  const [abiertos, setAbiertos] = useState<Record<string, boolean>>({});
  const [proveedores, setProveedores] = useState<any[]>([]);
  const [guardando, setGuardando] = useState<string | null>(null);

  useEffect(() => {
    api.proveedores().then(setProveedores).catch(() => {});
  }, []);

  // Proveedor de la super agencia (02/12/2026, pedido de Leo): opcional; con proveedor, se puede liquidar en el cierre de ese proveedor.
  async function cambiarProveedor(saId: string, proveedorId: string) {
    setGuardando(saId);
    setError("");
    try {
      await api.asignarProveedorSuperAgencia(saId, proveedorId || null);
      const p = proveedores.find((x) => x.id === proveedorId);
      setData((d: any) => ({
        ...d,
        superAgencias: d.superAgencias.map((x: any) => (x.id === saId ? { ...x, proveedorId: proveedorId || null, proveedorName: p?.name ?? null } : x)),
      }));
    } catch (e: any) {
      setError(e.message || "No se pudo guardar el proveedor.");
    } finally {
      setGuardando(null);
    }
  }

  useEffect(() => {
    setError("");
    api.resumenSuperAgencias(weekStart || undefined).then((d: any) => {
      setData(d);
      if (!weekStart && d.weekStart) setWeekStart(d.weekStart);
    }).catch((e) => setError(e.message || "No se pudo cargar."));
  }, [weekStart]);

  const sas: any[] = data?.superAgencias ?? [];
  const tot = (k: string) => sas.reduce((t, sa) => t + Number(sa.semana[k] || 0), 0);
  const totSaldo = sas.reduce((t, sa) => t + Number(sa.saldoAgentes || 0), 0);
  const hayEstimadas = sas.some((sa) => sa.semana.filas.length > 0 && !sa.semana.cerrado);
  const conCierre = sas.filter((sa) => sa.semana.filas.length > 0).length;

  return (
    <div>
      <div className="topbar">
        <div>
          <h2>Super agencias <Ayuda>Cómo queda cada super agencia: los números de la semana de sus agentes (los mismos de "Resumen por club") y el saldo actual
            de esos agentes. Es solo para ver: no cambia ningún cierre ni saldo. La super agencia general se asigna a cada agente en Administración, y se puede cambiar por club en los deals del agente.</Ayuda></h2>
          <Contexto
            chips={[
              data && { texto: `${sas.length} super agencia${sas.length === 1 ? "" : "s"}` },
              data?.weekStart && { texto: `${conCierre} con cierres esa semana` },
            ]}
          />
        </div>
        {data?.semanas?.length > 0 && (
          <div className="field m-0" style={{ minWidth: 200 }}>
            <label>Semana</label>
            <select value={weekStart} onChange={(e) => setWeekStart(e.target.value)}>
              {data.semanas.map((s: string) => <option key={s} value={s}>Semana del {dateShort(s)}</option>)}
            </select>
          </div>
        )}
      </div>

      {error && <div className="error mt-4">{error}</div>}

      <div className="mt-4">
        {!data ? (
          <div className="panel"><Loading /></div>
        ) : sas.length === 0 ? (
          <div className="panel"><div className="muted">Todavía no hay super agencias. Se crean desde Administración, al crear o editar un agente.</div></div>
        ) : (
          <>
            <div className="stat-row mb-4">
              <div className="stat-card">
                <div className="l">Resultado de la semana</div>
                <div className="v"><Cifra texto={usd(tot("resultado"))} /></div>
                <div className="s">todas las super agencias</div>
              </div>
              <div className="stat-card">
                <div className="l">Rake de la semana</div>
                <div className="v"><Cifra texto={usd(tot("rake"))} /></div>
                <div className="s">ganancia por rake {usd(tot("gananciaPorRake"))}{hayEstimadas ? " (con estimados)" : ""}</div>
              </div>
              <div className="stat-card">
                <div className="l">Cierre de sus agentes</div>
                <div className="v"><Cifra texto={usd(tot("cierreAgentes"))} /></div>
                <div className="s">positivo = a favor de los agentes</div>
              </div>
              <div className="stat-card">
                <div className="l">Saldo actual de sus agentes</div>
                <div className={`v ${totSaldo > 0.004 ? "neg" : totSaldo < -0.004 ? "pos" : ""}`}><Cifra texto={usd(totSaldo)} /></div>
                <div className="s">hoy · negativo = nos deben</div>
              </div>
            </div>
            <div className="muted m-0 mb-3">Tocá una super agencia para ver el detalle por agente y club.</div>
            {sas.map((sa) => {
              const ab = !!abiertos[sa.id];
              const s = sa.semana;
              return (
                <div key={sa.id} className={`rd-ag${ab ? " ab" : ""}`}>
                  <div className="rd-cab" onClick={() => setAbiertos((x) => ({ ...x, [sa.id]: !x[sa.id] }))}>
                    <span className={`chev${ab ? " on" : ""}`}>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
                    </span>
                    <div className="flex-1" style={{ minWidth: 0 }}>
                      <div className="flex items-center gap-2 flex-wrap">
                        <b className="text-lg">{sa.name}</b>
                        <span className="pill">{sa.agentes.length} agente{sa.agentes.length === 1 ? "" : "s"}</span>
                        {s.filas.length === 0 && <span className="pill">Sin cierres esa semana</span>}
                        {s.filas.length > 0 && (s.cerrado
                          ? <span className="pill g">Cerrada al {pcts(s.filas)}</span>
                          : <span className="pill et-ate">Sin cerrar · estimado{pcts(s.filas) ? ` al ${pcts(s.filas)}` : ""}</span>)}
                      </div>
                      <div className="saldo-sub m-0 mt-1">
                        {sa.agentes.length === 0 ? "Sin agentes asignados" : sa.agentes.map(nombreAg).join(" · ")}
                      </div>
                      <div className="sa-prov mt-2" onClick={(e) => e.stopPropagation()}>
                        <span className="saldo-sub m-0">Proveedor</span>
                        <select value={sa.proveedorId ?? ""} disabled={guardando === sa.id} onChange={(e) => cambiarProveedor(sa.id, e.target.value)}>
                          <option value="">Sin proveedor</option>
                          {proveedores.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      </div>
                    </div>
                    <div className="rd-nums">
                      <div><div className="saldo-sub m-0">Resultado</div><b style={{ color: color(s.resultado) }}>{usd(s.resultado)}</b></div>
                      <div><div className="saldo-sub m-0">Rake</div><b>{usd(s.rake)}</b></div>
                      <div><div className="saldo-sub m-0">Cierre agentes</div><b>{usd(s.cierreAgentes)}</b></div>
                      <div><div className="saldo-sub m-0">{s.cerrado ? "Cierre prov." : "Estimado prov."}</div><b>{s.montoProveedor == null ? "—" : usd(s.montoProveedor)}</b></div>
                      <div><div className="saldo-sub m-0">Saldo actual</div><b>{usd(sa.saldoAgentes)}</b></div>
                    </div>
                  </div>
                  {ab && <Detalle sa={sa} />}
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
