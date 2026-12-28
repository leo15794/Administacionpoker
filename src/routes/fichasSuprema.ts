import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { requireAuth, requireAdmin, type AuthedRequest } from "../lib/auth.js";
import { getFichasSuprema, importarFichasSuprema, quitarImportFichasSuprema } from "../repo/fichasSuprema.js";

// Sección "Fichas Suprema" (23/12/2026): cargas y descargas del reporte del club. Solo consulta, ver repo/fichasSuprema.ts.
export const fichasSupremaRouter = Router();
fichasSupremaRouter.use(requireAuth, requireAdmin);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const filtros = z.object({ clubId: z.string().optional(), desde: dia, hasta: dia });

fichasSupremaRouter.get("/", async (req, res) => {
  const f = filtros.safeParse(req.query);
  if (!f.success) return res.status(400).json({ error: "Fechas inválidas." });
  res.json(await getFichasSuprema(f.data));
});

fichasSupremaRouter.post("/importar", upload.single("file"), async (req: AuthedRequest, res) => {
  if (!req.file) return res.status(400).json({ error: "Falta el archivo (campo 'file')." });
  // multer entrega el nombre en latin1: sin esto, los acentos quedan rotos.
  const nombre = Buffer.from(req.file.originalname, "latin1").toString("utf8");
  try {
    res.json(await importarFichasSuprema(req.file.buffer, nombre, req.user?.email ?? null));
  } catch (err: any) {
    res.status(400).json({ error: err.message || "No se pudo importar el archivo." });
  }
});

fichasSupremaRouter.delete("/importaciones/:id", async (req, res) => {
  try {
    res.json(await quitarImportFichasSuprema(req.params.id));
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});
