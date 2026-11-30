import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { dateTime } from "../fmt";
import { GrillaDescarga, ImagenAuth, type ImagenAviso } from "./AvisoImagenes";
import { setBadge } from "../badge";

// Bandeja de avisos recibidos en el portal de supervisor, proveedor o agente (21/10/2026, pedido de Leo). Arriba del portal queda UNA sola fila
// compacta con el último aviso (miniaturas + título + "Ver"); al tocarla se abre a pantalla completa con el aviso, las imágenes (para descargar)
// y los avisos anteriores. Sin avisos, no se muestra nada.
// (30/10/2026, pedido de Leo) También la usa el portal de TeamBack, pasando su `fuente`: sus avisos traen una sola imagen por link (imagen_url) y
// el número del ícono lo sigue llevando el service worker (ver badge.ts).
interface Aviso {
  id: string;
  titulo: string;
  mensaje: string;
  imagenes?: ImagenAviso[];
  imagen_url?: string | null;
  created_at: string;
  leido_at: string | null;
}

interface FuenteAvisos {
  bandeja: () => Promise<Aviso[]>;
  marcarLeidos: (ids: string[]) => Promise<unknown>;
}

function hace(fecha: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(fecha).getTime()) / 60000));
  if (min < 1) return "Recién";
  if (min < 60) return `Hace ${min} min`;
  if (min < 60 * 24) return `Hace ${Math.round(min / 60)} h`;
  return dateTime(fecha);
}

export default function BandejaAvisos({ fuente, abrirAlCargar = false }: { fuente?: FuenteAvisos; abrirAlCargar?: boolean }) {
  const [avisos, setAvisos] = useState<Aviso[] | null>(null);
  const [abierta, setAbierta] = useState(false);
  const [seleccionado, setSeleccionado] = useState<string | null>(null);
  const yaAbrioSola = useRef(false);
  const origen: FuenteAvisos = fuente ?? api.notificaciones;

  // Al abrir la app y cada vez que se vuelve a ella se refresca la bandeja, y el número del ícono queda igual a los avisos sin leer.
  useEffect(() => {
    function cargar() {
      origen
        .bandeja()
        .then((r: Aviso[]) => {
          setAvisos(r);
          if (!fuente) setBadge(r.filter((a) => !a.leido_at).length);
        })
        .catch(() => setAvisos([]));
    }
    cargar();
    const alVolver = () => { if (document.visibilityState === "visible") cargar(); };
    document.addEventListener("visibilitychange", alVolver);
    return () => document.removeEventListener("visibilitychange", alVolver);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // bloquear el scroll de la página de atrás mientras la hoja está abierta
  useEffect(() => {
    if (!abierta) return;
    const previo = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previo;
    };
  }, [abierta]);

  function abrir(id?: string) {
    setSeleccionado(id ?? null);
    setAbierta(true);
    const sinLeer = (avisos ?? []).filter((a) => !a.leido_at);
    if (sinLeer.length > 0) {
      origen.marcarLeidos(sinLeer.map((a) => a.id)).catch(() => {});
      if (!fuente) setBadge(0);
      // se sigue viendo el punto/“nuevo” de esta visita; al volver a entrar ya figuran como leídos
    }
  }

  // Al tocar una notificación de aviso, la app abre directamente la bandeja.
  useEffect(() => {
    if (!abrirAlCargar || yaAbrioSola.current || !avisos || avisos.length === 0) return;
    yaAbrioSola.current = true;
    abrir();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avisos, abrirAlCargar]);

  if (!avisos || avisos.length === 0) return null;
  const ultimo = avisos[0];
  const actual = avisos.find((a) => a.id === (seleccionado ?? ultimo.id)) ?? ultimo;
  const hayNuevo = !ultimo.leido_at;

  const imgs = ultimo.imagenes ?? [];
  const cantidadImagenes = (a: Aviso) => (a.imagenes?.length ?? 0) + (a.imagen_url ? 1 : 0);
  return (
    <>
      <button
        type="button"
        onClick={() => abrir()}
        className="bandeja-fila flex items-center gap-3 py-3 px-4 m-0 mb-4 cursor-pointer"
        style={{ width: "100%", border: "1px solid var(--border)", borderRadius: 16, background: "var(--panel)", color: "inherit", font: "inherit", textAlign: "left" }}
      >
        {ultimo.imagen_url ? (
          <img src={ultimo.imagen_url} alt="" style={{ width: 40, height: 40, borderRadius: 10, objectFit: "cover", flexShrink: 0, background: "var(--panel-2)" }} />
        ) : imgs.length > 0 ? (
          <span className="flex" style={{ flexShrink: 0 }}>
            {imgs.slice(0, 2).map((im, i) => (
              <ImagenAuth key={im.id} id={im.id} alt="" style={{ width: 40, height: 40, borderRadius: 10, objectFit: "cover", border: "2px solid var(--panel)", marginLeft: i === 0 ? 0 : -12, background: "var(--panel-2)" }} />
            ))}
            {imgs.length > 2 && (
              <span className="fw-bold text-xs" style={{ width: 40, height: 40, borderRadius: 10, background: "var(--panel-2)", display: "grid", placeItems: "center", marginLeft: -12, border: "2px solid var(--panel)" }}>+{imgs.length - 2}</span>
            )}
          </span>
        ) : (
          <span className="text-3xl">📬</span>
        )}
        <span className="flex-1" style={{ minWidth: 0 }}>
          <b className="d-block text-md" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {hayNuevo && <span className="mr-2" style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: "#34c759" }} />}
            {ultimo.titulo}
          </b>
          <span className="muted text-xs d-block" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {hace(ultimo.created_at)}
            {cantidadImagenes(ultimo) > 0 ? ` · ${cantidadImagenes(ultimo)} ${cantidadImagenes(ultimo) === 1 ? "imagen" : "imágenes"}` : ""}
          </span>
        </span>
        <span className="fw-bold text-lg" aria-label="Ver" style={{ background: "var(--accent)", color: "#fff", width: 30, height: 30, display: "grid", placeItems: "center", borderRadius: 999, flexShrink: 0 }}>›</span>
      </button>

      {abierta && (
        <div className="flex flex-col" style={{ position: "fixed", inset: 0, zIndex: 300, background: "var(--bg, var(--panel))" }} role="dialog" aria-label="Avisos">
          <header className="flex items-center gap-3 p-4" style={{ borderBottom: "1px solid var(--border)" }}>
            <h3 className="m-0 flex-1 text-xl">{actual.titulo}</h3>
            <button className="cursor-pointer text-lg" type="button" onClick={() => setAbierta(false)} aria-label="Cerrar" style={{ width: 36, height: 36, borderRadius: 10, border: "1px solid var(--border)", background: "var(--panel-2)", color: "inherit" }}>✕</button>
          </header>
          <div className="flex-1 pt-4 pr-4 pb-8 pl-4" style={{ overflow: "auto" }}>
            <div className="muted text-xs">{dateTime(actual.created_at)}</div>
            <p className="m-0 mt-2 mb-1" style={{ whiteSpace: "pre-wrap" }}>{actual.mensaje}</p>
            {actual.imagen_url && <img className="d-block mt-3" src={actual.imagen_url} alt="" style={{ maxWidth: "100%", borderRadius: 12 }} />}
            <GrillaDescarga imagenes={actual.imagenes ?? []} />
            {avisos.length > 1 && (
              <>
                <div className="text-2xs fw-bold m-0 mt-6 mb-1" style={{ textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-dim)" }}>Avisos anteriores</div>
                {avisos
                  .filter((a) => a.id !== actual.id)
                  .map((a) => (
                    <button className="flex justify-between gap-3 items-center p-3 mt-2 cursor-pointer" key={a.id} type="button" onClick={() => setSeleccionado(a.id)} style={{ width: "100%", border: "1px solid var(--border)", borderRadius: 12, background: "transparent", color: "inherit", font: "inherit", textAlign: "left" }}>
                      <b className="text-md" style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.titulo}</b>
                      <span className="muted text-xs" style={{ whiteSpace: "nowrap" }}>{cantidadImagenes(a) > 0 ? `🖼 ${cantidadImagenes(a)} · ` : ""}{new Date(a.created_at).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" })}</span>
                    </button>
                  ))}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
