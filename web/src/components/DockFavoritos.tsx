import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavLink, useNavigate } from "react-router-dom";

// Dock con favoritos (30/11/2026, pedido de Leo, mockups en auditoria-visual/navegacion-escritorio): en escritorio el dock muestra
// hasta 9 secciones elegidas; el resto queda en "Más" (panel con todas, agrupadas, con estrella para sumar o sacar del dock) y en
// "Ir a…" (Ctrl+K), que busca una sección por nombre. Los favoritos son una preferencia del navegador, igual que el orden de las fichas.

export type SeccionNav = { key: string; to: string; end?: boolean; label: string; group: string; icono: ReactNode };
export type GrupoNav = { key: string; label: string };

export const MAX_FAVORITOS = 9;
const CLAVE_FAVS = "dp_nav_favs";

export function useFavoritos(validas: string[], porDefecto: string[]) {
  const [favs, setFavs] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(CLAVE_FAVS);
      if (raw) {
        const guardadas = (JSON.parse(raw) as string[]).filter((k) => validas.includes(k)).slice(0, MAX_FAVORITOS);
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
        if (prev.length >= MAX_FAVORITOS) return prev;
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

const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Panel "Más": todas las secciones con su nombre completo; la estrella pone o saca cada una del dock. */
export function PanelMas({
  pos,
  grupos,
  secciones,
  favs,
  onAlternar,
  onCerrar,
}: {
  pos: "left" | "bottom";
  grupos: GrupoNav[];
  secciones: SeccionNav[];
  favs: string[];
  onAlternar: (key: string) => void;
  onCerrar: () => void;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onCerrar]);
  const lleno = favs.length >= MAX_FAVORITOS;
  return (
    <>
      <div className="dm-velo" onClick={onCerrar} />
      <div className={`dm-panel dm-${pos}`} role="dialog" aria-label="Todas las secciones">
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
                        className={`dm-star ${fav ? "on" : ""}`}
                        onClick={() => onAlternar(s.key)}
                        disabled={(!fav && lleno) || (fav && favs.length === 1)}
                        aria-pressed={fav}
                        aria-label={fav ? `Sacar ${s.label} del dock` : `Poner ${s.label} en el dock`}
                        title={fav ? "Sacar del dock" : lleno ? `El dock ya tiene ${MAX_FAVORITOS}` : "Poner en el dock"}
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
          ★ = está en el dock ({favs.length} de {MAX_FAVORITOS}). Tocá la estrella para sumar o sacar una sección. <kbd>Ctrl</kbd> + <kbd>K</kbd> para ir a cualquiera escribiendo.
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
