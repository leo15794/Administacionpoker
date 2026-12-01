import { useState, type ReactNode } from "react";

// Pantalla de login compartida (rediseño 01/12/2026, propuesta C elegida por Leo): formulario a la izquierda y
// paño con los 4 ases que se reparten una sola vez al abrir. La usan Login (Poker Gestión) y TeamBack.
// Estilos: clases .lg-* en index.css.
const ASES: [string, boolean][] = [["♠", false], ["♥", true], ["♦", true], ["♣", false]];

export default function LoginPantalla({ marca, frase, detalle, children }: { marca: string; frase: string; detalle: string; children: ReactNode }) {
  return (
    <div className="lg-shell">
      <div className="lg-side">
        <div className="lg-brand">
          <span className="lg-mark" aria-hidden="true">♠</span>
          {marca}
        </div>
        <div className="lg-form">{children}</div>
        <div className="lg-foot">¿No tenés usuario? Pedíselo a quien administra tu cuenta.</div>
      </div>
      {/* Puramente decorativo; con "reducir movimiento" las cartas aparecen quietas. */}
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
          <b>{frase}</b>
          <span>{detalle}</span>
        </div>
      </div>
    </div>
  );
}

// Campo de contraseña con el ojito para mostrarla/ocultarla.
export function CampoClave({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const [ver, setVer] = useState(false);
  return (
    <div className="lg-pass">
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} type={ver ? "text" : "password"} autoComplete="current-password" />
      <button type="button" onClick={() => setVer((v) => !v)} aria-label={ver ? "Ocultar contraseña" : "Mostrar contraseña"} title={ver ? "Ocultar contraseña" : "Mostrar contraseña"}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
          {ver && <path d="M4 4l16 16" />}
        </svg>
      </button>
    </div>
  );
}
