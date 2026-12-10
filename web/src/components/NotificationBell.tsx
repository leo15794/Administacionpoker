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
import { useEffect, useRef, useState } from "react";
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

const ETIQUETA_TIPO: Record<string, string> = {
  CIERRE_FALTA_CLUB: "Cierre pendiente",
  CIERRE_FALTA_SUPERVISOR: "Cierre pendiente",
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

export default function NotificationBell() {
  const nav = useNavigate();
  const [alertas, setAlertas] = useState<any[]>([]);
  const [descartadas, setDescartadas] = useState(0);
  const [abierto, setAbierto] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  function refrescar() {
    api
      .alertas()
      .then((r) => {
        setAlertas(Array.isArray(r?.alertas) ? r.alertas : []);
        setDescartadas(Number(r?.descartadas ?? 0));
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
    function onClickOutside(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setAbierto(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const vistas = getVistas();
  const sinVer = alertas.filter((a) => !vistas.has(a.id));

  function toggleAbierto() {
    setAbierto((v) => {
      const next = !v;
      if (next) guardarVistas(alertas.map((a) => a.id)); // al abrir, marca todo lo actual como visto
      return next;
    });
  }

  // Se saca de la lista al instante; si el servidor falla, se vuelve a pedir la lista y reaparece.
  function descartar(ids: string[]) {
    if (ids.length === 0) return;
    setError(null);
    const quitar = new Set(ids);
    setAlertas((prev) => prev.filter((a) => !quitar.has(a.id)));
    setDescartadas((n) => n + ids.length);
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

  return (
    <div className="notif-bell" ref={boxRef}>
      <button type="button" className="notif-bell-button" onClick={toggleAbierto} title="Notificaciones del sistema">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {sinVer.length > 0 && <span className="notif-bell-badge">{sinVer.length > 9 ? "9+" : sinVer.length}</span>}
      </button>

      {abierto && (
        <div className="notif-dropdown">
          <div className="notif-dropdown-header">
            <span>Notificaciones{alertas.length > 0 ? ` (${alertas.length})` : ""}</span>
            {!cargando && alertas.length > 0 && (
              <button type="button" className="notif-limpiar" onClick={() => descartar(alertas.map((a) => a.id))} title="Quita todas las notificaciones de la lista. Lo nuevo sigue apareciendo.">
                Limpiar
              </button>
            )}
          </div>
          {error && <div className="notif-error">{error}</div>}
          {cargando && <Loading compact style={{ padding: 14 }} />}
          {!cargando && alertas.length === 0 && (
            <div className="muted p-4">
              Sin novedades por ahora.
              {descartadas > 0 && (
                <div className="notif-restaurar">
                  <button type="button" className="link-btn" onClick={restaurar}>
                    Volver a mostrar las {descartadas} que limpiaste
                  </button>
                </div>
              )}
            </div>
          )}
          {!cargando &&
            alertas.map((a) => (
              <div key={a.id} className={`notif-item notif-item-${a.severidad}`}>
                <button
                  type="button"
                  className="notif-item-cuerpo"
                  onClick={() => {
                    setAbierto(false);
                    const ruta = RUTA_POR_TIPO[a.tipo];
                    if (ruta) nav(ruta);
                  }}
                >
                  {ETIQUETA_TIPO[a.tipo] && <div className="notif-item-tipo">{ETIQUETA_TIPO[a.tipo]}</div>}
                  <div className="notif-item-mensaje">{a.mensaje}</div>
                  <div className="notif-item-fecha muted">{dateShort(a.fecha)}</div>
                </button>
                <button type="button" className="notif-item-quitar" onClick={() => descartar([a.id])} title="Quitar esta notificación" aria-label="Quitar esta notificación">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
