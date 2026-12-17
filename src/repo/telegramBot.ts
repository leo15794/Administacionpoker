// Bot de Telegram para Carga/Descarga de fichas (17/12/2026, pedido de Leo). Hace EXACTAMENTE lo mismo que el botón
// Carga/Descarga de Supervisores/Agentes en el panel (registrarMovimientoSupervisor): anota el movimiento en la cuenta
// consolidada. No pasa fichas en la app del club (Leo eligió "Anotar en el panel").
//
// Reglas de seguridad:
//   - Solo responde a los IDs de Telegram de TELEGRAM_USUARIOS, y solo en chat privado.
//   - Nada se registra sin tocar "Confirmar", que muestra antes el saldo de la cuenta antes y después.
//   - Cada pedido queda en telegram_operaciones (quién, qué, cuándo, resultado) y el movimiento lleva
//     created_by = "telegram:@usuario (id)". Un Confirmar se puede tocar una sola vez (se reclama la fila con un UPDATE
//     condicional), solo lo puede tocar quien hizo el pedido, y vence a los 10 minutos.
import { pool } from "../db/pool.js";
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
  | { tipo: "CARGA" | "DESCARGA"; nombre: string; importe: number; usdtReal: boolean | null }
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

export function leerPedido(textoOriginal: string): Pedido {
  const texto = textoOriginal.trim().replace(/\s+/g, " ");
  const bajo = texto.toLowerCase();
  if (!bajo || /^\/?(start|ayuda|help|id)\b/.test(bajo)) return { tipo: "AYUDA" };
  const [verbo, ...resto] = texto.split(" ");
  const v = verbo.toLowerCase().replace(/^\//, "");
  if (v === "saldo") {
    const nombre = resto.join(" ").trim();
    if (!nombre) return { tipo: "ERROR", mensaje: "Decime de quién: <code>saldo Rodrigo</code>" };
    return { tipo: "SALDO", nombre };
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
  const nombre = palabras.join(" ").trim();
  const ejemplo = tipo === "CARGA" ? "cargar Rodrigo 5000" : "descargar Rodrigo 2000";
  if (!nombre || importe === null) return { tipo: "ERROR", mensaje: `Falta el nombre o el importe. Ejemplo: <code>${ejemplo}</code>` };
  return { tipo, nombre, importe, usdtReal };
}

export const AYUDA =
  "Escribime así:\n" +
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
async function cuentaDeAgente(agentId: string): Promise<Cuenta> {
  const a = (await pool.query(`SELECT * FROM agents WHERE id = $1`, [agentId])).rows[0];
  if (!a) return { ok: false, mensaje: "No encontré ese agente." };
  if (a.usa_cuenta_consolidada) {
    const c = await agentesDeLaCuenta(a.id);
    if (c && !c.individual && a.exigir_agente_en_movimientos) {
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
};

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
    const agentes = await buscarAgentes(d.nombre);
    if (agentes.length === 0) {
      await guardar(opId, d, "CANCELADA");
      return { texto: `No encontré ningún agente activo que se llame "${escaparHtml(d.nombre)}".` };
    }
    if (agentes.length > 1) {
      d.agentes = agentes;
      await guardar(opId, d);
      return {
        texto: `¿Cuál de estos es "${escaparHtml(d.nombre)}"?`,
        botones: [...agentes.map((a, i) => [{ text: a.name, callback_data: `ag:${opId}:${i}` }]), [{ text: "✖ Cancelar", callback_data: `no:${opId}` }]],
      };
    }
    d.agentId = agentes[0].id;
  }

  if (!d.cuenta) {
    const c = await cuentaDeAgente(d.agentId);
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

  if (!d.clubId) {
    const clubes = await clubesPara(c.agentId ?? c.ownerId);
    if (clubes.length === 0) {
      await guardar(opId, d, "CANCELADA");
      return { texto: "No hay clubes activos para elegir." };
    }
    if (clubes.length > 1) {
      d.clubes = clubes;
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
    botones: [[{ text: "✅ Confirmar", callback_data: `ok:${opId}` }, { text: "✖ Cancelar", callback_data: `no:${opId}` }]],
  };
}

// ----------------------------------------------------------------------------------------------------------------
// Entrada: un update de Telegram
// ----------------------------------------------------------------------------------------------------------------

export async function procesarUpdate(update: any): Promise<void> {
  if (update?.message) return procesarMensaje(update.message);
  if (update?.callback_query) return procesarBoton(update.callback_query);
}

async function procesarMensaje(msg: any) {
  const chat = msg.chat;
  if (!chat || chat.type !== "private" || !msg.from || typeof msg.text !== "string") return;
  const q: Quien = { chatId: String(chat.id), userId: String(msg.from.id), username: msg.from.username ?? null };
  const enviar = (r: Respuesta) =>
    tg("sendMessage", { chat_id: q.chatId, text: r.texto, parse_mode: "HTML", ...(r.botones ? { reply_markup: teclado(r.botones) } : {}) });

  if (!usuariosAutorizados().has(q.userId)) {
    console.warn(`[telegram] mensaje de usuario no autorizado ${q.userId} (${q.username ?? "sin usuario"})`);
    await enviar({ texto: `No estás autorizado para usar este bot.\nTu ID de Telegram es <code>${q.userId}</code>: pasáselo al administrador si tenés que usarlo.` });
    return;
  }

  const p = leerPedido(msg.text);
  if (p.tipo === "AYUDA") return void (await enviar({ texto: `${AYUDA}\n\nTu ID de Telegram: <code>${q.userId}</code>` }));
  if (p.tipo === "ERROR") return void (await enviar({ texto: p.mensaje }));

  await asegurarTablaTelegram();
  const id = idCorto();
  const datos: Datos =
    p.tipo === "SALDO" ? { tipo: "SALDO", nombre: p.nombre } : { tipo: p.tipo, nombre: p.nombre, importe: p.importe, usdtPedido: p.usdtReal };
  await pool.query(
    `INSERT INTO telegram_operaciones (id, chat_id, tg_user_id, tg_username, tipo, datos, texto) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [id, q.chatId, q.userId, q.username, datos.tipo, JSON.stringify(datos), msg.text.slice(0, 500)]
  );
  try {
    await enviar(await avanzar(id, datos));
  } catch (err: any) {
    await pool.query(`UPDATE telegram_operaciones SET estado = 'ERROR', error = $2, updated_at = now() WHERE id = $1`, [id, String(err?.message ?? err)]);
    await enviar({ texto: `No pude armar el pedido: ${escaparHtml(String(err?.message ?? err))}` });
  }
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

  if (!usuariosAutorizados().has(userId)) return void (await responder("No estás autorizado."));
  const m = /^(ag|cl|ok|no):([a-z0-9]+)(?::(\d+))?$/.exec(String(cb.data ?? ""));
  if (!m) return void (await responder());
  const [, accion, opId, idxTxt] = m;

  await asegurarTablaTelegram();
  const op = (await pool.query(`SELECT * FROM telegram_operaciones WHERE id = $1`, [opId])).rows[0];
  if (!op || op.tg_user_id !== userId || op.chat_id !== chatId) return void (await responder("Este pedido no es tuyo."));
  const vencida = Date.now() - new Date(op.created_at).getTime() > VENCE_MIN * 60_000;
  if (op.estado !== "PENDIENTE") return void (await responder("Este pedido ya se cerró."));
  if (vencida) {
    await pool.query(`UPDATE telegram_operaciones SET estado = 'VENCIDA', updated_at = now() WHERE id = $1 AND estado = 'PENDIENTE'`, [opId]);
    await responder("Venció.");
    await editar({ texto: "⌛ Este pedido venció sin confirmarse. No se anotó nada. Mandalo de nuevo." });
    return;
  }
  const d: Datos = op.datos;

  if (accion === "no") {
    await pool.query(`UPDATE telegram_operaciones SET estado = 'CANCELADA', updated_at = now() WHERE id = $1 AND estado = 'PENDIENTE'`, [opId]);
    await responder("Cancelado.");
    await editar({ texto: "✖ Cancelado. No se anotó nada." });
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
  if (!d.cuenta || !d.clubId || !d.importe || (d.tipo !== "CARGA" && d.tipo !== "DESCARGA")) return void (await responder("Falta un dato."));
  const reclamo = await pool.query(
    `UPDATE telegram_operaciones SET estado = 'PROCESANDO', updated_at = now() WHERE id = $1 AND estado = 'PENDIENTE' RETURNING id`,
    [opId]
  );
  if (!reclamo.rowCount) return void (await responder("Este pedido ya se cerró."));
  await responder("Anotando…");
  const quien = etiquetaQuien({ chatId, userId, username: op.tg_username });
  try {
    const r = await registrarMovimientoSupervisor({
      supervisorAgentId: d.cuenta.ownerId,
      clubId: d.clubId,
      agentId: d.cuenta.agentId,
      type: d.tipo,
      amount: d.importe,
      usdtReal: !!d.usdtReal,
      notes: `Desde Telegram (${quien})`,
      createdBy: `telegram:${quien} (${userId})`,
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
        `Queda en el historial de la cuenta como "Desde Telegram (${escaparHtml(quien)})". Si hay que deshacerlo, se revierte desde el panel.`,
    });
  } catch (err: any) {
    const mensaje = String(err?.message ?? err);
    await pool.query(`UPDATE telegram_operaciones SET estado = 'ERROR', error = $2, updated_at = now() WHERE id = $1`, [opId, mensaje]);
    await editar({ texto: `❌ No se anotó: ${escaparHtml(mensaje)}` });
  }
}
