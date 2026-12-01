import { useState, type ReactNode } from "react";

// Pantalla de login compartida (rediseño 01/12/2026, propuesta C elegida por Leo): formulario a la izquierda y
// paño a la derecha. La usan Login (Poker Gestión) y TeamBack. Estilos: clases .lg-* y .mp-* en index.css.
//
// Mano animada (01/12/2026, pedido de Leo): se reparten 2 cartas a 6 jugadores, a uno le tocan A♠ A♥, salen flop,
// turn y river, todos muestran y gana el de los ases con póker de ases. Pasa una sola vez (~4 s) y es puramente decorativa: el
// formulario se puede usar desde el primer momento. Con "reducir movimiento" se ve directamente el final.

type Carta = { r: string; p: string };
const c = (r: string, p: string): Carta => ({ r, p });
const ROJO = new Set(["♥", "♦"]);
// Asientos alrededor de la mesa (centro del paño = 0,0). El 0 es el ganador, abajo al medio.
const ASIENTOS: [number, number][] = [[0, 150], [-216, 75], [-216, -75], [0, -150], [216, -75], [216, 75]];
const MANOS: [Carta, Carta][] = [
  [c("A", "♠"), c("A", "♥")],
  [c("K", "♠"), c("Q", "♠")],
  [c("10", "♥"), c("10", "♣")],
  [c("J", "♦"), c("9", "♣")],
  [c("K", "♥"), c("K", "♦")],
  [c("8", "♠"), c("7", "♠")],
];
// Flop A♦ K♣ 7♥, turn 2♠, river A♣: los ases terminan en póker; el de K♥ K♦ queda con full y pierde.
const MESA: Carta[] = [c("A", "♦"), c("K", "♣"), c("7", "♥"), c("2", "♠"), c("A", "♣")];
const MAZO: [number, number] = [0, -62];
// Tiempos (segundos)
const T_REPARTO = 0.15, PASO = 0.06, T_MIS_CARTAS = 1.05, T_FLOP = 1.35, T_TURN = 1.9, T_RIVER = 2.35, T_MUESTRAN = 2.8, T_GANA = 3.3;

function Naipe({ carta, x, y, rot = 0, sale, gira, extra = "" }: { carta: Carta; x: number; y: number; rot?: number; sale: number; gira: number; extra?: string }) {
  const st = {
    "--x": `${x}px`, "--y": `${y}px`, "--rot": `${rot}deg`,
    "--fx": `${MAZO[0] - x}px`, "--fy": `${MAZO[1] - y}px`,
    "--sale": `${sale}s`, "--gira": `${gira}s`,
  } as React.CSSProperties;
  return (
    <div className={`mp-naipe ${extra}`} style={st}>
      <div className="mp-gira">
        <div className={ROJO.has(carta.p) ? "mp-cara red" : "mp-cara"}>
          <span className="c1">{carta.r}<br />{carta.p}</span>
          <span className="cs">{carta.p}</span>
        </div>
        <div className="mp-dorso" />
      </div>
    </div>
  );
}

function ManoPoker() {
  const naipes: React.ReactNode[] = [];
  // Reparto: una carta a cada jugador, dos vueltas, empezando por la izquierda del ganador.
  for (let vuelta = 0; vuelta < 2; vuelta++) {
    for (let k = 0; k < 6; k++) {
      const asiento = (k + 1) % 6;
      const [ax, ay] = ASIENTOS[asiento];
      const i = vuelta * 6 + k;
      const gana = asiento === 0;
      naipes.push(
        <Naipe key={`h${asiento}-${vuelta}`} carta={MANOS[asiento][vuelta]} x={ax + (vuelta ? 15 : -15)} y={ay} rot={vuelta ? 6 : -6}
          sale={T_REPARTO + i * PASO} gira={gana ? T_MIS_CARTAS : T_MUESTRAN} extra={gana ? "mp-gana" : "mp-pierde"} />
      );
    }
  }
  const salidas = [T_FLOP, T_FLOP + 0.08, T_FLOP + 0.16, T_TURN, T_RIVER];
  MESA.forEach((carta, i) => {
    naipes.push(
      <Naipe key={`m${i}`} carta={carta} x={(i - 2) * 58} y={10} sale={salidas[i]} gira={salidas[i] + 0.22} extra={carta.r === "A" ? "mp-mesa mp-gana" : "mp-mesa mp-pierde"} />
    );
  });
  return (
    <div className="mp" style={{ "--gana": `${T_GANA}s` } as React.CSSProperties}>
      {ASIENTOS.map(([x, y], i) => (
        <div key={i} className={i === 0 ? "mp-asiento mp-yo" : "mp-asiento"} style={{ "--x": `${x}px`, "--y": `${y}px` } as React.CSSProperties} />
      ))}
      <div className="mp-mazo" />
      {naipes}
      <div className="mp-cartel">Gana con póker de ases</div>
    </div>
  );
}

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
        <ManoPoker />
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
