import type { ReactNode } from "react";
import { usd, num, dateShort } from "../fmt";
import { cifra } from "./LibroCierres";

// Piezas del Resumen de la interfaz contable (22/12/2026): tira de cifras en una línea, barras por semana y cuentas abiertas. Dibujan los
// mismos datos que ya trae Resumen.tsx; no hay fórmulas nuevas.

export function TiraCifras({ items }: { items: { k: string; color: "verde" | "azul" | "violeta" | "ambar" | "rojo"; negativo?: boolean; valor: string; nota?: ReactNode; title?: string; onClick: () => void }[] }) {
  return (
    <div className="lr-tira">
      {items.map((x) => (
        <button key={x.k} type="button" className={`lr-${x.color}${x.negativo ? " negativo" : ""}`} onClick={x.onClick} title={x.title}>
          <span>{x.k}</span>
          <b>{x.valor}</b>
          {x.nota && <small>{x.nota}</small>}
        </button>
      ))}
    </div>
  );
}

export function BarrasGanancia({ semanas }: { semanas: { week_start: string; week_end: string; ganancia: number }[] }) {
  const alto = 120;
  const ancho = 560;
  const v = semanas.map((s) => Number(s.ganancia));
  const max = Math.max(...v, 0);
  const min = Math.min(...v, 0);
  const rango = max - min || 1;
  const y = (n: number) => 18 + ((max - n) / rango) * alto;
  const base = min < 0 ? alto + 36 : alto + 18; // lugar para las etiquetas de las semanas en rojo
  const paso = ancho / semanas.length;
  return (
    <svg className="lr-barras" viewBox={`0 0 ${ancho} ${base + 20}`} width="100%" role="img" aria-label="Ganancia por semana en US$">
      <line x1={0} x2={ancho} y1={y(0)} y2={y(0)} />
      {semanas.map((s, i) => {
        const arriba = v[i] >= 0;
        const h = Math.abs(y(v[i]) - y(0));
        const cx = i * paso + paso / 2;
        return (
          <g key={s.week_start}>
            <title>{`Semana ${dateShort(s.week_start)} al ${dateShort(s.week_end)}: ${usd(v[i])}`}</title>
            <rect x={i * paso + paso * 0.14} width={paso * 0.72} y={arriba ? y(v[i]) : y(0)} height={Math.max(h, 1)} rx={2} className={`${arriba ? "" : "neg"}${i === semanas.length - 1 ? " ult" : ""}`} />
            <text x={cx} y={arriba ? y(v[i]) - 6 : y(v[i]) + 14} textAnchor="middle" className="v">{cifra(v[i])}</text>
            <text x={cx} y={base + 16} textAnchor="middle">{dateShort(s.week_start).slice(0, 5)}</text>
          </g>
        );
      })}
    </svg>
  );
}

type Fila = { nombre: string; monto: number };
const FILAS = 6;

// Agrupa por agente (puede tener saldo en varios clubes) y deja las más grandes; el resto va junto en "Otros" para que el total cierre.
function columna(saldos: { agentId: string; agentName: string; saldoFinanciero: number }[], signo: 1 | -1, extra: Fila): { filas: Fila[]; total: number } {
  const porAgente = new Map<string, Fila>();
  for (const f of saldos) {
    const m = Number(f.saldoFinanciero) * signo;
    if (m > 0) porAgente.set(f.agentId, { nombre: f.agentName, monto: (porAgente.get(f.agentId)?.monto ?? 0) + m });
  }
  const todas = [...porAgente.values()].sort((a, b) => b.monto - a.monto);
  const resto = todas.slice(FILAS);
  const filas = todas.slice(0, FILAS);
  if (resto.length > 0) filas.push({ nombre: `Otros ${num(resto.length)}`, monto: resto.reduce((s, f) => s + f.monto, 0) });
  if (Math.abs(extra.monto) > 0.004) filas.push(extra);
  return { filas, total: filas.reduce((s, f) => s + f.monto, 0) };
}

export function CuentasAbiertas({ saldos, adelantos, garantias }: { saldos: any[]; adelantos: number; garantias: number }) {
  const deben = columna(saldos, -1, { nombre: "Adelantos pendientes", monto: adelantos });
  const debemos = columna(saldos, 1, { nombre: "Garantías pendientes", monto: garantias });
  const n = Math.max(deben.filas.length, debemos.filas.length, 1);
  return (
    <table className="libro lr-cuentas">
      <thead><tr><th>Nos deben</th><th className="num">Saldo</th><th className="lr-sep">Les debemos</th><th className="num">Saldo</th></tr></thead>
      <tbody>
        {Array.from({ length: n }, (_, i) => (
          <tr key={i}>
            <td>{deben.filas[i]?.nombre ?? (i === 0 ? "Nadie" : "")}</td>
            <td className="num">{deben.filas[i] ? cifra(deben.filas[i].monto) : ""}</td>
            <td className="lr-sep">{debemos.filas[i]?.nombre ?? (i === 0 ? "A nadie" : "")}</td>
            <td className="num">{debemos.filas[i] ? cifra(debemos.filas[i].monto) : ""}</td>
          </tr>
        ))}
      </tbody>
      <tfoot><tr><td>Total</td><td className="num">{cifra(deben.total)}</td><td className="lr-sep">Total</td><td className="num">{cifra(debemos.total)}</td></tr></tfoot>
    </table>
  );
}
