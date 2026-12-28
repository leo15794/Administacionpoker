import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { NavLink, useNavigate } from "react-router-dom";

// Dock con favoritos (30/11/2026, pedido de Leo, mockups en auditoria-visual/navegacion-escritorio): en escritorio el dock muestra
// hasta 9 secciones elegidas; el resto queda en "Más" (panel con todas, agrupadas, con estrella para sumar o sacar del dock) y en
// "Ir a…" (Ctrl+K), que busca una sección por nombre. Los favoritos son una preferencia del navegador, igual que el orden de las fichas.
// (28/12/2026, pedido de Leo: aprovechar el espacio libre del menú izquierdo) a la izquierda ya no hay tope de 9: se muestran las que
// entran en el alto de la pantalla y las que no entran quedan en "Más". Abajo sigue el tope de 9.

export type SeccionNav = { key: string; to: string; end?: boolean; label: string; group: string; icono: ReactNode };
export type GrupoNav = { key: string; label: string };

const MAX_ABAJO = 9;
const CLAVE_FAVS = "dp_nav_favs";

export function useFavoritos(validas: string[], porDefecto: string[]) {
  const [favs, setFavs] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(CLAVE_FAVS);
      if (raw) {
        const guardadas = (JSON.parse(raw) as string[]).filter((k) => validas.includes(k));
        if (guardadas.length > 0) return guardadas;
      }
    } catch {
      /* sin almacenamiento o dato roto: los de fábrica */
    }
    return porDefecto;
  });

  function alternar(key: string) {
    setFavs((prev) => {
      let nuevos = prev;
      if (prev.includes(key)) {
        if (prev.length === 1) return prev; // al menos una ficha en el dock
        nuevos = prev.filter((k) => k !== key);
      } else {
        nuevos = [...prev, key];
      }
      try {
        localStorage.setItem(CLAVE_FAVS, JSON.stringify(nuevos));
      } catch {
        /* el cambio vale solo hasta recargar */
      }
      return nuevos;
    });
  }

  return { favs, alternar };
}

/**
 * Favoritos que se ven en el dock. A la izquierda se mide: si no entran todos, se ocultan de a uno empezando por el último que se marcó.
 * Las fichas ocultas siguen en el DOM (display: none) para poder volver a medir cuando cambia el alto de la ventana.
 */
export function useFavoritosVisibles(dockRef: RefObject<HTMLElement | null>, favs: string[], pos: "left" | "top" | "bottom", contable: boolean) {
  const [medidos, setMedidos] = useState(favs);
  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (!dock || pos !== "left") return;
    const medir = () => {
      if (dock.clientHeight === 0) return; // en celular el dock no se muestra
      const mostrar = (el: Element | null, si: boolean) => el instanceof HTMLElement && (el.style.display = si ? "" : "none");
      const ficha = (key: string) => dock.querySelector(`[data-fav="${key}"]`);
      dock.querySelectorAll("[data-fav], [data-fav-grupo]").forEach((el) => mostrar(el, true));
      // En la interfaz clásica la ficha activa es más alta; si la que se oculta es la activa, ese alto pasa a "Más".
      const ALTO_ACTIVA = contable ? 0 : 10;
      // Suma de los bloques y no scrollHeight, que nunca baja del alto del dock y taparía cuánto falta.
      const altoContenido = () => {
        const cs = getComputedStyle(dock);
        const bloques = [...dock.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.offsetHeight > 0);
        return bloques.reduce(
          (total, el) => {
            const m = getComputedStyle(el);
            const arriba = el.classList.contains("df-sep-fin") ? 0 : parseFloat(m.marginTop) || 0; // margin-top: auto = lo que sobra
            return total + el.offsetHeight + arriba + (parseFloat(m.marginBottom) || 0);
          },
          parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + (parseFloat(cs.rowGap) || 0) * (bloques.length - 1),
        );
      };
      const entra = () => {
        const hayActiva = [...dock.querySelectorAll<HTMLElement>(".df-k.active")].some((el) => el.offsetHeight > 0);
        return altoContenido() + (hayActiva ? 0 : ALTO_ACTIVA) <= dock.clientHeight;
      };
      let n = favs.length;
      while (n > 1 && !entra()) {
        n--;
        const oculta = ficha(favs[n]);
        mostrar(oculta, false);
        const grupo = oculta?.closest(".df-g")?.getAttribute("data-fav-grupo");
        const quedan = favs.slice(0, n).some((k) => ficha(k)?.closest(".df-g")?.getAttribute("data-fav-grupo") === grupo);
        if (grupo && !quedan) dock.querySelectorAll(`[data-fav-grupo="${grupo}"]`).forEach((el) => mostrar(el, false));
      }
      const nuevos = favs.slice(0, n);
      setMedidos((prev) => (prev.join() === nuevos.join() ? prev : nuevos));
    };
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(dock);
    return () => obs.disconnect();
  }, [dockRef, favs, pos, contable]);
  return pos === "left" ? medidos : favs.slice(0, MAX_ABAJO);
}

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Panel "Más": todas las secciones con su nombre completo; la estrella pone o saca cada una del dock. */
export function PanelMas({
  pos,
  grupos,
  secciones,
  favs,
  visibles,
  onAlternar,
  onCerrar,
}: {
  pos: "left" | "bottom";
  grupos: GrupoNav[];
  secciones: SeccionNav[];
  favs: string[];
  visibles: string[];
  onAlternar: (key: string) => void;
  onCerrar: () => void;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onCerrar]);
  // Con alguna favorita sin lugar (o las 9 de abajo ocupadas), sumar otra no la mostraría: primero hay que sacar una.
  const sinLugar = favs.length - visibles.length;
  // A la izquierda el panel sale del botón "Más" (mismo borde de abajo) y arranca donde arrancan las tarjetas de la página.
  const panelRef = useRef<HTMLDivElement>(null);
  const [lugar, setLugar] = useState<{ left: number; top: number }>();
  useLayoutEffect(() => {
    if (pos !== "left") return;
    const ubicar = () => {
      const panel = panelRef.current;
      const boton = document.querySelector("[data-dock-mas]")?.getBoundingClientRect();
      const dock = document.querySelector(".dock-fichas")?.getBoundingClientRect();
      const main = document.querySelector(".main");
      if (!panel || !boton || !dock || !main) return;
      const MARGEN = 14;
      const contenido = main.getBoundingClientRect().left + (parseFloat(getComputedStyle(main).paddingLeft) || 0);
      const left = Math.max(dock.right + 8, Math.min(contenido, window.innerWidth - panel.offsetWidth - MARGEN));
      const top = Math.max(MARGEN, Math.min(boton.bottom, window.innerHeight - MARGEN) - panel.offsetHeight);
      setLugar((prev) => (prev?.left === left && prev.top === top ? prev : { left, top }));
    };
    ubicar();
    window.addEventListener("resize", ubicar);
    // El botón crece con una transición al quedar activo (interfaz clásica): se acompaña hasta que termina.
    const obs = new ResizeObserver(ubicar);
    const boton = document.querySelector("[data-dock-mas]");
    if (boton) obs.observe(boton);
    return () => {
      window.removeEventListener("resize", ubicar);
      obs.disconnect();
    };
  }, [pos, favs, visibles]);
  const lleno = sinLugar > 0 || (pos === "bottom" && favs.length >= MAX_ABAJO);
  return (
    <>
      <div className="dm-velo" onClick={onCerrar} />
      <div ref={panelRef} style={pos === "left" ? lugar : undefined} className={`dm-panel dm-${pos}`} role="dialog" aria-label="Todas las secciones">
        <div className="dm-cols">
          {grupos.map((g) => {
            const items = secciones.filter((s) => s.group === g.key);
            if (items.length === 0) return null;
            return (
              <div key={g.key} className={`dm-col df-g-${g.key}`}>
                <h4>{g.label}</h4>
                {items.map((s) => {
                  const fav = favs.includes(s.key);
                  return (
                    <div key={s.key} className="dm-row">
                      <NavLink to={s.to} end={s.end} className="dm-link" onClick={onCerrar}>
                        <i>{s.icono}</i>
                        <span>{s.label}</span>
                      </NavLink>
                      <button
                        type="button"
                        className={`dm-star ${fav ? "on" : ""} ${fav && !visibles.includes(s.key) ? "sin-lugar" : ""}`}
                        onClick={() => onAlternar(s.key)}
                        disabled={(!fav && lleno) || (fav && favs.length === 1)}
                        aria-pressed={fav}
                        aria-label={fav ? `Sacar ${s.label} del dock` : `Poner ${s.label} en el dock`}
                        title={fav ? (visibles.includes(s.key) ? "Sacar del dock" : "Elegida, pero no entra en esta pantalla. Tocá para sacarla") : lleno ? "No hay más lugar en el dock: sacá otra primero" : "Poner en el dock"}
                      >
                        {fav ? "★" : "☆"}
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
        <div className="dm-pie">
          ★ = está en el dock. Tocá la estrella para sumar o sacar una sección.{" "}
          {sinLugar > 0 && <>En esta pantalla entran {visibles.length} de las {favs.length} que elegiste; las de estrella apagada quedan solo acá. </>} <kbd>Ctrl</kbd> + <kbd>K</kbd> para ir a cualquiera escribiendo.
        </div>
      </div>
    </>
  );
}

/** "Ir a…" (Ctrl+K): buscar una sección por nombre y abrirla con Enter. */
export function IrA({ secciones, onCerrar }: { secciones: SeccionNav[]; onCerrar: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const lista = useMemo(() => {
    const t = sinAcentos(q.trim());
    return t ? secciones.filter((s) => sinAcentos(s.label).includes(t)) : secciones;
  }, [q, secciones]);
  const ir = (s: SeccionNav | undefined) => {
    if (!s) return;
    nav(s.to);
    onCerrar();
  };
  return (
    <>
      <div className="dm-velo" onClick={onCerrar} />
      <div className="ira" role="dialog" aria-label="Ir a una sección">
        <input
          ref={inputRef}
          className="ira-input"
          value={q}
          placeholder="Ir a… (escribí el nombre de una sección)"
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onCerrar();
            else if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((i) => Math.min(i + 1, lista.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter") ir(lista[sel]);
          }}
        />
        <div className="ira-lista">
          {lista.length === 0 && <div className="ira-vacio">No hay ninguna sección con ese nombre.</div>}
          {lista.map((s, i) => (
            <button key={s.key} type="button" className={`ira-item df-g-${s.group} ${i === sel ? "on" : ""}`} onMouseEnter={() => setSel(i)} onClick={() => ir(s)}>
              <i>{s.icono}</i>
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** Ctrl+K / Cmd+K abre "Ir a…" desde cualquier pantalla. */
export function useAtajoIrA(activo: boolean, abrir: () => void) {
  useEffect(() => {
    if (!activo) return;
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        abrir();
      }
    };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [activo, abrir]);
}
