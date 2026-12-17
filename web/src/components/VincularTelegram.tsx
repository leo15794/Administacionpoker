// Vincular Telegram (17/12/2026, pedido de Leo: que el bot use los mismos usuarios del panel). El panel genera un código de
// un solo uso (10 min); al abrir el link, Telegram se lo manda al bot y ese Telegram queda atado a este usuario. Nunca se
// escribe la contraseña en Telegram.
import { useEffect, useState } from "react";
import { api } from "../api";
import Modal from "./Modal";

export default function VincularTelegram({ onClose }: { onClose: () => void }) {
  const [estado, setEstado] = useState<Awaited<ReturnType<typeof api.telegramVinculo>> | null>(null);
  const [codigo, setCodigo] = useState<Awaited<ReturnType<typeof api.telegramCodigo>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [copiado, setCopiado] = useState(false);

  const refrescar = () => api.telegramVinculo().then(setEstado).catch((e) => setError(e.message));
  useEffect(() => {
    refrescar();
  }, []);
  // Mientras hay un código a la vista, se revisa cada 3 s si ya se usó, para mostrar "vinculado" sin recargar.
  useEffect(() => {
    if (!codigo) return;
    const t = setInterval(async () => {
      try {
        const e = await api.telegramVinculo();
        if (e.vinculado && e.desde !== estado?.desde) {
          setEstado(e);
          setCodigo(null);
        }
      } catch {}
    }, 3000);
    return () => clearInterval(t);
  }, [codigo, estado?.desde]);

  async function generar() {
    setError(null);
    setCargando(true);
    try {
      setCopiado(false);
      setCodigo(await api.telegramCodigo());
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }

  async function desvincular() {
    setCargando(true);
    try {
      await api.telegramDesvincular();
      setCodigo(null);
      await refrescar();
    } finally {
      setCargando(false);
    }
  }

  return (
    <Modal title="Telegram" onClose={onClose}>
      {!estado && !error && <div className="muted">Cargando…</div>}
      {error && <div className="error">{error}</div>}
      {estado && (
        <div style={{ display: "grid", gap: 12 }}>
          <div>
            {estado.vinculado ? (
              <>
                ✅ Tu usuario está vinculado a Telegram{estado.tgUsername ? <> (<b>@{estado.tgUsername}</b>)</> : null}. Desde el bot
                {estado.bot ? <> <b>@{estado.bot}</b></> : null} podés cargar, descargar y ver saldos; todo queda registrado a tu nombre.
              </>
            ) : (
              <>Vinculá tu Telegram para cargar y descargar fichas desde el bot{estado.bot ? <> <b>@{estado.bot}</b></> : null}. Lo que hagas ahí queda registrado con tu usuario del panel.</>
            )}
          </div>
          {codigo ? (
            <div className="card" style={{ padding: 12 }}>
              <div className="muted text-xs">
                1. Abrí {codigo.bot ? <b>@{codigo.bot}</b> : "el bot"} en Telegram. 2. Escribile este código:
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "8px 0" }}>
                <code style={{ fontSize: 28, fontWeight: 700, letterSpacing: 4, padding: "6px 12px", userSelect: "all" }}>{codigo.codigo}</code>
                <button
                  className="btn secondary"
                  onClick={() => {
                    navigator.clipboard?.writeText(codigo.codigo).then(() => setCopiado(true)).catch(() => {});
                  }}
                >
                  {copiado ? "Copiado ✓" : "Copiar"}
                </button>
              </div>
              {codigo.link && (
                <div className="muted text-xs">
                  O, desde este dispositivo:{" "}
                  <a href={codigo.link} target="_blank" rel="noreferrer">
                    abrir el bot con el código ya puesto
                  </a>{" "}
                  (tocá <b>Iniciar</b>).
                </div>
              )}
              <div className="muted text-xs mt-1">El código sirve una sola vez y vence en {codigo.venceEnMin} minutos.</div>
            </div>
          ) : (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="btn" onClick={generar} disabled={cargando}>
                {estado.vinculado ? "Vincular otro Telegram" : "Vincular Telegram"}
              </button>
              {estado.vinculado && (
                <button className="btn secondary" onClick={desvincular} disabled={cargando}>
                  Desvincular
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
