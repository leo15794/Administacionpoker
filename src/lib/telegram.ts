// Cliente mínimo de la API de bots de Telegram (17/12/2026, pedido de Leo: "cargar o descargar fichas desde Telegram").
// Sin librerías: son 4 llamadas HTTP. Todo lo que dependa del token sale de variables de entorno de Vercel:
//   TELEGRAM_BOT_TOKEN   el token que da @BotFather al crear el bot.
//   TELEGRAM_USUARIOS    IDs numéricos de Telegram autorizados, separados por coma (el bot le dice a cada uno su ID).
//   TELEGRAM_WEBHOOK_URL opcional: URL pública de /telegram/webhook si no se puede deducir de Vercel.
import crypto from "node:crypto";

export function telegramToken(): string | null {
  return process.env.TELEGRAM_BOT_TOKEN?.trim() || null;
}

// Clave que Telegram manda en cada aviso (header X-Telegram-Bot-Api-Secret-Token) para probar que el aviso viene de
// Telegram y no de cualquiera que conozca la URL. Se deriva del token: una variable menos que configurar, y si se
// cambia el token cambia sola.
export function telegramWebhookSecret(): string | null {
  const t = telegramToken();
  if (!t) return null;
  return crypto.createHash("sha256").update(`tg-webhook:${t}`).digest("hex").slice(0, 48);
}

export function usuariosAutorizados(): Set<string> {
  return new Set(
    (process.env.TELEGRAM_USUARIOS ?? "")
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s))
  );
}

// URL fija del webhook. Nunca se arma con el Host del pedido: ese header lo elige quien llama, y con eso alguien podría
// desviar los mensajes del bot a otro servidor.
export function webhookUrlEsperada(): string | null {
  const manual = process.env.TELEGRAM_WEBHOOK_URL?.trim();
  if (manual) return manual;
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return prod ? `https://${prod}/telegram/webhook` : null;
}

export async function tg<T = any>(metodo: string, params: Record<string, unknown>): Promise<T> {
  const token = telegramToken();
  if (!token) throw new Error("Falta TELEGRAM_BOT_TOKEN.");
  const r = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram ${metodo}: ${j.description ?? r.status}`);
  return j.result as T;
}

export type Boton = { text: string; callback_data: string };

export function teclado(filas: Boton[][]) {
  return { inline_keyboard: filas };
}

export function escaparHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
