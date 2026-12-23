import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { num, dateShort, dateTime, MENOS } from "../fmt";
import { exportCsv } from "../csv";
import Loading from "../components/Loading";
import Ayuda, { Aviso } from "../components/Ayuda";
import { Contexto } from "../components/Identidad";
import Cifra from "../components/Cifra";
import { useConfirmDialog } from "../components/ConfirmProvider";

// "Fichas Suprema" (23/12/2026, pedido de Leo: traer las cargas y descargas del reporte de Suprema "en otra sección para no pisar").
// Muestra las hojas Manager Trade Record y Manager Credit Record. SOLO CONSULTA: no toca saldos ni movimientos del panel. Los
// importes son fichas del club, no dólares. Neto = descargado − cargado: positivo = quien operó sacó más fichas de las que puso.
type Mov = {
  id: string; hoja: "TRADE" | "CREDIT"; fecha: string; tipo: "CARGA" | "DESCARGA"; monto: number;
  op_rol: "MANAGER" | "AGENTE" | "SUBAGENTE"; op_id: string; op_nombre: string; dest_id: string; dest_nombre: string;
};
type Grupo = { id: string; nombre: string; rol: string; carga: number; descarga: number; n: number };

const ROL = { MANAGER: "Manager", AGENTE: "Agente", SUBAGENTE: "Subagente" };
const HOJA = { TRADE: "Manager Trade Record", CREDIT: "Manager Credit Record" };
const POR_PAGINA = 100;

const fichas = (n: number) => num(n, 2);
const neto = (n: number) => `${n > 0.004 ? "+" : n < -0.004 ? MENOS : ""}${fichas(Math.abs(n))}`;
const colorNeto = (n: number) => (n > 0.004 ? "pos" : n < -0.004 ? "neg" : "muted");
const suma = (ms: Mov[], tipo: Mov["tipo"]) => ms.reduce((t, m) => (m.tipo === tipo ? t + m.monto : t), 0);
const sinAcentos = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const fechaHora = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)} ${f.slice(11, 19)}`;

function agrupar(movs: Mov[], por: "op" | "dest"): Grupo[] {
  const g = new Map<string, Grupo>();
  for (const m of movs) {
    const id = por === "op" ? m.op_id : m.dest_id;
    const x = g.get(id) ?? { id, nombre: por === "op" ? m.op_nombre : m.dest_nombre, rol: por === "op" ? ROL[m.op_rol] : "", carga: 0, descarga: 0, n: 0 };
    if (m.tipo === "CARGA") x.carga += m.monto;
    else x.descarga += m.monto;
    x.n++;
    g.set(id, x);
  }
  return [...g.values()].sort((a, b) => b.carga + b.descarga - (a.carga + a.descarga));
}

export default function FichasSuprema() {
  const { confirmDialog } = useConfirmDialog();
  const [data, setData] = useState<any | null>(null);
  const [filtro, setFiltro] = useState<{ clubId?: string; desde?: string; hasta?: string }>({});
  const [error, setError] = useState("");
  const [subiendo, setSubiendo] = useState(false);
  const [resultado, setResultado] = useState<any | null>(null);
  const [hoja, setHoja] = useState<"" | Mov["hoja"]>("");
  const [por, setPor] = useState<"op" | "dest">("op");
  const [persona, setPersona] = useState<{ id: string; nombre: string } | null>(null);
  const [texto, setTexto] = useState("");
  const [visibles, setVisibles] = useState(POR_PAGINA);
  const [verArchivos, setVerArchivos] = useState(false);
  const inputArchivo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let vigente = true;
    setError("");
    api.fichasSuprema(filtro).then((d: any) => vigente && setData(d)).catch((e) => vigente && setError(e.message || "No se pudo cargar."));
    return () => { vigente = false; };
  }, [filtro]);
  useEffect(() => setVisibles(POR_PAGINA), [hoja, por, persona, texto, data]);

  async function subir(archivo: File | undefined) {
    if (!archivo) return;
    setSubiendo(true);
    setError("");
    setResultado(null);
    try {
      const r = await api.importarFichasSuprema(archivo);
      setResultado(r);
      setPersona(null);
      setTexto("");
      setHoja("");
      setFiltro({ clubId: r.clubId, desde: r.desde, hasta: r.hasta });
    } catch (e: any) {
      setError(e.message || "No se pudo importar el archivo.");
    } finally {
      setSubiendo(false);
      if (inputArchivo.current) inputArchivo.current.value = ""; // permite elegir de nuevo el mismo archivo
    }
  }

  // Con un solo archivo se borra ese; con varios, se abre la lista para elegir cuál.
  function borrarImportacion() {
    if (data.imports.length === 1) borrar(data.imports[0]);
    else setVerArchivos((v) => !v);
  }

  async function borrar(imp: any) {
    // Un movimiento repetido queda guardado con el primer archivo que lo trajo: borrar ese también lo saca de los posteriores.
    const compartido = data.imports.some((o: any) => o.club_id === imp.club_id && o.created_at > imp.created_at && o.repetidos > 0 && o.desde <= imp.hasta && o.hasta >= imp.desde);
    const aviso = compartido ? " Otro archivo que subiste después repetía movimientos de estas fechas: si los querés conservar, volvé a subir ese otro archivo después de borrar." : "";
    if (!(await confirmDialog(`¿Borrar la importación ${imp.archivo ? `"${imp.archivo}"` : ""} (${imp.club_nombre}, ${dateShort(imp.desde)} al ${dateShort(imp.hasta)})? Se borran de esta sección los ${imp.nuevos} movimientos que entraron con ese archivo. No cambia ningún saldo del panel, y podés volver a subirlo.${aviso}`, { danger: true }))) return;
    setError("");
    try {
      await api.quitarFichasSuprema(imp.id);
      setResultado(null);
      setPersona(null);
      setVerArchivos(false);
      setFiltro({});
    } catch (e: any) {
      setError(e.message || "No se pudo borrar.");
    }
  }

  const todos: Mov[] = useMemo(() => data?.movimientos ?? [], [data]);
  const deHoja = useMemo(() => todos.filter((m) => !hoja || m.hoja === hoja), [todos, hoja]);
  const grupos = useMemo(() => agrupar(deHoja, por), [deHoja, por]);
  const lista = useMemo(() => {
    const t = sinAcentos(texto.trim());
    return deHoja.filter(
      (m) =>
        (!persona || (por === "op" ? m.op_id : m.dest_id) === persona.id) &&
        (!t || [m.op_nombre, m.op_id, m.dest_nombre, m.dest_id].some((x) => sinAcentos(x).includes(t)))
    );
  }, [deHoja, persona, por, texto]);

  // Las fichas entran o salen del club solo cuando opera un manager; entre agentes y jugadores cambian de manos adentro.
  const delClub = todos.filter((m) => m.op_rol === "MANAGER");
  const deAgentes = todos.filter((m) => m.op_rol !== "MANAGER");
  const netoClub = suma(delClub, "DESCARGA") - suma(delClub, "CARGA");
  const clubes: [string, string][] = [...new Map<string, string>((data?.imports ?? []).map((i: any) => [i.club_id, i.club_nombre] as [string, string]))];
  const totalGrupos = { carga: suma(deHoja, "CARGA"), descarga: suma(deHoja, "DESCARGA") };

  const botonSubir = (
    <>
      <input ref={inputArchivo} type="file" accept=".xlsx" hidden onChange={(e) => subir(e.target.files?.[0])} />
      <button className="btn" disabled={subiendo} onClick={() => inputArchivo.current?.click()}>{subiendo ? "Importando..." : "Importar Excel"}</button>
    </>
  );

  return (
    <div>
      <div className="topbar">
        <div>
          <h2>Fichas Suprema <Ayuda>Cargas y descargas de fichas del reporte del club de Suprema (hojas Manager Trade Record y Manager Credit Record). Es solo para ver:
            no cambia saldos, cierres ni los movimientos del panel. Si subís dos veces el mismo archivo, o uno con fechas que se superponen, los movimientos repetidos no se duplican.</Ayuda></h2>
          <Contexto chips={[data?.clubId && { texto: clubes.find(([id]) => id === data.clubId)?.[1] ?? "" }, { texto: "Solo consulta: no toca saldos" }]} />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {data?.imports.length > 0 && (
            <button className="btn danger" disabled={subiendo} aria-expanded={data.imports.length > 1 ? verArchivos : undefined} onClick={borrarImportacion}>Borrar importación</button>
          )}
          {botonSubir}
        </div>
      </div>

      {error && <div className="error mt-4">{error}</div>}
      {resultado && (
        <div className="mt-4">
          <Aviso>
            {resultado.nuevos > 0
              ? `${resultado.clubNombre}, ${dateShort(resultado.desde)} al ${dateShort(resultado.hasta)}: ${resultado.nuevos === 1 ? "entró 1 movimiento nuevo" : `entraron ${resultado.nuevos} movimientos nuevos`}${resultado.repetidos ? ` y ${resultado.repetidos} ya estaban` : ""}.`
              : resultado.repetidos > 0
                ? `No hay nada nuevo: los ${resultado.repetidos} movimientos de ese archivo ya estaban importados.`
                : "El archivo no trae cargas ni descargas."}
          </Aviso>
          {resultado.avisos.map((a: string) => <Aviso key={a} tipo="warn">{a}</Aviso>)}
        </div>
      )}

      {verArchivos && data?.imports.length > 1 && (
        <div className="panel mt-4">
          <h3>¿Qué importación querés borrar?</h3>
          <div style={{ overflowX: "auto" }}>
            <table className="saldos-table">
              <thead><tr><th>Archivo</th><th>Club</th><th>Fechas</th><th className="num">Movimientos</th><th>Subido</th><th></th></tr></thead>
              <tbody>
                {data.imports.map((i: any) => (
                  <tr key={i.id}>
                    <td>{i.archivo || "—"}</td>
                    <td>{i.club_nombre}</td>
                    <td className="money">{dateShort(i.desde)} al {dateShort(i.hasta)}</td>
                    <td className="num">{i.nuevos}</td>
                    <td className="money muted">{dateTime(i.created_at)}</td>
                    <td className="num"><button className="btn danger small" onClick={() => borrar(i)}>Borrar</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!data ? (
        !error && <div className="panel mt-4"><Loading /></div>
      ) : data.imports.length === 0 ? (
        <div className="panel mt-4">
          <h3>Todavía no hay nada importado</h3>
          <div className="muted">Bajá de Suprema el Excel del club y subilo con "Importar Excel". Se leen solo las hojas Manager Trade Record y Manager Credit Record.</div>
        </div>
      ) : (
        <>
          <div className="flex items-end gap-3 flex-wrap mt-4 mb-4">
            {clubes.length > 1 && (
              <div className="field m-0">
                <label>Club</label>
                <select value={data.clubId} onChange={(e) => { setPersona(null); setFiltro({ clubId: e.target.value }); }}>
                  {clubes.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}
                </select>
              </div>
            )}
            <div className="field m-0">
              <label>Desde</label>
              <input type="date" value={data.desde} max={data.hasta} onChange={(e) => e.target.value && setFiltro({ clubId: data.clubId, desde: e.target.value, hasta: data.hasta })} />
            </div>
            <div className="field m-0">
              <label>Hasta</label>
              <input type="date" value={data.hasta} min={data.desde} onChange={(e) => e.target.value && setFiltro({ clubId: data.clubId, desde: data.desde, hasta: e.target.value })} />
            </div>
          </div>

          <div className="stat-row mb-4">
            <div className="stat-card">
              <div className="l">El club cargó</div>
              <div className="v"><Cifra texto={fichas(suma(delClub, "CARGA"))} /></div>
              <div className="s">fichas que mandaron los managers</div>
            </div>
            <div className="stat-card">
              <div className="l">El club descargó</div>
              <div className="v"><Cifra texto={fichas(suma(delClub, "DESCARGA"))} /></div>
              <div className="s">fichas que retiraron los managers</div>
            </div>
            <div className="stat-card">
              <div className="l">Neto del club</div>
              <div className={`v ${colorNeto(netoClub)}`}><Cifra texto={neto(netoClub)} /></div>
              <div className="s">{netoClub >= 0 ? "fichas que volvieron al club" : "fichas que salieron del club"}</div>
            </div>
            <div className="stat-card">
              <div className="l">Entre agentes y jugadores</div>
              <div className="v"><Cifra texto={String(deAgentes.length)} /></div>
              <div className="s">movimientos · cargaron {fichas(suma(deAgentes, "CARGA"))} · descargaron {fichas(suma(deAgentes, "DESCARGA"))}</div>
            </div>
          </div>

          <div className="panel mb-4">
            <div className="flex items-center gap-3 flex-wrap mb-3">
              <div className="seg" style={{ maxWidth: "100%", overflowX: "auto", flexShrink: 1 }}>
                {(["", "TRADE", "CREDIT"] as const).map((h) => (
                  <button key={h} className={hoja === h ? "on" : ""} onClick={() => { setHoja(h); setPersona(null); }}>
                    {h ? HOJA[h] : "Todo"}<span className="n">{h ? todos.filter((m) => m.hoja === h).length : todos.length}</span>
                  </button>
                ))}
              </div>
              <div className="seg">
                <button className={por === "op" ? "on" : ""} onClick={() => { setPor("op"); setPersona(null); }}>Quién operó</button>
                <button className={por === "dest" ? "on" : ""} onClick={() => { setPor("dest"); setPersona(null); }}>A quién</button>
              </div>
            </div>
            {grupos.length === 0 ? (
              <div className="muted">No hay movimientos en esas fechas.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="saldos-table">
                  <thead>
                    <tr><th>{por === "op" ? "Quién operó" : "A quién"}</th><th className="num">Carga</th><th className="num">Descarga</th><th className="num">Neto</th><th className="num">Mov.</th></tr>
                  </thead>
                  <tbody>
                    {grupos.map((g) => {
                      const sel = persona?.id === g.id;
                      return (
                        <tr key={g.id} className="row-click" style={{ cursor: "pointer", background: sel ? "var(--accent-soft)" : undefined }} onClick={() => setPersona(sel ? null : { id: g.id, nombre: g.nombre })}>
                          <td><b>{g.nombre}</b> <span className="muted text-xs">{[g.rol, g.id].filter(Boolean).join(" · ")}</span></td>
                          <td className="num">{fichas(g.carga)}</td>
                          <td className="num">{fichas(g.descarga)}</td>
                          <td className={`num money ${colorNeto(g.descarga - g.carga)}`}><b>{neto(g.descarga - g.carga)}</b></td>
                          <td className="num muted">{g.n}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="fw-bold">
                      <td>Total</td><td className="num">{fichas(totalGrupos.carga)}</td><td className="num">{fichas(totalGrupos.descarga)}</td>
                      <td className="num money">{neto(totalGrupos.descarga - totalGrupos.carga)}</td><td className="num">{deHoja.length}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
            <div className="saldo-sub m-0 mt-3" style={{ whiteSpace: "normal" }}>Neto = descarga − carga, en fichas. Tocá una fila para ver solo sus movimientos.</div>
          </div>

          <div className="panel mb-4">
            <div className="flex items-center gap-3 flex-wrap mb-3">
              <h3 className="m-0">Movimientos</h3>
              {persona && <button className="btn secondary small" onClick={() => setPersona(null)}>{persona.nombre} ✕</button>}
              <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar nombre o ID" aria-label="Buscar nombre o ID" style={{ flex: "1 1 180px", maxWidth: 280 }} />
              <button className="btn secondary small" disabled={lista.length === 0} onClick={() => exportCsv(`fichas-suprema-${data.desde}-a-${data.hasta}.csv`, lista.map((m) => ({
                Fecha: m.fecha, Hoja: HOJA[m.hoja], Tipo: m.tipo === "CARGA" ? "Carga" : "Descarga", Fichas: m.monto.toFixed(2).replace(".", ","), "Quién operó": m.op_nombre, "ID quién operó": m.op_id, Rol: ROL[m.op_rol], "A quién": m.dest_nombre, "ID a quién": m.dest_id,
              })), ";")}>Exportar CSV</button>
            </div>
            {lista.length === 0 ? (
              <div className="muted">No hay movimientos con esos filtros.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="saldos-table">
                  <thead><tr><th>Fecha</th><th>Tipo</th><th className="num">Fichas</th><th>Quién operó</th><th>A quién</th></tr></thead>
                  <tbody>
                    {lista.slice(0, visibles).map((m) => (
                      <tr key={m.id}>
                        <td className="money muted">{fechaHora(m.fecha)}</td>
                        <td><span className={`pill ${m.tipo === "CARGA" ? "r" : "g"}`}>{m.tipo === "CARGA" ? "Carga" : "Descarga"}</span></td>
                        <td className="num"><b>{fichas(m.monto)}</b></td>
                        <td>{m.op_nombre} <span className="muted text-xs">{ROL[m.op_rol]}</span></td>
                        <td>{m.dest_nombre}{m.op_id === m.dest_id && <span className="muted text-xs"> su propia cuenta</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {lista.length > visibles && <button className="btn secondary small mt-3" onClick={() => setVisibles((v) => v + POR_PAGINA)}>Ver más ({lista.length - visibles})</button>}
          </div>
        </>
      )}
    </div>
  );
}
