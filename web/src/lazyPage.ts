import { lazy, type ComponentType } from "react";

// Carga diferida de pantallas (30/11/2026): cada página se baja recién cuando se entra a su
// ruta, en vez de venir todas en un único JS de ~1,4 MB en la primera carga.
//
// Mismo problema que resolvió pdfLibs.ts para jsPDF: si la pestaña quedó abierta con una build
// vieja y mientras tanto se publicó un deploy nuevo, el chunk viejo ya no existe (404) y el
// import() falla con "Failed to fetch dynamically imported module". Con rutas diferidas eso
// pasaría al navegar entre pantallas, así que acá se recarga la página una sola vez (la
// recarga trae el index.html nuevo con los nombres de archivo nuevos). La marca en
// sessionStorage evita un bucle de recargas si el error es otro (ej. sin conexión).
const MARCA = "dp_chunk_reload";

export function lazyPage<T extends ComponentType<any>>(cargar: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      const mod = await cargar();
      try { sessionStorage.removeItem(MARCA); } catch { /* sin storage: sigue igual */ }
      return mod;
    } catch (err) {
      let yaRecargo = false;
      try { yaRecargo = sessionStorage.getItem(MARCA) === "1"; sessionStorage.setItem(MARCA, "1"); } catch { yaRecargo = true; }
      if (!yaRecargo) {
        window.location.reload();
        return new Promise<{ default: T }>(() => {}); // queda en el fallback hasta que recarga
      }
      throw err;
    }
  });
}
