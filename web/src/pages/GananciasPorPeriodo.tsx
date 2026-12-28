import { useEffect, useState } from "react";
import { api } from "../api";
import { usd, dateShort } from "../fmt";
import Modal from "../components/Modal";
import { useConfirmDialog } from "../components/ConfirmProvider";
import Loading from "../components/Loading";
import Cifra from "../components/Cifra";
import { Contexto } from "../components/Identidad";

// Recreación de las pestañas GANANCIAS_POR_PERIODO + AJUSTES EXTRAORDINARIOS de la planilla
// (15/09/2026). Un período agrupa semanas ya cerradas bajo un nombre ("Agosto 2026") y, al
// cerrarlo, congela los números — ganancia operativa (ya sale de nuestros propios cierres),
// retiros/gastos/ingresos de Cuentas de socios en ese rango de fechas, y una cuota de cada
// ajuste extraordinario todavía activo (pérdidas/retenciones que se amortizan de a poco contra
// la ganancia de DigiPlayers).

export default function GananciasPorPeriodo() {
  const { confirmDialog, alertDialog } = useConfirmDialog();
  const [periodos, setPeriodos] = useState<any[] | null>(null);
  const [ajustes, setAjustes] = useState<any[] | null>(null);
  const [error, setError] = useState("");
  const [showNuevoPeriodo, setShowNuevoPeriodo] = useState(false);
  const [showDetalle, setShowDetalle] = useState<string | null>(null);
  const [showNuevoAjuste, setShowNuevoAjuste] = useState(false);
  const [showEditarAjuste, setShowEditarAjuste] = useState<any | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showRevision, setShowRevision] = useState<string | null>(null);

  function refresh() {
    setError("");
    api.periodos().then(setPeriodos).catch((e) => setError(e.message));
    api.ajustesExtraordinarios().then(setAjustes).catch(() => {});
  }

  useEffect(() => {
    refresh();
  }, []);

  // Cerrar pasa siempre por la revisión previa (RevisionCierre), que es la que cierra.
  function cerrar(p: any) {
    setShowRevision(p.id);
  }

  async function reabrir(p: any) {
    if (!(await confirmDialog(`¿Reabrir el período "${p.name}"? Le devuelve la cuota consumida a cada ajuste que tocó. Solo hacé esto en orden — del más nuevo cerrado hacia atrás.`))) return;
    setBusy(p.id);
    try {
      await api.reabrirPeriodo(p.id);
      refresh();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo reabrir el período.");
    } finally {
      setBusy(null);
    }
  }

  async function eliminarPeriodo(p: any) {
    if (!(await confirmDialog(`¿Eliminar el período "${p.name}"? No se puede deshacer.`))) return;
    setBusy(p.id);
    try {
      await api.eliminarPeriodo(p.id);
      refresh();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo eliminar el período.");
    } finally {
      setBusy(null);
    }
  }

  async function eliminarAjuste(a: any) {
    if (!(await confirmDialog(`¿Eliminar el ajuste "${a.descripcion}"? No se puede deshacer.`))) return;
    setBusy(a.id);
    try {
      await api.eliminarAjusteExtraordinario(a.id);
      refresh();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo eliminar el ajuste.");
    } finally {
      setBusy(null);
    }
  }

  if (error) {
    return (
      <div className="error">
        No se pudo cargar Ganancias por período: {error}
        <div className="mt-3">
          <button className="btn secondary small" onClick={refresh}>Reintentar</button>
        </div>
      </div>
    );
  }
  if (!periodos || !ajustes) return <Loading />;

  return (
    <div className="mt-4">
      <div className="topbar">
        <div>
          <Contexto
            chips={[
              { texto: `${periodos.length} período${periodos.length === 1 ? "" : "s"} · ${periodos.filter((p) => p.status === "CERRADO").length} cerrado${periodos.filter((p) => p.status === "CERRADO").length === 1 ? "" : "s"}` },
              periodos.some((p) => p.status === "ABIERTO") && {
                texto: `Abierto: ${periodos.filter((p) => p.status === "ABIERTO").map((p) => p.name).join(", ")}`,
                tono: "alerta",
              },
            ]}
          />
          <div className="muted mt-3" style={{ maxWidth: 820 }}>
            Agrupá semanas ya cerradas bajo un nombre (ej. "Agosto 2026") para ver la ganancia neta de ese tramo --
            descontando retiros, gastos y las cuotas de ajustes extraordinarios pendientes. "Ganancia operativa" acá
            es exactamente la misma cuenta (cierres + bancados) que ya ves en la pestaña "Resumen" de arriba, para
            esas mismas semanas. Al cerrar un período, los números quedan congelados como foto histórica.
          </div>
        </div>
        <button className="btn" onClick={() => setShowNuevoPeriodo(true)}>+ Nuevo período</button>
      </div>

      <div className="panel">
        <h3>Períodos</h3>
        {periodos.length === 0 ? (
          <div className="muted">Todavía no hay ningún período creado.</div>
        ) : (
          <table>
            <thead>
              <tr><th>Nombre</th><th>Semanas</th><th>Estado</th><th className="num">Ganancia neta final</th><th>Cerrado</th><th></th></tr>
            </thead>
            <tbody>
              {periodos.map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong></td>
                  <td>{p.semanas?.length ?? 0}</td>
                  <td><span className={`badge ${p.status === "CERRADO" ? "pos" : "neutral"}`}>{p.status === "CERRADO" ? "Cerrado" : "Abierto"}</span></td>
                  <td className="num">{p.ganancia_neta_final !== null ? <span className={Number(p.ganancia_neta_final) >= 0 ? "pos" : "neg"}>{usd(p.ganancia_neta_final)}</span> : <span className="muted">—</span>}</td>
                  <td className="muted text-xs">{p.closed_at ? dateShort(p.closed_at) : "—"}</td>
                  <td className="row-actions">
                    <button className="btn secondary small" onClick={() => setShowDetalle(p.id)}>Ver</button>
                    {p.status === "ABIERTO" ? (
                      <button className="btn secondary small" disabled={busy === p.id} onClick={() => cerrar(p)}>{busy === p.id ? "..." : "Cerrar"}</button>
                    ) : (
                      <button className="btn secondary small" disabled={busy === p.id} onClick={() => reabrir(p)}>{busy === p.id ? "..." : "Reabrir"}</button>
                    )}
                    <button
                      className="btn secondary small"
                      disabled={busy === p.id}
                      onClick={() => eliminarPeriodo(p)}
                      style={{ color: "var(--red)" }}
                    >
                      {busy === p.id ? "..." : "Eliminar"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="panel">
        <div className="topbar mb-3">
          <h3 className="m-0">Ajustes extraordinarios</h3>
          <button className="btn secondary small" onClick={() => setShowNuevoAjuste(true)}>+ Nuevo ajuste</button>
        </div>
        <div className="muted text-xs mb-3">
          Pérdidas o retenciones extraordinarias (fichas confiscadas, retención de club, etc.). La parte de DigiPlayers se
          descuenta de a cuotas contra la ganancia de los próximos períodos que se vayan cerrando; la parte de cada
          supervisor/agente a cargo se le descuenta de su cuenta corriente de a cuotas, una en cada cierre semanal que
          se le aplica.
        </div>
        {ajustes.length === 0 ? (
          <div className="muted">No hay ajustes extraordinarios cargados.</div>
        ) : (
          <table>
            <thead>
              <tr><th>Fecha</th><th>Tipo</th><th>Descripción</th><th>DigiPlayers (cuota por período)</th><th>Supervisores / agentes (cuota por cierre semanal)</th><th>Estado</th><th></th></tr>
            </thead>
            <tbody>
              {ajustes.map((a) => {
                const dpActivo = a.estado === "ACTIVO" && Number(a.absorbe_digiplayers) > 0;
                const personasPendientes = (a.cargos ?? []).some((c: any) => c.cuotas_aplicadas < c.cuotas);
                const activo = dpActivo || personasPendientes;
                return (
                <tr key={a.id}>
                  <td>{dateShort(a.occurred_at)}</td>
                  <td>{a.tipo}</td>
                  <td style={{ maxWidth: 280 }} title={a.descripcion}>{a.descripcion}</td>
                  <td className="text-xs">
                    {Number(a.absorbe_digiplayers) > 0 ? (
                      <>
                        <div><span className="money">{usd(a.absorbe_digiplayers)}</span> <span className="muted">· {a.periodos_aplicados}/{a.periodos_totales} períodos</span></div>
                        <div className="muted">{dpActivo ? <>próxima <b>{usd(a.proximaCuota)}</b></> : "terminado"}</div>
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="text-xs">
                    {a.cargos?.length ? (
                      a.cargos.map((c: any) => (
                        <div key={c.id} title={`Descontado hasta ahora: ${usd(c.descontado)}`} style={{ marginBottom: 2 }}>
                          <div>{c.cuenta_nombre} <span className="money">{usd(c.monto)}</span> <span className="muted">· {c.cuotas_aplicadas}/{c.cuotas} cierres</span></div>
                          <div className="muted">{c.cuotas_aplicadas < c.cuotas ? <>próxima <b>{usd(c.proximaCuota)}</b></> : "terminado"}</div>
                        </div>
                      ))
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td><span className={`badge ${activo ? "neutral" : "pos"}`}>{activo ? "Activo" : "Finalizado"}</span></td>
                  <td className="row-actions">
                    <button className="btn secondary small" onClick={() => setShowEditarAjuste(a)}>Editar</button>
                    <button
                      className="btn secondary small"
                      disabled={busy === a.id}
                      onClick={() => eliminarAjuste(a)}
                      style={{ color: "var(--red)" }}
                    >
                      {busy === a.id ? "..." : "Eliminar"}
                    </button>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {showNuevoPeriodo && (
        <Modal title="Nuevo período" onClose={() => setShowNuevoPeriodo(false)} wide>
          <NuevoPeriodoForm
            onDone={() => {
              setShowNuevoPeriodo(false);
              refresh();
            }}
          />
        </Modal>
      )}

      {showDetalle && (
        <Modal title="Detalle del período" onClose={() => setShowDetalle(null)} wide>
          <PeriodoDetalle id={showDetalle} onChanged={refresh} />
        </Modal>
      )}

      {showRevision && (
        <Modal title="Revisión antes de cerrar" onClose={() => setShowRevision(null)} wide>
          <RevisionCierre
            id={showRevision}
            onCerrado={() => {
              setShowRevision(null);
              refresh();
            }}
          />
        </Modal>
      )}

      {showNuevoAjuste && (
        <Modal title="Nuevo ajuste extraordinario" onClose={() => setShowNuevoAjuste(false)}>
          <AjusteForm
            onDone={() => {
              setShowNuevoAjuste(false);
              refresh();
            }}
          />
        </Modal>
      )}

      {showEditarAjuste && (
        <Modal title="Editar ajuste extraordinario" onClose={() => setShowEditarAjuste(null)}>
          <AjusteForm
            ajuste={showEditarAjuste}
            onDone={() => {
              setShowEditarAjuste(null);
              refresh();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

function ResumenPreview({ preview }: { preview: any }) {
  if (!preview) return null;
  return (
    <div className="kpi-grid mt-3">
      <div className="kpi-card">
        <div className="label">Ganancia cierres</div>
        <div className="value">{usd(preview.gananciaCierres)}</div>
      </div>
      <div className="kpi-card">
        <div className="label">Ganancia bancados</div>
        <div className="value">{usd(preview.gananciaBancados)}</div>
      </div>
      <div className="kpi-card">
        <div className="label">Ganancia operativa (cierres + bancados)</div>
        <div className="value">{usd(preview.gananciaOperativa)}</div>
      </div>
      <div className="kpi-card">
        <div className="label">Retiros</div>
        <div className="value">{usd(preview.retiros)}</div>
      </div>
      <div className="kpi-card">
        <div className="label">Gastos operativos</div>
        <div className="value">{usd(preview.gastos)}</div>
      </div>
      <div className="kpi-card">
        <div className="label">Ingresos/ajustes</div>
        <div className="value">{usd(preview.ingresosAjustes)}</div>
      </div>
      <div className="kpi-card">
        <div className="label">Ganancia antes de ajustes DP</div>
        <div className="value">{usd(preview.gananciaAntesAjustesDp)}</div>
      </div>
      <div className="kpi-card">
        <div className="label">Ajustes extraordinarios DP</div>
        <div className="value">{usd(preview.ajustesExtraordinariosDp)}</div>
        {preview.ajustesExtraordinariosDetalle?.length > 0 && (
          <div className="muted text-2xs mt-1">
            {preview.ajustesExtraordinariosDetalle.map((d: any) => (
              <div key={d.id}>{d.descripcion}: {usd(d.cuota)}</div>
            ))}
          </div>
        )}
      </div>
      <div className="kpi-card">
        <div className="label">Ganancia neta final</div>
        <div className={`value ${Number(preview.gananciaNetaFinal) >= 0 ? "pos" : "neg"}`}><Cifra texto={usd(preview.gananciaNetaFinal)} /></div>
      </div>
    </div>
  );
}

function NuevoPeriodoForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [semanas, setSemanas] = useState<any[] | null>(null);
  const [seleccionadas, setSeleccionadas] = useState<string[]>([]);
  const [preview, setPreview] = useState<any | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.semanasDisponiblesPeriodo().then(setSemanas).catch(() => setSemanas([]));
  }, []);

  useEffect(() => {
    if (seleccionadas.length === 0) {
      setPreview(null);
      return;
    }
    api.previewPeriodo(seleccionadas).then(setPreview).catch(() => setPreview(null));
  }, [seleccionadas.join(",")]);

  function toggleSemana(ws: string) {
    setSeleccionadas((prev) => (prev.includes(ws) ? prev.filter((x) => x !== ws) : [...prev, ws]));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!name.trim()) return setMsg({ ok: false, text: "El nombre es obligatorio." });
    if (seleccionadas.length === 0) return setMsg({ ok: false, text: "Elegí al menos una semana." });
    setLoading(true);
    try {
      await api.crearPeriodo(name.trim(), seleccionadas);
      onDone();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo crear el período." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="field">
        <label>Nombre del período</label>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej: Agosto 2026" />
      </div>
      <div className="field">
        <label>Semanas (elegí las que forman este período)</label>
        {!semanas ? (
          <div className="muted">Cargando semanas...</div>
        ) : semanas.length === 0 ? (
          <div className="muted">No hay semanas con cierres cargados todavía.</div>
        ) : (
          <>
            <div className="flex gap-2 mb-2">
              <button type="button" className="btn secondary small" onClick={() => setSeleccionadas(semanas.map((s) => s.week_start))}>
                Seleccionar todas
              </button>
              <button type="button" className="btn secondary small" onClick={() => setSeleccionadas([])}>
                Deseleccionar todas
              </button>
            </div>
          <div className="p-2" style={{ maxHeight: 220, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 8 }}>
            {semanas.map((s) => (
              <label className="flex items-center gap-2 py-1 px-0 cursor-pointer" key={s.week_start}>
                <input type="checkbox" checked={seleccionadas.includes(s.week_start)} onChange={() => toggleSemana(s.week_start)} />
                {dateShort(s.week_start)} al {dateShort(s.week_end)}
              </label>
            ))}
          </div>
          </>
        )}
      </div>

      <ResumenPreview preview={preview} />

      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button className="btn mt-3" disabled={loading}>{loading ? "Creando..." : "Crear período"}</button>
    </form>
  );
}

function PeriodoDetalle({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { confirmDialog, alertDialog } = useConfirmDialog();
  const [periodo, setPeriodo] = useState<any | null>(null);
  const [preview, setPreview] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [revisando, setRevisando] = useState(false);

  function load() {
    api.periodoDetalle(id).then((p) => {
      setPeriodo(p);
      if (p.status === "ABIERTO" && p.semanas?.length) {
        api.previewPeriodo(p.semanas).then(setPreview).catch(() => setPreview(null));
      }
    });
  }

  useEffect(() => {
    load();
  }, [id]);

  if (!periodo) return <Loading />;

  function cerrar() {
    setRevisando(true);
  }

  async function reabrir() {
    if (!(await confirmDialog(`¿Reabrir "${periodo.name}"?`))) return;
    setBusy(true);
    try {
      await api.reabrirPeriodo(id);
      load();
      onChanged();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo reabrir el período.");
    } finally {
      setBusy(false);
    }
  }

  const cerrado = periodo.status === "CERRADO";
  const numeros = cerrado
    ? {
        gananciaOperativa: periodo.ganancia_operativa,
        gananciaCierres: periodo.ganancia_cierres,
        gananciaBancados: periodo.ganancia_bancados,
        retiros: periodo.retiros,
        gastos: periodo.gastos,
        ingresosAjustes: periodo.ingresos_ajustes,
        gananciaAntesAjustesDp: periodo.ganancia_antes_ajustes_dp,
        ajustesExtraordinariosDp: periodo.ajustes_extraordinarios_dp,
        ajustesExtraordinariosDetalle: periodo.ajustesAplicados?.map((a: any) => ({ id: a.id, descripcion: a.descripcion, cuota: a.amount })),
        gananciaNetaFinal: periodo.ganancia_neta_final,
      }
    : preview;

  return (
    <div>
      <div className="topbar mb-1">
        <div>
          <h3 className="m-0">{periodo.name}</h3>
          <span className={`badge ${cerrado ? "pos" : "neutral"}`}>{cerrado ? "Cerrado" : "Abierto"}</span>
        </div>
        {cerrado ? (
          <button className="btn secondary small" disabled={busy} onClick={reabrir}>{busy ? "..." : "Reabrir"}</button>
        ) : (
          <button className="btn small" disabled={busy} onClick={cerrar}>{busy ? "..." : "Cerrar período"}</button>
        )}
      </div>

      <ResumenPreview preview={numeros} />

      <SueldoManos
        sueldo={cerrado ? periodo.sueldoManos : null}
        previa={!cerrado ? preview?.sueldoManos : null}
        gananciaNetaFinal={numeros?.gananciaNetaFinal}
        onChanged={() => {
          load();
          onChanged();
        }}
      />

      {revisando && (
        <Modal title="Revisión antes de cerrar" onClose={() => setRevisando(false)} wide>
          <RevisionCierre
            id={id}
            onCerrado={() => {
              setRevisando(false);
              load();
              onChanged();
            }}
          />
        </Modal>
      )}

      <h4 className="mt-5">Detalle por semana y club</h4>
      {periodo.detalle?.length === 0 ? (
        <div className="muted">Sin cierres en las semanas elegidas.</div>
      ) : (
        <table>
          <thead><tr><th>Semana</th><th>Club</th><th>Tipo</th><th className="num">Ganancia</th></tr></thead>
          <tbody>
            {periodo.detalle?.map((d: any, i: number) => (
              <tr key={i}>
                <td>{dateShort(d.week_start)} al {dateShort(d.week_end)}</td>
                <td>{d.club_name}</td>
                <td className="muted">{d.tipo === "BANCADO" ? "Bancado" : "Cierre"}</td>
                <td className="num money">{usd(d.ganancia)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// Revisión antes de cerrar (03/11/2026, pedido de Leo): muestra lo que se va a congelar y los
// chequeos del backend (revisionCierrePeriodo). Una alerta no bloquea: pide tildar que se revisó.
function RevisionCierre({ id, onCerrado }: { id: string; onCerrado: () => void }) {
  const { alertDialog } = useConfirmDialog();
  const [data, setData] = useState<any | null>(null);
  const [error, setError] = useState("");
  const [revisado, setRevisado] = useState(false);
  const [cerrando, setCerrando] = useState(false);

  useEffect(() => {
    api.revisionCierrePeriodo(id).then(setData).catch((e) => setError(e.message || "No se pudo armar la revisión."));
  }, [id]);

  if (error) return <div className="error">{error}</div>;
  if (!data) return <Loading />;

  const alertas = data.chequeos.filter((c: any) => c.estado === "ALERTA").length;
  const s = data.numeros.sueldoManos;

  async function cerrar() {
    setCerrando(true);
    try {
      await api.cerrarPeriodo(id);
      onCerrado();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo cerrar el período.");
    } finally {
      setCerrando(false);
    }
  }

  return (
    <div>
      <h3 className="m-0">{data.periodo.name}</h3>
      <div className="muted text-xs mt-1">
        Esto es lo que va a quedar congelado al cerrar. Todavía no se guardó nada.
      </div>

      <ResumenPreview preview={data.numeros} />

      <div className="kpi-grid mt-3">
        <div className="kpi-card">
          <div className="label">Sueldo Manos</div>
          <div className="value">{usd(s.sueldo)}</div>
          <div className="muted text-2xs mt-1">{s.aplicaMinimo ? "mínimo de US$ 400" : "10% de la ganancia neta final"}</div>
        </div>
        <div className="kpi-card">
          <div className="label">Ganancia disponible para socios</div>
          <div className={`value ${Number(s.gananciaDisponibleSocios) >= 0 ? "pos" : "neg"}`}><Cifra texto={usd(s.gananciaDisponibleSocios)} /></div>
        </div>
      </div>

      <h4 className="mt-5">Chequeos {alertas > 0 ? <span className="badge neg">{alertas} con alertas</span> : <span className="badge pos">Todo bien</span>}</h4>
      {data.chequeos.map((c: any) => (
        <div key={c.id} className="panel mt-2 p-3" style={{ borderLeft: `4px solid var(${c.estado === "OK" ? "--green" : "--red"})` }}>
          <div className="flex items-center gap-2">
            <span className={`badge ${c.estado === "OK" ? "pos" : "neg"}`}>{c.estado === "OK" ? "OK" : "Revisar"}</span>
            <strong>{c.titulo}</strong>
          </div>
          <div className="muted text-xs mt-2">{c.resumen}</div>
          {c.items.length > 0 && (
            <ul className="m-0 mt-2 pl-5 text-sm">
              {c.items.map((it: string, i: number) => <li key={i}>{it}</li>)}
            </ul>
          )}
        </div>
      ))}

      <h4 className="mt-5">Movimientos de socios que entran</h4>
      {data.movimientos.length === 0 ? (
        <div className="muted">Ninguno en el rango del período.</div>
      ) : (
        <table>
          <thead><tr><th>Fecha</th><th>Cuenta</th><th>Categoría</th><th>Concepto</th><th className="num">Monto</th></tr></thead>
          <tbody>
            {data.movimientos.map((m: any) => (
              <tr key={m.id}>
                <td>{dateShort(m.fecha)}</td>
                <td>{m.cuenta}</td>
                <td className="muted">{m.category === "GASTO" ? "Gasto" : m.category === "RETIRO" ? "Retiro" : "Ajuste"}</td>
                <td>{m.concept}</td>
                <td className={`num money ${m.category !== "AJUSTE" && m.amount < 0 ? "neg" : ""}`}>{usd(m.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div className="mt-4 flex items-center gap-3 flex-wrap">
        {alertas > 0 && (
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={revisado} onChange={(e) => setRevisado(e.target.checked)} />
            Revisé las alertas y quiero cerrar igual
          </label>
        )}
        <button className="btn" disabled={cerrando || (alertas > 0 && !revisado)} onClick={cerrar}>
          {cerrando ? "Cerrando..." : "Cerrar período"}
        </button>
      </div>
    </div>
  );
}

// Sueldo de Manos (03/11/2026): 10% de la ganancia neta final, mínimo US$ 400. Con el período
// abierto es solo una vista previa; al cerrarlo queda guardado como PENDIENTE y se paga desde acá
// (Juan lo paga en pesos: le baja la deuda, no mueve Wallet Manos). Ver repo/sueldoManos.ts.
const ESTADOS_SUELDO: Record<string, { texto: string; clase: string }> = {
  PENDIENTE: { texto: "Pendiente", clase: "neutral et-ate" },
  PAGADO: { texto: "Pagado", clase: "pos" },
  REVISAR_DIFERENCIA: { texto: "Revisar diferencia", clase: "neg" },
  REQUIERE_REVISION: { texto: "Requiere revisión", clase: "neg" },
};

function SueldoManos({ sueldo, previa, gananciaNetaFinal, onChanged }: { sueldo: any | null; previa: any | null; gananciaNetaFinal: any; onChanged: () => void }) {
  const { confirmDialog, alertDialog } = useConfirmDialog();
  const [pagando, setPagando] = useState(false);
  const [complemento, setComplemento] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!sueldo && !previa) return null;

  const base = sueldo ? Number(sueldo.base_calculo_usdt) : Number(previa.base);
  const importe = sueldo ? Number(sueldo.sueldo_usdt) : Number(previa.sueldo);
  const disponible = sueldo ? Number(sueldo.ganancia_disponible_socios) : Number(previa.gananciaDisponibleSocios);
  const neta = gananciaNetaFinal != null ? Number(gananciaNetaFinal) : base;
  const estado = sueldo ? ESTADOS_SUELDO[sueldo.estado] : null;
  const diezPorCiento = Math.round(base * 10) / 100;

  async function accion(fn: () => Promise<any>, pregunta?: string) {
    if (pregunta && !(await confirmDialog(pregunta))) return;
    setBusy(true);
    try {
      await fn();
      onChanged();
    } catch (err: any) {
      await alertDialog(err.message || "No se pudo completar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel mt-4">
      <div className="topbar mb-2">
        <h4 className="m-0">Sueldo de Manos</h4>
        {estado ? <span className={`badge ${estado.clase}`}>{estado.texto}</span> : <span className="badge neutral">Vista previa</span>}
      </div>
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="label">Ganancia neta final antes del sueldo</div>
          <div className="value">{usd(neta)}</div>
        </div>
        <div className="kpi-card">
          <div className="label">Sueldo Manos</div>
          <div className="value">{usd(importe)}</div>
          <div className="muted text-2xs mt-1">
            {sueldo?.regla_manual
              ? "Cargado a mano (antes de la regla automática)"
              : `10% = ${usd(diezPorCiento)}${diezPorCiento < 400 ? " → se aplica el mínimo de US$ 400" : ""}`}
          </div>
        </div>
        <div className="kpi-card">
          <div className="label">Ganancia disponible para socios</div>
          <div className={`value ${disponible >= 0 ? "pos" : "neg"}`}><Cifra texto={usd(disponible)} /></div>
          <div className="muted text-2xs mt-1">ganancia neta final − sueldo Manos</div>
        </div>
      </div>

      {!sueldo && (
        <div className="muted text-xs mt-2">
          Es una vista previa: el sueldo se genera como pendiente al cerrar el período.
        </div>
      )}

      {sueldo && (sueldo.estado === "PAGADO" || sueldo.equivalente_usdt != null) && (
        <div className="muted text-xs mt-2">
          {sueldo.fecha_pago && <>Pago del {dateShort(sueldo.fecha_pago)}</>}
          {sueldo.pesos_pagados != null && <> · ARS {Number(sueldo.pesos_pagados).toLocaleString("es-AR")} a {Number(sueldo.cotizacion_ars_usdt)} = {usd(sueldo.equivalente_usdt)}</>}
          {sueldo.estado === "PAGADO" && <> · {textoMedioPagado(sueldo)}</>}
        </div>
      )}

      {sueldo?.estado === "REVISAR_DIFERENCIA" && (
        <div className="error mt-3">
          Esperado {usd(sueldo.sueldo_usdt)} · ingresado {usd(sueldo.equivalente_usdt)} · diferencia{" "}
          {usd(Number(sueldo.equivalente_usdt) - Number(sueldo.sueldo_usdt))}. No se tocó la cuenta de Juan.
        </div>
      )}

      {sueldo?.estado === "REQUIERE_REVISION" && (
        <div className="error mt-3">
          El período se volvió a cerrar con otra ganancia ({usd(sueldo.revision_base_usdt)}). Con la regla el sueldo sería{" "}
          {usd(sueldo.revision_sueldo_usdt)} y se pagó {usd(sueldo.sueldo_usdt)}: diferencia{" "}
          {usd(Number(sueldo.revision_sueldo_usdt) - Number(sueldo.sueldo_usdt))}.
        </div>
      )}

      {sueldo?.observaciones && (
        <div className="muted text-2xs mt-2" style={{ whiteSpace: "pre-line" }}>{sueldo.observaciones}</div>
      )}

      {sueldo && (
        <div className="row-actions mt-3" style={{ justifyContent: "flex-start" }}>
          {(sueldo.estado === "PENDIENTE" || sueldo.estado === "REVISAR_DIFERENCIA") && (
            <button className="btn small" disabled={busy} onClick={() => setPagando(true)}>
              {sueldo.estado === "PENDIENTE" ? "Registrar pago" : "Corregir pago"}
            </button>
          )}
          {sueldo.estado === "REVISAR_DIFERENCIA" && (
            <button
              className="btn secondary small"
              disabled={busy}
              onClick={() =>
                accion(
                  () => api.aceptarDiferenciaSueldoManos(sueldo.id),
                  `¿Aceptar la diferencia? A Juan se le baja lo que pagó (${usd(sueldo.equivalente_usdt)}) y el sueldo queda pagado.`
                )
              }
            >
              Aceptar diferencia
            </button>
          )}
          {sueldo.estado === "REQUIERE_REVISION" && (
            <>
              <button
                className="btn secondary small"
                disabled={busy}
                onClick={() => accion(() => api.revisionSueldoManos(sueldo.id, { accion: "MANTENER" }), "¿Mantener el sueldo que ya se pagó como definitivo?")}
              >
                Mantener lo pagado
              </button>
              {Number(sueldo.revision_sueldo_usdt) > Number(sueldo.sueldo_usdt) && (
                <button className="btn small" disabled={busy} onClick={() => setComplemento(true)}>Registrar complemento</button>
              )}
            </>
          )}
        </div>
      )}

      {pagando && sueldo && (
        <Modal title={`Pago del sueldo de Manos · ${sueldo.period_name}`} onClose={() => setPagando(false)}>
          <PagoSueldoPartesForm
            esperado={Number(sueldo.sueldo_usdt)}
            onSubmit={async (d) => {
              const r = await api.pagarSueldoManos(sueldo.id, d);
              setPagando(false);
              onChanged();
              if (r.sueldo?.estado === "REVISAR_DIFERENCIA") {
                await alertDialog(`No coincide: esperado ${usd(r.esperado)}, ingresado ${usd(r.equivalente)} (diferencia ${usd(r.diferencia)}). Quedó en "Revisar diferencia" y no se tocó la cuenta de Juan.`);
              }
            }}
          />
        </Modal>
      )}

      {complemento && sueldo && (
        <Modal title={`Complemento del sueldo de Manos · ${sueldo.period_name}`} onClose={() => setComplemento(false)}>
          <PagoSueldoForm
            esperado={Math.round((Number(sueldo.revision_sueldo_usdt) - Number(sueldo.sueldo_usdt)) * 100) / 100}
            onSubmit={async (d) => {
              await api.revisionSueldoManos(sueldo.id, { accion: "AJUSTAR", fechaPago: d.fechaPago, pesos: d.pesos, cotizacion: d.cotizacion });
              setComplemento(false);
              onChanged();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

// Cómo quedó pagado un sueldo (para la línea debajo de los KPIs).
const NOMBRE_MEDIO_CORTO: Record<string, string> = { PESOS: "pesos de Juan", USDT: "USDT", CUENTA_MANOS: "cuenta socio de Manos", CUENTA_JUAN: "cuenta socio de Juan" };
function textoMedioPagado(s: any): string {
  const partes: any[] = Array.isArray(s.pago_partes) ? s.pago_partes : [];
  if (partes.length > 1) {
    return "repartido: " + partes.map((p) => `${NOMBRE_MEDIO_CORTO[p.medio] ?? p.medio} ${usd(p.monto)}${p.wallet_id ? " (salió de Wallet)" : ""}`).join(" + ");
  }
  const wallet = s.wallet_adjustment_id ? "salió de Wallet Manos" : "no movió Wallet Manos";
  switch (s.medio_pago) {
    case "USDT":
      return `pagado en USDT · ${wallet}`;
    case "CUENTA_MANOS":
      return `descontado de la cuenta socio de Manos · ${wallet}`;
    case "CUENTA_JUAN":
      return `descontado de la cuenta socio de Juan · ${wallet}`;
    default:
      return "bajó la deuda de Juan, no movió Wallet Manos";
  }
}

// Pago del sueldo en una o varias partes (10/11/2026, pedido de Leo, mockups 84 y 85): pesos de Juan, USDT (con el tilde de
// Wallet como en el resto del panel) o descontado de la cuenta socio de Manos o de Juan. Las partes tienen que sumar el
// sueldo; una sola parte en pesos funciona como siempre (si no coincide queda en "Revisar diferencia"). Ver repo/sueldoManos.ts.
type MedioPago = "PESOS" | "USDT" | "CUENTA_MANOS" | "CUENTA_JUAN";
const MEDIOS_PAGO: Record<MedioPago, { ic: string; titulo: string; color: string }> = {
  PESOS: { ic: "$", titulo: "Pesos · Juan paga en ARS", color: "#4493f8" },
  USDT: { ic: "₮", titulo: "USDT", color: "#3fb950" },
  CUENTA_MANOS: { ic: "M", titulo: "Cuenta socio Manos", color: "#c6a66b" },
  CUENTA_JUAN: { ic: "J", titulo: "Cuenta socio Juan", color: "#a371f7" },
};
const BOTONES_MEDIO: { key: MedioPago; texto: string }[] = [
  { key: "PESOS", texto: "$ Pesos" },
  { key: "USDT", texto: "₮ USDT" },
  { key: "CUENTA_MANOS", texto: "M Cuenta Manos" },
  { key: "CUENTA_JUAN", texto: "J Cuenta Juan" },
];
type Parte = { k: number; medio: MedioPago; monto: string; pesos: string; cotizacion: string; moverWallet: boolean };
const r2 = (n: number) => Math.round(n * 100) / 100;
function montoParte(p: Parte): number {
  if (p.medio === "PESOS") {
    const ps = Number(p.pesos);
    const c = Number(p.cotizacion);
    return ps > 0 && c > 0 ? r2(ps / c) : 0;
  }
  return Number(p.monto) > 0 ? r2(Number(p.monto)) : 0;
}

function PagoSueldoPartesForm({ esperado, onSubmit }: { esperado: number; onSubmit: (d: any) => Promise<void> }) {
  const [fechaPago, setFechaPago] = useState(new Date().toISOString().slice(0, 10));
  const [partes, setPartes] = useState<Parte[]>([{ k: 1, medio: "PESOS", monto: "", pesos: "", cotizacion: "", moverWallet: false }]);
  const [observaciones, setObservaciones] = useState("");
  const [cuentas, setCuentas] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.cuentasSocios().then(setCuentas).catch(() => {});
  }, []);

  const total = r2(partes.reduce((t, p) => t + montoParte(p), 0));
  const falta = r2(esperado - total);
  const completo = Math.abs(falta) <= 0.01;
  const soloPesos = partes.length === 1 && partes[0].medio === "PESOS";
  const cuentaDe = (n: string) => cuentas.find((x) => x.id === n || String(x.name).trim().toLowerCase() === n);

  function cambiar(k: number, cambios: Partial<Parte>) {
    setPartes((ps) => ps.map((p) => (p.k === k ? { ...p, ...cambios } : p)));
  }
  function agregar(medio: MedioPago) {
    const resto = falta > 0 ? String(falta) : "";
    setPartes((ps) => [...ps, { k: Math.max(0, ...ps.map((p) => p.k)) + 1, medio, monto: resto, pesos: "", cotizacion: "", moverWallet: medio === "USDT" }]);
  }
  function quitar(k: number) {
    setPartes((ps) => ps.filter((p) => p.k !== k));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    if (!fechaPago) return setMsg("La fecha de pago es obligatoria.");
    for (const [i, p] of partes.entries()) {
      if (p.medio === "PESOS" && !(Number(p.pesos) > 0 && Number(p.cotizacion) > 0)) return setMsg(`Parte ${i + 1}: completá los pesos y la cotización.`);
      if (p.medio !== "PESOS" && !(Number(p.monto) > 0)) return setMsg(`Parte ${i + 1}: el monto tiene que ser mayor a 0.`);
    }
    if (!soloPesos && !completo) return setMsg(falta > 0 ? `Faltan ${usd(falta)} para completar el sueldo.` : `Sobran ${usd(-falta)} sobre el sueldo.`);
    setLoading(true);
    try {
      await onSubmit({
        fechaPago,
        observaciones: observaciones.trim() || null,
        partes: partes.map((p) =>
          p.medio === "PESOS"
            ? { medio: p.medio, pesos: Number(p.pesos), cotizacion: Number(p.cotizacion) }
            : { medio: p.medio, monto: Number(p.monto), moverWallet: p.moverWallet }
        ),
      });
    } catch (err: any) {
      setMsg(err.message || "No se pudo registrar el pago.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="form-grid">
        <div className="field">
          <label>Fecha de pago</label>
          <input type="date" value={fechaPago} onChange={(e) => setFechaPago(e.target.value)} />
        </div>
        <div className="pp-esp">
          <small>Sueldo a pagar</small>
          <b>{usd(esperado)}</b>
        </div>
      </div>

      {partes.map((p) => {
        const m = MEDIOS_PAGO[p.medio];
        const monto = montoParte(p);
        const cuenta = p.medio === "CUENTA_MANOS" ? cuentaDe("manos") : p.medio === "CUENTA_JUAN" ? cuentaDe("juan") : null;
        return (
          <div key={p.k} className="pp-parte">
            <div className="pp-h">
              <span className="pp-ic" style={{ background: m.color }}>{m.ic}</span>
              <b>{m.titulo}</b>
              <span className="pp-m">{usd(monto)}</span>
              {partes.length > 1 && (
                <button type="button" className="pp-x" title="Quitar esta parte" onClick={() => quitar(p.k)}>✕</button>
              )}
            </div>
            {p.medio === "PESOS" ? (
              <>
                <div className="form-grid">
                  <div className="field">
                    <label>Pesos pagados (ARS)</label>
                    <input type="number" step="0.01" min="0" value={p.pesos} onChange={(e) => cambiar(p.k, { pesos: e.target.value })} />
                  </div>
                  <div className="field">
                    <label>Cotización ARS/USDT</label>
                    <input type="number" step="0.0001" min="0" value={p.cotizacion} onChange={(e) => cambiar(p.k, { cotizacion: e.target.value })} />
                  </div>
                </div>
                <div className="pp-hint">{monto > 0 ? `Le baja la deuda a Juan por ${usd(monto)}.` : "Le baja la deuda a Juan por el equivalente en USDT."} No mueve Wallet.</div>
              </>
            ) : (
              <>
                <div className="form-grid">
                  <div className="field">
                    <label>Monto (USDT)</label>
                    <input type="number" step="0.01" min="0" value={p.monto} onChange={(e) => cambiar(p.k, { monto: e.target.value })} />
                  </div>
                  {cuenta && (
                    <div className="field">
                      <label>Saldo cuenta {cuenta.name}</label>
                      <input readOnly disabled value={`${usd(Number(cuenta.saldo))} → ${usd(r2(Number(cuenta.saldo) - monto))}`} />
                    </div>
                  )}
                </div>
                <label className="pp-wallet">
                  <input type="checkbox" checked={p.moverWallet} onChange={(e) => cambiar(p.k, { moverWallet: e.target.checked })} />
                  {p.moverWallet ? <>Mueve la Wallet: egreso real de {usd(monto)}</> : "Mueve la Wallet (tildalo solo si esta plata salió de la Wallet)"}
                </label>
              </>
            )}
          </div>
        );
      })}

      <label className="mp-lbl">Agregar otra parte</label>
      <div className="pp-agregar">
        {BOTONES_MEDIO.map((b) => (
          <button type="button" key={b.key} onClick={() => agregar(b.key)}>{b.texto}</button>
        ))}
      </div>

      <div className={`pp-tot ${completo ? "ok" : soloPesos && total === 0 ? "" : "falta"}`}>
        <div className="pp-bar">
          {partes.map((p) => {
            const mp = montoParte(p);
            return mp > 0 ? <i key={p.k} style={{ width: `${Math.min(100, (mp / Math.max(esperado, total)) * 100)}%`, background: MEDIOS_PAGO[p.medio].color }} /> : null;
          })}
        </div>
        <div className="pp-row">
          <span>Total {usd(total)} de {usd(esperado)}</span>
          <b>{completo ? "Completo ✓" : falta > 0 ? `Faltan ${usd(falta)}` : `Sobran ${usd(-falta)}`}</b>
        </div>
        {soloPesos && !completo && total > 0 && <div className="pp-hint">Con una sola parte en pesos se puede registrar igual: queda en "Revisar diferencia".</div>}
      </div>

      <div className="field">
        <label>Observaciones (opcional)</label>
        <input value={observaciones} onChange={(e) => setObservaciones(e.target.value)} />
      </div>
      {msg && <div className="error">{msg}</div>}
      <button className="btn" disabled={loading || (!soloPesos && !completo)}>{loading ? "Guardando..." : "Registrar pago"}</button>
    </form>
  );
}

// Complemento del sueldo (período reabierto con más ganancia): Juan paga la diferencia en pesos.
function PagoSueldoForm({ esperado, onSubmit }: { esperado: number; onSubmit: (d: { fechaPago: string; pesos: number; cotizacion: number; observaciones?: string | null }) => Promise<void> }) {
  const [fechaPago, setFechaPago] = useState(new Date().toISOString().slice(0, 10));
  const [pesos, setPesos] = useState("");
  const [cotizacion, setCotizacion] = useState("");
  const [observaciones, setObservaciones] = useState("");
  const [msg, setMsg] = useState("");
  const [loading, setLoading] = useState(false);

  const p = Number(pesos);
  const c = Number(cotizacion);
  const equivalente = p > 0 && c > 0 ? Math.round((p / c) * 100) / 100 : null;
  const diferencia = equivalente != null ? Math.round((equivalente - esperado) * 100) / 100 : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    if (!fechaPago) return setMsg("La fecha de pago es obligatoria.");
    if (!(p > 0)) return setMsg("Los pesos pagados tienen que ser mayores a 0.");
    if (!(c > 0)) return setMsg("La cotización tiene que ser mayor a 0.");
    setLoading(true);
    try {
      await onSubmit({ fechaPago, pesos: p, cotizacion: c, observaciones: observaciones.trim() || null });
    } catch (err: any) {
      setMsg(err.message || "No se pudo registrar el pago.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="muted mb-3">
        Juan lo paga en pesos: al quedar pagado se le baja la deuda por {usd(esperado)}. No mueve Wallet Manos ni la cuenta de Manos.
      </div>
      <div className="form-grid">
        <div className="field">
          <label>Fecha de pago</label>
          <input type="date" value={fechaPago} onChange={(e) => setFechaPago(e.target.value)} />
        </div>
        <div className="field">
          <label>Pesos pagados (ARS)</label>
          <input type="number" step="0.01" min="0" value={pesos} onChange={(e) => setPesos(e.target.value)} />
        </div>
        <div className="field">
          <label>Cotización ARS/USDT</label>
          <input type="number" step="0.0001" min="0" value={cotizacion} onChange={(e) => setCotizacion(e.target.value)} />
        </div>
      </div>
      {equivalente != null && (
        <div className={`${Math.abs(diferencia!) <= 0.01 ? "success" : "error"} mb-3`}>
          Equivalente {usd(equivalente)} · esperado {usd(esperado)}
          {Math.abs(diferencia!) > 0.01 && <> · diferencia {usd(diferencia!)} (quedaría en "Revisar diferencia")</>}
        </div>
      )}
      <div className="field">
        <label>Observaciones (opcional)</label>
        <input value={observaciones} onChange={(e) => setObservaciones(e.target.value)} />
      </div>
      {msg && <div className="error">{msg}</div>}
      <button className="btn" disabled={loading}>{loading ? "Guardando..." : "Registrar pago"}</button>
    </form>
  );
}

const TIPOS_AJUSTE = ["Fichas confiscadas", "Retención de club", "Venta Emoji/VIP", "Otro"];
const AFECTADO_TIPOS = ["Agente", "Supervisor", "Compartido", "Otro"];

function AjusteForm({ ajuste, onDone }: { ajuste?: any; onDone: () => void }) {
  const [occurredAt, setOccurredAt] = useState(ajuste?.occurred_at ? String(ajuste.occurred_at).slice(0, 10) : new Date().toISOString().slice(0, 10));
  const [tipo, setTipo] = useState(ajuste?.tipo ?? TIPOS_AJUSTE[0]);
  const [descripcion, setDescripcion] = useState(ajuste?.descripcion ?? "");
  const [responsable, setResponsable] = useState(ajuste?.responsable ?? "");
  const [clubAgencia, setClubAgencia] = useState(ajuste?.club_agencia ?? "");
  const [montoOriginal, setMontoOriginal] = useState(ajuste ? String(ajuste.monto_original) : "");
  const [absorbeDigiplayers, setAbsorbeDigiplayers] = useState(ajuste ? String(ajuste.absorbe_digiplayers) : "0");
  const [absorbeAgente, setAbsorbeAgente] = useState(ajuste ? String(ajuste.absorbe_agente) : "0");
  const [absorbeSupervisor, setAbsorbeSupervisor] = useState(ajuste ? String(ajuste.absorbe_supervisor) : "0");
  // Supervisores/agentes a cargo: su parte se les descuenta de la cuenta corriente, una cuota por período cerrado.
  const [cargos, setCargos] = useState<{ cuentaAgentId: string; monto: string; cuotas: string }[]>(
    ajuste?.cargos?.map((c: any) => ({ cuentaAgentId: c.cuenta_agent_id, monto: String(c.monto), cuotas: String(c.cuotas ?? 1) })) ?? []
  );
  // A las personas se les cobra por cierre semanal, aparte de DigiPlayers: se bloquean recién cuando ya se les descontó algo.
  const cargosBloqueados = (ajuste?.cargos ?? []).some((c: any) => Number(c.cuotas_aplicadas) > 0);
  const [cuentas, setCuentas] = useState<{ supervisores: any[]; agentes: any[] }>({ supervisores: [], agentes: [] });
  useEffect(() => {
    Promise.all([api.supervisoresConsolidados(), api.cuentasAgentes()])
      .then(([supervisores, agentes]) => setCuentas({ supervisores, agentes }))
      .catch(() => {});
  }, []);
  const [modoDistribucion, setModoDistribucion] = useState<"IGUAL_POR_PERIODO" | "PERSONALIZADO">(ajuste?.modo_distribucion ?? "IGUAL_POR_PERIODO");
  const [periodosTotales, setPeriodosTotales] = useState(ajuste ? String(ajuste.periodos_totales) : "1");
  const [afectadoTipo, setAfectadoTipo] = useState(ajuste?.afectado_tipo ?? "");
  const [afectadoNombre, setAfectadoNombre] = useState(ajuste?.afectado_nombre ?? "");
  const [observaciones, setObservaciones] = useState(ajuste?.observaciones ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const yaAplicado = ajuste?.periodos_aplicados > 0;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!descripcion.trim()) return setMsg({ ok: false, text: "La descripción es obligatoria." });
    const monto = Number(montoOriginal);
    if (!(monto > 0)) return setMsg({ ok: false, text: "El monto original tiene que ser mayor a 0." });
    if (!cargosBloqueados) {
      if (cargos.some((c) => !c.cuentaAgentId)) return setMsg({ ok: false, text: "Elegí el supervisor o agente de cada fila (o quitá la fila)." });
      if (cargos.some((c) => !(Number(c.monto) > 0))) return setMsg({ ok: false, text: "El monto a cargo de cada persona tiene que ser mayor a 0." });
      const repartido = (Number(absorbeDigiplayers) || 0) + cargos.reduce((acc, c) => acc + Number(c.monto), 0);
      if (repartido > monto + 0.005) return setMsg({ ok: false, text: `DigiPlayers + personas a cargo (${repartido.toFixed(2)}) supera el monto original (${monto.toFixed(2)}).` });
    }
    setLoading(true);
    // Si ya tiene cuotas aplicadas, el backend rechaza el pedido entero si vienen presentes
    // estos 4 campos (aunque el valor sea el mismo) — se omiten del todo para poder editar el
    // resto (descripción, responsable, observaciones) sin chocar contra ese bloqueo.
    const data: Record<string, any> = {
      occurredAt,
      tipo,
      descripcion: descripcion.trim(),
      responsable: responsable.trim() || null,
      clubAgencia: clubAgencia.trim() || null,
      ...(cargos.length ? {} : { absorbeAgente: Number(absorbeAgente) || 0, absorbeSupervisor: Number(absorbeSupervisor) || 0 }),
      afectadoTipo: afectadoTipo.trim() || null,
      afectadoNombre: afectadoNombre.trim() || null,
      observaciones: observaciones.trim() || null,
    };
    if (!yaAplicado) {
      data.montoOriginal = monto;
      data.absorbeDigiplayers = Number(absorbeDigiplayers) || 0;
      data.modoDistribucion = modoDistribucion;
      data.periodosTotales = modoDistribucion === "PERSONALIZADO" ? 1 : Math.max(1, Number(periodosTotales) || 1);
    }
    if (!cargosBloqueados) {
      data.cargos = cargos.map((c) => ({ cuentaAgentId: c.cuentaAgentId, monto: Number(c.monto), cuotas: Math.max(1, Math.floor(Number(c.cuotas)) || 1) }));
    }
    try {
      if (ajuste) await api.editarAjusteExtraordinario(ajuste.id, data);
      else await api.crearAjusteExtraordinario(data as any);
      onDone();
    } catch (err: any) {
      setMsg({ ok: false, text: err.message || "No se pudo guardar el ajuste." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      {yaAplicado && (
        <div className="muted mb-3 text-xs">
          Este ajuste ya tiene {ajuste.periodos_aplicados} cuota(s) aplicada(s) — el monto, lo que absorbe DigiPlayers y la
          cantidad de cuotas quedan bloqueados hasta reabrir esos períodos.
        </div>
      )}
      <div className="form-grid">
        <div className="field">
          <label>Fecha</label>
          <input value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} type="date" />
        </div>
        <div className="field">
          <label>Tipo</label>
          <input list="tipos-ajuste" value={tipo} onChange={(e) => setTipo(e.target.value)} />
          <datalist id="tipos-ajuste">
            {TIPOS_AJUSTE.map((t) => <option key={t} value={t} />)}
          </datalist>
        </div>
        <div className="field">
          <label>Club / agencia afectada (opcional)</label>
          <input value={clubAgencia} onChange={(e) => setClubAgencia(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>Descripción</label>
        <input value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Ej: Retención total del cierre de..." />
      </div>
      <div className="form-grid">
        <div className="field">
          <label>Monto original (USD)</label>
          <input value={montoOriginal} onChange={(e) => setMontoOriginal(e.target.value)} type="number" step="0.01" disabled={yaAplicado} />
        </div>
        <div className="field">
          <label>Absorbe DigiPlayers (USD)</label>
          <input value={absorbeDigiplayers} onChange={(e) => setAbsorbeDigiplayers(e.target.value)} type="number" step="0.01" disabled={yaAplicado} />
        </div>
        <div className="field">
          <label>Responsable (opcional)</label>
          <input value={responsable} onChange={(e) => setResponsable(e.target.value)} placeholder="Agente, Supervisor, Compartido, Otro" />
        </div>
      </div>
      <div className="field">
        <label>A cargo de supervisores / agentes (monto · cantidad de cierres semanales)</label>
        {cargos.length === 0 && <div className="muted text-xs mb-1">Nadie: lo que no pone DigiPlayers no se le descuenta a nadie.</div>}
        {cargos.map((c, i) => {
          const cuotas = Math.max(1, Math.floor(Number(c.cuotas)) || 1);
          const porCuota = Number(c.monto) > 0 ? Number(c.monto) / cuotas : 0;
          const elegidos = new Set(cargos.filter((_, j) => j !== i).map((x) => x.cuentaAgentId));
          return (
            <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
              <select
                value={c.cuentaAgentId}
                disabled={cargosBloqueados}
                onChange={(e) => setCargos(cargos.map((x, j) => (j === i ? { ...x, cuentaAgentId: e.target.value } : x)))}
                style={{ flex: 2 }}
              >
                <option value="">Elegí supervisor o agente…</option>
                <optgroup label="Supervisores">
                  {cuentas.supervisores.filter((s) => !elegidos.has(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </optgroup>
                <optgroup label="Agentes">
                  {cuentas.agentes.filter((s) => !elegidos.has(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </optgroup>
                {c.cuentaAgentId && ![...cuentas.supervisores, ...cuentas.agentes].some((s) => s.id === c.cuentaAgentId) && (
                  <option value={c.cuentaAgentId}>{ajuste?.cargos?.find((x: any) => x.cuenta_agent_id === c.cuentaAgentId)?.cuenta_nombre ?? "(cuenta dada de baja)"}</option>
                )}
              </select>
              <input
                value={c.monto}
                disabled={cargosBloqueados}
                onChange={(e) => setCargos(cargos.map((x, j) => (j === i ? { ...x, monto: e.target.value } : x)))}
                type="number"
                step="0.01"
                placeholder="Monto USD"
                title="Monto total a cargo de esta persona"
                style={{ flex: 1 }}
              />
              <input
                value={c.cuotas}
                disabled={cargosBloqueados}
                onChange={(e) => setCargos(cargos.map((x, j) => (j === i ? { ...x, cuotas: e.target.value } : x)))}
                type="number"
                min={1}
                step={1}
                title="En cuántos cierres semanales se descuenta"
                style={{ width: 70, flexShrink: 0 }}
              />
              <span className="muted text-xs" style={{ width: 170, flexShrink: 0 }}>
                {porCuota > 0 ? (cuotas > 1 ? `${usd(porCuota)} por cierre` : "todo en el próximo cierre") : "cuotas (cierres)"}
              </span>
              {!cargosBloqueados && (
                <button type="button" className="btn secondary small" onClick={() => setCargos(cargos.filter((_, j) => j !== i))}>Quitar</button>
              )}
            </div>
          );
        })}
        {cargosBloqueados && (
          <div className="muted text-xs mb-1">Ya se descontaron cuotas en cierres semanales: para cambiar esto hay que desaplicar esos cierres.</div>
        )}
        {!cargosBloqueados && (
          <button type="button" className="btn secondary small" onClick={() => setCargos([...cargos, { cuentaAgentId: "", monto: "", cuotas: "1" }])}>
            + Agregar supervisor / agente
          </button>
        )}
      </div>
      <div className="form-grid">
        {cargos.length === 0 && (
          <>
            <div className="field">
              <label>Absorbe agente (USD, solo informativo)</label>
              <input value={absorbeAgente} onChange={(e) => setAbsorbeAgente(e.target.value)} type="number" step="0.01" />
            </div>
            <div className="field">
              <label>Absorbe supervisor (USD, solo informativo)</label>
              <input value={absorbeSupervisor} onChange={(e) => setAbsorbeSupervisor(e.target.value)} type="number" step="0.01" />
            </div>
          </>
        )}
        <div className="field">
          <label>Modo de distribución</label>
          <select value={modoDistribucion} onChange={(e) => setModoDistribucion(e.target.value as any)} disabled={yaAplicado}>
            <option value="IGUAL_POR_PERIODO">Igual por período (varias cuotas)</option>
            <option value="PERSONALIZADO">Personalizado (1 sola cuota)</option>
          </select>
        </div>
      </div>
      {modoDistribucion === "IGUAL_POR_PERIODO" && (
        <div className="field">
          <label>Cantidad de períodos (cuotas de DigiPlayers)</label>
          <input value={periodosTotales} onChange={(e) => setPeriodosTotales(e.target.value)} type="number" min={1} step={1} disabled={yaAplicado} />
        </div>
      )}
      <div className="form-grid">
        <div className="field">
          <label>Afectado (tipo, opcional)</label>
          <input list="afectado-tipos" value={afectadoTipo} onChange={(e) => setAfectadoTipo(e.target.value)} />
          <datalist id="afectado-tipos">
            {AFECTADO_TIPOS.map((t) => <option key={t} value={t} />)}
          </datalist>
        </div>
        <div className="field">
          <label>Afectado (nombre, opcional)</label>
          <input value={afectadoNombre} onChange={(e) => setAfectadoNombre(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>Observaciones (opcional)</label>
        <textarea value={observaciones} onChange={(e) => setObservaciones(e.target.value)} rows={3} />
      </div>

      {msg && <div className={msg.ok ? "success" : "error"}>{msg.text}</div>}
      <button className="btn" disabled={loading}>{loading ? "Guardando..." : ajuste ? "Guardar" : "Crear ajuste"}</button>
    </form>
  );
}
