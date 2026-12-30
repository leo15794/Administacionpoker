import { Fragment, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import Loading from "../components/Loading";
import GlobalSearch from "../components/GlobalSearch";
import NotificationBell from "../components/NotificationBell";
import CartelRetiros from "../components/CartelRetiros";
import IdleGuard from "../components/IdleGuard";
import InstallAppBanner from "../components/InstallAppBanner";
import PortalNotificacionesBanner from "../components/PortalNotificacionesBanner";
import BandejaAvisos from "../components/BandejaAvisos";
import { DockOverlay, useMenuPos } from "../components/MenuDock";
import { IrA, PanelMas, useAtajoIrA, useFavoritos, useFavoritosVisibles, type SeccionNav } from "../components/DockFavoritos";
import { iconosPoker } from "../components/IconosPoker";
import { iconosLibro } from "../components/IconosLibro";
import { guardarInterfaz, useInterfaz, useMarcarInterfaz } from "../interfaz";
import VistaDividida, { useVistaDividida } from "../components/VistaDividida";
import Notificaciones from "./Notificaciones";
import VincularTelegram from "../components/VincularTelegram";

const iconBase = {
  resumen: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3v18h18" /><path d="M18.7 8 13 13.7l-3-3L4 16.6" />
    </svg>
  ),
  agentes: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  movimientos: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 3v12" /><path d="M17 15 21 11" /><path d="M17 15 13 11" />
      <path d="M7 21V9" /><path d="M7 9 3 13" /><path d="M7 9l4 4" />
    </svg>
  ),
  cierres: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4" /><path d="M8 2v4" /><path d="M3 10h18" /><path d="m9 16 2 2 4-4" />
    </svg>
  ),
  resumenClub: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20V10" /><path d="M18 20V4" /><path d="M6 20v-4" />
    </svg>
  ),
  jugadoresBancados: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21a8 8 0 0 0-16 0" /><circle cx="12" cy="8" r="5" /><path d="M12 3v10" />
    </svg>
  ),
  rodeo: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" /><path d="M12 3v3" /><path d="M12 18v3" /><path d="M3 12h3" /><path d="M18 12h3" />
    </svg>
  ),
  resumenAgentes: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 3v4a1 1 0 0 0 1 1h4" /><path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2Z" /><path d="M9 13h6" /><path d="M9 17h6" />
    </svg>
  ),
  usuarios: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
    </svg>
  ),
  garantias: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2 4 6v6c0 5 3.5 8.5 8 10 4.5-1.5 8-5 8-10V6l-8-4Z" /><path d="m9 12 2 2 4-4" />
    </svg>
  ),
  wallet: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="6" width="20" height="14" rx="2" /><path d="M2 10h20" /><circle cx="16" cy="15" r="1.5" />
    </svg>
  ),
  proveedores: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="7" width="18" height="13" rx="2" /><path d="M3 7l2-4h14l2 4" /><path d="M9 11v3" /><path d="M15 11v3" />
    </svg>
  ),
  supervisores: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="3" /><path d="M5 20c0-3.5 3-6 7-6s7 2.5 7 6" /><circle cx="19" cy="6" r="2" />
    </svg>
  ),
  adelantos: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2v20" /><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H7" />
    </svg>
  ),
  rakebackPendiente: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 3" />
    </svg>
  ),
  avisos: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" />
    </svg>
  ),
  notificaciones: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  ),
  cuenta: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
    </svg>
  ),
  cuentasSocios: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="8" r="3" /><circle cx="17" cy="9" r="2.5" />
      <path d="M3 20v-1a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v1" /><path d="M16 14a4 4 0 0 1 4 4v2" />
    </svg>
  ),
  gananciasPeriodo: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18" /><path d="M8 15l2.5 2.5L16 12" />
    </svg>
  ),
  liquidaciones: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" />
      <path d="M9 15l2 2 4-4" />
    </svg>
  ),
  comisionesReferidos: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" /><path d="m8 16 8-8" /><circle cx="9" cy="9" r="0.5" fill="currentColor" /><circle cx="15" cy="15" r="0.5" fill="currentColor" />
    </svg>
  ),
  resumenFinanciero: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" />
    </svg>
  ),
  logout: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" />
    </svg>
  ),
  collapse: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /><path d="m14 9-2 3 2 3" />
    </svg>
  ),
  expand: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /><path d="m12 9 2 3-2 3" />
    </svg>
  ),
  sun: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" />
    </svg>
  ),
  moon: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />
    </svg>
  ),
  // Menú hamburguesa / cerrar (15/10/2026, pedido de Leo: responsive mobile) -- abre/cierra el
  // drawer del sidebar en pantallas chicas (ver .mobile-nav-toggle / .sidebar.mobile-open en
  // index.css).
  menu: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18M3 12h18M3 18h18" />
    </svg>
  ),
  close: (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  ),
};

// Los del menú son los de póker (opción "Mesa", 22/10/2026); el resto de los íconos de la app siguen siendo los de siempre.
const iconosClasicos = { ...iconBase, ...iconosPoker };
const iconosContables: Record<keyof typeof iconosClasicos, React.ReactNode> = { ...iconosClasicos, ...iconosLibro };

type Theme = "dark" | "light";

function getInitialTheme(): Theme {
  try {
    const saved = localStorage.getItem("dp_theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* localStorage no disponible, sigue con el default */
  }
  return "light";
}

function applyTheme(theme: Theme) {
  document.documentElement.setAttribute("data-theme", theme);
}

// Menú tipo dock (21/10/2026, pedido de Leo): por defecto compacto (solo íconos, se abre al pasar el mouse) y con los grupos cerrados.
// Lo que se abre o se fija vive solo en esta sesión (sessionStorage) y se borra al cerrar sesión: la próxima vez vuelve todo comprimido.
const CLAVE_FIJO = "dp_sidebar_pinned";
const CLAVE_GRUPOS = "dp_nav_groups_open";
function getInitialPinned() {
  try {
    return sessionStorage.getItem(CLAVE_FIJO) === "1";
  } catch {
    return false;
  }
}

// Ítems del menú de ADMIN, en su orden por default — se puede reordenar arrastrando (ver
// navOrder más abajo), y ese orden queda guardado por navegador (localStorage), no es una
// preferencia del usuario en la base — cada uno arma el menú a su gusto en su propia máquina.
// (25/09/2026, pedido de Leo: reorganizar el menú en OPERACIÓN / FINANZAS / REPORTES) —
// mismos ítems, mismas rutas, mismos labels; lo único que cambia es a qué sección pertenece
// cada uno. OPERACIÓN = pantallas de uso diario/operativo (cargar cosas, administrar). FINANZAS
// = todo lo que mueve o refleja plata (wallet, garantías, adelantos, etc). REPORTES = pantallas
// de solo-lectura que resumen/analizan datos (los "resumen de..." y "ganancias por...").
const NAV_ITEMS: { key: string; to: string; end?: boolean; icon: keyof typeof iconosClasicos; label: string; group: "operacion" | "finanzas" | "reportes" }[] = [
  { key: "resumen", to: "/dashboard", end: true, icon: "resumen", label: "Resumen", group: "operacion" },
  { key: "agentes", to: "/dashboard/agentes", icon: "agentes", label: "Administración", group: "operacion" },
  // "Cargar movimiento" salió del menú (29/10/2026, pedido de Leo: no se usa más). La ruta /dashboard/movimientos sigue existiendo
  // por los accesos de Resumen ("Por cobrar") y Cierres ("Ir a Adelantos").
  { key: "cierres", to: "/dashboard/cierres", icon: "cierres", label: "Cierres semanales", group: "operacion" },
  { key: "jugadoresBancados", to: "/dashboard/jugadores-bancados", icon: "jugadoresBancados", label: "Jugadores bancados", group: "operacion" },
  { key: "fichasSuprema", to: "/dashboard/fichas-suprema", icon: "movimientos", label: "Fichas Suprema", group: "operacion" },
  { key: "usuarios", to: "/dashboard/usuarios", icon: "usuarios", label: "Usuarios y permisos", group: "operacion" },
  { key: "wallet", to: "/dashboard/wallet", icon: "wallet", label: "Wallet", group: "finanzas" },
  { key: "garantias", to: "/dashboard/garantias", icon: "garantias", label: "Garantías", group: "finanzas" },
  { key: "proveedores", to: "/dashboard/proveedores", icon: "proveedores", label: "Proveedores", group: "finanzas" },
  { key: "superAgencias", to: "/dashboard/super-agencias", icon: "agentes", label: "Super agencias", group: "finanzas" },
  { key: "supervisores", to: "/dashboard/supervisores", icon: "supervisores", label: "Supervisores", group: "finanzas" },
  { key: "cuentasAgentes", to: "/dashboard/cuentas-agentes", icon: "cuenta", label: "Agentes", group: "finanzas" },
  // "Rakeback pendiente" salió del menú (21/10/2026, pedido de Leo): todos los agentes se manejan desde Supervisores o Agentes. La ruta
  // /dashboard/rakeback-pendiente sigue existiendo (con un aviso) por si hay que volver a usarla.
  { key: "cuentasSocios", to: "/dashboard/cuentas-socios", icon: "cuentasSocios", label: "Cuentas de socios", group: "finanzas" },
  // "Liquidaciones" salió del menú (21/10/2026, pedido de Leo): todo se maneja desde Supervisores y Agentes. La ruta /dashboard/liquidaciones sigue existiendo
  // (con un aviso) como historial y por si hay que volver a usarla.
  { key: "comisionesReferidos", to: "/dashboard/comisiones-referidos", icon: "comisionesReferidos", label: "Comisiones por referido", group: "finanzas" },
  { key: "resumenClub", to: "/dashboard/resumen-club", icon: "resumenClub", label: "Resumen por club", group: "reportes" },
  { key: "rodeo", to: "/dashboard/rodeo", icon: "rodeo", label: "Resumen de Rodeo", group: "reportes" },
  // "Resumen por agente" salió del menú (22/10/2026, pedido de Leo): ya no se usa. La ruta /dashboard/resumen-agentes sigue existiendo (con un aviso) porque algunas alertas de la campana
  // todavía llevan ahí, y por si hay que volver a usarla.
  { key: "resumenFinanciero", to: "/dashboard/resumen-financiero", icon: "resumenFinanciero", label: "Resumen financiero", group: "reportes" },
];
const DEFAULT_NAV_ORDER = NAV_ITEMS.map((i) => i.key);
// Nombre corto de cada ficha del dock (rediseño 05/11/2026): debajo del ícono entra poco; el nombre completo queda en el tooltip.
const NOMBRE_CORTO: Record<string, string> = {
  resumen: "Resumen", agentes: "Admin.", cierres: "Cierres", jugadoresBancados: "Bancados", usuarios: "Usuarios",
  wallet: "Wallet", garantias: "Garantías", proveedores: "Proveed.", supervisores: "Superv.", cuentasAgentes: "Agentes",
  cuentasSocios: "Socios", comisionesReferidos: "Referidos", resumenClub: "Por club", rodeo: "Rodeo", superAgencias: "Super ag.", fichasSuprema: "Fichas S.", resumenFinanciero: "Financiero",
};
// Favoritos de fábrica del dock de escritorio (30/11/2026, pedido de Leo: "hasta 9, lo más usado es en PC"; desde el 28/12/2026, los
// que entren en el alto de la pantalla). El orden es la prioridad: si no entran todos, los últimos quedan en "Más". Cada uno los cambia
// desde "Más" con la estrella; el resto de las secciones queda en "Más" y en "Ir a…" (Ctrl+K). Ver components/DockFavoritos.tsx.
const FAVORITOS_DE_FABRICA = ["resumen", "agentes", "cierres", "jugadoresBancados", "wallet", "garantias", "proveedores", "supervisores", "cuentasSocios", "superAgencias", "cuentasAgentes", "fichasSuprema", "resumenClub", "resumenFinanciero", "usuarios", "comisionesReferidos", "rodeo"];
// Las 4 fichas fijas del dock en celular (la quinta es "Más").
const ACCESOS_CELULAR = ["resumen", "cierres", "supervisores", "wallet"];
// Secciones que se pueden poner en cada panel de la vista dividida.
const SECCIONES_DIVIDIDA = NAV_ITEMS.map((i) => ({ to: i.to, label: i.label }));
const iconoDividir = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M12 4v16" />
  </svg>
);

const iconoInterfaz = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5" />
  </svg>
);

// Ícono de cada grupo cuando el menú está compacto y el grupo cerrado.
const GROUP_ICON: Record<"operacion" | "finanzas" | "reportes", keyof typeof iconosClasicos> = { operacion: "movimientos", finanzas: "wallet", reportes: "resumenClub" };

const NAV_GROUPS: { key: "operacion" | "finanzas" | "reportes"; label: string }[] = [
  { key: "operacion", label: "Operación" },
  { key: "finanzas", label: "Finanzas" },
  { key: "reportes", label: "Reportes" },
];

function getInitialGroupsOpen(): Record<string, boolean> {
  try {
    const raw = sessionStorage.getItem(CLAVE_GRUPOS);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function getInitialNavOrder(): string[] {
  try {
    const raw = localStorage.getItem("dp_nav_order");
    if (!raw) return DEFAULT_NAV_ORDER;
    const stored: string[] = JSON.parse(raw);
    // Si algún día se agrega/saca un ítem del menú, esto no lo pierde ni lo hace desaparecer:
    // descarta keys guardadas que ya no existen y agrega al final las nuevas que falten.
    const vigentes = stored.filter((k) => DEFAULT_NAV_ORDER.includes(k));
    const faltantes = DEFAULT_NAV_ORDER.filter((k) => !vigentes.includes(k));
    return [...vigentes, ...faltantes];
  } catch {
    return DEFAULT_NAV_ORDER;
  }
}

export default function Shell({ role }: { role: "ADMIN" | "AGENT" | "SUPERVISOR" | "PROVEEDOR" | "SOCIO" | "SUBAGENTE" }) {
  const nav = useNavigate();
  const location = useLocation();
  // Dos interfaces (22/12/2026, ver interfaz.ts): el botón de arriba (en celular, el de "Más") pasa de una a la otra sin recargar.
  // Los portales (supervisor, agente, proveedor, socio, subagente) van siempre con la nueva (30/12/2026, pedido de Leo); solo el admin elige.
  const interfaz = useInterfaz();
  const contable = role !== "ADMIN" || interfaz === "contable";
  useMarcarInterfaz(contable);
  const cambiarInterfaz = () => guardarInterfaz(contable ? "clasica" : "contable");
  const icon = contable ? iconosContables : iconosClasicos;
  const [pinned, setPinned] = useState(getInitialPinned);
  const [desplegado, setDesplegado] = useState<string | null>(null);
  // Vista dividida (22/10/2026, pedido de Leo): dos secciones lado a lado. Con ella activa, el menú abre cada sección en el panel donde estabas.
  const vd = useVistaDividida();
  const rutaAnterior = useRef(location.pathname);
  useEffect(() => {
    if (rutaAnterior.current === location.pathname) return; // solo cuando la ruta cambia de verdad (no al cargar)
    rutaAnterior.current = location.pathname;
    if (!vd.visible || !location.pathname.startsWith("/dashboard")) return;
    vd.guardar(vd.foco === "izq" ? { izq: location.pathname } : { der: location.pathname });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);
  const { pos, arrastrando, empezarArrastre } = useMenuPos(() => setDesplegado(null));
  // Panel de avisos a la derecha (21/10/2026, pedido de Leo): arranca cerrado, se monta la primera vez que se abre y después queda montado
  // (oculto) para no perder lo que se estaba escribiendo; se puede agrandar a pantalla completa.
  const [avisosAbierto, setAvisosAbierto] = useState(false);
  const [avisosCompleto, setAvisosCompleto] = useState(false);
  const [avisosMontado, setAvisosMontado] = useState(false);
  // Drawer del sidebar en mobile (15/10/2026) -- estado aparte de "collapsed" (que es el
  // colapsar-a-íconos de escritorio, persistido en localStorage): este es un on/off simple,
  // nunca persistido, que arranca siempre cerrado y se cierra solo al navegar.
  const [mobileOpen, setMobileOpen] = useState(false);
  const [masAbierto, setMasAbierto] = useState(false);
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [telegramAbierto, setTelegramAbierto] = useState(false);
  const [navOrder, setNavOrder] = useState<string[]>(getInitialNavOrder);
  const [groupsOpen, setGroupsOpen] = useState<Record<string, boolean>>(getInitialGroupsOpen);
  const dragKey = useRef<string | null>(null);
  const { favs, alternar: alternarFavorito } = useFavoritos(DEFAULT_NAV_ORDER, FAVORITOS_DE_FABRICA);
  const dockRef = useRef<HTMLElement>(null);
  const favsVisibles = useFavoritosVisibles(dockRef, favs, pos, contable);
  const [dmAbierto, setDmAbierto] = useState(false);
  const [iraAbierto, setIraAbierto] = useState(false);
  const abrirIrA = useCallback(() => {
    setDmAbierto(false);
    setIraAbierto(true);
  }, []);
  const cerrarDm = useCallback(() => setDmAbierto(false), []);
  const cerrarIrA = useCallback(() => setIraAbierto(false), []);
  useAtajoIrA(role === "ADMIN", abrirIrA);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);

  // (24/09/2026, pedido de Leo: "a veces hay que apretar F5 para que se actualice") -- en vez de
  // wirear un refresh manual en cada una de las ~25 pantallas, se refresca la pantalla actual
  // sola cuando volvés a esta pestaña después de estar en otra (visibilitychange). El mecanismo
  // es cambiarle la key a <Outlet/> más abajo: React desmonta y vuelve a montar la pantalla
  // activa, lo que dispara el mismo fetch inicial que cada pantalla ya tiene al cargar -- no
  // hace falta tocar ninguna pantalla puntual. OJO: esto resetea cualquier cosa que no esté
  // guardada en esa pantalla (un formulario a medio llenar, un filtro, una fila en edición) --
  // por eso el disparador tiene que ser algo que pase solo cuando REALMENTE tiene sentido asumir
  // que no había nada a medio llenar (volviste de otra pestaña/ventana).
  // (25/09/2026, bug reportado por Leo: "cuando subís el archivo no se carga" en Jugadores
  // Bancados) -- originalmente esto también escuchaba window "focus", pero un <input
  // type="file"> abre un diálogo NATIVO del sistema operativo, que le saca el foco a la ventana
  // del navegador; al elegir el archivo y volver, ese diálogo se cierra y dispara "focus" en la
  // ventana IGUAL que si hubieras cambiado de pestaña -- eso desmontaba la pantalla (y con ella
  // el archivo recién elegido) justo después de seleccionarlo. Se sacó el disparador de foco y
  // quedó solo visibilitychange (que no se dispara con un diálogo nativo, solo con un cambio
  // real de pestaña/minimizado).
  // (25/09/2026, pedido de Leo: revisar si el auto-refresh "hacía lío" en otras pantallas) --
  // también había un segundo disparador acá, un evento "dp:datos-cambiaron" que api.ts lanzaba
  // después de CUALQUIER POST/PUT/PATCH/DELETE exitoso en cualquier parte de la app. Se sacó
  // entero: como react-router solo tiene montada la pantalla activa, ese evento nunca podía
  // ayudar a OTRA pantalla -- solo remontaba la que ya estabas mirando, y cada pantalla ya
  // refresca sola su propia lista después de sus propias acciones (patrón refresh() que ya
  // existía en toda la app, de antes de este cambio). El único efecto real que tenía era el
  // riesgo: CUALQUIER acción en CUALQUIER parte de la pantalla activa (ej. pagar una fila de la
  // lista) podía borrar de golpe un formulario a medio llenar en otra parte de esa misma
  // pantalla (ya pasó dos veces: el archivo elegido en un input, y el resultado de "Analizar
  // archivo" en Bancados/TeamBack). Ver api.ts para el detalle completo.
  const [refreshKey, setRefreshKey] = useState(0);
  const ultimoRefresh = useRef(0);
  useEffect(() => {
    function refrescar() {
      const ahora = Date.now();
      if (ahora - ultimoRefresh.current < 3000) return; // throttle: no más de 1 cada 3s
      ultimoRefresh.current = ahora;
      setRefreshKey((k) => k + 1);
    }
    function onVisibility() {
      if (document.visibilityState === "visible") refrescar();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  function moverNav(destinoKey: string) {
    const origenKey = dragKey.current;
    setDragOverKey(null);
    if (!origenKey || origenKey === destinoKey) return;
    const origenItem = NAV_ITEMS.find((i) => i.key === origenKey);
    const destinoItem = NAV_ITEMS.find((i) => i.key === destinoKey);
    if (!origenItem || !destinoItem || origenItem.group !== destinoItem.group) return;
    setNavOrder((prev) => {
      const next = prev.filter((k) => k !== origenKey);
      const idx = next.indexOf(destinoKey);
      next.splice(idx, 0, origenKey);
      try {
        localStorage.setItem("dp_nav_order", JSON.stringify(next));
      } catch {
        /* localStorage no disponible — el orden igual se aplica en esta sesión */
      }
      return next;
    });
  }

  function restablecerNavOrder() {
    setNavOrder(DEFAULT_NAV_ORDER);
    try {
      localStorage.removeItem("dp_nav_order");
    } catch {
      /* no pasa nada */
    }
  }

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    setMobileOpen(false);
    setMasAbierto(false);
  }, [location.pathname]);

  function toggleTheme() {
    setTheme((v) => {
      const next: Theme = v === "dark" ? "light" : "dark";
      try {
        localStorage.setItem("dp_theme", next);
      } catch {
        /* localStorage no disponible, no pasa nada — el toggle igual funciona en esta sesión */
      }
      return next;
    });
  }

  function logout() {
    try {
      sessionStorage.removeItem(CLAVE_FIJO);
      sessionStorage.removeItem(CLAVE_GRUPOS);
    } catch {
      /* sin almacenamiento: no hay nada que limpiar */
    }
    api.clearToken();
    nav("/login");
  }

  function togglePinned() {
    setPinned((v) => {
      const next = !v;
      try {
        sessionStorage.setItem(CLAVE_FIJO, next ? "1" : "0");
      } catch {
        /* localStorage no disponible, no pasa nada */
      }
      return next;
    });
  }

  // Grupo del ítem activo (según la ruta actual) — se muestra siempre expandido aunque el
  // usuario lo haya contraído, para no esconder "dónde estoy parado" dentro del menú.
  const activeItem = NAV_ITEMS.find((i) => (i.end ? location.pathname === i.to : location.pathname.startsWith(i.to)));
  const activeGroupKey = activeItem?.group;
  const seccionesNav: SeccionNav[] = navOrder
    .map((k) => NAV_ITEMS.find((i) => i.key === k))
    .filter((i): i is (typeof NAV_ITEMS)[number] => !!i)
    .map((i) => ({ key: i.key, to: i.to, end: i.end, label: i.label, group: i.group, icono: icon[i.icon] }));

  function toggleGroup(key: string) {
    setGroupsOpen((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        sessionStorage.setItem(CLAVE_GRUPOS, JSON.stringify(next));
      } catch {
        /* localStorage no disponible, no pasa nada */
      }
      return next;
    });
  }

  // El desplegable de la barra de arriba se cierra al navegar y al hacer clic afuera.
  useEffect(() => {
    setDesplegado(null);
  }, [location.pathname]);
  useEffect(() => {
    if (!desplegado) return;
    const fuera = (ev: MouseEvent) => {
      if (!(ev.target as HTMLElement).closest(".topnav")) setDesplegado(null);
    };
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [desplegado]);

  const rolLabel =
    role === "ADMIN" ? "Panel administrativo" :
    role === "SUPERVISOR" ? "Portal de supervisor" :
    role === "PROVEEDOR" ? "Portal de proveedor" :
    role === "SOCIO" ? "Portal de socio" :
    role === "SUBAGENTE" ? "Portal de subagente" :
    "Portal de agente";

  return (
    <div className={`app-shell menu-${pos}${role === "ADMIN" ? "" : " portal"}`}>
      <DockOverlay arrastrando={arrastrando} />
      {/* Dock de fichas (rediseño 05/11/2026, mockups 75–77): en escritorio reemplaza al menú lateral cuando está abajo o a la izquierda.
          Cada sección es una ficha; se reordenan arrastrándolas dentro de su grupo (mismo orden guardado que el menú de siempre) y el dock entero
          se mueve arrastrando la marca a un borde. En celular sigue el cajón (ver .dock-fichas en index.css). */}
      {pos !== "top" && (
        <nav
          ref={dockRef}
          className="dock-fichas df-arrastrable"
          aria-label="Menú"
          title="Arrastrá el fondo del menú a un borde (abajo, izquierda o arriba) para moverlo"
          onPointerDown={(e) => {
            // Sin la marca "P" (13/11/2026): el dock se mueve arrastrando su fondo (o los títulos de grupo), nunca desde una ficha.
            // Solo con mouse, para no pelear con el scroll táctil.
            if (e.pointerType === "touch") return;
            if ((e.target as HTMLElement).closest("a, button, input, select, .df-k")) return;
            empezarArrastre(e);
          }}
        >
          {role === "ADMIN" ? (
            NAV_GROUPS.map((grupo, gi) => {
              // Solo los favoritos que entran (los demás se dibujan ocultos para poder medir, ver useFavoritosVisibles); un grupo sin
              // favoritos no aparece. El resto está en "Más" / "Ir a…".
              const keys = navOrder.filter((key) => favs.includes(key) && NAV_ITEMS.find((i) => i.key === key)?.group === grupo.key);
              if (keys.length === 0) return null;
              const oculto = (visible: boolean) => (visible ? undefined : { display: "none" });
              const grupoVisible = keys.some((key) => favsVisibles.includes(key));
              return (
                <Fragment key={grupo.key}>
                  {gi > 0 && <span className="df-sep" aria-hidden="true" data-fav-grupo={grupo.key} style={oculto(grupoVisible)} />}
                  <div className={`df-g df-g-${grupo.key}`} data-fav-grupo={grupo.key} style={oculto(grupoVisible)}>
                    <span className="df-gl">{grupo.label}</span>
                    {keys.map((key) => {
                      const item = NAV_ITEMS.find((i) => i.key === key);
                      if (!item) return null;
                      return (
                        <NavLink
                          key={item.key}
                          to={item.to}
                          end={item.end}
                          title={item.label}
                          data-fav={item.key}
                          style={oculto(favsVisibles.includes(item.key))}
                          className={({ isActive }) => `df-k ${isActive ? "active" : ""} ${dragOverKey === item.key ? "drag-over" : ""}`}
                          draggable
                          onDragStart={() => {
                            dragKey.current = item.key;
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (dragOverKey !== item.key) setDragOverKey(item.key);
                          }}
                          onDragLeave={() => setDragOverKey((k) => (k === item.key ? null : k))}
                          onDrop={(e) => {
                            e.preventDefault();
                            moverNav(item.key);
                          }}
                          onDragEnd={() => {
                            dragKey.current = null;
                            setDragOverKey(null);
                          }}
                        >
                          <i>{icon[item.icon]}</i>
                          <span>{NOMBRE_CORTO[item.key] ?? item.label}</span>
                        </NavLink>
                      );
                    })}
                  </div>
                </Fragment>
              );
            })
          ) : (
            <div className="df-g">
              <NavLink
                to={role === "SUPERVISOR" ? "/mi-supervision" : role === "PROVEEDOR" ? "/mi-proveedor" : role === "SOCIO" ? "/mi-socio" : role === "SUBAGENTE" ? "/mi-subagente" : "/mi-cuenta"}
                end
                className={({ isActive }) => `df-k ${isActive ? "active" : ""}`}
                title={rolLabel}
              >
                <i>{icon.cuenta}</i>
                <span>{role === "SUPERVISOR" ? "Supervisión" : "Mi cuenta"}</span>
              </NavLink>
              {role === "SUPERVISOR" && (
                <NavLink to="/mi-supervision/agentes" className={({ isActive }) => `df-k ${isActive ? "active" : ""}`} title="Mis agentes">
                  <i>{icon.agentes}</i>
                  <span>Mis agentes</span>
                </NavLink>
              )}
              {role === "AGENT" && (
                <NavLink to="/mi-cuenta/subagentes" className={({ isActive }) => `df-k ${isActive ? "active" : ""}`} title="Mis subagentes">
                  <i>{icon.agentes}</i>
                  <span>Subagentes</span>
                </NavLink>
              )}
            </div>
          )}
          {role === "ADMIN" && (
            <div className="df-g df-extra">
              <button
                type="button"
                className={`df-k ${dmAbierto || (activeItem && !favsVisibles.includes(activeItem.key)) ? "active" : ""}`}
                onClick={() => setDmAbierto((v) => !v)}
                title="Todas las secciones"
                data-dock-mas
                aria-expanded={dmAbierto}
              >
                <i>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="4" width="6" height="6" rx="1.5" /><rect x="14" y="4" width="6" height="6" rx="1.5" /><rect x="4" y="14" width="6" height="6" rx="1.5" /><rect x="14" y="14" width="6" height="6" rx="1.5" /></svg>
                </i>
                <span>{!dmAbierto && activeItem && !favsVisibles.includes(activeItem.key) ? NOMBRE_CORTO[activeItem.key] : "Más"}</span>
              </button>
              <button type="button" className="df-k" onClick={abrirIrA} title="Ir a una sección (Ctrl+K)">
                <i>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                </i>
                <span>Ir a…</span>
              </button>
            </div>
          )}
          <span className="df-sep df-sep-fin" aria-hidden="true" />
          <div className="df-g df-util">
            {role === "ADMIN" && navOrder.join() !== DEFAULT_NAV_ORDER.join() && (
              <button type="button" className="df-k" onClick={restablecerNavOrder} title="Vuelve las fichas al orden original">
                <i>⟲</i>
                <span>Orden</span>
              </button>
            )}
            <button type="button" className="df-k" onClick={toggleTheme} title={theme === "dark" ? "Modo día" : "Modo noche"}>
              <i>{theme === "dark" ? icon.sun : icon.moon}</i>
              <span>{theme === "dark" ? "Día" : "Noche"}</span>
            </button>
            <button type="button" className="df-k" onClick={logout} title="Cerrar sesión">
              <i>{icon.logout}</i>
              <span>Salir</span>
            </button>
          </div>
        </nav>
      )}
      {role === "ADMIN" && pos !== "top" && dmAbierto && (
        <PanelMas
          pos={pos}
          grupos={NAV_GROUPS}
          secciones={seccionesNav}
          favs={favs}
          visibles={favsVisibles}
          onAlternar={alternarFavorito}
          onCerrar={cerrarDm}
        />
      )}
      {role === "ADMIN" && iraAbierto && <IrA secciones={seccionesNav} onCerrar={cerrarIrA} />}
      <header className="topnav">
        <div className="tn-brand" onPointerDown={empezarArrastre} title="Arrastrá a un borde (abajo, izquierda o arriba) para mover el menú">
          <div className="brand-mark" aria-hidden="true">P</div>
          <b>Poker Gestión</b>
        </div>
        <nav className="tn-links">
          {role === "ADMIN" ? (
            NAV_GROUPS.map((grupo) => {
              const keys = navOrder.filter((key) => NAV_ITEMS.find((i) => i.key === key)?.group === grupo.key);
              if (keys.length === 0) return null;
              return (
                <div key={grupo.key} className={`tn-g ${activeGroupKey === grupo.key ? "on" : ""} ${desplegado === grupo.key ? "open" : ""}`}>
                  <button type="button" onClick={() => setDesplegado((d) => (d === grupo.key ? null : grupo.key))}>
                    {grupo.label} <span className="tn-chev">▾</span>
                  </button>
                  {desplegado === grupo.key && (
                    <div className="tn-dd">
                      {keys.map((key) => {
                        const item = NAV_ITEMS.find((i) => i.key === key);
                        if (!item) return null;
                        return (
                          <NavLink key={item.key} to={item.to} end={item.end} className="tn-item">
                            {icon[item.icon]} {item.label}
                          </NavLink>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <>
              <NavLink to={role === "SUPERVISOR" ? "/mi-supervision" : role === "PROVEEDOR" ? "/mi-proveedor" : role === "SOCIO" ? "/mi-socio" : role === "SUBAGENTE" ? "/mi-subagente" : "/mi-cuenta"} end className="tn-item tn-solo">
                {icon.cuenta} {role === "SUPERVISOR" ? "Mi supervisión" : role === "PROVEEDOR" ? "Mi proveedor" : role === "SOCIO" ? "Mi cuenta de socio" : "Mi cuenta"}
              </NavLink>
              {role === "SUPERVISOR" && (
                <NavLink to="/mi-supervision/agentes" className="tn-item tn-solo">
                  {icon.agentes} Mis agentes
                </NavLink>
              )}
              {role === "AGENT" && (
                <NavLink to="/mi-cuenta/subagentes" className="tn-item tn-solo">
                  {icon.agentes} Mis subagentes
                </NavLink>
              )}
            </>
          )}
        </nav>
        <div className="tn-right">
          <span className="tn-rol">{rolLabel}</span>
          {role === "ADMIN" && (
            <button className="btn secondary" onClick={() => setTelegramAbierto(true)} title="Vincular Telegram para cargar y descargar desde el bot">
              ✈ Telegram
            </button>
          )}
          {telegramAbierto && <VincularTelegram onClose={() => setTelegramAbierto(false)} />}
          <button className="btn secondary sidebar-tema" onClick={toggleTheme} title={theme === "dark" ? "Modo día" : "Modo noche"} aria-label={theme === "dark" ? "Modo día" : "Modo noche"}>
            {theme === "dark" ? icon.sun : icon.moon}
          </button>
          <button className="btn secondary" onClick={logout} title="Cerrar sesión">
            {icon.logout} Cerrar sesión
          </button>
        </div>
      </header>
      <div className="mobile-topbar">
        {/* El admin navega con el dock de abajo + "Más"; los portales siguen con el cajón. */}
        {role !== "ADMIN" && (
          <button className="mobile-nav-toggle" onClick={() => setMobileOpen(true)} title="Abrir menú" aria-label="Abrir menú">
            {icon.menu}
          </button>
        )}
        {role === "ADMIN" && <div className="brand-mark" aria-hidden="true">P</div>}
        <div className="brand-text">
          <div className="t1">Poker Gestión</div>
          <div className="t2">{rolLabel}</div>
        </div>
      </div>
      <div className={`sidebar-backdrop ${mobileOpen ? "show" : ""}`} onClick={() => setMobileOpen(false)} />
      <div className={`sidebar ${pinned ? "" : "rail"} ${mobileOpen ? "mobile-open" : ""}`}>
        {/* Marca y botón de colapsar en la MISMA fila (21/10/2026, pedido de Leo: el botón solo en su propia fila dejaba un espacio muerto arriba). */}
        <div className="brand">
          <div className="brand-mark brand-mark-drag" onPointerDown={empezarArrastre} title="Arrastrá a un borde (abajo, izquierda o arriba) para mover el menú">P</div>
          <div className="brand-info">
            <h1>Poker Gestión</h1>
            <div className="sub">{rolLabel}</div>
          </div>
          <button className="mobile-close" onClick={() => setMobileOpen(false)} title="Cerrar menú" aria-label="Cerrar menú">
            {icon.close}
          </button>
          <button
            className="sidebar-toggle"
            onClick={togglePinned}
            title={pinned ? "Volver a compacto (se abre al pasar el mouse)" : "Dejar el menú abierto"}
          >
            {pinned ? icon.collapse : icon.expand}
          </button>
        </div>

        <nav>
          {role === "ADMIN" ? (
            <>
              {NAV_GROUPS.map((grupo) => {
                const keysDelGrupo = navOrder.filter((key) => NAV_ITEMS.find((i) => i.key === key)?.group === grupo.key);
                if (keysDelGrupo.length === 0) return null;
                const contraido = !groupsOpen[grupo.key] && grupo.key !== activeGroupKey;
                return (
                  <div key={grupo.key} className="nav-section">
                    <button
                      type="button"
                      className="nav-section-label"
                      onClick={() => toggleGroup(grupo.key)}
                      title={contraido ? `Mostrar ${grupo.label}` : `Ocultar ${grupo.label}`}
                    >
                      <span className="nav-section-icon">{icon[GROUP_ICON[grupo.key]]}</span>
                      <span className="nav-section-text">{grupo.label}</span>
                      <span className={`nav-section-chevron ${contraido ? "collapsed" : ""}`}>▾</span>
                    </button>
                    {!contraido && keysDelGrupo.map((key) => {
                      const item = NAV_ITEMS.find((i) => i.key === key);
                      if (!item) return null;
                      return (
                        <div
                          key={item.key}
                          className={`nav-drag-item ${dragOverKey === item.key ? "drag-over" : ""}`}
                          draggable
                          onDragStart={() => {
                            dragKey.current = item.key;
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (dragOverKey !== item.key) setDragOverKey(item.key);
                          }}
                          onDragLeave={() => setDragOverKey((k) => (k === item.key ? null : k))}
                          onDrop={(e) => {
                            e.preventDefault();
                            moverNav(item.key);
                          }}
                          onDragEnd={() => {
                            dragKey.current = null;
                            setDragOverKey(null);
                          }}
                        >
                          <NavLink to={item.to} end={item.end} draggable={false} className="nav-link" title={item.label}>
                            <span className="nav-drag-handle" title="Arrastrar para reordenar">⠿</span>
                            {icon[item.icon]} {item.label}
                          </NavLink>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              <button
                className="nav-link nav-restablecer"
                onClick={restablecerNavOrder}
                title="Vuelve el menú al orden original"
              >
                Restablecer orden del menú
              </button>
            </>
          ) : role === "SUPERVISOR" ? (
            <>
              <NavLink to="/mi-supervision" end className="nav-link" title="Mi supervisión">{icon.cuenta} Mi supervisión</NavLink>
              {/* Panel propio para manejar a sus agentes (06/11/2026, mockup 80): usuarios y % por club. */}
              <NavLink to="/mi-supervision/agentes" className="nav-link" title="Mis agentes">{icon.agentes} Mis agentes</NavLink>
            </>
          ) : role === "PROVEEDOR" ? (
            <NavLink to="/mi-proveedor" className="nav-link" title="Mi proveedor">{icon.cuenta} Mi proveedor</NavLink>
          ) : role === "SOCIO" ? (
            <NavLink to="/mi-socio" className="nav-link" title="Mi cuenta de socio">{icon.cuenta} Mi cuenta de socio</NavLink>
          ) : role === "SUBAGENTE" ? (
            <NavLink to="/mi-subagente" className="nav-link" title="Mis cierres">{icon.cuenta} Mis cierres</NavLink>
          ) : (
            <>
              <NavLink to="/mi-cuenta" end className="nav-link" title="Mi cuenta">{icon.cuenta} Mi cuenta</NavLink>
              {<NavLink to="/mi-cuenta/subagentes" className="nav-link" title="Mis subagentes">{icon.agentes} Mis subagentes</NavLink>}
            </>
          )}
        </nav>

        <div className="sidebar-footer">
          <button className="btn secondary sidebar-tema" onClick={toggleTheme} title={theme === "dark" ? "Modo día" : "Modo noche"} aria-label={theme === "dark" ? "Modo día" : "Modo noche"}>
            {theme === "dark" ? icon.sun : icon.moon}
          </button>
          <button className="btn secondary sidebar-salir" onClick={logout} title="Cerrar sesión">
            {icon.logout} Cerrar sesión
          </button>
        </div>
      </div>
      <div className={`main ${avisosAbierto && !avisosCompleto ? "main-con-avisos" : ""} ${vd.visible ? "main-dividido" : ""}`}>
        <InstallAppBanner variante={role === "ADMIN" ? "admin" : "portal"} />
        {role !== "ADMIN" && role !== "SUBAGENTE" && <BandejaAvisos />}
        {role !== "ADMIN" && role !== "SUBAGENTE" && <PortalNotificacionesBanner />}
        {role === "ADMIN" && (
          <div className="main-topbar">
            <GlobalSearch />
            <button
              type="button"
              className="np-open cambiar-ui"
              onClick={cambiarInterfaz}
              title={contable ? "Volver a la interfaz de siempre" : "Probar la interfaz nueva, tipo libro contable"}
            >
              {iconoInterfaz}
              <span>{contable ? "Interfaz anterior" : "Interfaz nueva"}</span>
            </button>
            {vd.posible && (
              <button
                type="button"
                className={`np-open ${vd.visible ? "on" : ""}`}
                title={vd.visible ? "Volver a una sola pantalla" : "Ver dos secciones lado a lado"}
                onClick={() =>
                  vd.visible
                    ? vd.guardar({ activa: false })
                    : vd.guardar({
                        activa: true,
                        izq: location.pathname.startsWith("/dashboard") ? location.pathname : "/dashboard",
                        der: vd.estado.der === location.pathname ? "/dashboard" : vd.estado.der,
                      })
                }
              >
                {iconoDividir}
                <span>Dividir</span>
              </button>
            )}
            <button
              type="button"
              className="np-open"
              title="Enviar avisos a supervisores, agentes y proveedores"
              onClick={() => {
                setAvisosMontado(true);
                setAvisosAbierto((v) => !v);
              }}
            >
              {icon.avisos}
              <span>Avisos</span>
            </button>
            <NotificationBell />
          </div>
        )}
        {vd.visible ? (
          <VistaDividida
            estado={vd.estado}
            secciones={SECCIONES_DIVIDIDA}
            foco={vd.foco}
            onFoco={vd.setFoco}
            onCambio={vd.guardar}
            onSalir={() => vd.guardar({ activa: false })}
            onAbrirCompleta={(ruta) => {
              vd.guardar({ activa: false });
              nav(ruta);
            }}
          />
        ) : (
          <Suspense fallback={<Loading />}>
            <Outlet key={`${location.pathname}:${refreshKey}`} />
          </Suspense>
        )}
      </div>
      {/* (19/10/2026, pedido de Leo, mockup aprobado) Barra inferior SOLO en celular y SOLO para el
          admin: 4 accesos de uso diario + "Más", que abre el mismo menú lateral de siempre (que
          sigue teniendo los ~18 ítems). Se oculta por CSS arriba de 768px (ver .bottom-nav). */}
      {/* Rediseño (05/11/2026, mockup 78): en celular la barra pasa a ser un dock de 5 fichas (la activa sobresale) y "Más" abre una hoja
          con todas las secciones como fichas, más modo día/noche y salir. Reemplaza al cajón lateral para el admin. */}
      {role === "ADMIN" && (
        <nav className="bottom-nav" aria-label="Accesos rápidos">
          {ACCESOS_CELULAR.map((key) => {
            const item = NAV_ITEMS.find((i) => i.key === key)!;
            return (
              <NavLink key={key} to={item.to} end={item.end} className="bottom-nav-item">
                <i>{icon[item.icon]}</i>
                <span>{NOMBRE_CORTO[key]}</span>
              </NavLink>
            );
          })}
          <button type="button" className={`bottom-nav-item ${masAbierto || !ACCESOS_CELULAR.includes(activeItem?.key ?? "") ? "active" : ""}`} onClick={() => setMasAbierto(true)}>
            <i>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="4" width="6" height="6" rx="1.5" /><rect x="14" y="4" width="6" height="6" rx="1.5" /><rect x="4" y="14" width="6" height="6" rx="1.5" /><rect x="14" y="14" width="6" height="6" rx="1.5" /></svg>
            </i>
            <span>{!masAbierto && activeItem && !ACCESOS_CELULAR.includes(activeItem.key) ? NOMBRE_CORTO[activeItem.key] : "Más"}</span>
          </button>
        </nav>
      )}
      {role === "ADMIN" && masAbierto && (
        <>
          <div className="mas-velo" onClick={() => setMasAbierto(false)} />
          <div className="mas-hoja" role="dialog" aria-label="Todas las secciones">
            <div className="mas-asa" />
            <h3>Todas las secciones</h3>
            {NAV_GROUPS.map((grupo) => {
              const keys = navOrder.filter((key) => NAV_ITEMS.find((i) => i.key === key)?.group === grupo.key);
              if (keys.length === 0) return null;
              return (
                <Fragment key={grupo.key}>
                  <div className="mas-gr">{grupo.label}</div>
                  <div className="mas-fichas">
                    {keys.map((key) => {
                      const item = NAV_ITEMS.find((i) => i.key === key)!;
                      return (
                        <NavLink key={key} to={item.to} end={item.end} className="mas-k" onClick={() => setMasAbierto(false)}>
                          <i>{icon[item.icon]}</i>
                          <span>{item.label}</span>
                        </NavLink>
                      );
                    })}
                  </div>
                </Fragment>
              );
            })}
            <div className="mas-pie">
              <button type="button" onClick={cambiarInterfaz}>{iconoInterfaz} {contable ? "Interfaz anterior" : "Interfaz nueva"}</button>
              <button type="button" onClick={toggleTheme}>{theme === "dark" ? icon.sun : icon.moon} {theme === "dark" ? "Modo día" : "Modo noche"}</button>
              <button type="button" onClick={logout}>{icon.logout} Salir</button>
            </div>
          </div>
        </>
      )}
      {role === "ADMIN" && avisosMontado && (
        <aside className={`np ${avisosCompleto ? "full" : "dock"}${avisosAbierto ? "" : " is-hidden"}`} aria-label="Enviar avisos">
          <div className="np-h">
            <h3>Notificaciones</h3>
            <button type="button" className="np-ic" title={avisosCompleto ? "Volver al panel" : "Pantalla completa"} onClick={() => setAvisosCompleto((v) => !v)}>{avisosCompleto ? "⤡" : "⤢"}</button>
            <button type="button" className="np-ic" title="Cerrar" onClick={() => { setAvisosAbierto(false); setAvisosCompleto(false); }}>✕</button>
          </div>
          <div className="np-body">
            <Notificaciones layout={avisosCompleto ? "completa" : "panel"} />
          </div>
        </aside>
      )}
      {/* En la vista dividida lo muestra solo la ventana principal, no cada panel (iframe). */}
      {role === "ADMIN" && window.self === window.top && (
        <CartelRetiros
          enSupervisores={(vd.visible ? [vd.estado.izq, vd.estado.der] : [location.pathname]).some((r) => r.startsWith("/dashboard/supervisores"))}
          onRecargar={() => setRefreshKey((k) => k + 1)}
        />
      )}
      <IdleGuard />
    </div>
  );
}
