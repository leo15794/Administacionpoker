// Cartel gigante de retiros (30/12/2026, pedido de Leo: "cuando un supervisor solicite un retiro aparezca un cartel gigante cada 10
// segundos"). Lo ve el admin en cualquier pantalla mientras haya solicitudes de supervisores PENDIENTES: al cerrarlo vuelve a los 10
// segundos, y deja de salir recién cuando se marcan como enviadas o se rechazan (acá o desde otra sesión).
// En Supervisores, que es donde se resuelven, solo sale si entró un retiro que todavía no se mostró: si no, taparía cada 10 segundos el
// formulario donde se pega el link de pago.
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { money } from "../fmt";

const INTERVALO_MS = 10 * 1000;
const RUTA = "/dashboard/supervisores";
const MAX_FILAS = 4;

interface Solicitud {
  id: string;
  supervisor_name: string;
  amount: string | number;
  nota?: string | null;
  requested_at: string;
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

// La lista de solicitudes de Supervisores se dibuja recién cuando responde el servidor: se espera hasta 6 segundos.
function bajarASolicitudes(intentos = 30) {
  const el = document.getElementById("solicitudes-retiro");
  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  else if (intentos > 0) setTimeout(() => bajarASolicitudes(intentos - 1), 200);
}

export default function CartelRetiros({ enSupervisores, onRecargar }: { enSupervisores: boolean; onRecargar: () => void }) {
  const nav = useNavigate();
  const [pendientes, setPendientes] = useState<Solicitud[]>([]);
  const [abierto, setAbierto] = useState(false);
  const mostradas = useRef(new Set<string>());
  const consultando = useRef(false);
  const enSupervisoresRef = useRef(enSupervisores);
  useEffect(() => {
    enSupervisoresRef.current = enSupervisores;
  }, [enSupervisores]);

  const consultar = useCallback(async () => {
    if (consultando.current || document.visibilityState !== "visible" || !api.getToken()) return;
    consultando.current = true;
    try {
      const r = await api.solicitudesRetiroPendientes();
      const lista: Solicitud[] = Array.isArray(r) ? r : [];
      const hayNueva = lista.some((s) => !mostradas.current.has(s.id));
      setPendientes(lista);
      if (lista.length === 0) setAbierto(false);
      else if (hayNueva || !enSupervisoresRef.current) {
        lista.forEach((s) => mostradas.current.add(s.id));
        setAbierto(true);
      }
    } catch {
      /* sin conexión: se vuelve a probar en la próxima vuelta */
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

  useEffect(() => {
    if (!abierto) return;
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && setAbierto(false);
    document.addEventListener("keydown", tecla);
    return () => document.removeEventListener("keydown", tecla);
  }, [abierto]);

  if (!abierto || pendientes.length === 0) return null;

  const varios = pendientes.length > 1;
  const total = pendientes.reduce((acc, s) => acc + Number(s.amount), 0);

  function resolver() {
    setAbierto(false);
    if (enSupervisores) onRecargar(); // ya está en la pantalla: se recarga para que aparezca el retiro nuevo
    else nav(RUTA);
    setTimeout(bajarASolicitudes, 300);
  }

  return (
    <div className="cartel-retiro-velo">
      <div className="cartel-retiro" role="alertdialog" aria-modal="true" aria-labelledby="cartel-retiro-titulo">
        <div className="cartel-retiro-cab" id="cartel-retiro-titulo">
          {varios ? `${pendientes.length} retiros pendientes` : "Retiro pendiente"}
        </div>
        <div className="cartel-retiro-cuerpo">
          {!varios && <div className="cartel-retiro-quien">{pendientes[0].supervisor_name}</div>}
          <div className="cartel-retiro-monto">{money(total, Number.isInteger(total) ? 0 : 2)}</div>
          {varios ? (
            <ul className="cartel-retiro-lista">
              {pendientes.slice(0, MAX_FILAS).map((s) => (
                <li key={s.id}>
                  <span>{s.supervisor_name} <small>{haceCuanto(s.requested_at)}</small></span>
                  <b>{money(s.amount, Number.isInteger(Number(s.amount)) ? 0 : 2)}</b>
                </li>
              ))}
              {pendientes.length > MAX_FILAS && <li><span>y {pendientes.length - MAX_FILAS} más</span></li>}
            </ul>
          ) : (
            <div className="cartel-retiro-detalle">
              Lo pidió {haceCuanto(pendientes[0].requested_at)}
              {pendientes[0].nota && <p>“{pendientes[0].nota}”</p>}
            </div>
          )}
          <div className="cartel-retiro-acciones">
            <button type="button" className="btn" onClick={resolver}>{varios ? "Ver los retiros" : "Ver el retiro"}</button>
            <button type="button" className="btn secondary" onClick={() => setAbierto(false)}>Cerrar</button>
          </div>
          <small className="cartel-retiro-pie">Vuelve a aparecer cada 10 segundos hasta que lo marques como enviado o lo rechaces.</small>
        </div>
      </div>
    </div>
  );
}
