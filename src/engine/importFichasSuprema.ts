// Importador de cargas y descargas de fichas de Suprema (23/12/2026, pedido de Leo: "un import que nos traiga esa información...
// pero en otra sección para no pisar"). Motor PURO (sin DB): lee solo las hojas "Manager Trade Record" (fichas entre managers,
// agentes, subagentes y jugadores) y "Manager Credit Record" (fichas del club a los agentes) del reporte del club. El guardado
// está en repo/fichasSuprema.ts. No confundir con importSuprema.ts, que lee el reporte semanal de los cierres.
//
// Formato real del reporte (club 36748, 21 al 23/12/2026): la fila 2 trae club, huso horario y rango de fechas; los encabezados
// están en la fila 4 y los datos desde la 5. Las horas son texto con espacios y no vienen ordenadas. "Send=>" es una carga (el
// importe viene negativo) y "<=Claim" una descarga (positivo). Quien opera es manager, agente o subagente, según qué columnas
// vengan llenas. No hay ID de movimiento: ver `n` más abajo.
import ExcelJS from "exceljs";

export type HojaFichas = "TRADE" | "CREDIT";
export type RolOperador = "MANAGER" | "AGENTE" | "SUBAGENTE";

export interface MovimientoFichas {
  hoja: HojaFichas;
  fecha: string; // ISO con el huso del reporte, ej. "2026-12-23T07:29:33-03:00"
  tipo: "CARGA" | "DESCARGA";
  monto: number; // siempre positivo
  opRol: RolOperador;
  opId: string;
  opNombre: string;
  destId: string;
  destNombre: string;
  // Suprema no manda ID: dos movimientos idénticos en el mismo segundo se distinguen por su número de orden (1, 2...). Así volver
  // a subir un archivo, u otro con fechas superpuestas, no duplica nada, y dos cargas iguales de verdad no se pierden.
  n: number;
}

export interface ReporteFichas {
  clubId: string;
  clubNombre: string;
  desde: string; // YYYY-MM-DD
  hasta: string;
  exportado: string; // ISO
  movimientos: MovimientoFichas[];
  avisos: string[];
}

const HOJAS: { nombre: string; hoja: HojaFichas }[] = [
  { nombre: "Manager Trade Record", hoja: "TRADE" },
  { nombre: "Manager Credit Record", hoja: "CREDIT" },
];
const COLUMNAS: Record<HojaFichas, string[]> = {
  TRADE: ["Time", "Manager ID", "Manager Name", "Agent ID", "Agent Name", "Sub Agent ID", "Sub Agent Name", "Chip", "Action", "Member ID", "Member Name"],
  CREDIT: ["Time", "Manager ID", "Manager Name", "Agent ID", "Agent Name", "Sub Agent ID", "Sub Agent Name", "Credits", "Action"],
};

function texto(v: any): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if (Array.isArray(v.richText)) return v.richText.map((r: any) => r.text).join("").trim();
    if ("result" in v) return texto(v.result);
    if ("text" in v) return texto(v.text);
  }
  const s = String(v).trim();
  return s.toLowerCase() === "none" ? "" : s;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Fila (1 a 10) que tiene todas las columnas pedidas, con el número de cada columna. */
function buscarEncabezado(ws: ExcelJS.Worksheet, columnas: string[]) {
  let faltan = columnas;
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const col = new Map<string, number>();
    ws.getRow(r).eachCell({ includeEmpty: false }, (c, i) => {
      const t = norm(texto(c.value));
      if (t && !col.has(t)) col.set(t, i);
    });
    const f = columnas.filter((c) => !col.has(norm(c)));
    if (f.length === 0) return { fila: r, col, faltan: [] as string[] };
    if (f.length < faltan.length) faltan = f;
  }
  return { fila: 0, col: new Map<string, number>(), faltan };
}

function leerTitulo(ws: ExcelJS.Worksheet) {
  for (let r = 1; r <= Math.min(5, ws.rowCount); r++) {
    const t = texto(ws.getRow(r).getCell(1).value);
    const club = /Club:\s*(\d+)/.exec(t);
    const rango = /Range:\s*(\d{4}-\d{2}-\d{2})[\d: ]*to\s*(\d{4}-\d{2}-\d{2})/.exec(t);
    const huso = /GMT\s*([+-])(\d{2}):(\d{2})/.exec(t);
    const exp = /Database\s+(\d{4})\/(\d{2})\/(\d{2}) (\d{2}:\d{2}:\d{2})/.exec(t);
    if (club && rango && huso && exp) {
      const offset = `${huso[1]}${huso[2]}:${huso[3]}`;
      return { clubId: club[1], desde: rango[1], hasta: rango[2], offset, exportado: `${exp[1]}-${exp[2]}-${exp[3]}T${exp[4]}${offset}` };
    }
  }
  return null;
}

/** El título solo trae el número del club; el nombre sale de cualquier hoja que tenga las columnas "Club ID" y "Club Name". */
function buscarNombreClub(wb: ExcelJS.Workbook, clubId: string): string {
  for (const ws of wb.worksheets) {
    const h = buscarEncabezado(ws, ["Club ID", "Club Name"]);
    if (!h.fila) continue;
    for (let r = h.fila + 1; r <= ws.rowCount; r++) {
      const fila = ws.getRow(r);
      if (texto(fila.getCell(h.col.get("club id")!).value) !== clubId) continue;
      const nombre = texto(fila.getCell(h.col.get("club name")!).value);
      if (nombre) return nombre;
    }
  }
  return `Club ${clubId}`;
}

export async function parseFichasSuprema(buffer: Buffer): Promise<ReporteFichas> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as any);
  } catch {
    throw new Error("No se pudo abrir el archivo. Tiene que ser el Excel (.xlsx) que baja Suprema.");
  }

  const presentes = HOJAS.map((h) => ({ ...h, ws: wb.worksheets.find((w) => norm(w.name) === norm(h.nombre)) }));
  if (presentes.every((h) => !h.ws)) {
    throw new Error('El archivo no tiene las hojas "Manager Trade Record" ni "Manager Credit Record". Revisá que sea el reporte del club de Suprema, no el del cierre semanal.');
  }

  const avisos: string[] = [];
  const movimientos: MovimientoFichas[] = [];
  const vistos = new Map<string, number>();
  let titulo: ReturnType<typeof leerTitulo> = null;

  for (const { nombre, hoja, ws } of presentes) {
    if (!ws) {
      avisos.push(`El archivo no trae la hoja "${nombre}".`);
      continue;
    }
    const t = leerTitulo(ws);
    if (!t) throw new Error(`No se pudo leer el club y las fechas en la hoja "${nombre}".`);
    if (titulo && titulo.clubId !== t.clubId) throw new Error("Las dos hojas del archivo son de clubes distintos.");
    titulo ??= t;

    const { fila: filaEnc, col, faltan } = buscarEncabezado(ws, COLUMNAS[hoja]);
    if (!filaEnc) throw new Error(`Suprema cambió el formato de la hoja "${nombre}": faltan las columnas ${faltan.join(", ")}.`);

    const sinLeer: number[] = [];
    for (let r = filaEnc + 1; r <= ws.rowCount; r++) {
      const fila = ws.getRow(r);
      const v = (c: string) => texto(fila.getCell(col.get(norm(c))!).value);
      const hora = v("Time");
      const accion = v("Action");
      const importe = v(hoja === "TRADE" ? "Chip" : "Credits");
      if (!hora && !accion && !importe) continue; // fila vacía

      const f = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(hora);
      const tipo = /send/i.test(accion) ? "CARGA" : /claim/i.test(accion) ? "DESCARGA" : null;
      const monto = Math.round(Math.abs(Number(importe)) * 10000) / 10000;

      const persona = (quien: string) => ({ id: v(`${quien} ID`), nombre: v(`${quien} Name`) });
      const manager = persona("Manager");
      const agente = persona("Agent");
      const sub = persona("Sub Agent");
      const hay = (p: { id: string; nombre: string }) => !!(p.id || p.nombre);
      // En Trade opera el de más abajo que venga lleno y recibe el jugador. En Credit opera el manager y recibe el agente o subagente.
      const [opRol, op, dest] =
        hoja === "TRADE"
          ? ([hay(sub) ? "SUBAGENTE" : hay(agente) ? "AGENTE" : "MANAGER", hay(sub) ? sub : hay(agente) ? agente : manager, persona("Member")] as const)
          : (["MANAGER", manager, hay(sub) ? sub : agente] as const);

      if (!f || !tipo || importe === "" || !Number.isFinite(monto) || !hay(op) || !hay(dest)) {
        sinLeer.push(r);
        continue;
      }

      const mov = {
        hoja, tipo, monto, opRol,
        fecha: `${f[1]}T${f[2]}${t.offset}`,
        opId: op.id || op.nombre, opNombre: op.nombre || op.id,
        destId: dest.id || dest.nombre, destNombre: dest.nombre || dest.id,
      } satisfies Omit<MovimientoFichas, "n">;
      const clave = [hoja, mov.fecha, tipo, monto, mov.opId, mov.destId].join("|");
      const n = (vistos.get(clave) ?? 0) + 1;
      vistos.set(clave, n);
      movimientos.push({ ...mov, n });
    }
    if (sinLeer.length > 0) {
      avisos.push(`${sinLeer.length} fila${sinLeer.length === 1 ? "" : "s"} de "${nombre}" no se pudieron leer y quedaron afuera (fila ${sinLeer.slice(0, 10).join(", ")}${sinLeer.length > 10 ? "…" : ""}).`);
    }
  }

  return {
    clubId: titulo!.clubId,
    clubNombre: buscarNombreClub(wb, titulo!.clubId),
    desde: titulo!.desde,
    hasta: titulo!.hasta,
    exportado: titulo!.exportado,
    movimientos,
    avisos,
  };
}
