// VERSIÓN DE PRUEBA -- esta rama NO se mergea. Reemplaza fetch por un servidor simulado en el navegador: ningún pedido sale hacia la API
// real. Datos inventados (demo-datos.json); los retiros se guardan solo en el navegador de quien prueba.
import datos from "./demo-datos.json";

const CLAVE = "demo_retiros_v1";
const MONTOS = [1500, 820.5, 300, 2400, 95, 5000, 640, 1200, 75, 3100];
const nn = (n: number) => String(n).padStart(2, "0");

function nuevo(sup: number, amount: number, nota: string | null, minutos = 0) {
  return {
    id: `demo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    supervisor_agent_id: `s${sup}`,
    supervisor_name: `Supervisor ${nn(sup)}`,
    supervisor_default_system: sup % 2 ? "WIN_LOSE" : "PREPAGO",
    exigir_agente_en_movimientos: false,
    amount: String(amount),
    nota,
    estado: "PENDIENTE",
    payment_link: null as string | null,
    resolucion_nota: null as string | null,
    requested_at: new Date(Date.now() - minutos * 60000).toISOString(),
    resuelto_at: null as string | null,
  };
}
type Retiro = ReturnType<typeof nuevo>;

const inicial = () => MONTOS.map((m, i) => nuevo(i + 1, m, i % 3 ? null : "Retiro de prueba", 10 - i));
function leer(): Retiro[] {
  try {
    const x = JSON.parse(localStorage.getItem(CLAVE) ?? "null");
    if (Array.isArray(x)) return x;
  } catch {
    /* se arranca de cero */
  }
  const x = inicial();
  guardar(x);
  return x;
}
function guardar(x: Retiro[]) {
  localStorage.setItem(CLAVE, JSON.stringify(x));
}

const tokenDe = (role: string) =>
  "demo." + btoa(JSON.stringify({ role, email: "prueba", userId: role === "ADMIN" ? "ua" : "us1", agentId: role === "ADMIN" ? "adm" : "s1" })) + ".demo";
const rolActual = (): "ADMIN" | "SUPERVISOR" => (localStorage.getItem("dp_token") === tokenDe("SUPERVISOR") ? "SUPERVISOR" : "ADMIN");
function entrar(role: "ADMIN" | "SUPERVISOR") {
  localStorage.setItem("dp_token", tokenDe(role));
  localStorage.setItem("dp_last_activity", String(Date.now()));
}
if (rolActual() === "ADMIN") entrar("ADMIN");
if (["/", "/login", "/inicio"].includes(location.pathname)) history.replaceState({}, "", rolActual() === "ADMIN" ? "/dashboard/agentes" : "/mi-supervision");

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function grabado(rol: "ADMIN" | "SUPERVISOR", ruta: string, query: string): unknown {
  const mapa = datos[rol] as Record<string, unknown>;
  if (ruta + query in mapa) return mapa[ruta + query];
  const k = Object.keys(mapa).find((x) => x.split("?")[0] === ruta);
  if (k) return mapa[k];
  // Los supervisores son todos iguales: el detalle de cualquiera sale del que se grabó (s1).
  const m = ruta.match(/^\/supervisores\/s(\d+)(\/.*)?$/);
  if (m && m[1] !== "1") {
    const base = grabado(rol, `/supervisores/s1${m[2] ?? ""}`, query);
    if (base !== undefined) return JSON.parse(JSON.stringify(base).replaceAll('"s1"', `"s${m[1]}"`).replaceAll("Supervisor 01", `Supervisor ${nn(Number(m[1]))}`));
  }
  return undefined;
}

window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.origin);
  const metodo = (init?.method ?? "GET").toUpperCase();
  const ruta = url.pathname;
  const rol = rolActual();
  await new Promise((r) => setTimeout(r, 150));
  const retiros = leer();
  const cuerpo = typeof init?.body === "string" ? JSON.parse(init.body) : {};

  if (ruta === "/supervisores/solicitudes-retiro") return json(retiros.filter((s) => s.estado === "PENDIENTE"));
  const accion = ruta.match(/^\/supervisores\/solicitudes-retiro\/([^/]+)\/(marcar-enviado|rechazar)$/);
  if (accion && metodo === "POST") {
    const s = retiros.find((x) => x.id === accion[1]);
    if (!s || s.estado !== "PENDIENTE") return json({ error: "Esta solicitud ya fue resuelta." }, 400);
    s.estado = accion[2] === "rechazar" ? "RECHAZADO" : "ENVIADO";
    s.resuelto_at = new Date().toISOString();
    s.payment_link = cuerpo.paymentLink ?? null;
    s.resolucion_nota = cuerpo.motivo ?? null;
    guardar(retiros);
    return json(s);
  }
  if (ruta === "/portal/mi-supervision/solicitudes-retiro") {
    if (metodo === "POST") {
      const s = nuevo(1, Number(cuerpo.amount), cuerpo.nota ?? null);
      guardar([...retiros, s]);
      return json(s, 201);
    }
    return json(retiros.filter((s) => s.supervisor_agent_id === "s1").reverse());
  }
  if (ruta === "/alertas") {
    const base = grabado("ADMIN", ruta, url.search) as { alertas: unknown[] };
    const alertas = retiros
      .filter((s) => s.estado === "PENDIENTE")
      .map((s) => ({ id: `solicitud-retiro:${s.id}`, tipo: "SOLICITUD_RETIRO", severidad: "alta", mensaje: `${s.supervisor_name} solicitó un retiro de US$ ${s.amount}`, fecha: s.requested_at }));
    return json({ ...base, alertas });
  }
  const g = metodo === "GET" ? grabado(rol, ruta, url.search) : undefined;
  return g === undefined ? json({ error: "Esto no está disponible en la versión de prueba." }, 503) : json(g);
};

// Barra de la prueba, arriba de todo (también del cartel).
const estilo = document.createElement("style");
estilo.textContent = `
#demo-barra{position:fixed;top:0;left:0;right:0;z-index:999;display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:center;padding:7px 10px;background:#1b1b1b;color:#fff;font:600 13px system-ui,sans-serif}
#demo-barra button{border:1px solid #777;background:transparent;color:#fff;border-radius:8px;padding:7px 11px;font:inherit;cursor:pointer}
#demo-barra button.on{background:#fff;color:#111;border-color:#fff}
body{padding-top:var(--demo-alto,48px)!important}.cartel-retiro-velo{top:var(--demo-alto,48px)!important}`;
document.head.append(estilo);
const barra = document.createElement("div");
barra.id = "demo-barra";
const boton = (texto: string, f: () => void, on = false) => {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = texto;
  if (on) b.className = "on";
  b.addEventListener("click", f);
  barra.append(b);
};
const texto = document.createElement("span");
texto.textContent = "PRUEBA · datos inventados";
barra.append(texto);
const ir = (rol: "ADMIN" | "SUPERVISOR") => {
  entrar(rol);
  location.href = rol === "ADMIN" ? "/dashboard/agentes" : "/mi-supervision";
};
boton("Ver como administrador", () => ir("ADMIN"), rolActual() === "ADMIN");
boton("Ver como supervisor", () => ir("SUPERVISOR"), rolActual() === "SUPERVISOR");
boton("Empezar de nuevo con 10 retiros", () => {
  guardar(inicial());
  ir("ADMIN");
});
document.body.append(barra);
const medir = () => document.documentElement.style.setProperty("--demo-alto", `${barra.offsetHeight}px`);
medir();
window.addEventListener("resize", medir);
