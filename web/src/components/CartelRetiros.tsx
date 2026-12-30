// Cartel gigante de retiros (30/12/2026, pedido de Leo: "cuando un supervisor solicite un retiro aparezca un cartel gigante cada 10
// segundos"; el mismo día se sumaron los de proveedores). Lo ve el admin en cualquier pantalla mientras haya solicitudes PENDIENTES: al
// cerrarlo vuelve a los 10 segundos, y deja de salir recién cuando se marcan como enviadas o se rechazan (acá o desde otra sesión).
// En la pantalla donde se resuelve alguna de las pendientes (Supervisores o Proveedores) solo sale si entró un retiro que todavía no se
// mostró: si no, taparía cada 10 segundos el formulario donde se pega el link de pago.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { money } from "../fmt";

const INTERVALO_MS = 10 * 1000;
const MAX_FILAS = 4;
const EVENTO = "dp:retiros-nuevos";

type Tipo = "supervisor" | "proveedor";
const DESTINO: Record<Tipo, { ruta: string; panel: string; plural: string }> = {
  supervisor: { ruta: "/dashboard/supervisores", panel: "solicitudes-retiro", plural: "supervisores" },
  proveedor: { ruta: "/dashboard/proveedores", panel: "solicitudes-retiro-proveedor", plural: "proveedores" },
};
const TIPOS: Tipo[] = ["supervisor", "proveedor"];

interface Solicitud {
  id: string;
  tipo: Tipo;
  nombre: string;
  amount: string | number;
  nota?: string | null;
  requested_at: string;
}

/** Para las pantallas con la lista de solicitudes: la vuelve a pedir cuando entra un retiro, sin recargar la pantalla (no borra lo que se está cargando). */
export function useRetirosNuevos(refrescar: () => void) {
  const ref = useRef(refrescar);
  useEffect(() => {
    ref.current = refrescar;
  });
  useEffect(() => {
    const f = () => ref.current();
    window.addEventListener(EVENTO, f);
    return () => window.removeEventListener(EVENTO, f);
  }, []);
}

// La ventana y, en la vista dividida, cada panel (son iframes de la misma app).
function ventanas(): Window[] {
  const paneles = [...document.querySelectorAll<HTMLIFrameElement>(".vd-panel iframe")].map((f) => f.contentWindow);
  return [window, ...paneles.filter((w): w is Window => !!w)];
}

function haceCuanto(iso: string) {
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return "recién";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return `hace ${d} día${d === 1 ? "" : "s"}`;
}

const monto = (n: number) => money(n, Number.isInteger(n) ? 0 : 2);

// La lista de solicitudes se dibuja recién cuando responde el servidor: se espera hasta 6 segundos.
function bajarASolicitudes(panel: string, intentos = 30) {
  const el = ventanas().map((w) => w.document.getElementById(panel)).find(Boolean);
  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  else if (intentos > 0) setTimeout(() => bajarASolicitudes(panel, intentos - 1), 200);
}

export default function CartelRetiros({ rutas, onIr }: { rutas: string[]; onIr: (ruta: string) => void }) {
  const [pendientes, setPendientes] = useState<Solicitud[]>([]);
  const [abierto, setAbierto] = useState(false);
  const mostradas = useRef(new Set<string>());
  const ultimas = useRef<Record<Tipo, Solicitud[]>>({ supervisor: [], proveedor: [] });
  const consultando = useRef(false);
  const cartelRef = useRef<HTMLDivElement>(null);
  const enPantalla = (tipo: Tipo) => rutas.some((r) => r.startsWith(DESTINO[tipo].ruta));
  const enPantallaRef = useRef(enPantalla);
  useEffect(() => {
    enPantallaRef.current = enPantalla;
  });

  const consultar = useCallback(async () => {
    if (consultando.current || document.visibilityState !== "visible" || !api.getToken()) return;
    consultando.current = true;
    try {
      const [sup, prov] = await Promise.allSettled([api.solicitudesRetiroPendientes(), api.solicitudesRetiroPendientesProveedor()]);
      // Si una de las dos falla (sin conexión), queda lo último que se supo de esa y se vuelve a probar en la próxima vuelta.
      if (sup.status === "fulfilled" && Array.isArray(sup.value)) ultimas.current.supervisor = sup.value.map((s: any) => ({ ...s, tipo: "supervisor", nombre: s.supervisor_name }));
      if (prov.status === "fulfilled" && Array.isArray(prov.value)) ultimas.current.proveedor = prov.value.map((s: any) => ({ ...s, tipo: "proveedor", nombre: s.proveedor_name }));
      const lista = [...ultimas.current.supervisor, ...ultimas.current.proveedor].sort((a, b) => a.requested_at.localeCompare(b.requested_at));
      const hayNueva = lista.some((s) => !mostradas.current.has(s.id));
      const resolviendo = lista.some((s) => enPantallaRef.current(s.tipo));
      setPendientes(lista);
      if (lista.length === 0) setAbierto(false);
      else if (hayNueva || !resolviendo) {
        lista.forEach((s) => mostradas.current.add(s.id));
        setAbierto(true);
      }
      if (hayNueva) ventanas().forEach((w) => w.dispatchEvent(new Event(EVENTO)));
    } finally {
      consultando.current = false;
    }
  }, []);

  useEffect(() => {
    consultar();
    document.addEventListener("visibilitychange", consultar);
    return () => document.removeEventListener("visibilitychange", consultar);
  }, [consultar]);

  // Al abrir o cerrar el cartel el reloj arranca de cero: así vuelve a los 10 segundos de haberlo cerrado, no antes.
  useEffect(() => {
    const t = setInterval(consultar, INTERVALO_MS);
    return () => clearInterval(t);
  }, [consultar, abierto]);

  // Mientras está abierto el teclado es del cartel: si no, lo que se tipea (o un Enter) entraba en el formulario tapado. El foco va al
  // cartel y no a un botón, para que un Enter que venía de antes no lo cierre ni navegue. Al cerrarlo vuelve al campo donde estaba.
  const visible = abierto && pendientes.length > 0;
  useEffect(() => {
    if (!visible) return;
    const antes = document.activeElement as HTMLElement | null;
    cartelRef.current?.focus();
    const tecla = (e: KeyboardEvent) => {
      const cartel = cartelRef.current;
      // Si se abrió algo encima (el buscador "Ir a…", el aviso de cierre de sesión), las teclas son de eso.
      if (!cartel || (document.activeElement !== document.body && !cartel.contains(document.activeElement))) return;
      if (e.key !== "Escape" && e.key !== "Tab") return;
      e.stopPropagation(); // que Escape no cierre también lo que quedó tapado
      if (e.key === "Escape") return setAbierto(false);
      const botones = [...cartel.querySelectorAll<HTMLElement>("button")];
      const i = botones.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      botones[e.shiftKey ? (i <= 0 ? botones.length - 1 : i - 1) : (i + 1) % botones.length]?.focus();
    };
    document.addEventListener("keydown", tecla, true);
    return () => {
      document.removeEventListener("keydown", tecla, true);
      if (antes?.isConnected) antes.focus({ preventScroll: true });
    };
  }, [visible]);

  if (!visible) return null;

  const varios = pendientes.length > 1;
  const total = pendientes.reduce((acc, s) => acc + Number(s.amount), 0);
  const tipos = TIPOS.filter((t) => pendientes.some((s) => s.tipo === t));

  function resolver(tipo: Tipo) {
    setAbierto(false);
    if (!enPantalla(tipo)) onIr(DESTINO[tipo].ruta); // si ya está en la pantalla, la lista se actualizó sola al entrar el retiro
    setTimeout(() => bajarASolicitudes(DESTINO[tipo].panel), 300);
  }

  return (
    <div className="cartel-retiro-velo">
      <div className="cartel-retiro" ref={cartelRef} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="cartel-retiro-titulo">
        <div className="cartel-retiro-cab" id="cartel-retiro-titulo">
          {varios ? `${pendientes.length} retiros pendientes` : "Retiro pendiente"}
        </div>
        <div className="cartel-retiro-cuerpo">
          {!varios && <div className="cartel-retiro-quien">{pendientes[0].nombre}</div>}
          <div className="cartel-retiro-monto">{monto(total)}</div>
          {varios ? (
            <ul className="cartel-retiro-lista">
              {pendientes.slice(0, MAX_FILAS).map((s) => (
                <li key={s.id}>
                  <span>{s.nombre} <small>{s.tipo} · {haceCuanto(s.requested_at)}</small></span>
                  <b>{monto(Number(s.amount))}</b>
                </li>
              ))}
              {pendientes.length > MAX_FILAS && <li><span>y {pendientes.length - MAX_FILAS} más</span></li>}
            </ul>
          ) : (
            <div className="cartel-retiro-detalle">
              Pedido de {pendientes[0].tipo} · {haceCuanto(pendientes[0].requested_at)}
              {pendientes[0].nota && <p>“{pendientes[0].nota}”</p>}
            </div>
          )}
          <div className="cartel-retiro-acciones">
            {tipos.map((t) => (
              <button key={t} type="button" className="btn" onClick={() => resolver(t)}>
                {tipos.length > 1 ? `Ver los de ${DESTINO[t].plural}` : varios ? "Ver los retiros" : "Ver el retiro"}
              </button>
            ))}
            <button type="button" className="btn secondary" onClick={() => setAbierto(false)}>Cerrar</button>
          </div>
          <small className="cartel-retiro-pie">Vuelve a aparecer cada 10 segundos hasta que lo marques como enviado o lo rechaces.</small>
        </div>
      </div>
    </div>
  );
}
