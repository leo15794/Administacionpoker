import { cargarLibreriasPdf } from "./pdfLibs";

// Historial de cierres semanales de una cuenta (supervisor o agente con cuenta), 17/12/2026, pedido de Leo:
// "historial de cierres, ejemplo Uriel, poder exportarlo y que sume los totales que marcamos; el PDF con Rake y
// Rakeback". Los datos vienen de GET /supervisores/:id/cierre-semanal/historial (repo/supervisores.ts
// getHistorialCierresSupervisor); acá solo se arma el Excel (CSV) y el PDF de las semanas tildadas.

export interface LineaCierreHist {
  agente: string; club: string; resultado: number; rake: number; rakebackPct: number;
  rakeback: number; rebate: number; otros: number; total: number;
}
export interface CierreHist {
  id: string; weekStart: string; weekEnd: string; aplicadoEl: string; aplicadoPor: string | null;
  agentes: number; resultado: number; rake: number; rakeback: number; rebate: number; otros: number; total: number;
  aFichas: number; aCuentaCorriente: number; lineas: LineaCierreHist[];
}
export interface HistorialCierres {
  nombre: string;
  sistema: "PREPAGO" | "WIN_LOSE";
  generado: string;
  cierres: CierreHist[];
  // Club elegido en la pantalla (17/12/2026, pedido de Leo: "elegir todos los clubes o uno en particular"); sin club = todos.
  club?: string;
}

// Deja solo las líneas de un club y rearma los totales de cada semana con ellas; las semanas sin ese club desaparecen.
// "Movió en la cuenta" (aFichas/aCuentaCorriente) se calcula por línea igual que al aplicar: en Prepago fichas = resultado
// y cuenta corriente = rakeback + rebate; en Win/Lose todo a cuenta corriente.
export function filtrarPorClub(h: HistorialCierres, club: string): HistorialCierres {
  if (!club) return h;
  const wl = h.sistema === "WIN_LOSE";
  const cierres: CierreHist[] = [];
  for (const c of h.cierres) {
    const lineas = c.lineas.filter((l) => l.club === club);
    if (lineas.length === 0) continue;
    const s = (k: keyof LineaCierreHist) => r2(lineas.reduce((a, l) => a + Number(l[k] ?? 0), 0));
    const t = { resultado: s("resultado"), rake: s("rake"), rakeback: s("rakeback"), rebate: s("rebate"), otros: s("otros"), total: s("total") };
    cierres.push({
      ...c, ...t, lineas,
      agentes: new Set(lineas.map((l) => l.agente)).size,
      aFichas: wl ? 0 : t.resultado,
      aCuentaCorriente: wl ? t.total : r2(t.total - t.resultado),
    });
  }
  return { ...h, cierres, club };
}

export type TotalesCierres = Pick<CierreHist, "resultado" | "rake" | "rakeback" | "rebate" | "otros" | "total" | "aFichas" | "aCuentaCorriente">;
const r2 = (n: number) => Math.round(n * 100) / 100;
export function sumarCierres(cs: CierreHist[]): TotalesCierres {
  const s = (k: keyof TotalesCierres) => r2(cs.reduce((a, c) => a + Number(c[k] ?? 0), 0));
  return { resultado: s("resultado"), rake: s("rake"), rakeback: s("rakeback"), rebate: s("rebate"), otros: s("otros"), total: s("total"), aFichas: s("aFichas"), aCuentaCorriente: s("aCuentaCorriente") };
}

const dm = (iso: string) => {
  const [y, mo, d] = String(iso).slice(0, 10).split("-");
  return `${d}/${mo}/${y}`;
};
const semana = (c: CierreHist) => `${dm(c.weekStart)} al ${dm(c.weekEnd)}`;
const hoy = () => new Date().toISOString().slice(0, 10);
const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
// Número para Excel en español: coma decimal, sin separador de miles (así Excel lo toma como número y se puede sumar).
const nx = (n: number) => (Math.abs(n) < 0.005 ? "0" : n.toFixed(2).replace(".", ","));
// Monto para el PDF: "US$ 1.254,82" / "-US$ 874,22".
const m = (n: number) =>
  `${n < -0.004 ? "-" : ""}US$ ${Math.abs(n).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (f: number) => `${Math.round(f * 10000) / 100}%`;

const archivo = (h: HistorialCierres, ext: string) => `historial-cierres-${slug(h.nombre)}${h.club ? `-${slug(h.club)}` : ""}-${hoy()}.${ext}`;
const ordenados = (cs: CierreHist[]) => [...cs].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
const hayOtros = (cs: CierreHist[]) => cs.some((c) => Math.abs(c.otros) >= 0.005);

export function descargarHistorialCierresCsv(h: HistorialCierres, seleccion: CierreHist[]) {
  const cs = ordenados(seleccion);
  const otros = hayOtros(cs);
  const head = ["Semana", "Agentes", "Resultado de mesas", "Rake", "Rakeback", "Rebate", ...(otros ? ["Otros"] : []), "Cierre total"];
  const fila = (c: CierreHist) => [semana(c), String(c.agentes), nx(c.resultado), nx(c.rake), nx(c.rakeback), nx(c.rebate), ...(otros ? [nx(c.otros)] : []), nx(c.total)];
  const t = sumarCierres(cs);
  const filas: string[][] = [
    [`${h.nombre} · Historial de cierres · ${h.club ? `club ${h.club}` : "todos los clubes"}`],
    head,
    ...cs.map(fila),
    [`Total (${cs.length} semana${cs.length === 1 ? "" : "s"})`, "", nx(t.resultado), nx(t.rake), nx(t.rakeback), nx(t.rebate), ...(otros ? [nx(t.otros)] : []), nx(t.total)],
    [],
    ["Detalle por agente"],
    ["Semana", "Agente", "Club", "Resultado de mesas", "Rake", "% rakeback", "Rakeback", "Rebate", ...(otros ? ["Otros"] : []), "Cierre total"],
  ];
  for (const c of cs)
    for (const l of c.lineas)
      filas.push([semana(c), l.agente, l.club, nx(l.resultado), nx(l.rake), pct(l.rakebackPct), nx(l.rakeback), nx(l.rebate), ...(otros ? [nx(l.otros)] : []), nx(l.total)]);
  const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const texto = filas.map((r) => r.map((v) => esc(String(v ?? ""))).join(";")).join("\n");
  const blob = new Blob(["\uFEFF" + texto], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = archivo(h, "csv");
  a.click();
  URL.revokeObjectURL(url);
}

export async function descargarHistorialCierresPdf(h: HistorialCierres, seleccion: CierreHist[]) {
  const { jsPDF, autoTable } = await cargarLibreriasPdf();
  const cs = ordenados(seleccion);
  const otros = hayOtros(cs);
  const t = sumarCierres(cs);
  const doc: any = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const margen = 12;
  let y = 16;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(`${h.nombre} · Historial de cierres semanales${h.club ? ` · ${h.club}` : ""}`, margen, y);
  y += 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(90);
  const desde = cs[0], hasta = cs[cs.length - 1];
  doc.text(
    `${h.sistema === "WIN_LOSE" ? "Win/Lose" : "Prepago"} · ${h.club ? `solo club ${h.club}` : "todos los clubes"} · ${cs.length} semana${cs.length === 1 ? "" : "s"}` +
      (desde ? ` · del ${dm(desde.weekStart)} al ${dm(hasta.weekEnd)}` : "") +
      ` · generado el ${new Date(h.generado).toLocaleDateString("es-AR")} · no incluye cierres desaplicados`,
    margen,
    y
  );
  y += 8;
  doc.setTextColor(0);
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text(`Rake: ${m(t.rake)}    ·    Rakeback: ${m(t.rakeback)}    ·    Resultado de mesas: ${m(t.resultado)}    ·    Cierre total: ${m(t.total)}`, margen, y);
  y += 4;

  const verdeRojo = (cols: number[]) => (d: any) => {
    if (d.section !== "body" || !cols.includes(d.column.index)) return;
    const t = String(d.cell.raw ?? "");
    if (t.startsWith("-")) d.cell.styles.textColor = [185, 28, 28];
  };

  // 1) Una fila por semana, con el total de lo tildado al pie.
  const head = [["Semana", "Agentes", "Resultado de mesas", "Rake", "Rakeback", "Rebate", ...(otros ? ["Otros"] : []), "Cierre total"]];
  const body = cs.map((c) => [semana(c), String(c.agentes), m(c.resultado), m(c.rake), m(c.rakeback), m(c.rebate), ...(otros ? [m(c.otros)] : []), m(c.total)]);
  const foot = [[`Total · ${cs.length} semana${cs.length === 1 ? "" : "s"}`, "", m(t.resultado), m(t.rake), m(t.rakeback), m(t.rebate), ...(otros ? [m(t.otros)] : []), m(t.total)]];
  const nCols = head[0].length;
  const numCols = Array.from({ length: nCols - 2 }, (_, i) => i + 2);
  const columnStyles: Record<number, any> = { 0: { cellWidth: 46 }, 1: { halign: "center", cellWidth: 18 } };
  for (const c of numCols) columnStyles[c] = { halign: "right" };
  columnStyles[nCols - 1] = { halign: "right", fontStyle: "bold" };
  autoTable(doc, {
    startY: y + 2,
    margin: { left: margen, right: margen },
    head,
    body,
    foot,
    showFoot: "lastPage",
    styles: { fontSize: 9, cellPadding: 1.8 },
    headStyles: { fillColor: [40, 50, 90], halign: "right" },
    footStyles: { fillColor: [230, 230, 236], textColor: 0, fontStyle: "bold", halign: "right" },
    columnStyles,
    didParseCell: (d: any) => {
      if (d.section === "head" && d.column.index < 2) d.cell.styles.halign = d.column.index === 0 ? "left" : "center";
      if (d.section === "foot" && d.column.index === 0) d.cell.styles.halign = "left";
      verdeRojo([2, 5, ...(otros ? [6] : []), nCols - 1])(d);
    },
  });

  // 2) Detalle por agente y club de cada semana tildada (de dónde sale el rake y el rakeback).
  y = doc.lastAutoTable.finalY + 10;
  if (y > doc.internal.pageSize.getHeight() - 30) {
    doc.addPage();
    y = 16;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("Detalle por agente", margen, y);
  const headD = [["Agente", "Club", "Resultado de mesas", "Rake", "% rakeback", "Rakeback", "Rebate", ...(otros ? ["Otros"] : []), "Cierre total"]];
  const bodyD: any[] = [];
  for (const c of cs) {
    bodyD.push([{ content: `Semana ${semana(c)}`, colSpan: headD[0].length, styles: { fillColor: [238, 240, 246], fontStyle: "bold", halign: "left" } }]);
    for (const l of c.lineas)
      bodyD.push([l.agente, l.club, m(l.resultado), m(l.rake), pct(l.rakebackPct), m(l.rakeback), m(l.rebate), ...(otros ? [m(l.otros)] : []), m(l.total)]);
  }
  const nD = headD[0].length;
  const colD: Record<number, any> = { 0: { cellWidth: 48 }, 1: { cellWidth: 40 } };
  for (let i = 2; i < nD; i++) colD[i] = { halign: "right" };
  colD[nD - 1] = { halign: "right", fontStyle: "bold" };
  autoTable(doc, {
    startY: y + 3,
    margin: { left: margen, right: margen },
    head: headD,
    body: bodyD,
    styles: { fontSize: 8, cellPadding: 1.5 },
    headStyles: { fillColor: [40, 50, 90], halign: "right" },
    columnStyles: colD,
    didParseCell: (d: any) => {
      if (d.section === "head" && d.column.index < 2) d.cell.styles.halign = "left";
      verdeRojo([2, 6, ...(otros ? [7] : []), nD - 1])(d);
    },
  });

  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.setFont("helvetica", "normal");
    doc.text(`${h.nombre} · Historial de cierres${h.club ? ` · ${h.club}` : ""} · página ${i} de ${paginas}`, margen, doc.internal.pageSize.getHeight() - 6);
  }
  doc.save(archivo(h, "pdf"));
}
