import { Fragment, type ReactNode } from "react";
import { num } from "../fmt";

// Tabla de Cierres semanales de la interfaz contable (22/12/2026): filas bajas, agrupadas por club con subtotal y total al pie. Los montos van
// sin "US$" (se aclara arriba de la tabla). Recibe las filas ya filtradas y ordenadas por club desde Cierres.tsx; no calcula nada nuevo:
// los subtotales son la suma de las mismas columnas, sin contar los revertidos (igual que en la clásica).

const COLS = ["result", "rake_total", "rakeback", "final_closing"] as const;
const suma = (filas: any[], k: string) => filas.filter((c) => c.status !== "REVERTIDO").reduce((s, c) => s + Number(c[k] ?? 0), 0);
/** Entero con signo menos tipográfico; lo que redondea a cero va sin signo. */
export const cifra = (n: number | string | null | undefined) => {
  const v = Math.round(Number(n ?? 0));
  return `${v < 0 ? "−" : ""}${num(Math.abs(v))}`;
};
export const tono = (n: number | string | null | undefined) => (Number(n) > 0.004 ? "pos" : Number(n) < -0.004 ? "neg" : "");

export default function LibroCierres({
  filas,
  seleccion,
  tildar,
  casillaTodos,
  extra,
  acciones,
  desglose,
  esResaltada,
  colorClub,
}: {
  filas: any[];
  seleccion: Set<string>;
  tildar: (id: string, conShift: boolean) => void;
  casillaTodos: ReactNode;
  extra: (c: any) => ReactNode;
  acciones: (c: any) => ReactNode;
  /** Contenido del desglose si la fila está abierta; null si no. */
  desglose: (c: any) => ReactNode;
  esResaltada: (c: any) => boolean;
  /** Número de color del club (0 a 7, ver .lb-k0… en contable.css). */
  colorClub: (clubId: string) => number;
}) {
  const grupos: { id: string; nombre: string; filas: any[] }[] = [];
  for (const c of filas) {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo?.id === c.club_id) ultimo.filas.push(c);
    else grupos.push({ id: c.club_id, nombre: c.club_name, filas: [c] });
  }
  const revertidos = filas.filter((c) => c.status === "REVERTIDO").length;
  return (
    <table className="libro">
      <thead>
        <tr>
          <th className="lb-c">{casillaTodos}</th>
          <th>Agente</th>
          <th>Sistema</th>
          <th className="num">Resultado</th>
          <th className="num">Rake</th>
          <th className="num">Rakeback</th>
          <th className="num">Cierre final</th>
          <th>Extra</th>
          <th className="lb-a" aria-label="Acciones" />
        </tr>
      </thead>
      {grupos.map((g) => (
        <tbody key={g.id} className={`lb-club lb-k${colorClub(g.id)}`}>
          {grupos.length > 1 && (
            <tr className="lb-grupo">
              <td />
              <td colSpan={2}>{g.nombre} <small>{g.filas.length}</small></td>
              {COLS.map((k) => <td key={k} className="num">{cifra(suma(g.filas, k))}</td>)}
              <td colSpan={2} />
            </tr>
          )}
          {g.filas.map((c) => {
            const abierto = desglose(c);
            return (
              <Fragment key={c.id}>
                <tr className={`${seleccion.has(c.id) ? "sel" : ""}${esResaltada(c) ? " fila-destacada" : ""}${c.status === "REVERTIDO" ? " lb-rev" : ""}`}>
                  <td className="lb-c">
                    <input
                      type="checkbox"
                      aria-label={`Seleccionar ${c.agent_name} en ${c.club_name}`}
                      checked={seleccion.has(c.id)}
                      onChange={() => {}}
                      onClick={(e) => tildar(c.id, e.shiftKey)}
                    />
                  </td>
                  <td>{c.agent_name}</td>
                  <td className="lb-s">{c.system === "PREPAGO" ? "Prepago" : "Win/Lose"}</td>
                  <td className={`num ${tono(c.result)}`}>{cifra(c.result)}</td>
                  <td className="num">{cifra(c.rake_total)}</td>
                  <td className="num">{cifra(c.rakeback)}</td>
                  <td className={`num lb-f ${tono(c.final_closing)}`}>{cifra(c.final_closing)}</td>
                  <td className="lb-x">{extra(c)}</td>
                  <td className="lb-a">{acciones(c)}</td>
                </tr>
                {abierto && <tr className="lb-desg"><td /><td colSpan={8}>{abierto}</td></tr>}
              </Fragment>
            );
          })}
        </tbody>
      ))}
      {filas.length > 0 && (
        <tfoot>
          <tr>
            <td />
            <td colSpan={2}>Total <small>{filas.length - revertidos} cierre{filas.length - revertidos === 1 ? "" : "s"}{revertidos > 0 ? ` · ${revertidos} revertido${revertidos === 1 ? "" : "s"} sin sumar` : ""}</small></td>
            {COLS.map((k) => <td key={k} className="num">{cifra(suma(filas, k))}</td>)}
            <td colSpan={2} />
          </tr>
        </tfoot>
      )}
    </table>
  );
}
