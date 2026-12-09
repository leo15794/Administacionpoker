import { cargarLibreriasPdf } from "./pdfLibs";

// Historial del saldo de una cuenta (supervisor o agente con cuenta), 09/12/2026, pedido de Leo: "descargar el saldo
// total, pero cómo se fue conformando hasta el día de la fecha". Los datos vienen de GET /supervisores/:id/historial-saldo
// (repo/supervisores.ts getHistorialSaldoSupervisor); acá solo se arma el Excel (CSV) y el PDF.

export interface HistorialSaldo {
  nombre: string;
  sistema: "PREPAGO" | "WIN_LOSE";
  generado: string;
  lineas: {
    fecha: string; tipo: string; club: string; agente: string; detalle: string;
    fichas: number; cuentaCorriente: number; importe: number;
    saldoFichas: number; saldoCuentaCorriente: number; saldo: number;
  }[];
  calculado: { fichas: number; cuentaCorriente: number; saldo: number };
  actual: { fichas: number; cuentaCorriente: number; saldo: number };
  diferencia: { fichas: number; cuentaCorriente: number };
  cuadra: boolean;
}

export const TIPO_HISTORIAL: Record<string, string> = {
  SALDO_INICIAL: "Saldo inicial (importado)",
  CARGA: "Carga",
  DESCARGA: "Descarga",
  AJUSTE: "Ajuste manual",
  PAGO: "Pago USDT",
  COBRO: "Cobro USDT",
  DESCUENTO: "Descuento",
  CIERRE: "Cierre semanal",
};

const fechaHora = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString("es-AR")} ${d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`;
};
const hoy = () => new Date().toISOString().slice(0, 10);
const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
// Número para Excel en español: coma decimal, sin separador de miles (así Excel lo toma como número y se puede sumar).
const nx = (n: number) => (Math.abs(n) < 0.005 ? "0" : n.toFixed(2).replace(".", ","));
// Monto para el PDF: "US$ 1.254,82" / "-US$ 874,22".
const m = (n: number) =>
  `${n < -0.004 ? "-" : ""}US$ ${Math.abs(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ms = (n: number) => (Math.abs(n) < 0.005 ? "" : `${n > 0 ? "+" : ""}${m(n)}`);

const archivo = (h: HistorialSaldo, ext: string) => `historial-saldo-${slug(h.nombre)}-${hoy()}.${ext}`;

// Detalle va al final (09/12/2026, Leo no veía los importes: las notas largas los empujaban fuera de pantalla).
// CSV con punto y coma: es lo que Excel en español abre directo en columnas (con coma queda todo en una sola).
export function descargarHistorialCsv(h: HistorialSaldo) {
  const wl = h.sistema === "WIN_LOSE";
  const head = wl
    ? ["Fecha", "Tipo", "Club", "Agente", "Importe", "Saldo", "Detalle"]
    : ["Fecha", "Tipo", "Club", "Agente", "Importe", "Saldo total", "Fichas reales", "Cuenta corriente", "Saldo fichas reales", "Saldo cuenta corriente", "Detalle"];
  const fila = (l: HistorialSaldo["lineas"][number]) =>
    wl
      ? [fechaHora(l.fecha), TIPO_HISTORIAL[l.tipo] ?? l.tipo, l.club, l.agente, nx(l.importe), nx(l.saldo), l.detalle]
      : [fechaHora(l.fecha), TIPO_HISTORIAL[l.tipo] ?? l.tipo, l.club, l.agente, nx(l.importe), nx(l.saldo), nx(l.fichas), nx(l.cuentaCorriente), nx(l.saldoFichas), nx(l.saldoCuentaCorriente), l.detalle];
  const esc = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const filas: string[][] = [head, ...h.lineas.map(fila)];
  const vacio = head.map(() => "");
  const total = (label: string, f: number, c: number, s: number) =>
    wl ? [label, "", "", "", "", nx(s), ""] : [label, "", "", "", "", nx(s), "", "", nx(f), nx(c), ""];
  filas.push(vacio);
  filas.push(total("Saldo al " + new Date().toLocaleDateString("es-AR"), h.calculado.fichas, h.calculado.cuentaCorriente, h.calculado.saldo));
  if (!h.cuadra) {
    filas.push(total("Saldo que muestra el sistema", h.actual.fichas, h.actual.cuentaCorriente, h.actual.saldo));
    filas.push(total("Diferencia sin registro", h.diferencia.fichas, h.diferencia.cuentaCorriente, h.actual.saldo - h.calculado.saldo));
  }
  const texto = filas.map((r) => r.map((v) => esc(String(v ?? ""))).join(";")).join("\n");
  const blob = new Blob(["﻿" + texto], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = archivo(h, "csv");
  a.click();
  URL.revokeObjectURL(url);
}

export async function descargarHistorialPdf(h: HistorialSaldo) {
  const { jsPDF, autoTable } = await cargarLibreriasPdf();
  const wl = h.sistema === "WIN_LOSE";
  const doc: any = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const margen = 12;
  let y = 16;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(`${h.nombre} · Historial del saldo`, margen, y);
  y += 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(90);
  const primera = h.lineas[0]?.fecha;
  doc.text(
    `${wl ? "Win/Lose" : "Prepago"} · ${h.lineas.length} movimientos${primera ? ` desde el ${new Date(primera).toLocaleDateString("es-AR")}` : ""} · generado el ${fechaHora(h.generado)} · no incluye revertidos`,
    margen,
    y
  );
  y += 8;
  doc.setTextColor(0);
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text(
    wl
      ? `Saldo (cuenta corriente): ${m(h.calculado.saldo)}`
      : `Saldo total: ${m(h.calculado.saldo)}    ·    Fichas reales: ${m(h.calculado.fichas)}    ·    Cuenta corriente: ${m(h.calculado.cuentaCorriente)}`,
    margen,
    y
  );
  y += 4;

  const head = wl
    ? [["Fecha", "Tipo", "Club · Agente", "Detalle", "Importe", "Saldo"]]
    : [["Fecha", "Tipo", "Club · Agente", "Detalle", "Fichas reales", "Cuenta corriente", "Importe", "Saldo total"]];
  const body = h.lineas.map((l) => {
    const quien = [l.club, l.agente].filter(Boolean).join(" · ");
    const tipo = TIPO_HISTORIAL[l.tipo] ?? l.tipo;
    return wl
      ? [fechaHora(l.fecha), tipo, quien, l.detalle, ms(l.importe), m(l.saldo)]
      : [fechaHora(l.fecha), tipo, quien, l.detalle, ms(l.fichas), ms(l.cuentaCorriente), ms(l.importe), m(l.saldo)];
  });
  const foot = wl
    ? [["", "", "", "Saldo al " + new Date().toLocaleDateString("es-AR"), "", m(h.calculado.saldo)]]
    : [["", "", "", "Saldo al " + new Date().toLocaleDateString("es-AR"), m(h.calculado.fichas), m(h.calculado.cuentaCorriente), "", m(h.calculado.saldo)]];
  const nCols = head[0].length;
  const numCols = wl ? [4, 5] : [4, 5, 6, 7];
  const columnStyles: Record<number, any> = { 0: { cellWidth: 28 }, 1: { cellWidth: 32 }, 2: { cellWidth: wl ? 60 : 48 } };
  for (const c of numCols) columnStyles[c] = { halign: "right", cellWidth: 28 };
  columnStyles[nCols - 1] = { halign: "right", cellWidth: 30, fontStyle: "bold" };
  autoTable(doc, {
    startY: y + 2,
    margin: { left: margen, right: margen },
    head,
    body,
    foot,
    showFoot: "lastPage",
    styles: { fontSize: 8, cellPadding: 1.6, overflow: "linebreak" },
    headStyles: { fillColor: [40, 50, 90] },
    footStyles: { fillColor: [230, 230, 236], textColor: 0, fontStyle: "bold", halign: "right" },
    columnStyles,
    didParseCell: (d: any) => {
      if (d.section !== "body" || !numCols.includes(d.column.index) || d.column.index === nCols - 1) return;
      const t = String(d.cell.raw ?? "");
      if (t.startsWith("+")) d.cell.styles.textColor = [22, 128, 61];
      else if (t.startsWith("-")) d.cell.styles.textColor = [185, 28, 28];
    },
  });
  y = doc.lastAutoTable.finalY + 8;
  if (!h.cuadra) {
    doc.setFontSize(10);
    doc.setTextColor(185, 28, 28);
    doc.text(
      `Atención: el sistema muestra ${m(h.actual.saldo)} y la suma de los movimientos da ${m(h.calculado.saldo)}. Diferencia sin registro: ${m(h.actual.saldo - h.calculado.saldo)}.`,
      margen,
      y
    );
    doc.setTextColor(0);
  }
  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.text(`${h.nombre} · Historial del saldo · página ${i} de ${paginas}`, margen, doc.internal.pageSize.getHeight() - 6);
  }
  doc.save(archivo(h, "pdf"));
}
