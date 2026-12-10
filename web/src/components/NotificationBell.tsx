// Campana de notificaciones del sistema (06/10/2026, pedido de Leo: "una campana de
// notificaciones del sistema? que podria alertar analiza y decime") -- vive en Shell.tsx, al
// lado del buscador global, visible en cualquier pantalla de admin. Las alertas se recalculan
// en el backend en cada pedido (GET /alertas, ver repo/alertas.ts) -- esto solo las muestra y
// lleva la cuenta de "ya vistas" (guardada en localStorage, por navegador, igual que el tema
// claro/oscuro o el orden del menú) para que el número de la campana solo marque lo NUEVO desde
// la última vez que se abrió, no todo de nuevo cada vez.
//
// "Limpiar" y la ✕ de cada alerta (10/12/2026, pedido de Leo: "necesito limpiar las notificaciones"): descartan
// la alerta para este login (se guarda en la base, vale en cualquier PC). No vuelve; lo nuevo sí aparece.
// (10/12/2026, pedido de Leo: "porque no hacemos como la campana de avisos? ... lo mas importante es si quedo algun cierre
// sin realizar de la semana") La campana ya no abre un desplegable chico: abre el mismo panel lateral que Avisos (se puede
// agrandar a pantalla completa) y arriba de todo muestra los cierres de la semana pasada, aunque estén todos hechos.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { dateShort } from "../fmt";
import Loading from "./Loading";

const INTERVALO_REFRESH_MS = 2 * 60 * 1000; // 2 minutos

const RUTA_POR_TIPO: Record<string, string> = {
  SALDO_PENDIENTE: "/dashboard/agentes",
  MOVIMIENTO_INUSUAL: "/dashboard/movimientos",
  SIN_DEAL: "/dashboard/agentes",
  REVERSION_TARDIA: "/dashboard/agentes",
  SOLICITUD_RETIRO: "/dashboard/supervisores",
  SOLICITUD_RETIRO_PROVEEDOR: "/dashboard/proveedores",
  CIERRE_FALTA_CLUB: "/dashboard/cierres",
  CIERRE_FALTA_SUPERVISOR: "/dashboard/supervisores",
};

function getVistas(): Set<string> {
  try {
    const raw = localStorage.getItem("dp_alertas_vistas");
    if (!raw) return new Set();
    return new Set(JSON.parse(raw));
  } catch {
    return new Set();
  }
}

function guardarVistas(ids: string[]) {
  try {
    localStorage.setItem("dp_alertas_vistas", JSON.stringify(ids));
  } catch {
    /* localStorage no disponible -- la campana sigue funcionando, solo no recuerda qué ya se vio */
  }
}

const ES_CIERRE = (a: any) => a.tipo === "CIERRE_FALTA_CLUB" || a.tipo === "CIERRE_FALTA_SUPERVISOR";

function ddmm(iso?: string) {
  return iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "";
}

export default function NotificationBell() {
  const nav = useNavigate();
  const [alertas, setAlertas] = useState<any[]>([]);
  const [descartadas, setDescartadas] = useState(0);
  const [semana, setSemana] = useState<{ desde: string; hasta: string; descartadas: number } | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [completo, setCompleto] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  function refrescar() {
    api
      .alertas()
      .then((r) => {
        setAlertas(Array.isArray(r?.alertas) ? r.alertas : []);
        setDescartadas(Number(r?.descartadas ?? 0));
        setSemana(r?.semanaCierres ?? null);
        setCargando(false);
      })
      .catch(() => setCargando(false));
  }

  useEffect(() => {
    refrescar();
    const id = setInterval(refrescar, INTERVALO_REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!abierto) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") cerrar();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [abierto]);

  const vistas = getVistas();
  const sinVer = alertas.filter((a) => !vistas.has(a.id));
  const cierres = alertas.filter(ES_CIERRE);
  const otras = alertas.filter((a) => !ES_CIERRE(a));

  function toggleAbierto() {
    setAbierto((v) => {
      const next = !v;
      if (next) {
        guardarVistas(alertas.map((a) => a.id)); // al abrir, marca todo lo actual como visto
        refrescar();
      } else setCompleto(false);
      return next;
    });
  }

  function cerrar() {
    setAbierto(false);
    setCompleto(false);
  }

  // Se saca de la lista al instante; si el servidor falla, se vuelve a pedir la lista y reaparece.
  function descartar(ids: string[]) {
    if (ids.length === 0) return;
    setError(null);
    const quitar = new Set(ids);
    const deCierres = alertas.filter((a) => quitar.has(a.id) && ES_CIERRE(a)).length;
    setAlertas((prev) => prev.filter((a) => !quitar.has(a.id)));
    setDescartadas((n) => n + ids.length);
    if (deCierres > 0) setSemana((s) => (s ? { ...s, descartadas: s.descartadas + deCierres } : s));
    api.descartarAlertas(ids).catch(() => {
      setError("No se pudo limpiar. Probá de nuevo.");
      refrescar();
    });
  }

  function restaurar() {
    setError(null);
    setCargando(true);
    api
      .restaurarAlertas()
      .then(refrescar)
      .catch(() => {
        setError("No se pudieron volver a mostrar.");
        setCargando(false);
      });
  }

  function item(a: any) {
    return (
      <div key={a.id} className={`notif-item notif-item-${a.severidad}`}>
        <button
          type="button"
          className="notif-item-cuerpo"
          onClick={() => {
            const ruta = RUTA_POR_TIPO[a.tipo];
            if (ruta) {
              cerrar();
              nav(ruta);
            }
          }}
        >
          <div className="notif-item-mensaje">{a.mensaje}</div>
          {!ES_CIERRE(a) && <div className="notif-item-fecha muted">{dateShort(a.fecha)}</div>}
        </button>
        <button type="button" className="notif-item-quitar" onClick={() => descartar([a.id])} title="Quitar esta notificación" aria-label="Quitar esta notificación">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    );
  }

  const faltanCierres = cierres.length > 0;

  return (
    <>
      <div className="notif-bell">
        <button type="button" className={`notif-bell-button${abierto ? " on" : ""}`} onClick={toggleAbierto} title="Notificaciones del sistema">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
          {sinVer.length > 0 && <span className="notif-bell-badge">{sinVer.length > 9 ? "9+" : sinVer.length}</span>}
        </button>
      </div>

      {abierto && (
        <aside className={`np np-alertas ${completo ? "full" : "dock"}`} aria-label="Notificaciones del sistema">
          <div className="np-h">
            <h3>Notificaciones</h3>
            <button type="button" className="np-ic" title={completo ? "Volver al panel" : "Pantalla completa"} onClick={() => setCompleto((v) => !v)}>
              {completo ? "⤡" : "⤢"}
            </button>
            <button type="button" className="np-ic" title="Cerrar" onClick={cerrar}>
              ✕
            </button>
          </div>
          <div className="np-body">
            {error && <div className="notif-error">{error}</div>}
            {cargando && alertas.length === 0 ? (
              <Loading compact style={{ padding: 14 }} />
            ) : (
              <>
                <section className={`notif-cierres ${faltanCierres ? "pendiente" : "ok"}`}>
                  <div className="notif-cierres-h">
                    <span className="notif-cierres-ic">{faltanCierres ? "!" : "✓"}</span>
                    <div>
                      <div className="notif-cierres-t">Cierres de la semana {ddmm(semana?.desde)} al {ddmm(semana?.hasta)}</div>
                      <div className="notif-cierres-s">
                        {faltanCierres
                          ? `Falta${cierres.length === 1 ? "" : "n"} ${cierres.length} cierre${cierres.length === 1 ? "" : "s"} por hacer`
                          : semana && semana.descartadas > 0
                            ? `Nada pendiente a la vista (ocultaste ${semana.descartadas})`
                            : "Están todos hechos"}
                      </div>
                    </div>
                  </div>
                  {faltanCierres && <div className="notif-cierres-lista">{cierres.map(item)}</div>}
                </section>

                <div className="notif-seccion-h">
                  <span>Otras alertas{otras.length > 0 ? ` (${otras.length})` : ""}</span>
                  {otras.length > 0 && (
                    <button type="button" className="notif-limpiar" onClick={() => descartar(otras.map((a) => a.id))} title="Quita estas alertas de la lista. Lo nuevo sigue apareciendo.">
                      Limpiar
                    </button>
                  )}
                </div>
                {otras.length === 0 && <div className="muted notif-vacio">Sin otras novedades.</div>}
                {otras.map(item)}
                {descartadas > 0 && (
                  <div className="notif-restaurar">
                    <button type="button" onClick={restaurar}>
                      Volver a mostrar las {descartadas} que limpiaste
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      )}
    </>
  );
}
