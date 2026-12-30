import { useLayoutEffect, useSyncExternalStore } from "react";

// Dos interfaces para el panel de administración (22/12/2026, pedido de Leo: "que dejes las dos versiones y que se puedan saltear entre una y
// la otra"): "clasica" es la de siempre y "contable" es el rediseño tipo libro contable. Es solo presentación: datos, cálculos y acciones son
// los mismos. La elección se guarda en el navegador. Los estilos de la contable viven en contable.css, todos detrás de html[data-ui="contable"],
// así que la clásica no cambia. El ADMIN elige; los portales (supervisor, agente, proveedor, socio y
// subagente) usan siempre la contable desde el 30/12/2026. El login y TeamBack siguen iguales.
export type Interfaz = "clasica" | "contable";
const CLAVE = "dp_interfaz";
const oyentes = new Set<() => void>();
let enMemoria: Interfaz | null = null; // por si el navegador no deja guardar: vale hasta recargar

function leer(): Interfaz {
  if (enMemoria) return enMemoria;
  try {
    return localStorage.getItem(CLAVE) === "contable" ? "contable" : "clasica";
  } catch {
    return "clasica";
  }
}

export function guardarInterfaz(v: Interfaz) {
  try {
    localStorage.setItem(CLAVE, v);
    enMemoria = null;
  } catch {
    enMemoria = v;
  }
  oyentes.forEach((f) => f());
}

function suscribir(f: () => void) {
  oyentes.add(f);
  // "storage" llega a las otras pestañas y a los paneles de la vista dividida (iframes)
  const alCambiar = (e: StorageEvent) => {
    if (e.key === CLAVE || e.key === null) f();
  };
  window.addEventListener("storage", alCambiar);
  return () => {
    oyentes.delete(f);
    window.removeEventListener("storage", alCambiar);
  };
}

export function useInterfaz(): Interfaz {
  return useSyncExternalStore(suscribir, leer);
}

/** Marca <html> mientras el panel está en pantalla; al salir (login) se quita. Antes de pintar, para que no se vea un instante la clásica. */
export function useMarcarInterfaz(activa: boolean) {
  useLayoutEffect(() => {
    if (!activa) return;
    document.documentElement.setAttribute("data-ui", "contable");
    return () => document.documentElement.removeAttribute("data-ui");
  }, [activa]);
}
