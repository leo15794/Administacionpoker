// Bot de Telegram (17/12/2026) -- ver repo/telegramBot.ts. Dos rutas públicas (Telegram no manda login):
//   POST /telegram/webhook  la llama Telegram con cada mensaje. Se rechaza si no trae la clave secreta del webhook.
//   GET  /telegram/estado   para activar/verificar: conecta el bot a esta API (si hace falta) y dice cómo quedó. No
//                           muestra ningún secreto y siempre apunta a la URL fija de producción, nunca a otra.
import { Router } from "express";
import crypto from "node:crypto";
import { tg, telegramToken, telegramWebhookSecret, usuariosAutorizados, webhookUrlEsperada } from "../lib/telegram.js";
import { procesarUpdate } from "../repo/telegramBot.js";

export const telegramRouter = Router();

function igualSeguro(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

telegramRouter.post("/webhook", async (req, res) => {
  const secreto = telegramWebhookSecret();
  const recibido = String(req.get("X-Telegram-Bot-Api-Secret-Token") ?? "");
  if (!secreto || !igualSeguro(recibido, secreto)) return res.status(401).json({ error: "No autorizado" });
  try {
    await procesarUpdate(req.body);
  } catch (err) {
    // Se responde 200 igual: si no, Telegram reintenta el mismo mensaje una y otra vez.
    console.error("[telegram] error procesando update:", err);
  }
  res.json({ ok: true });
});

telegramRouter.get("/estado", async (_req, res) => {
  if (!telegramToken()) {
    return res.json({ ok: false, problema: "Falta la variable TELEGRAM_BOT_TOKEN en Vercel (y volver a desplegar)." });
  }
  const url = webhookUrlEsperada();
  if (!url) {
    return res.json({ ok: false, problema: "No pude deducir la dirección de la API: cargá TELEGRAM_WEBHOOK_URL en Vercel." });
  }
  try {
    const bot = await tg<{ username: string }>("getMe", {});
    let info = await tg<{ url: string; last_error_message?: string; pending_update_count?: number }>("getWebhookInfo", {});
    let recienConectado = false;
    if (info.url !== url) {
      await tg("setWebhook", {
        url,
        secret_token: telegramWebhookSecret(),
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: true,
      });
      info = await tg("getWebhookInfo", {});
      recienConectado = true;
    }
    const usuarios = usuariosAutorizados().size;
    res.json({
      ok: info.url === url && usuarios > 0,
      bot: `@${bot.username}`,
      conectado: info.url === url,
      recienConectado,
      usuariosAutorizados: usuarios,
      ...(usuarios === 0 ? { problema: "Falta TELEGRAM_USUARIOS: el bot no le va a hacer caso a nadie hasta que cargues tu ID." } : {}),
      ...(info.last_error_message ? { ultimoError: info.last_error_message } : {}),
    });
  } catch (err: any) {
    res.json({ ok: false, problema: String(err?.message ?? err) });
  }
});
