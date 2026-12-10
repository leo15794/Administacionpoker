// Vigencia de los % que pone un supervisor a su agente (o un agente a su subagente) -- 10/12/2026, pedido de Leo:
// "al modificar el rakeback, que el cambio sea inmediato para la semana que se cerró, porque si no queda calculado con el anterior".
//
// Un acuerdo guardado cualquier día de una semana vale desde la semana ANTERIOR (la última cerrada) en adelante. Ej.: si el
// jueves 10/12 se pone 40%, la semana 30/11 al 06/12 ya se ve con 40%; las semanas de antes siguen con lo que había.
// Es solo una regla de lectura: lo guardado no cambia, así que también vale para acuerdos que ya estaban cargados.
// Estos % no tocan cierres ni saldos de DigiPlayers: solo cómo se le muestran los cierres al agente / subagente.

const DIA = 86_400_000;
const AR = 3 * 3_600_000; // Argentina, UTC-3 (sin horario de verano)

/** Lunes 00:00 (UTC) de la semana anterior a la del momento dado, contando el día en hora de Argentina. */
function lunesSemanaAnterior(momento: Date | string): number {
  const local = new Date(+new Date(momento) - AR);
  const dia = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const desdeLunes = (new Date(dia).getUTCDay() + 6) % 7;
  return dia - desdeLunes * DIA - 7 * DIA;
}

/**
 * El acuerdo que vale para la semana que termina en weekEnd. Cada acuerdo cubre desde la semana anterior a cuando se guardó
 * hasta la semana anterior a cuando se reemplazó; si se cambió dos veces en la misma semana, gana el último.
 * Si la semana es anterior a todos los acuerdos, vale el primero (así no quedan semanas viejas en blanco).
 */
export function acuerdoParaSemana<T extends { club_id: string; valid_from: any; valid_to: any }>(acuerdos: T[], clubId: string, weekEnd: any): T | null {
  const fecha = Date.parse(String(weekEnd instanceof Date ? weekEnd.toISOString() : weekEnd).slice(0, 10) + "T23:59:59Z");
  const delClub = acuerdos
    .filter((a) => a.club_id === clubId)
    .map((a) => ({ a, desde: lunesSemanaAnterior(a.valid_from), hasta: a.valid_to ? lunesSemanaAnterior(a.valid_to) : Infinity, guardado: +new Date(a.valid_from) }))
    .filter((x) => x.hasta > x.desde);
  const vigente = delClub.filter((x) => x.desde <= fecha && x.hasta > fecha).sort((x, y) => y.guardado - x.guardado)[0];
  if (vigente) return vigente.a;
  return delClub.sort((x, y) => x.guardado - y.guardado)[0]?.a ?? null;
}

/** Primer día (aaaa-mm-dd) de la semana desde la que vale un acuerdo guardado ahora. */
export function semanaDesdeQueVale(ahora: Date = new Date()): string {
  return new Date(lunesSemanaAnterior(ahora)).toISOString().slice(0, 10);
}
