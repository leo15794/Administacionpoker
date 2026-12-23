// Prueba del importador de cargas/descargas de Suprema con un Excel armado acá mismo. Correr: npm run test:fichas-suprema
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { parseFichasSuprema } from "./importFichasSuprema.js";

const TITULO = (h: string) => `${h} export from Suprema Poker Database 2026/12/23 12:39:44 (USE Union:1 Club:500 Player:9) (ver1.0.3)(GMT -03:00:00) Range: 2026-12-21 00:00:00 to 2026-12-23 23:59:59`;
const TRADE = ["Time", "Manager Name", "Manager ID", "Manager Remark", "Agent Name", "Agent ID", "Agent Remark", "Sub Agent ID", "Sub Agent Name", "Sub Agent Remark", "Chip", "Action", "Member Name", "Member ID", "Member Remark"];
const CREDIT = ["Time", "Manager Name", "Manager ID", "Manager Remark", "Credits", "Action", "Agent Name", "Agent ID", "Agent Remark", "Sub Agent ID", "Sub Agent Name", "Sub Agent Remark", "Club Name", "Club ID"];

async function libro(hojas: Record<string, any[][]>) {
  const wb = new ExcelJS.Workbook();
  for (const [nombre, filas] of Object.entries(hojas)) {
    const ws = wb.addWorksheet(nombre);
    ws.addRow(["* aviso"]); ws.addRow([TITULO(nombre)]); ws.addRow([]);
    filas.forEach((f) => ws.addRow(f));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const deAgente = [" 2026-12-21 00:12:31 ", "", "", "", "Ag", 20, "", null, null, "", -30, "Send=>", "Jug", 30, ""];
const r = await parseFichasSuprema(await libro({
  "Grand Union Member Resume": [["Union ID", "Club ID", "Club Name"], [1, 500, "Club Prueba"]],
  "Manager Trade Record": [
    TRADE,
    [" 2026-12-23 07:29:33 ", "Man", 10, "", null, null, "", "", "", "", 43.56, "<=Claim", "Jug", 30, ""],
    deAgente,
    deAgente, // idéntico en el mismo segundo: son dos movimientos
    [" 2026-12-21 03:57:48 ", null, null, "", "Ag", 20, "", 21, "Sub", "", -0.12000000000000001, "Send=>", "Sub", 21, ""],
    ["sin fecha", "Man", 10, "", null, null, "", "", "", "", 1, "<=Claim", "Jug", 30, ""],
  ],
  "Manager Credit Record": [CREDIT, [" 2026-12-22 19:59:20 ", "Man", 10, "", -100, "Send=>", "Ag", 20, "", null, null, "", "", ""]],
}));

assert.deepEqual([r.clubId, r.clubNombre, r.desde, r.hasta], ["500", "Club Prueba", "2026-12-21", "2026-12-23"]);
assert.deepEqual(
  r.movimientos.map((m) => [m.hoja, m.fecha, m.tipo, m.monto, m.opRol, m.opId, m.destId, m.n]),
  [
    ["TRADE", "2026-12-23T07:29:33-03:00", "DESCARGA", 43.56, "MANAGER", "10", "30", 1],
    ["TRADE", "2026-12-21T00:12:31-03:00", "CARGA", 30, "AGENTE", "20", "30", 1],
    ["TRADE", "2026-12-21T00:12:31-03:00", "CARGA", 30, "AGENTE", "20", "30", 2],
    ["TRADE", "2026-12-21T03:57:48-03:00", "CARGA", 0.12, "SUBAGENTE", "21", "21", 1],
    ["CREDIT", "2026-12-22T19:59:20-03:00", "CARGA", 100, "MANAGER", "10", "20", 1],
  ]
);
assert.equal(r.avisos.length, 1);
assert.match(r.avisos[0], /fila 9/); // la fila ilegible se avisa, no se pierde en silencio

await assert.rejects(async () => parseFichasSuprema(await libro({ Otra: [["Player ID"]] })), /no tiene las hojas/);
await assert.rejects(async () => parseFichasSuprema(await libro({ "Manager Trade Record": [TRADE.filter((c) => c !== "Chip")] })), /faltan las columnas Chip/);
await assert.rejects(async () => parseFichasSuprema(Buffer.from("no es un excel")), /No se pudo abrir/);
console.log("OK: importador de cargas y descargas de Suprema");
