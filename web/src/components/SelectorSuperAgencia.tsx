import { useEffect, useState } from "react";
import { api } from "../api";

// Super agencia (01/12/2026, pedido de Leo): dato solo informativo del agente. Las super agencias
// quedan guardadas como catálogo, así la próxima vez solo se eligen de la lista; si no está, se
// crea ahí mismo con "+ Nueva super agencia…". No toca saldos, cierres ni deals.
export type SuperAgencia = { id: string; name: string };

const NUEVA = "__nueva__";

export default function SelectorSuperAgencia({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [lista, setLista] = useState<SuperAgencia[]>([]);
  const [creando, setCreando] = useState(false);
  const [nombre, setNombre] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    api.superAgencias().then((r: SuperAgencia[]) => setLista(Array.isArray(r) ? r : [])).catch(() => setLista([]));
  }, []);

  async function crear() {
    const n = nombre.trim();
    if (!n) return setError("Escribí el nombre.");
    const existente = lista.find((s) => s.name.toLowerCase() === n.toLowerCase());
    if (existente) {
      onChange(existente.id);
      setCreando(false);
      setNombre("");
      return;
    }
    setGuardando(true);
    setError(null);
    try {
      const nueva = (await api.crearSuperAgencia(n)) as SuperAgencia;
      setLista((l) => [...l, nueva].sort((a, b) => a.name.localeCompare(b.name)));
      onChange(nueva.id);
      setCreando(false);
      setNombre("");
    } catch (err: any) {
      setError(err.message || "No se pudo crear la super agencia.");
    } finally {
      setGuardando(false);
    }
  }

  if (creando) {
    return (
      <>
        <input
          autoFocus
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              crear();
            }
            if (e.key === "Escape") setCreando(false);
          }}
          placeholder="Nombre de la nueva super agencia"
        />
        <div className="flex gap-2 mt-2">
          <button type="button" className="btn small" disabled={guardando} onClick={crear}>
            {guardando ? "Guardando..." : "Agregar"}
          </button>
          <button type="button" className="btn secondary small" onClick={() => { setCreando(false); setError(null); }}>
            Cancelar
          </button>
        </div>
        {error ? <div className="error text-xs mt-1">{error}</div> : <div className="muted text-xs mt-1">Queda guardada para elegirla en los próximos agentes.</div>}
      </>
    );
  }

  return (
    <select
      value={value}
      onChange={(e) => {
        if (e.target.value === NUEVA) {
          setCreando(true);
          setNombre("");
          setError(null);
        } else onChange(e.target.value);
      }}
    >
      <option value="">— Ninguna —</option>
      {lista.map((s) => (
        <option key={s.id} value={s.id}>{s.name}</option>
      ))}
      <option value={NUEVA}>+ Nueva super agencia…</option>
    </select>
  );
}
