// Bot de Telegram para Carga/Descarga de fichas (17/12/2026, pedido de Leo). Hace EXACTAMENTE lo mismo que el botón
// Carga/Descarga de Supervisores/Agentes en el panel (registrarMovimientoSupervisor): anota el movimiento en la cuenta
// consolidada. No pasa fichas en la app del club (Leo eligió "Anotar en el panel").
//
// Reglas de seguridad:
//   - Solo responde, en chat privado, a usuarios ADMIN del panel que vincularon su Telegram con un código de un solo uso
//     generado en el panel (17/12/2026, pedido de Leo: "login con los mismos usuarios"); respaldo: TELEGRAM_USUARIOS.
//     El vínculo se corta solo si al usuario le cambian la contraseña, el rol o lo desactivan.
//   - Nada se registra sin tocar "Confirmar", que muestra antes el saldo de la cuenta antes y después.
//   - Cada pedido queda en telegram_operaciones (quién, qué, cuándo, resultado) y el movimiento lleva
//     created_by = "<email del panel> (telegram <id>)". Un Confirmar se puede tocar una sola vez (se reclama la fila con un UPDATE
//     condicional), solo lo puede tocar quien hizo el pedido, y vence a los 10 minutos.
import crypto from "node:crypto";
import { pool } from "../db/pool.js";
import { estadoAccesoCacheado } from "../lib/sesiones.js";
import { tg, teclado, escaparHtml, usuariosAutorizados, type Boton } from "../lib/telegram.js";
import {
  registrarMovimientoSupervisor,
  agentesDeLaCuenta,
  esSupervisorWinLose,
  listSaldosPorAgenteSupervisor,
} from "./supervisores.js";

const VENCE_MIN = 10;

let tablaLista = false;
export async function asegurarTablaTelegram() {
  if (tablaLista) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS telegram_operaciones (
      id          TEXT PRIMARY KEY,
      chat_id     TEXT NOT NULL,
      tg_user_id  TEXT NOT NULL,
      tg_username TEXT,
      tipo        TEXT NOT NULL,
      estado      TEXT NOT NULL DEFAULT 'PENDIENTE',
      datos       JSONB NOT NULL DEFAULT '{}'::jsonb,
      texto       TEXT,
      movimiento_id TEXT,
      error       TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE telegram_operaciones ADD COLUMN IF NOT EXISTS panel_user_id TEXT;
    CREATE TABLE IF NOT EXISTS telegram_vinculos (
      tg_user_id  TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL UNIQUE REFERENCES agent_users(id) ON DELETE CASCADE,
      tg_username TEXT,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS telegram_codigos (
      codigo     TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES agent_users(id) ON DELETE CASCADE,
      expira_at  TIMESTAMPTZ NOT NULL,
      usado_at   TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );`);
  tablaLista = true;
}

function idCorto(): string {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

// ----------------------------------------------------------------------------------------------------------------
// Lectura del mensaje
// ----------------------------------------------------------------------------------------------------------------

export type Pedido =
  | { tipo: "AYUDA" }
  | { tipo: "SALDO"; nombre: string }
  // nombre vacío o importe null: se completan con botones (elegir agente) o escribiendo solo el monto.
  | { tipo: "CARGA" | "DESCARGA"; nombre: string; importe: number | null; usdtReal: boolean | null }
  | { tipo: "ERROR"; mensaje: string };

// Importes como se escriben en Argentina: "5000", "5.000", "5.000,50", "5000,5", "1,234.5" no (ambiguo -> se toma la
// última marca como decimal).
export function leerImporte(s: string): number | null {
  let t = s.replace(/^\$|^us\$|^usd/i, "").trim();
  if (!/^\d[\d.,]*$/.test(t)) return null;
  const tienePunto = t.includes(".");
  const tieneComa = t.includes(",");
  if (tienePunto && tieneComa) {
    const dec = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
    t = t.slice(0, dec).replace(/[.,]/g, "") + "." + t.slice(dec + 1);
  } else if (tieneComa) {
    t = /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  } else if (tienePunto) {
    if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  }
  if ((t.match(/\./g) ?? []).length > 1) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

// Texto de los botones fijos de abajo del chat (teclado de respuesta): al tocarlos, Telegram manda ese texto tal cual.
export const BOTON_CARGAR = "📥 Cargar";
export const BOTON_DESCARGAR = "📤 Descargar";
export const BOTON_SALDO = "💰 Saldo";
export const TECLADO_FIJO = {
  keyboard: [[{ text: BOTON_CARGAR }, { text: BOTON_DESCARGAR }], [{ text: BOTON_SALDO }]],
  resize_keyboard: true,
  is_persistent: true,
};

export function leerPedido(textoOriginal: string): Pedido {
  // Se saca el emoji de adelante de los botones fijos ("📥 Cargar" -> "Cargar") y el @bot de los comandos de grupo.
  const texto = textoOriginal.trim().replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}\/]+/u, "").replace(/^(\/\w+)@\w+/, "$1");
  const bajo = texto.toLowerCase();
  if (!bajo || /^\/?(start|ayuda|help|id)\b/.test(bajo)) return { tipo: "AYUDA" };
  const [verbo, ...resto] = texto.split(" ");
  const v = verbo.toLowerCase().replace(/^\//, "");
  if (v === "saldo") {
    return { tipo: "SALDO", nombre: resto.join(" ").trim() };
  }
  const tipo = v === "cargar" || v === "carga" ? "CARGA" : v === "descargar" || v === "descarga" ? "DESCARGA" : null;
  if (!tipo) return { tipo: "AYUDA" };

  let palabras = [...resto];
  let usdtReal: boolean | null = null;
  const sinUsdt = palabras.findIndex((p, i) => p.toLowerCase() === "sin" && palabras[i + 1]?.toLowerCase() === "usdt");
  if (sinUsdt >= 0) {
    usdtReal = false;
    palabras.splice(sinUsdt, 2);
  }
  const conUsdt = palabras.findIndex((p) => p.toLowerCase() === "usdt");
  if (conUsdt >= 0) {
    usdtReal = true;
    palabras.splice(conUsdt, 1);
  }
  let importe: number | null = null;
  for (let i = palabras.length - 1; i >= 0; i--) {
    const n = leerImporte(palabras[i]);
    if (n !== null) {
      importe = n;
      palabras.splice(i, 1);
      break;
    }
  }
  return { tipo, nombre: palabras.join(" ").trim(), importe, usdtReal };
}

export const AYUDA =
  "Usá los botones de abajo (<b>Cargar</b>, <b>Descargar</b>, <b>Saldo</b>): elegís el agente, escribís el monto y confirmás.\n\n" +
  "También podés escribirlo de una:\n" +
  "• <code>cargar Rodrigo 5000</code>\n" +
  "• <code>descargar Rodrigo 2000</code>\n" +
  "• <code>saldo Rodrigo</code>\n\n" +
  "Agregá <code>usdt</code> si hubo transferencia real de USDT (mueve Wallet Manos) o <code>sin usdt</code> si no. " +
  "Si no lo ponés, va igual que en el panel: en una cuenta de agente la descarga va con USDT; lo demás, sin.\n\n" +
  "Antes de anotar nada te muestro el saldo antes y después, y tenés que tocar <b>Confirmar</b>.";

// ----------------------------------------------------------------------------------------------------------------
// Resolver a quién se refiere el nombre y en qué cuenta se anota
// ----------------------------------------------------------------------------------------------------------------

async function buscarAgentes(nombre: string): Promise<{ id: string; name: string }[]> {
  const exacto = await pool.query(`SELECT id, name FROM agents WHERE active = true AND lower(name) = lower($1)`, [nombre]);
  if (exacto.rows.length) return exacto.rows;
  const parecido = await pool.query(
    `SELECT id, name FROM agents WHERE active = true AND name ILIKE '%' || $1 || '%' ORDER BY length(name), name LIMIT 9`,
    [nombre.replace(/[%_\\]/g, "")]
  );
  return parecido.rows;
}

type Cuenta =
  | { ok: true; ownerId: string; ownerName: string; agentId: string | null; agentName: string | null; individual: boolean; winLose: boolean }
  | { ok: false; mensaje: string };

// Mismo criterio que el panel: si el agente tiene su propia cuenta consolidada (Agentes, o es supervisor), va ahí; si
// reporta a un supervisor con cuenta consolidada, va a la cuenta del supervisor con el agente como dato.
async function cuentaDeAgente(agentId: string, paraSaldo = false): Promise<Cuenta> {
  const a = (await pool.query(`SELECT * FROM agents WHERE id = $1`, [agentId])).rows[0];
  if (!a) return { ok: false, mensaje: "No encontré ese agente." };
  if (a.usa_cuenta_consolidada) {
    const c = await agentesDeLaCuenta(a.id);
    if (c && !c.individual && a.exigir_agente_en_movimientos && !paraSaldo) {
      return {
        ok: false,
        mensaje: `<b>${escaparHtml(a.name)}</b> es supervisor y su cuenta pide indicar el agente. Escribí el nombre del agente a cargo en vez del supervisor.`,
      };
    }
    return { ok: true, ownerId: a.id, ownerName: a.name, agentId: null, agentName: null, individual: !!c?.individual, winLose: esSupervisorWinLose(a) };
  }
  if (a.supervisor) {
    const s = (await pool.query(`SELECT * FROM agents WHERE name = $1 AND usa_cuenta_consolidada = true`, [a.supervisor])).rows[0];
    if (s) {
      if (!s.active) return { ok: false, mensaje: `La cuenta de ${escaparHtml(s.name)} está dada de baja.` };
      return { ok: true, ownerId: s.id, ownerName: s.name, agentId: a.id, agentName: a.name, individual: false, winLose: esSupervisorWinLose(s) };
    }
  }
  return {
    ok: false,
    mensaje: `<b>${escaparHtml(a.name)}</b> no tiene cuenta en Supervisores ni en Agentes del panel, así que no hay dónde anotar la carga.`,
  };
}

// Agentes que se pueden elegir con botones: los que tienen dónde anotarse (misma regla que cuentaDeAgente). Para Saldo
// también entran las cuentas Win/Lose y los supervisores.
async function agentesOperables(paraSaldo: boolean): Promise<{ id: string; name: string }[]> {
  const r = await pool.query(
    `WITH cons AS (SELECT name, default_system FROM agents WHERE usa_cuenta_consolidada = true AND active = true)
     SELECT a.id, a.name FROM agents a
     WHERE a.active = true AND (
       (a.usa_cuenta_consolidada = true AND ($1 OR (a.default_system <> 'WIN_LOSE' AND (
          NOT a.exigir_agente_en_movimientos
          OR (a.account_type <> 'SUPERVISOR' AND NOT EXISTS (SELECT 1 FROM agents x WHERE x.supervisor = a.name))))))
       OR (a.usa_cuenta_consolidada = false AND EXISTS (SELECT 1 FROM cons s WHERE s.name = a.supervisor AND ($1 OR s.default_system <> 'WIN_LOSE')))
     )
     ORDER BY lower(a.name)`,
    [paraSaldo]
  );
  return r.rows;
}

async function clubesPara(agentId: string): Promise<{ id: string; name: string }[]> {
  const deals = await pool.query(
    `SELECT DISTINCT c.id, c.name FROM agent_club_deals d JOIN clubs c ON c.id = d.club_id
     WHERE d.agent_id = $1 AND c.active = true AND (d.valid_to IS NULL OR d.valid_to > now()) ORDER BY c.name`,
    [agentId]
  );
  if (deals.rows.length) return deals.rows;
  return (await pool.query(`SELECT id, name FROM clubs WHERE active = true ORDER BY name`)).rows;
}

async function saldoCuenta(ownerId: string): Promise<{ fichas: number; cc: number }> {
  const r = await pool.query(`SELECT fichas_reales, cuenta_corriente FROM supervisor_cuentas WHERE supervisor_agent_id = $1`, [ownerId]);
  return { fichas: Number(r.rows[0]?.fichas_reales ?? 0), cc: Number(r.rows[0]?.cuenta_corriente ?? 0) };
}

const fmt = (n: number) => n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// Mismos deltas que registrarMovimientoSupervisor (y que deltasMovSup en el panel).
export function deltas(tipo: "CARGA" | "DESCARGA", importe: number, usdtReal: boolean) {
  if (tipo === "CARGA") return { f: importe, cc: usdtReal ? 0 : -importe };
  return { f: -importe, cc: usdtReal ? 0 : importe };
}

// ----------------------------------------------------------------------------------------------------------------
// Conversación
// ----------------------------------------------------------------------------------------------------------------

type Datos = {
  tipo: "CARGA" | "DESCARGA" | "SALDO";
  nombre: string;
  importe?: number;
  usdtPedido?: boolean | null;
  agentes?: { id: string; name: string }[];
  agentId?: string;
  cuenta?: Extract<Cuenta, { ok: true }>;
  clubes?: { id: string; name: string }[];
  clubId?: string;
  clubName?: string;
  usdtReal?: boolean;
  // En qué paso está el pedido cuando espera texto: AGENTE (lo que escriba es una búsqueda) o MONTO.
  paso?: "AGENTE" | "MONTO" | "CLUB" | "CONFIRMAR";
  pagina?: number;
};

const POR_PAGINA = 12;

function botonesAgentes(opId: string, d: Datos): Boton[][] {
  const lista = d.agentes ?? [];
  const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
  const pag = Math.min(Math.max(d.pagina ?? 0, 0), paginas - 1);
  const filas: Boton[][] = [];
  lista.slice(pag * POR_PAGINA, (pag + 1) * POR_PAGINA).forEach((a, j) => {
    const b = { text: a.name, callback_data: `ag:${opId}:${pag * POR_PAGINA + j}` };
    if (j % 2 === 0) filas.push([b]);
    else filas[filas.length - 1].push(b);
  });
  if (paginas > 1) {
    const nav: Boton[] = [];
    if (pag > 0) nav.push({ text: "◀ Anteriores", callback_data: `pg:${opId}:${pag - 1}` });
    nav.push({ text: `${pag + 1}/${paginas}`, callback_data: `pg:${opId}:${pag}` });
    if (pag < paginas - 1) nav.push({ text: "Siguientes ▶", callback_data: `pg:${opId}:${pag + 1}` });
    filas.push(nav);
  }
  filas.push([{ text: "✖ Cancelar", callback_data: `no:${opId}` }]);
  return filas;
}

const verboDe = (d: Datos) => (d.tipo === "CARGA" ? "cargar" : d.tipo === "DESCARGA" ? "descargar" : "consultar");

type Respuesta = { texto: string; botones?: Boton[][] };

interface Quien {
  chatId: string;
  userId: string;
  username: string | null;
}

const etiquetaQuien = (q: Quien) => (q.username ? `@${q.username}` : `id ${q.userId}`);

async function guardar(id: string, datos: Datos, estado?: string) {
  await pool.query(
    `UPDATE telegram_operaciones SET datos = $2, estado = COALESCE($3, estado), updated_at = now() WHERE id = $1`,
    [id, JSON.stringify(datos), estado ?? null]
  );
}

// Avanza un pedido hasta la próxima pregunta (qué agente, qué club) o hasta la confirmación final.
async function avanzar(opId: string, d: Datos): Promise<Respuesta> {
  if (!d.agentId) {
    const agentes = d.nombre ? await buscarAgentes(d.nombre) : await agentesOperables(d.tipo === "SALDO");
    if (agentes.length === 0) {
      if (d.nombre) {
        await guardar(opId, d, "CANCELADA");
        return { texto: `No encontré ningún agente activo que se llame "${escaparHtml(d.nombre)}".` };
      }
      await guardar(opId, d, "CANCELADA");
      return { texto: "No hay agentes con cuenta en Supervisores/Agentes para elegir." };
    }
    if (agentes.length > 1) {
      d.agentes = agentes;
      d.pagina = 0;
      d.paso = "AGENTE";
      await guardar(opId, d);
      return {
        texto: d.nombre
          ? `¿Cuál de estos es "${escaparHtml(d.nombre)}"?`
          : `¿A quién querés ${verboDe(d)}? Tocá el nombre, o escribí parte del nombre para buscarlo.`,
        botones: botonesAgentes(opId, d),
      };
    }
    d.agentId = agentes[0].id;
  }

  if (!d.cuenta) {
    const c = await cuentaDeAgente(d.agentId, d.tipo === "SALDO");
    if (!c.ok) {
      await guardar(opId, d, "CANCELADA");
      return { texto: c.mensaje };
    }
    d.cuenta = c;
  }
  const c = d.cuenta;

  if (d.tipo === "SALDO") {
    await guardar(opId, d, "CONSULTADA");
    return { texto: await textoSaldo(c) };
  }

  if (c.winLose) {
    await guardar(opId, d, "CANCELADA");
    return { texto: `La cuenta de <b>${escaparHtml(c.ownerName)}</b> es Win/Lose: no maneja fichas, así que no tiene Carga/Descarga.` };
  }

  if (!d.importe) {
    d.paso = "MONTO";
    await guardar(opId, d);
    const quien = c.agentName ?? c.ownerName;
    return {
      texto: `¿Cuánto vas a ${verboDe(d)} ${d.tipo === "CARGA" ? "a" : "de"} <b>${escaparHtml(quien)}</b>? Escribí solo el número (ej: <code>5000</code>).`,
      botones: [[{ text: "✖ Cancelar", callback_data: `no:${opId}` }]],
    };
  }

  if (!d.clubId) {
    const clubes = await clubesPara(c.agentId ?? c.ownerId);
    if (clubes.length === 0) {
      await guardar(opId, d, "CANCELADA");
      return { texto: "No hay clubes activos para elegir." };
    }
    if (clubes.length > 1) {
      d.clubes = clubes;
      d.paso = "CLUB";
      await guardar(opId, d);
      const filas: Boton[][] = [];
      clubes.forEach((cl, i) => {
        const b = { text: cl.name, callback_data: `cl:${opId}:${i}` };
        if (i % 2 === 0) filas.push([b]);
        else filas[filas.length - 1].push(b);
      });
      filas.push([{ text: "✖ Cancelar", callback_data: `no:${opId}` }]);
      return { texto: `¿En qué club va la ${d.tipo === "CARGA" ? "carga" : "descarga"}?`, botones: filas };
    }
    d.clubId = clubes[0].id;
    d.clubName = clubes[0].name;
  }

  // USDT real: lo que escribió, o el mismo valor con que arranca el formulario del panel.
  d.usdtReal = d.usdtPedido ?? (c.individual && d.tipo === "DESCARGA");
  d.paso = "CONFIRMAR";
  await guardar(opId, d);
  return await textoConfirmacion(opId, d);
}

async function textoSaldo(c: Extract<Cuenta, { ok: true }>): Promise<string> {
  const s = await saldoCuenta(c.ownerId);
  let t =
    `<b>Cuenta de ${escaparHtml(c.ownerName)}</b>\n` +
    `Fichas: US$ ${fmt(s.fichas)}\n` +
    `Cuenta corriente: US$ ${fmt(s.cc)}\n` +
    `Saldo total: US$ ${fmt(r2(s.fichas + s.cc))}`;
  if (c.agentId) {
    try {
      const fila = (await listSaldosPorAgenteSupervisor(c.ownerId)).find((f) => f.agentId === c.agentId);
      if (fila) t += `\n\nDe eso, <b>${escaparHtml(c.agentName ?? "")}</b>: fichas US$ ${fmt(fila.fichasTiempoReal)} · cuenta corriente US$ ${fmt(fila.cuentaCorriente)}`;
    } catch {
      // el desglose es un extra: si falla, igual se muestra el total
    }
  }
  return t;
}

async function textoConfirmacion(opId: string, d: Datos): Promise<Respuesta> {
  const c = d.cuenta!;
  const s = await saldoCuenta(c.ownerId);
  const dl = deltas(d.tipo as "CARGA" | "DESCARGA", d.importe!, !!d.usdtReal);
  const texto =
    `${d.tipo === "CARGA" ? "📥 <b>Carga</b>" : "📤 <b>Descarga</b>"} de <b>US$ ${fmt(d.importe!)}</b>\n` +
    `Cuenta: <b>${escaparHtml(c.ownerName)}</b>${c.agentName ? ` (agente ${escaparHtml(c.agentName)})` : ""}\n` +
    `Club: ${escaparHtml(d.clubName ?? "")}\n` +
    `USDT real: ${d.usdtReal ? "sí (mueve Wallet Manos)" : "no (solo reclasifica en la cuenta)"}\n\n` +
    `Fichas: ${fmt(s.fichas)} → <b>${fmt(r2(s.fichas + dl.f))}</b>\n` +
    `Cuenta corriente: ${fmt(s.cc)} → <b>${fmt(r2(s.cc + dl.cc))}</b>\n\n` +
    `¿Lo anoto? (vence en ${VENCE_MIN} min)`;
  return {
    texto,
    botones: [
      [{ text: "✅ Confirmar", callback_data: `ok:${opId}` }, { text: "✖ Cancelar", callback_data: `no:${opId}` }],
      [{ text: d.usdtReal ? "Cambiar a: sin USDT real" : "Cambiar a: con USDT real", callback_data: `us:${opId}` }],
    ],
  };
}

// ----------------------------------------------------------------------------------------------------------------
// Entrada: un update de Telegram
// ----------------------------------------------------------------------------------------------------------------

// Quién escribe y con qué identidad del panel. Vía principal: un usuario ADMIN del panel que vinculó su Telegram con un
// código de un solo uso (Mi cuenta → Vincular Telegram). Respaldo: los IDs de TELEGRAM_USUARIOS en Vercel.
type Autorizado = { ok: true; panelUserId: string | null; panelEmail: string | null } | { ok: false; motivo: string };

async function autorizar(tgUserId: string): Promise<Autorizado> {
  await asegurarTablaTelegram();
  const v = (
    await pool.query(
      `SELECT v.user_id, v.created_at, u.email, u.role, u.active, u.sesion_desde
       FROM telegram_vinculos v JOIN agent_users u ON u.id = v.user_id WHERE v.tg_user_id = $1`,
      [tgUserId]
    )
  ).rows[0];
  if (v) {
    const acceso = await estadoAccesoCacheado(v.user_id);
    // Si cambió la contraseña, el estado o el rol del usuario después de vincular, el vínculo deja de valer (mismo
    // criterio que corta las sesiones del panel).
    const viejo = v.sesion_desde && new Date(v.sesion_desde).getTime() > new Date(v.created_at).getTime();
    if (acceso.ok && v.role === "ADMIN" && !viejo) return { ok: true, panelUserId: v.user_id, panelEmail: v.email };
    if (!usuariosAutorizados().has(tgUserId)) {
      return {
        ok: false,
        motivo: viejo
          ? "Tu usuario del panel cambió (contraseña, rol o estado) después de vincular Telegram. Volvé a vincularlo desde el panel."
          : v.role !== "ADMIN"
            ? "Cargar y descargar fichas es solo para administradores del panel."
            : "Tu usuario del panel no tiene acceso en este momento.",
      };
    }
  }
  if (usuariosAutorizados().has(tgUserId)) return { ok: true, panelUserId: null, panelEmail: null };
  return { ok: false, motivo: PEDIR_CODIGO };
}

export const PEDIR_CODIGO =
  "🔑 <b>Escribí tu código de vinculación</b>\n\n" +
  "Para usar el bot tenés que vincularlo con tu usuario del panel:\n" +
  "1. Entrá al panel y tocá <b>✈ Telegram</b> (arriba a la derecha).\n" +
  "2. Tocá <b>Vincular Telegram</b>: te aparece un código de 8 letras.\n" +
  "3. Escribilo acá, en este chat.\n\n" +
  "El código sirve una sola vez y vence a los 10 minutos.";

// Código del panel: 8 caracteres de este alfabeto (sin I, O, 0 ni 1 para no confundirlos).
const ES_CODIGO = /^[A-HJ-NP-Z2-9]{8}$/i;

// Cartel que Telegram muestra en el chat vacío, ANTES de tocar Iniciar (17/12/2026, pedido de Leo), y la línea corta del
// perfil del bot.
const DESCRIPCION_BOT =
  "Bot de cargas y descargas de fichas del panel de póker.\n\n" +
  "Antes de usarlo, vinculalo con tu usuario: en el panel tocá ✈ Telegram → Vincular Telegram, y escribí acá el código de 8 letras que te aparece.";

async function vincularConCodigo(codigo: string, q: Quien): Promise<string> {
  await asegurarTablaTelegram();
  const c = (
    await pool.query(
      `UPDATE telegram_codigos SET usado_at = now() WHERE codigo = $1 AND usado_at IS NULL AND expira_at > now() RETURNING user_id`,
      [codigo.toUpperCase()]
    )
  ).rows[0];
  if (!c) return "Ese código no sirve (ya se usó o venció). Generá uno nuevo desde el panel.";
  const u = (await pool.query(`SELECT email, role, active FROM agent_users WHERE id = $1`, [c.user_id])).rows[0];
  if (!u || !u.active || u.role !== "ADMIN") return "Ese usuario del panel no puede usar el bot (es solo para administradores).";
  await pool.query(`DELETE FROM telegram_vinculos WHERE user_id = $1 OR tg_user_id = $2`, [c.user_id, q.userId]);
  await pool.query(`INSERT INTO telegram_vinculos (tg_user_id, user_id, tg_username) VALUES ($1, $2, $3)`, [q.userId, c.user_id, q.username]);
  return `✅ Listo: este Telegram quedó vinculado a <b>${escaparHtml(u.email)}</b>. Lo que hagas acá queda registrado a tu nombre.`;
}

let comandosListos = false;
export async function asegurarComandos() {
  if (comandosListos) return;
  comandosListos = true;
  await tg("setMyDescription", { description: DESCRIPCION_BOT }).catch(() => {});
  await tg("setMyShortDescription", { short_description: "Cargas y descargas de fichas del panel. Se vincula con el código del panel." }).catch(() => {});
  await tg("setMyCommands", {
    commands: [
      { command: "cargar", description: "Cargar fichas a un agente" },
      { command: "descargar", description: "Descargar fichas de un agente" },
      { command: "saldo", description: "Ver el saldo de una cuenta" },
      { command: "ayuda", description: "Cómo se usa" },
    ],
  }).catch(() => {
    comandosListos = false;
  });
}

export async function procesarUpdate(update: any): Promise<void> {
  await asegurarComandos();
  if (update?.message) return procesarMensaje(update.message);
  if (update?.callback_query) return procesarBoton(update.callback_query);
}

async function pedidoAbierto(q: Quien): Promise<{ id: string; datos: Datos } | null> {
  const r = await pool.query(
    `SELECT id, datos FROM telegram_operaciones
     WHERE tg_user_id = $1 AND chat_id = $2 AND estado = 'PENDIENTE' AND updated_at > now() - ($3 || ' minutes')::interval
       AND datos->>'paso' IN ('AGENTE', 'MONTO')
     ORDER BY updated_at DESC LIMIT 1`,
    [q.userId, q.chatId, String(VENCE_MIN)]
  );
  return r.rows[0] ?? null;
}

async function procesarMensaje(msg: any) {
  const chat = msg.chat;
  if (!chat || chat.type !== "private" || !msg.from || typeof msg.text !== "string") return;
  const q: Quien = { chatId: String(chat.id), userId: String(msg.from.id), username: msg.from.username ?? null };
  const enviar = (r: Respuesta, fijo = false) =>
    tg("sendMessage", {
      chat_id: q.chatId,
      text: r.texto,
      parse_mode: "HTML",
      ...(r.botones ? { reply_markup: teclado(r.botones) } : fijo ? { reply_markup: TECLADO_FIJO } : {}),
    });

  // Vincular: "/start CODIGO" (link del panel) o "vincular CODIGO". Va antes del control de acceso: es justamente cómo se
  // obtiene.
  const vinc = /^(?:\/start|vincular)\s+([A-Za-z0-9]{6,12})$/i.exec(msg.text.trim());
  if (vinc) {
    const r = await vincularConCodigo(vinc[1], q);
    await enviar({ texto: r.startsWith("✅") ? `${r}\n\n${AYUDA}` : r }, r.startsWith("✅"));
    return;
  }

  let acceso = await autorizar(q.userId);
  // Código escrito a mano (sin "vincular" adelante) por alguien que todavía no está vinculado a un usuario del panel.
  if ((!acceso.ok || !acceso.panelUserId) && ES_CODIGO.test(msg.text.trim())) {
    const r = await vincularConCodigo(msg.text.trim(), q);
    if (r.startsWith("✅") || !acceso.ok) {
      await enviar({ texto: r.startsWith("✅") ? `${r}\n\n${AYUDA}` : r }, r.startsWith("✅"));
      return;
    }
  }
  if (!acceso.ok) {
    console.warn(`[telegram] mensaje de usuario no autorizado ${q.userId} (${q.username ?? "sin usuario"})`);
    await enviar({ texto: acceso.motivo });
    return;
  }

  const p = leerPedido(msg.text);
  if (p.tipo === "AYUDA") {
    // Texto suelto en medio de un pedido: si está eligiendo agente es una búsqueda, si falta el monto es el monto.
    const abierto = await pedidoAbierto(q);
    if (abierto) return void (await enviar(await seguirConTexto(abierto.id, abierto.datos, msg.text)));
    return void (await enviar({ texto: AYUDA }, true));
  }
  if (p.tipo === "ERROR") return void (await enviar({ texto: p.mensaje }));

  await asegurarTablaTelegram();
  // Un pedido nuevo cierra los que hubieran quedado a medias: así un botón viejo no confirma algo que ya no se ve.
  await pool.query(
    `UPDATE telegram_operaciones SET estado = 'CANCELADA', updated_at = now() WHERE tg_user_id = $1 AND estado = 'PENDIENTE'`,
    [q.userId]
  );
  const id = idCorto();
  const datos: Datos =
    p.tipo === "SALDO"
      ? { tipo: "SALDO", nombre: p.nombre }
      : { tipo: p.tipo, nombre: p.nombre, ...(p.importe ? { importe: p.importe } : {}), usdtPedido: p.usdtReal };
  await pool.query(
    `INSERT INTO telegram_operaciones (id, chat_id, tg_user_id, tg_username, tipo, datos, texto, panel_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, q.chatId, q.userId, q.username, datos.tipo, JSON.stringify(datos), msg.text.slice(0, 500), acceso.panelUserId]
  );
  try {
    await enviar(await avanzar(id, datos), true);
  } catch (err: any) {
    await pool.query(`UPDATE telegram_operaciones SET estado = 'ERROR', error = $2, updated_at = now() WHERE id = $1`, [id, String(err?.message ?? err)]);
    await enviar({ texto: `No pude armar el pedido: ${escaparHtml(String(err?.message ?? err))}` });
  }
}

async function seguirConTexto(opId: string, d: Datos, texto: string): Promise<Respuesta> {
  if (d.paso === "MONTO") {
    const n = leerImporte(texto.trim().split(/\s+/)[0] ?? "");
    if (n === null) return { texto: "No entendí el monto. Escribí solo el número, por ejemplo <code>5000</code>.", botones: [[{ text: "✖ Cancelar", callback_data: `no:${opId}` }]] };
    d.importe = n;
    return avanzar(opId, d);
  }
  // Búsqueda dentro de la lista que se estaba mostrando.
  const busca = texto.trim().toLowerCase();
  const base = d.agentes ?? [];
  const exactos = base.filter((a) => a.name.toLowerCase() === busca);
  const hallados = exactos.length ? exactos : base.filter((a) => a.name.toLowerCase().includes(busca));
  if (hallados.length === 0) {
    return { texto: `No hay ningún agente con "${escaparHtml(texto.trim())}" en la lista. Probá con otra parte del nombre.`, botones: botonesAgentes(opId, d) };
  }
  if (hallados.length === 1) {
    d.agentId = hallados[0].id;
    return avanzar(opId, d);
  }
  d.agentes = hallados;
  d.pagina = 0;
  await guardar(opId, d);
  return { texto: `Encontré ${hallados.length}. ¿Cuál es?`, botones: botonesAgentes(opId, d) };
}

async function procesarBoton(cb: any) {
  const userId = String(cb.from?.id ?? "");
  const chatId = String(cb.message?.chat?.id ?? "");
  const messageId = cb.message?.message_id;
  const responder = (text?: string) => tg("answerCallbackQuery", { callback_query_id: cb.id, ...(text ? { text } : {}) }).catch(() => {});
  const editar = (r: Respuesta) =>
    tg("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: r.texto,
      parse_mode: "HTML",
      ...(r.botones ? { reply_markup: teclado(r.botones) } : {}),
    });

  const acceso = await autorizar(userId);
  if (!acceso.ok) return void (await responder("No estás autorizado."));
  const m = /^(ag|cl|pg|us|ok|no):([a-z0-9]+)(?::(\d+))?$/.exec(String(cb.data ?? ""));
  if (!m) return void (await responder());
  const [, accion, opId, idxTxt] = m;

  await asegurarTablaTelegram();
  const op = (await pool.query(`SELECT * FROM telegram_operaciones WHERE id = $1`, [opId])).rows[0];
  if (!op || op.tg_user_id !== userId || op.chat_id !== chatId) return void (await responder("Este pedido no es tuyo."));
  const vencida = Date.now() - new Date(op.updated_at).getTime() > VENCE_MIN * 60_000;
  if (op.estado !== "PENDIENTE") return void (await responder("Este pedido ya se cerró."));
  if (vencida) {
    await pool.query(`UPDATE telegram_operaciones SET estado = 'VENCIDA', updated_at = now() WHERE id = $1 AND estado = 'PENDIENTE'`, [opId]);
    await responder("Venció.");
    await editar({ texto: "⌛ Este pedido venció sin confirmarse. No se anotó nada. Empezalo de nuevo." });
    return;
  }
  const d: Datos = op.datos;

  if (accion === "no") {
    await pool.query(`UPDATE telegram_operaciones SET estado = 'CANCELADA', updated_at = now() WHERE id = $1 AND estado = 'PENDIENTE'`, [opId]);
    await responder("Cancelado.");
    await editar({ texto: "✖ Cancelado. No se anotó nada." });
    return;
  }
  if (accion === "pg") {
    const nueva = Number(idxTxt);
    await responder();
    if (nueva === (d.pagina ?? 0)) return;
    d.pagina = nueva;
    await guardar(opId, d);
    await editar({ texto: `¿A quién querés ${verboDe(d)}? Tocá el nombre, o escribí parte del nombre para buscarlo.`, botones: botonesAgentes(opId, d) });
    return;
  }
  if (accion === "us") {
    if (d.paso !== "CONFIRMAR") return void (await responder());
    d.usdtPedido = !d.usdtReal;
    await responder(d.usdtPedido ? "Con USDT real" : "Sin USDT real");
    await editar(await avanzar(opId, d));
    return;
  }
  if (accion === "ag" || accion === "cl") {
    const i = Number(idxTxt);
    if (accion === "ag") {
      const a = d.agentes?.[i];
      if (!a) return void (await responder());
      d.agentId = a.id;
    } else {
      const cl = d.clubes?.[i];
      if (!cl) return void (await responder());
      d.clubId = cl.id;
      d.clubName = cl.name;
    }
    await responder();
    await editar(await avanzar(opId, d));
    return;
  }

  // Confirmar: se reclama la fila; si dos toques llegan juntos, solo uno pasa.
  if (d.paso !== "CONFIRMAR" || !d.cuenta || !d.clubId || !d.importe || (d.tipo !== "CARGA" && d.tipo !== "DESCARGA")) {
    return void (await responder("Falta un dato."));
  }
  const reclamo = await pool.query(
    `UPDATE telegram_operaciones SET estado = 'PROCESANDO', updated_at = now() WHERE id = $1 AND estado = 'PENDIENTE' RETURNING id`,
    [opId]
  );
  if (!reclamo.rowCount) return void (await responder("Este pedido ya se cerró."));
  await responder("Anotando…");
  const tgQuien = etiquetaQuien({ chatId, userId, username: op.tg_username });
  const quien = acceso.panelEmail ? `${acceso.panelEmail} por Telegram` : `Telegram ${tgQuien}`;
  try {
    const r = await registrarMovimientoSupervisor({
      supervisorAgentId: d.cuenta.ownerId,
      clubId: d.clubId,
      agentId: d.cuenta.agentId,
      type: d.tipo,
      amount: d.importe,
      usdtReal: !!d.usdtReal,
      notes: `Desde Telegram (${acceso.panelEmail ?? tgQuien})`,
      createdBy: acceso.panelEmail ? `${acceso.panelEmail} (telegram ${userId})` : `telegram:${tgQuien} (${userId})`,
    });
    await pool.query(
      `UPDATE telegram_operaciones SET estado = 'CONFIRMADA', movimiento_id = $2, updated_at = now() WHERE id = $1`,
      [opId, r.id]
    );
    await editar({
      texto:
        `✅ ${d.tipo === "CARGA" ? "Carga" : "Descarga"} anotada: <b>US$ ${fmt(d.importe)}</b>\n` +
        `Cuenta: <b>${escaparHtml(d.cuenta.ownerName)}</b>${d.cuenta.agentName ? ` (agente ${escaparHtml(d.cuenta.agentName)})` : ""} · ${escaparHtml(d.clubName ?? "")}\n` +
        `USDT real: ${d.usdtReal ? "sí" : "no"}\n\n` +
        `Fichas: ${fmt(r.fichasAnterior)} → <b>${fmt(r.fichasNuevo)}</b>\n` +
        `Cuenta corriente: ${fmt(r.ccAnterior)} → <b>${fmt(r.ccNuevo)}</b>\n\n` +
        `Queda en el historial a nombre de ${escaparHtml(quien)}. Si hay que deshacerlo, se revierte desde el panel.`,
    });
  } catch (err: any) {
    const mensaje = String(err?.message ?? err);
    await pool.query(`UPDATE telegram_operaciones SET estado = 'ERROR', error = $2, updated_at = now() WHERE id = $1`, [opId, mensaje]);
    await editar({ texto: `❌ No se anotó: ${escaparHtml(mensaje)}` });
  }
}

// ----------------------------------------------------------------------------------------------------------------
// Panel: vincular Telegram a un usuario ADMIN
// ----------------------------------------------------------------------------------------------------------------

let botUsername: string | null = null;
export async function nombreDelBot(): Promise<string | null> {
  if (botUsername) return botUsername;
  try {
    botUsername = (await tg<{ username: string }>("getMe", {})).username;
  } catch {
    return null;
  }
  return botUsername;
}

export async function estadoVinculo(userId: string) {
  await asegurarTablaTelegram();
  const v = (await pool.query(`SELECT tg_username, created_at FROM telegram_vinculos WHERE user_id = $1`, [userId])).rows[0];
  return { vinculado: !!v, tgUsername: v?.tg_username ?? null, desde: v?.created_at ?? null, bot: await nombreDelBot() };
}

export async function generarCodigoVinculo(userId: string) {
  await asegurarTablaTelegram();
  const letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(8);
  const codigo = Array.from(bytes, (b) => letras[b % letras.length]).join("");
  await pool.query(`DELETE FROM telegram_codigos WHERE user_id = $1 AND usado_at IS NULL`, [userId]);
  await pool.query(`INSERT INTO telegram_codigos (codigo, user_id, expira_at) VALUES ($1, $2, now() + interval '10 minutes')`, [codigo, userId]);
  const bot = await nombreDelBot();
  return { codigo, bot, link: bot ? `https://t.me/${bot}?start=${codigo}` : null, venceEnMin: 10 };
}

export async function desvincular(userId: string) {
  await asegurarTablaTelegram();
  await pool.query(`DELETE FROM telegram_vinculos WHERE user_id = $1`, [userId]);
  return { ok: true };
}
