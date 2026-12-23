import { Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { lazyPage } from "./lazyPage";
import Loading from "./components/Loading";
import Login from "./pages/Login";
const CambiarClave = lazyPage(() => import("./pages/CambiarClave"));
const Shell = lazyPage(() => import("./pages/Shell"));
const Resumen = lazyPage(() => import("./pages/Resumen"));
const Agentes = lazyPage(() => import("./pages/Agentes"));
const Movimientos = lazyPage(() => import("./pages/Movimientos"));
const Cierres = lazyPage(() => import("./pages/Cierres"));
const Usuarios = lazyPage(() => import("./pages/Usuarios"));
const ComisionesReferidos = lazyPage(() => import("./pages/ComisionesReferidos"));
const ResumenFinanciero = lazyPage(() => import("./pages/ResumenFinanciero"));
// (25/09/2026, pedido de Leo: "necesito un login por fuera para esta seccion... asi no me
// sirve") -- TeamBack Affiliates se monta en una ruta TOTALMENTE APARTE más abajo (/teamback),
// fuera del <RequireAuth> y del <Shell> del sistema principal -- no pasa por /login ni por
// api.getToken() (el token del sistema principal). La propia página maneja su login (ver
// TeamBackAffiliates.tsx: TbLogin, tb_token/tb_session en localStorage).
const TeamBackAffiliates = lazyPage(() => import("./pages/TeamBackAffiliates"));
const Garantias = lazyPage(() => import("./pages/Garantias"));
const Proveedores = lazyPage(() => import("./pages/Proveedores"));
const Supervisores = lazyPage(() => import("./pages/Supervisores"));
const CuentasAgentes = lazyPage(() => import("./pages/CuentasAgentes"));
const RakebackPendiente = lazyPage(() => import("./pages/RakebackPendiente"));
const CuentasSocios = lazyPage(() => import("./pages/CuentasSocios"));
const Liquidaciones = lazyPage(() => import("./pages/Liquidaciones"));
const ResumenClub = lazyPage(() => import("./pages/ResumenClub"));
const JugadoresBancados = lazyPage(() => import("./pages/JugadoresBancados"));
const Rodeo = lazyPage(() => import("./pages/Rodeo"));
const FichasSuprema = lazyPage(() => import("./pages/FichasSuprema"));
const SuperAgencias = lazyPage(() => import("./pages/SuperAgencias"));
const ResumenAgentes = lazyPage(() => import("./pages/ResumenAgentes"));
const Wallet = lazyPage(() => import("./pages/Wallet"));
const MiCuenta = lazyPage(() => import("./pages/MiCuenta"));
const MiSupervision = lazyPage(() => import("./pages/MiSupervision"));
const MisAgentes = lazyPage(() => import("./pages/MisAgentes"));
const MisSubagentes = lazyPage(() => import("./pages/MisSubagentes"));
const MiSubagente = lazyPage(() => import("./pages/MiSubagente"));
const Notificaciones = lazyPage(() => import("./pages/Notificaciones"));
const MiProveedor = lazyPage(() => import("./pages/MiProveedor"));
const MiSocio = lazyPage(() => import("./pages/MiSocio"));
const MiProveedorCierre = lazyPage(() => import("./pages/MiProveedorCierre"));
import { ConfirmProvider } from "./components/ConfirmProvider";
import { api } from "./api";

// Pantalla de inicio de la app instalada (manifest start_url): lleva a cada uno a su portal según el rol de su sesión, o al login si no hay sesión.
function Inicio() {
  const token = api.getToken();
  if (!token) return <Navigate to="/login" replace />;
  let role = "";
  try {
    role = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role;
  } catch {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={role === "ADMIN" ? "/dashboard" : role === "SUPERVISOR" ? "/mi-supervision" : role === "PROVEEDOR" ? "/mi-proveedor" : role === "SOCIO" ? "/mi-socio" : role === "SUBAGENTE" ? "/mi-subagente" : "/mi-cuenta"} replace />;
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  if (!api.getToken()) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <ConfirmProvider>
      <BrowserRouter>
        <Suspense fallback={<Loading />}>
        <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/cambiar-clave" element={<CambiarClave />} />
        <Route path="/inicio" element={<Inicio />} />

        <Route
          path="/dashboard"
          element={
            <RequireAuth>
              <Shell role="ADMIN" />
            </RequireAuth>
          }
        >
          <Route index element={<Resumen />} />
          <Route path="agentes" element={<Agentes />} />
          <Route path="movimientos" element={<Movimientos />} />
          <Route path="cierres" element={<Cierres />} />
          <Route path="wallet" element={<Wallet />} />
          <Route path="garantias" element={<Garantias />} />
          <Route path="proveedores" element={<Proveedores />} />
          <Route path="supervisores" element={<Supervisores />} />
          <Route path="cuentas-agentes" element={<CuentasAgentes />} />
          {/* (29/09/2026, pedido de Leo: "la sección adelantos debería desaparecer") --
              Adelantos.tsx dejó de ser una pantalla propia (se unificó adentro de
              Movimientos.tsx); esto redirige el link/bookmark viejo en vez de 404. */}
          <Route path="adelantos" element={<Navigate to="/dashboard/movimientos" replace />} />
          <Route path="rakeback-pendiente" element={<RakebackPendiente />} />
          <Route path="cuentas-socios" element={<CuentasSocios />} />
          <Route path="liquidaciones" element={<Liquidaciones />} />
          <Route path="resumen-club" element={<ResumenClub />} />
          <Route path="jugadores-bancados" element={<JugadoresBancados />} />
          <Route path="rodeo" element={<Rodeo />} />
          <Route path="fichas-suprema" element={<FichasSuprema />} />
          <Route path="super-agencias" element={<SuperAgencias />} />
          <Route path="resumen-agentes" element={<ResumenAgentes />} />
          <Route path="usuarios" element={<Usuarios />} />
          <Route path="notificaciones" element={<Notificaciones />} />
          <Route path="comisiones-referidos" element={<ComisionesReferidos />} />
          <Route path="resumen-financiero" element={<ResumenFinanciero />} />
        </Route>

        <Route
          path="/mi-cuenta"
          element={
            <RequireAuth>
              <Shell role="AGENT" />
            </RequireAuth>
          }
        >
          <Route index element={<MiCuenta />} />
          <Route path="subagentes" element={<MisSubagentes />} />
        </Route>

        <Route
          path="/mi-subagente"
          element={
            <RequireAuth>
              <Shell role="SUBAGENTE" />
            </RequireAuth>
          }
        >
          <Route index element={<MiSubagente />} />
        </Route>

        <Route
          path="/mi-supervision"
          element={
            <RequireAuth>
              <Shell role="SUPERVISOR" />
            </RequireAuth>
          }
        >
          <Route index element={<MiSupervision />} />
          <Route path="agentes" element={<MisAgentes />} />
        </Route>

        <Route
          path="/mi-socio"
          element={
            <RequireAuth>
              <Shell role="SOCIO" />
            </RequireAuth>
          }
        >
          <Route index element={<MiSocio />} />
        </Route>

        <Route
          path="/mi-proveedor"
          element={
            <RequireAuth>
              <Shell role="PROVEEDOR" />
            </RequireAuth>
          }
        >
          <Route index element={<MiProveedor />} />
          <Route path="cierre/:id" element={<MiProveedorCierre />} />
        </Route>

        {/* (25/09/2026) TeamBack Affiliates -- sección TOTALMENTE APARTE, con su propio login
            (ver el comentario arriba del import). Fuera de RequireAuth a propósito: alguien con
            SOLO un usuario de esta sección entra directo por /teamback, sin tocar /login ni el
            resto de DigiPlayers. */}
        <Route path="/teamback/*" element={<TeamBackAffiliates />} />

        <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
    </ConfirmProvider>
  );
}
