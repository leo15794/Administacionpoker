import { Router } from "express";
import { requireAuth, requireAdmin, type AuthedRequest } from "../lib/auth.js";
import { listarAlertas, descartarAlertas, restaurarAlertas } from "../repo/alertas.js";

export const alertasRouter = Router();

// Campana de notificaciones del sistema (06/10/2026, pedido de Leo). Se recalcula en cada
// request -- no hay nada guardado que se pueda desincronizar, ver repo/alertas.ts. Lo único que se
// guarda es qué alertas descartó cada login ("Limpiar" / ✕, 10/12/2026).
// ?v=2 devuelve { alertas, descartadas }; sin eso, la lista sola (como antes), así una pestaña vieja abierta durante
// la actualización no se rompe.
alertasRouter.get("/", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const r = await listarAlertas(req.user!.userId);
  res.json(req.query.v === "2" ? r : r.alertas);
});

alertasRouter.post("/descartar", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  res.json({ ok: true, descartadas: await descartarAlertas(req.user!.userId, ids) });
});

alertasRouter.post("/restaurar", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  await restaurarAlertas(req.user!.userId);
  res.json({ ok: true });
});
