import LoginSwitch from "../components/LoginSwitch";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";

const ASES: [string, boolean][] = [["♠", false], ["♥", true], ["♦", true], ["♣", false]];

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Si la sesión se cortó desde el servidor (ver api.ts), se muestra el motivo una vez.
  const [error, setError] = useState(() => {
    try {
      const m = sessionStorage.getItem("dp_motivo_salida") ?? "";
      sessionStorage.removeItem("dp_motivo_salida");
      return m;
    } catch {
      return "";
    }
  });
  const [loading, setLoading] = useState(false);
  const [verClave, setVerClave] = useState(false);
  // "Olvidé mi contraseña" (10/11/2026, mockup 89).
  const [olvide, setOlvide] = useState(false);
  const [pedidoEnviado, setPedidoEnviado] = useState(false);
  const nav = useNavigate();

  async function pedirNueva(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api.olvideClave(email.trim());
      setPedidoEnviado(true);
    } catch (err: any) {
      setError(err.message || "No se pudo enviar el pedido.");
    } finally {
      setLoading(false);
    }
  }
  // Si la sesión venció dentro de un panel de la vista dividida, el login se abre a pantalla completa y no adentro del panel.
  useEffect(() => {
    if (window.self !== window.top) window.top!.location.href = "/login";
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const { token, role, cambiarClave } = await api.login(email, password);
      api.setToken(token);
      if (cambiarClave) return nav("/cambiar-clave");
      nav(
        role === "ADMIN" ? "/dashboard" :
        role === "SUPERVISOR" ? "/mi-supervision" :
        role === "PROVEEDOR" ? "/mi-proveedor" :
        role === "SOCIO" ? "/mi-socio" :
        role === "SUBAGENTE" ? "/mi-subagente" :
        "/mi-cuenta"
      );
    } catch (err: any) {
      setError(err.message || "No se pudo ingresar.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="lg-shell">
      <div className="lg-side">
        <div className="lg-brand">
          <span className="lg-mark" aria-hidden="true">♠</span>Poker Gestión
        </div>
        <div className="lg-form">
          <LoginSwitch actual="poker" />
          {olvide ? (
            <>
              <h2>¿Olvidaste tu contraseña?</h2>
              <div className="sub">Escribí tu usuario. Le avisamos a quien te dio el acceso para que te pase una contraseña temporal.</div>
              <form onSubmit={pedirNueva}>
                <div className="field lg-field">
                  <label htmlFor="lg-user">Usuario</label>
                  <input id="lg-user" value={email} onChange={(e) => setEmail(e.target.value)} type="text" autoComplete="username" autoFocus />
                </div>
                {error && <div className="error">{error}</div>}
                {pedidoEnviado ? (
                  <div className="success">
                    <b>✓ Listo, pedido enviado.</b> Si el usuario existe, ya le avisamos a quien te lo creó. Cuando te pase la contraseña temporal,
                    entrá y elegí una propia.
                  </div>
                ) : (
                  <button className="lg-btn" disabled={loading || email.trim().length < 2}>
                    {loading ? "Enviando..." : "Pedir contraseña nueva"}
                  </button>
                )}
              </form>
              <button type="button" className="lg-link" onClick={() => { setOlvide(false); setPedidoEnviado(false); setError(""); }}>
                ‹ Volver a ingresar
              </button>
            </>
          ) : (
            <>
              <h2>Ingresar</h2>
              <div className="sub">Entrá con el usuario que te asignaron.</div>
              <form onSubmit={onSubmit}>
                <div className="field lg-field">
                  <label htmlFor="lg-user">Usuario</label>
                  <input id="lg-user" value={email} onChange={(e) => setEmail(e.target.value)} type="text" autoComplete="username" />
                </div>
                <div className="field lg-field">
                  <label htmlFor="lg-pass">Contraseña</label>
                  <div className="lg-pass">
                    <input id="lg-pass" value={password} onChange={(e) => setPassword(e.target.value)} type={verClave ? "text" : "password"} autoComplete="current-password" />
                    <button type="button" onClick={() => setVerClave((v) => !v)} aria-label={verClave ? "Ocultar contraseña" : "Mostrar contraseña"} title={verClave ? "Ocultar contraseña" : "Mostrar contraseña"}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                        <circle cx="12" cy="12" r="3" />
                        {verClave && <path d="M4 4l16 16" />}
                      </svg>
                    </button>
                  </div>
                </div>
                {error && <div className="error">{error}</div>}
                <button className="lg-btn" disabled={loading}>
                  {loading ? "Ingresando..." : "Ingresar"}
                </button>
              </form>
              <button type="button" className="lg-link" onClick={() => { setOlvide(true); setError(""); }}>
                ¿Olvidaste tu contraseña?
              </button>
            </>
          )}
        </div>
        <div className="lg-foot">¿No tenés usuario? Pedíselo a quien administra tu cuenta.</div>
      </div>
      {/* Rediseño 01/12/2026 (propuesta C elegida por Leo): paño con los 4 ases que se reparten una sola vez al abrir.
          Puramente decorativo; con "reducir movimiento" las cartas aparecen quietas (ver .lg-* en index.css). */}
      <div className="lg-felt" aria-hidden="true">
        <div className="lg-ring" />
        <div className="lg-fan">
          {ASES.map(([palo, rojo], i) => (
            <div key={palo} className="lg-slot" style={{ "--i": i, "--r": `${(i - 1.5) * 14}deg` } as React.CSSProperties}>
              <div className="lg-flip">
                <div className={rojo ? "lg-face red" : "lg-face"}>
                  <span className="c1">A<br />{palo}</span>
                  <span className="cs">{palo}</span>
                  <span className="c2">A<br />{palo}</span>
                </div>
                <div className="lg-back" />
              </div>
            </div>
          ))}
        </div>
        <div className="lg-cap">
          <b>Tu club, en orden.</b>
          <span>Agentes, cierres semanales y saldos al día.</span>
        </div>
      </div>
    </div>
  );
}
