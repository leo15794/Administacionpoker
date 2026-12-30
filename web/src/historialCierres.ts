import { cargarLibreriasPdf } from "./pdfLibs";

// Historial de cierres semanales de una cuenta (supervisor o agente con cuenta), 17/12/2026, pedido de Leo:
// "historial de cierres, ejemplo Uriel, poder exportarlo y que sume los totales que marcamos; el PDF con Rake y
// Rakeback". Los datos vienen de GET /supervisores/:id/cierre-semanal/historial (repo/supervisores.ts
// getHistorialCierresSupervisor) o, para Proveedores (30/12/2026), de GET /proveedores/:id/historial-cierres
// (repo/proveedores.ts getHistorialCierresProveedor); acá solo se arma el Excel (CSV) y el PDF de las semanas tildadas.

export type TipoLineaHist = "CLUB" | "SUPER_AGENCIA" | "AGENTE" | "AJUSTE";
export interface LineaCierreHist {
  tipo?: TipoLineaHist; // solo Proveedores
  agente: string; club: string; resultado: number; rake: number; rakebackPct: number | null;
  rakeback: number; rebate: number; rodeo?: number; ajustes?: number; otros: number; total: number;
}
export interface CierreHist {
  id: string; weekStart: string; weekEnd: string; aplicadoEl: string; aplicadoPor: string | null;
  agentes: number; resultado: number; rake: number; rakeback: number; rebate: number; rodeo?: number; ajustes?: number; otros: number; total: number;
  notas?: string | null; aFichas: number; aCuentaCorriente: number; lineas: LineaCierreHist[];
}
export interface HistorialCierres {
  nombre: string;
  sistema: "PREPAGO" | "WIN_LOSE" | "PROVEEDOR";
  generado: string;
  cierres: CierreHist[];
  // Club elegido en la pantalla (17/12/2026, pedido de Leo: "elegir todos los clubes o uno en particular"); sin club = todos.
  club?: string;
  // Solo Proveedores: qué líneas se eligieron (club total, super agencias, agentes, ajustes); sin esto = todas.
  linea?: string;
}

// Deja solo las líneas de un club y rearma los totales de cada semana con ellas; las semanas sin ese club desaparecen.
// "Movió en la cuenta" (aFichas/aCuentaCorriente) se calcula por línea igual que al aplicar: en Prepago fichas = resultado
// y cuenta corriente = rakeback + rebate; en Win/Lose todo a cuenta corriente.
export function filtrarPorClub(h: HistorialCierres, club: string): HistorialCierres {
  return club ? { ...h, cierres: conLineas(h, (l) => l.club === club), club } : h;
}

// Proveedores (30/12/2026, pedido de Leo: "poder elegir entre clubes y agentes"): opciones del segundo selector, agrupadas por tipo de
// línea. "Todos" de un grupo solo aparece si hay más de uno; los ajustes van siempre juntos (cada uno tiene su propia nota).
export interface OpcionLinea { k: string; t: string; va: (l: LineaCierreHist) => boolean }
export function opcionesLinea(h: HistorialCierres): { grupo: string; ops: OpcionLinea[] }[] {
  const lineas = h.cierres.flatMap((c) => c.lineas);
  const grupo = (tipo: TipoLineaHist, titulo: string, todos: string) => {
    const nombres = Array.from(new Set(lineas.filter((l) => l.tipo === tipo).map((l) => l.agente))).sort((a, b) => a.localeCompare(b));
    const deTipo: OpcionLinea = { k: `T:${tipo}`, t: todos, va: (l) => l.tipo === tipo };
    const ops = nombres.length === 0 ? [] : tipo === "AJUSTE" || tipo === "CLUB" ? [deTipo] : [
      ...(nombres.length > 1 ? [deTipo] : []),
      ...nombres.map((n): OpcionLinea => ({ k: `L:${tipo}:${n}`, t: n.replace(/^(Agente|Super agencia) /, ""), va: (l) => l.tipo === tipo && l.agente === n })),
    ];
    return { grupo: titulo, ops };
  };
  return [
    grupo("CLUB", "Clubes", "Club total"),
    grupo("AGENTE", "Agentes", "Todos los agentes"),
    grupo("SUPER_AGENCIA", "Super agencias", "Todas las super agencias"),
    grupo("AJUSTE", "Ajustes", "Ajustes"),
  ].filter((g) => g.ops.length > 0);
}
export const filtrarPorLinea = (h: HistorialCierres, o: OpcionLinea | undefined): HistorialCierres =>
  o ? { ...h, cierres: conLineas(h, o.va), linea: o.t } : h;

function conLineas(h: HistorialCierres, va: (l: LineaCierreHist) => boolean): CierreHist[] {
  const wl = h.sistema === "WIN_LOSE";
  const cierres: CierreHist[] = [];
  for (const c of h.cierres) {
    const lineas = c.lineas.filter(va);
    if (lineas.length === 0) continue;
    const s = (k: keyof LineaCierreHist) => r2(lineas.reduce((a, l) => a + Number(l[k] ?? 0), 0));
    const t = { resultado: s("resultado"), rake: s("rake"), rakeback: s("rakeback"), rebate: s("rebate"), rodeo: s("rodeo"), ajustes: s("ajustes"), otros: s("otros"), total: s("total") };
    cierres.push({
      ...c, ...t, lineas,
      agentes: new Set(lineas.map((l) => l.agente)).size,
      aFichas: wl ? 0 : t.resultado,
      aCuentaCorriente: wl ? t.total : r2(t.total - t.resultado),
    });
  }
  return cierres;
}

export type TotalesCierres = Pick<CierreHist, "resultado" | "rake" | "rakeback" | "rebate" | "rodeo" | "ajustes" | "otros" | "total" | "aFichas" | "aCuentaCorriente">;
const r2 = (n: number) => Math.round(n * 100) / 100;
export function sumarCierres(cs: CierreHist[]): TotalesCierres {
  const s = (k: keyof TotalesCierres) => r2(cs.reduce((a, c) => a + Number(c[k] ?? 0), 0));
  return { resultado: s("resultado"), rake: s("rake"), rakeback: s("rakeback"), rebate: s("rebate"), rodeo: s("rodeo"), ajustes: s("ajustes"), otros: s("otros"), total: s("total"), aFichas: s("aFichas"), aCuentaCorriente: s("aCuentaCorriente") };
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

// Lo elegido en los selectores, para el título, el pie y el nombre del archivo ("" = todo).
const elegido = (h: HistorialCierres) => [h.club, h.linea].filter(Boolean).join(" · ");
const alcance = (h: HistorialCierres) => `${h.club ? `solo club ${h.club}` : "todos los clubes"}${h.linea ? ` · solo ${h.linea}` : ""}`;
const archivo = (h: HistorialCierres, ext: string) => `historial-cierres-${slug(h.nombre)}${elegido(h) ? `-${slug(elegido(h))}` : ""}-${hoy()}.${ext}`;
const ordenados = (cs: CierreHist[]) => [...cs].sort((a, b) => a.weekStart.localeCompare(b.weekStart));

// Columnas entre "Rakeback" y "Cierre total". Supervisores: Rebate siempre y Otros si hay. Proveedores: solo las que tienen algo
// (el rodeo es de Suprema, el rebate de TeamBack GG y Tiny...), para no llenar la tabla de ceros.
type ColExtra = { k: "rebate" | "rodeo" | "ajustes" | "otros"; t: string };
const EXTRAS: ColExtra[] = [{ k: "rebate", t: "Rebate" }, { k: "rodeo", t: "Rodeo" }, { k: "ajustes", t: "Ajustes" }, { k: "otros", t: "Otros" }];
export const esProveedor = (h: HistorialCierres) => h.sistema === "PROVEEDOR";
export const columnasExtra = (h: HistorialCierres, cs: CierreHist[]) =>
  EXTRAS.filter((x) => (x.k === "rebate" && !esProveedor(h)) || cs.some((c) => c.lineas.some((l) => Math.abs(l[x.k] ?? 0) >= 0.005) || Math.abs(c[x.k] ?? 0) >= 0.005));
export const clubesDe = (c: CierreHist) => Array.from(new Set(c.lineas.map((l) => l.club))).join(", ");
export const pctLinea = (l: LineaCierreHist) => (l.rakebackPct === null ? "—" : pct(l.rakebackPct));
const sistemaTxt = (h: HistorialCierres) => (esProveedor(h) ? "Proveedor" : h.sistema === "WIN_LOSE" ? "Win/Lose" : "Prepago");
const NOTA_SIGNO = "Cierre total: positivo = le debemos al proveedor, negativo = nos debe. Club y super agencia entran al cierre con el signo dado vuelta; agente, tal cual.";

export function descargarHistorialCierresCsv(h: HistorialCierres, seleccion: CierreHist[]) {
  const cs = ordenados(seleccion);
  const ex = columnasExtra(h, cs);
  const prov = esProveedor(h);
  const head = ["Semana", prov ? "Clubes" : "Agentes", "Resultado de mesas", "Rake", "Rakeback", ...ex.map((x) => x.t), "Cierre total"];
  const fila = (c: CierreHist) => [semana(c), prov ? clubesDe(c) : String(c.agentes), nx(c.resultado), nx(c.rake), nx(c.rakeback), ...ex.map((x) => nx(c[x.k] ?? 0)), nx(c.total)];
  const t = sumarCierres(cs);
  const filas: string[][] = [
    [`${h.nombre} · Historial de cierres · ${alcance(h)}`],
    head,
    ...cs.map(fila),
    [`Total (${cs.length} semana${cs.length === 1 ? "" : "s"})`, "", nx(t.resultado), nx(t.rake), nx(t.rakeback), ...ex.map((x) => nx(t[x.k] ?? 0)), nx(t.total)],
    [],
    ...(prov ? [[NOTA_SIGNO], []] : []),
    [prov ? "Detalle por línea" : "Detalle por agente"],
    ["Semana", prov ? "Concepto" : "Agente", "Club", "Resultado de mesas", "Rake", "% rakeback", "Rakeback", ...ex.map((x) => x.t), "Cierre total"],
  ];
  for (const c of cs)
    for (const l of c.lineas)
      filas.push([semana(c), l.agente, l.club, nx(l.resultado), nx(l.rake), pctLinea(l), nx(l.rakeback), ...ex.map((x) => nx(l[x.k] ?? 0)), nx(l.total)]);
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
  const ex = columnasExtra(h, cs);
  const prov = esProveedor(h);
  const t = sumarCierres(cs);
  const doc: any = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const margen = 12;
  let y = 16;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(`${h.nombre} · Historial de cierres semanales${elegido(h) ? ` · ${elegido(h)}` : ""}`, margen, y);
  y += 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(90);
  const desde = cs[0], hasta = cs[cs.length - 1];
  doc.text(
    `${sistemaTxt(h)} · ${alcance(h)} · ${cs.length} semana${cs.length === 1 ? "" : "s"}` +
      (desde ? ` · del ${dm(desde.weekStart)} al ${dm(hasta.weekEnd)}` : "") +
      ` · generado el ${new Date(h.generado).toLocaleDateString("es-AR")} · no incluye cierres ${prov ? "revertidos" : "desaplicados"}`,
    margen,
    y
  );
  y += 8;
  doc.setTextColor(0);
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text(`Rake: ${m(t.rake)}    ·    Rakeback: ${m(t.rakeback)}    ·    Resultado de mesas: ${m(t.resultado)}    ·    Cierre total: ${m(t.total)}`, margen, y);
  y += 4;
  if (prov) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(90);
    doc.text(NOTA_SIGNO, margen, y + 1);
    doc.setTextColor(0);
    y += 3;
  }

  const verdeRojo = (cols: number[]) => (d: any) => {
    if (d.section !== "body" || !cols.includes(d.column.index)) return;
    const t = String(d.cell.raw ?? "");
    if (t.startsWith("-")) d.cell.styles.textColor = [185, 28, 28];
  };

  // 1) Una fila por semana, con el total de lo tildado al pie.
  const head = [["Semana", prov ? "Clubes" : "Agentes", "Resultado de mesas", "Rake", "Rakeback", ...ex.map((x) => x.t), "Cierre total"]];
  const body = cs.map((c) => [semana(c), prov ? clubesDe(c) : String(c.agentes), m(c.resultado), m(c.rake), m(c.rakeback), ...ex.map((x) => m(c[x.k] ?? 0)), m(c.total)]);
  const foot = [[`Total · ${cs.length} semana${cs.length === 1 ? "" : "s"}`, "", m(t.resultado), m(t.rake), m(t.rakeback), ...ex.map((x) => m(t[x.k] ?? 0)), m(t.total)]];
  const nCols = head[0].length;
  const numCols = Array.from({ length: nCols - 2 }, (_, i) => i + 2);
  const columnStyles: Record<number, any> = { 0: { cellWidth: 46 }, 1: prov ? { cellWidth: 44 } : { halign: "center", cellWidth: 18 } };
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
      if (d.section === "head" && d.column.index < 2) d.cell.styles.halign = d.column.index === 0 || prov ? "left" : "center";
      if (d.section === "foot" && d.column.index === 0) d.cell.styles.halign = "left";
      verdeRojo([2, ...ex.map((_, i) => 5 + i), nCols - 1])(d);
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
  doc.text(prov ? "Detalle por línea" : "Detalle por agente", margen, y);
  const headD = [[prov ? "Concepto" : "Agente", "Club", "Resultado de mesas", "Rake", "% rakeback", "Rakeback", ...ex.map((x) => x.t), "Cierre total"]];
  const bodyD: any[] = [];
  for (const c of cs) {
    bodyD.push([{ content: `Semana ${semana(c)}`, colSpan: headD[0].length, styles: { fillColor: [238, 240, 246], fontStyle: "bold", halign: "left" } }]);
    for (const l of c.lineas)
      bodyD.push([l.agente, l.club, m(l.resultado), m(l.rake), pctLinea(l), m(l.rakeback), ...ex.map((x) => m(l[x.k] ?? 0)), m(l.total)]);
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
      verdeRojo([2, ...ex.map((_, i) => 6 + i), nD - 1])(d);
    },
  });

  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120);
    doc.setFont("helvetica", "normal");
    doc.text(`${h.nombre} · Historial de cierres${elegido(h) ? ` · ${elegido(h)}` : ""} · página ${i} de ${paginas}`, margen, doc.internal.pageSize.getHeight() - 6);
  }
  doc.save(archivo(h, "pdf"));
}
