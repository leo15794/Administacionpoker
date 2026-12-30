import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireAdmin, type AuthedRequest } from "../lib/auth.js";
import {
  listSupervisoresConsolidados,
  listCuentasAgentes,
  datosPdfCuentasAgentes,
  listAgentesSinCuenta,
  activarCuentaAgente,
  getSupervisorConCuenta,
  listSubordinados,
  registrarMovimientoSupervisor,
  listMovimientosSupervisor,
  revertirMovimientoSupervisor,
  eliminarMovimientoSupervisor,
  actualizarLinkPagoMovimientoSupervisor,
  editarMovimientoSupervisor,
  migrarSaldoHistoricoSupervisor,
  listMigracionHistorica,
  getHistorialSaldoSupervisor,
  getHistorialCierresSupervisor,
  previsualizarImportacionSaldos,
  importarSaldosSupervisor,
  listSaldosPorAgenteSupervisor,
  setOcultoSubordinado,
  getSemanasDisponiblesSupervisor,
  getCierreSemanalSupervisor,
  aplicarCierreConsolidadoSupervisor,
  revertirCierreConsolidadoSupervisor,
  listSolicitudesRetiroPendientesTodas,
  marcarSolicitudRetiroEnviada,
  rechazarSolicitudRetiro,
} from "../repo/supervisores.js";

export const supervisoresRouter = Router();

supervisoresRouter.get("/", requireAuth, requireAdmin, async (req, res) => {
  res.json(await listSupervisoresConsolidados(req.query.incluirBaja === "true"));
});

// Sección "Agentes" (20/10/2026): cuentas de agentes individuales. Comparten TODO lo demás (/:id/movimientos,
// /:id/cierre-semanal/..., /:id/importar-saldos, etc.) con las cuentas de supervisores: el id es el del titular.
// Van antes de "/:id" para que "cuentas-agentes" no se tome como un id.
supervisoresRouter.get("/cuentas-agentes", requireAuth, requireAdmin, async (req, res) => {
  res.json(await listCuentasAgentes(req.query.incluirBaja === "true"));
});
supervisoresRouter.get("/cuentas-agentes/pdf-datos", requireAuth, requireAdmin, async (req, res) => {
  try {
    const week = typeof req.query.week === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.week) ? req.query.week : null;
    res.json(await datosPdfCuentasAgentes(week));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});
supervisoresRouter.get("/cuentas-agentes/sin-cuenta", requireAuth, requireAdmin, async (req, res) => {
  res.json(await listAgentesSinCuenta());
});
supervisoresRouter.post("/cuentas-agentes/:agentId/activar", requireAuth, requireAdmin, async (req, res) => {
  try {
    res.status(201).json(await activarCuentaAgente(req.params.agentId));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Retiros pendientes de todos los supervisores. Va ANTES de "/:id" (30/12/2026): declarada después, Express tomaba "solicitudes-retiro"
// como el id de un supervisor y respondía 404, así que ni el panel de Supervisores ni el cartel recibían la lista.
supervisoresRouter.get("/solicitudes-retiro", requireAuth, requireAdmin, async (_req, res) => {
  res.json(await listSolicitudesRetiroPendientesTodas());
});

supervisoresRouter.get("/:id", requireAuth, requireAdmin, async (req, res) => {
  const s = await getSupervisorConCuenta(req.params.id);
  if (!s) return res.status(404).json({ error: "Supervisor no encontrado" });
  res.json(s);
});

supervisoresRouter.get("/:id/subordinados", requireAuth, requireAdmin, async (req, res) => {
  res.json(await listSubordinados(req.params.id));
});

supervisoresRouter.get("/:id/movimientos", requireAuth, requireAdmin, async (req, res) => {
  res.json(await listMovimientosSupervisor(req.params.id));
});

const ocultarSchema = z.object({ ocultar: z.boolean() });
// Ocultar/mostrar un subordinado (01/10/2026, caso Uriel): mueve el pool de verdad, ver nota en
// repo/supervisores.ts setOcultoSubordinado -- reemplaza el intento anterior (puramente visual
// vía PATCH /agents/:id) que Leo pidió cambiar después de probarlo.
supervisoresRouter.post("/:id/agentes/:agentId/ocultar", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = ocultarSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const result = await setOcultoSubordinado(req.params.id, req.params.agentId, parsed.data.ocultar, req.user?.email);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

const movimientoSchema = z.object({
  clubId: z.string().nullable().optional(),
  agentId: z.string().nullable().optional(),
  type: z.enum(["CARGA", "DESCARGA", "AJUSTE", "PAGO", "COBRO", "DESCUENTO"]),
  concepto: z.string().nullable().optional(),
  semana: z.string().nullable().optional(),
  amount: z.number(),
  campoAjuste: z.enum(["FICHAS", "CUENTA_CORRIENTE"]).optional(),
  usdtReal: z.boolean().optional(),
  notes: z.string().nullable().optional(),
  // Link de pago/trackeo (16/10/2026, pedido de Leo) -- opcional, disponible en cualquier
  // Carga/Descarga manual, no solo las que vienen de resolver una solicitud (ver abajo).
  paymentLink: z.string().nullable().optional(),
  comisionPct: z.number().min(0).max(99.99).nullable().optional(),
  comisionQuien: z.enum(["NOSOTROS", "ELLOS"]).nullable().optional(),
});
supervisoresRouter.post("/:id/movimientos", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = movimientoSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const result = await registrarMovimientoSupervisor({
      supervisorAgentId: req.params.id,
      ...parsed.data,
      createdBy: req.user?.email,
    });
    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

const linkPagoSchema = z.object({ paymentLink: z.string().nullable() });

supervisoresRouter.put("/movimientos/:movId/link-pago", requireAuth, requireAdmin, async (req, res) => {
  const parsed = linkPagoSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    res.json(await actualizarLinkPagoMovimientoSupervisor(req.params.movId, parsed.data.paymentLink));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Editar un movimiento (18/11/2026, mockup 98). Ver editarMovimientoSupervisor: lo que no mueve plata se guarda
// directo; importe o club revierte el original y carga uno corregido.
const editarMovimientoSchema = z.object({
  notes: z.string().nullable().optional(),
  paymentLink: z.string().nullable().optional(),
  occurredAt: z.string().nullable().optional(),
  agentId: z.string().nullable().optional(),
  concepto: z.string().nullable().optional(),
  amount: z.number().optional(),
  clubId: z.string().nullable().optional(),
  comisionPct: z.number().min(0).max(99.99).nullable().optional(),
  comisionQuien: z.enum(["NOSOTROS", "ELLOS"]).nullable().optional(),
});
supervisoresRouter.put("/movimientos/:movId", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = editarMovimientoSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    res.json(await editarMovimientoSupervisor(req.params.movId, { ...parsed.data, editedBy: req.user?.email ?? null }));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Eliminar un movimiento (27/11/2026, para pruebas): revierte lo que movió (cuenta, Wallet, comisión) y borra la fila.
supervisoresRouter.delete("/movimientos/:movId", requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json(await eliminarMovimientoSupervisor(req.params.movId));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

supervisoresRouter.post("/movimientos/:movId/revertir", requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await revertirMovimientoSupervisor(req.params.movId);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

supervisoresRouter.get("/:id/historial-saldo", requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json(await getHistorialSaldoSupervisor(req.params.id));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

supervisoresRouter.get("/:id/migracion-historica", requireAuth, requireAdmin, async (req, res) => {
  res.json(await listMigracionHistorica(req.params.id));
});

supervisoresRouter.get("/:id/saldos-por-agente", requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json(await listSaldosPorAgenteSupervisor(req.params.id));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// Importar saldos de los agentes a cargo (20/10/2026) -- ver repo/supervisores.ts importarSaldosSupervisor.
supervisoresRouter.get("/:id/importar-saldos", requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json(await previsualizarImportacionSaldos(req.params.id));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});
supervisoresRouter.post("/:id/importar-saldos", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = z.object({ agentIds: z.array(z.string()).min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    res.status(201).json(await importarSaldosSupervisor(req.params.id, parsed.data.agentIds, req.user?.email));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

const migracionSchema = z.object({
  lineas: z.array(z.object({
    agentId: z.string(),
    clubId: z.string().nullable().optional(),
    fichasMigradas: z.number(),
    pendienteMigrado: z.number(),
    notes: z.string().nullable().optional(),
  })).min(1),
});
supervisoresRouter.post("/:id/migracion-historica", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = migracionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const result = await migrarSaldoHistoricoSupervisor(req.params.id, parsed.data.lineas, req.user?.email);
    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------------------------
// Cierre semanal consolidado (14/10/2026, pedido de Leo) -- ver repo/supervisores.ts.
// ---------------------------------------------------------------------------------------------

// Va antes de "/:id/cierre-semanal/:weekStart" para que "historial" no se lea como una semana.
supervisoresRouter.get("/:id/cierre-semanal/historial", requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json(await getHistorialCierresSupervisor(req.params.id));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

supervisoresRouter.get("/:id/cierre-semanal/semanas", requireAuth, requireAdmin, async (req, res) => {
  res.json(await getSemanasDisponiblesSupervisor(req.params.id));
});

supervisoresRouter.get("/:id/cierre-semanal/:weekStart", requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json(await getCierreSemanalSupervisor(req.params.id, req.params.weekStart));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

const aplicarCierreSupervisorSchema = z.object({ weekStart: z.string(), weekEnd: z.string() });
supervisoresRouter.post("/:id/cierre-semanal/aplicar", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = aplicarCierreSupervisorSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const result = await aplicarCierreConsolidadoSupervisor(
      req.params.id,
      parsed.data.weekStart,
      parsed.data.weekEnd,
      req.user?.email
    );
    res.status(201).json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

const revertirCierreSupervisorSchema = z.object({ motivo: z.string().nullable().optional() });
supervisoresRouter.post("/cierre-semanal/:cierreId/revertir", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = revertirCierreSupervisorSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const result = await revertirCierreConsolidadoSupervisor(req.params.cierreId, parsed.data.motivo ?? undefined);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------------------------
// Solicitudes de retiro/pago (16/10/2026, pedido de Leo) -- lado admin: listar las pendientes
// de CUALQUIER supervisor, marcar como enviada (dispara la Descarga de siempre con el link de
// pago) o rechazar. La creación es exclusiva del supervisor, ver routes/portal.ts.
// ---------------------------------------------------------------------------------------------

const marcarEnviadoSchema = z.object({
  clubId: z.string().nullable().optional(),
  agentId: z.string().nullable().optional(),
  paymentLink: z.string().min(1, "Falta el link de pago."),
});
supervisoresRouter.post("/solicitudes-retiro/:id/marcar-enviado", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = marcarEnviadoSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const result = await marcarSolicitudRetiroEnviada(req.params.id, { ...parsed.data, createdBy: req.user?.email });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

const rechazarSolicitudSchema = z.object({ motivo: z.string().nullable().optional() });
supervisoresRouter.post("/solicitudes-retiro/:id/rechazar", requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const parsed = rechazarSolicitudSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  try {
    const result = await rechazarSolicitudRetiro(req.params.id, parsed.data.motivo ?? null, req.user?.email);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});
