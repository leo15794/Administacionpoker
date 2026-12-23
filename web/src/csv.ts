// `sep`: con ";" (y coma decimal en los números) Excel en español abre el archivo directo en columnas.
export function exportCsv(filename: string, rows: Record<string, any>[], sep: "," | ";" = ",") {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const escape = (v: any) => {
    const s = String(v ?? "");
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(sep), ...rows.map((r) => headers.map((h) => escape(r[h])).join(sep))];
  // BOM para que Excel abra los acentos bien.
  const blob = new Blob(["﻿" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
