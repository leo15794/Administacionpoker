// Formato único de montos (30/11/2026, auditoría visual): había 4 formas distintas en pantalla
// ("-US$ 2.400", "US$ -300,00", "US$ −389,00", "−US$ 756"). Desde acá todos los montos salen como
// "−US$ 1.234" -- signo menos tipográfico (U+2212) ANTES de la moneda, punto de miles y coma
// decimal. Un monto que redondea a cero no lleva signo ("US$ 0", nunca "−US$ 0").
// Cifra.tsx separa la moneda para los números grandes y deja el signo pegado al número
// ("US$ −1.234"): eso es a propósito (mockup 83), y con esto el signo también es el mismo.
export const MENOS = "\u2212";

export function money(n: number | string, decimales = 0, moneda = "US$") {
  const v = Number(n);
  if (!Number.isFinite(v)) return `${moneda} —`;
  const factor = 10 ** decimales;
  const abs = Math.round(Math.abs(v) * factor) / factor;
  const txt = abs.toLocaleString("es-AR", { minimumFractionDigits: decimales, maximumFractionDigits: decimales });
  return `${v < 0 && abs !== 0 ? MENOS : ""}${moneda} ${txt}`;
}

export function usd(n: number | string) {
  // Pedido de Leo (13/10/2026): montos sin centavos en toda la app -- se ven más limpios y
  // más fáciles de leer de un vistazo en los dashboards y tablas.
  return money(n, 0);
}

// (19/10/2026, pedido de Leo -- aprobado en el mockup) TeamBack Affiliates maneja montos chicos (una
// comisión de US$ 0,15 o 9,55) que con la regla de "sin centavos" de usd() se veían "US$ 0" y
// "US$ 10". Solo esa sección usa esta versión con 2 decimales; el resto de la app sigue con usd().
export function usdCents(n: number | string) {
  return money(n, 2);
}

/** Número con coma decimal ("403,4"), sin moneda. */
export function num(n: number | string, decimales = 0) {
  return Number(n).toLocaleString("es-AR", { minimumFractionDigits: decimales, maximumFractionDigits: decimales });
}

/** Fracción (0,125) como porcentaje con coma decimal: "12,50%". */
export function pct(n: number | string, decimales = 2) {
  return `${num(Number(n) * 100, decimales)}%`;
}

export function dateShort(s: string) {
  // Fecha "pura" (sin hora), ej. week_start/week_end/entry_date: "2026-09-13" o, si llegó
  // serializada como Date por algún lado, "2026-09-13T00:00:00.000Z". Formatearla pasando por
  // `new Date(...).toLocaleDateString()` la corre un día para cualquiera en un huso horario
  // negativo (Argentina, UTC-3), porque ese string se interpreta como medianoche UTC y se
  // convierte de vuelta a la hora local del navegador. Como una fecha así no tiene huso
  // horario real, se arma el texto directo, sin pasar por Date en ningún momento.
  const soloFecha = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.000)?Z?)?$/.exec(s);
  if (soloFecha) {
    const [, y, m, d] = soloFecha;
    return `${d}/${m}/${y}`;
  }
  // Timestamp real (occurred_at, created_at, etc.) con hora que sí importa: acá la conversión
  // a huso horario local es la correcta.
  return new Date(s).toLocaleDateString("es-AR");
}

// Igual que dateShort, pero mostrando también la hora -- para pantallas donde varios
// movimientos pueden caer el mismo día y sin la hora no se distinguen uno de otro (pedido de
// Leo, 02/10/2026, caso Wallet: "se mezclan los movimientos"). Solo tiene sentido con un
// timestamp real (occurred_at), nunca con una fecha "pura" tipo entry_date/week_start.
export function dateTime(s: string) {
  const d = new Date(s);
  const fecha = d.toLocaleDateString("es-AR");
  const hora = d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
  return `${fecha} ${hora}`;
}

/**
 * Semana desde la que valen los % que un supervisor (o agente) guarda hoy: la última cerrada (lunes a domingo anterior),
 * misma regla que el servidor (src/lib/acuerdoVigencia.ts). Devuelve "30/11 al 06/12".
 */
export function semanaUltimaCerrada(ahora: Date = new Date()) {
  const local = new Date(+ahora - 3 * 3_600_000); // Argentina, UTC-3
  const dia = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const lunes = dia - (((new Date(dia).getUTCDay() + 6) % 7) + 7) * 86_400_000;
  const f = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return `${dateShort(f(lunes)).slice(0, 5)} al ${dateShort(f(lunes + 6 * 86_400_000)).slice(0, 5)}`;
}
