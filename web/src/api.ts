const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

export type AccountType = "PREPAGO" | "WIN_LOSE" | "BANCADO" | "INTERNO" | "SUPERVISOR" | "UNION";

function getToken() {
  return localStorage.getItem("dp_token");
}

// (24/09/2026, pedido de Leo: "a veces hay que apretar F5 para que se actualice") -- se probó
// primero avisar al resto de la app después de CUALQUIER request que modifica datos
// (POST/PUT/PATCH/DELETE) vía un evento de navegador que Shell.tsx escuchaba para refrescar la
// pantalla actual sola.
// (25/09/2026, sacado -- Leo pidió revisar si el auto-refresh "hacía lío" en otras pantallas, y
// sí: ese mecanismo resultó REDUNDANTE Y RIESGOSO. Redundante porque, como solo hay una pantalla
// montada a la vez (react-router), ese evento nunca podía ayudar a OTRA pantalla -- solo forzaba
// un remount de la pantalla en la que ya estabas, y cada pantalla de la app YA llama a su propio
// refresh() local después de sus propias acciones (ver por ej. RakebackPendiente.tsx: pagar(),
// darDeBaja(), eliminar() -- las tres llaman refresh() al final). Riesgoso porque el remount
// (cambiarle la key a <Outlet/>) borra CUALQUIER cosa no guardada en la pantalla activa -- ya
// rompió dos veces (el archivo elegido en un <input type="file">, y el resultado de "Analizar
// archivo" en Bancados/TeamBack) y en cualquier pantalla con un formulario a medio llenar en
// paralelo a otra acción (ej. "nuevo agente" abierto mientras se paga un rakeback pendiente de
// otra fila) corre el mismo riesgo. Se saca este disparador -- queda solo el de
// visibilitychange en Shell.tsx (volver a la pestaña), que sí cubre un caso real (otra pestaña,
// otra sesión, u otro usuario cambió algo mientras esta pantalla estaba en segundo plano) sin
// este problema, más los headers no-store (ya en app.ts) que garantizan que cualquier fetch
// nuevo -- por navegación o por ese refresh de pestaña -- nunca trae una respuesta vieja
// cacheada.

// Timeout defensivo (30/09/2026, pedido de Leo: "queda en guardando" -- un botón se quedaba
// disabled para siempre esperando una respuesta que nunca llegaba, sin ningún error visible).
// Sin esto, un fetch colgado (servidor que no responde, conexión que se corta sin avisar) deja
// esperando el await para siempre -- acá abajo, a los 25s se aborta solo y tira un error real,
// así el botón se destraba y el usuario sabe que algo falló en vez de quedarse mirando
// "Guardando..." sin saber si reintentar o esperar.
const REQUEST_TIMEOUT_MS = 25000;

async function request(path: string, opts: RequestInit = {}) {
  const token = getToken();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...opts,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opts.headers || {}),
      },
    });
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw new Error("El servidor tardó demasiado en responder (más de 25s). Revisá tu conexión y probá de nuevo.");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // Sesión cortada desde el servidor (10/11/2026): usuario desactivado, contraseña cambiada, etc. Se sale y se avisa en el login.
    if (res.status === 401 && body.code === "SESION_CORTADA" && token) {
      localStorage.removeItem("dp_token");
      try {
        sessionStorage.setItem("dp_motivo_salida", body.error);
      } catch {}
      window.location.href = "/login";
    }
    // Contraseña temporal (10/11/2026): hasta elegir la propia, el servidor solo deja cambiarla.
    if (res.status === 403 && body.code === "CAMBIAR_CLAVE" && !window.location.pathname.startsWith("/cambiar-clave")) {
      window.location.href = "/cambiar-clave";
    }
    throw new Error(body.error ? (typeof body.error === "string" ? body.error : JSON.stringify(body.error)) : `Error ${res.status}`);
  }
  return res.json();
}

// Igual que request(), pero sin forzar Content-Type: application/json — lo necesita el
// importador de cierres, que sube un archivo como multipart/form-data (el browser arma el
// boundary del Content-Type solo; si lo pisáramos con json el multer del backend no lo lee).
async function requestForm(path: string, form: FormData) {
  const token = getToken();
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: form,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ? (typeof body.error === "string" ? body.error : JSON.stringify(body.error)) : `Error ${res.status}`);
  }
  return res.json();
}

function idempotencyKey() {
  return `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// (25/09/2026, pedido de Leo: "necesito que hagamos usuarios y contraseña para esta seccion")
// -- TeamBack Affiliates tiene su PROPIO login, totalmente aparte del resto de la app (ver
// lib/tbAuth.ts en el backend) -- token guardado bajo otra clave de localStorage (nunca se
// manda el token del sistema principal a /teamback/*, ni viceversa).
function getTbToken() {
  return localStorage.getItem("tb_token");
}

async function requestTb(path: string, opts: RequestInit = {}) {
  const token = getTbToken();
  const res = await fetch(`${API_URL}${path}`, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err: any = new Error(body.error ? (typeof body.error === "string" ? body.error : JSON.stringify(body.error)) : `Error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function requestFormTb(path: string, form: FormData) {
  const token = getTbToken();
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: form,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err: any = new Error(body.error ? (typeof body.error === "string" ? body.error : JSON.stringify(body.error)) : `Error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// (28/09/2026, pedido de Leo: filtros de semana y bancado(s) en Jugadores bancados) -- arma el
// query string solo con lo que vino, para no romper compatibilidad con los llamados existentes
// sin filtro (armarQueryFiltroBancados(undefined) === "").
function armarQueryFiltroBancados(filtro?: { weekStart?: string; weekEnd?: string; playerIds?: string[] }): string {
  if (!filtro) return "";
  const params = new URLSearchParams();
  if (filtro.weekStart) params.set("weekStart", filtro.weekStart);
  if (filtro.weekEnd) params.set("weekEnd", filtro.weekEnd);
  if (filtro.playerIds && filtro.playerIds.length > 0) params.set("playerIds", filtro.playerIds.join(","));
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const api = {
  // Bot de Telegram (17/12/2026): vincular el Telegram del admin logueado con un código de un solo uso.
  telegramVinculo: () => request("/telegram/vinculo") as Promise<{ vinculado: boolean; tgUsername: string | null; desde: string | null; bot: string | null }>,
  telegramCodigo: () =>
    request("/telegram/vinculo/codigo", { method: "POST" }) as Promise<{ codigo: string; bot: string | null; link: string | null; venceEnMin: number }>,
  telegramDesvincular: () => request("/telegram/vinculo", { method: "DELETE" }),
  login: (email: string, password: string) =>
    request("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }) as Promise<{ token: string; role: string; agentName?: string; cambiarClave?: boolean }>,
  cambiarClave: (nueva: string) => request("/auth/cambiar-clave", { method: "POST", body: JSON.stringify({ nueva }) }) as Promise<{ token: string; role: string }>,
  historialUsuario: (id: string) => request(`/users/${id}/historial`),
  // "Olvidé mi contraseña" (10/11/2026, mockup 89).
  olvideClave: (usuario: string) => request("/auth/olvide-clave", { method: "POST", body: JSON.stringify({ usuario }) }),
  pedidosClave: () => request("/portal/pedidos-clave") as Promise<any[]>,
  generarClavePedido: (id: string) => request(`/portal/pedidos-clave/${id}/generar`, { method: "POST" }) as Promise<{ usuario: string; clave: string }>,
  ignorarPedidoClave: (id: string) => request(`/portal/pedidos-clave/${id}/ignorar`, { method: "POST" }),
  resumen: () => request("/dashboard/resumen"),
  cierres: (week?: string) => request(`/dashboard/cierres${week ? `?week=${week}` : ""}`),
  agentes: (includeInactive?: boolean) => request(`/dashboard/agentes${includeInactive ? "?includeInactive=true" : ""}`),
  agentDeals: (id: string, incluirHistorial?: boolean) =>
    request(`/dashboard/agentes/${id}/deals${incluirHistorial ? "?incluirHistorial=true" : ""}`),
  supervisores: () => request("/dashboard/supervisores"),
  comisionesReferidos: () => request("/dashboard/comisiones-referidos"),
  pagarComisionesReferido: (userId: string) => request(`/dashboard/comisiones-referidos/${userId}/pagar`, { method: "POST" }),
  bancados: () => request("/dashboard/bancados"),
  miCuenta: (agentId?: string) => request(`/portal/mi-cuenta${agentId ? `?agentId=${agentId}` : ""}`),
  // Qué agentes/clubes puede ver el login actual — para el selector en "Mi cuenta" cuando tiene
  // más de uno asociado (ver Usuarios y permisos → "Agentes/clubes que puede ver").
  misAgentes: () => request("/portal/mis-agentes"),
  // Vista del rol Supervisor: agentes a cargo + rakeback centralizado (placeholder mínimo
  // hasta tener las reglas de negocio completas del rol).
  miSupervision: () => request("/portal/mi-supervision"),
  misAgentesSupervisor: () => request("/portal/mi-supervision/mis-agentes"),
  // Subagentes del agente (10/11/2026, mockup 87) y portal del subagente.
  misSubagentes: () => request("/portal/mis-subagentes"),
  crearSubagente: (nombre: string) => request("/portal/mis-subagentes", { method: "POST", body: JSON.stringify({ nombre }) }) as Promise<{ id: string; name: string }>,
  asignarJugadoresSubagente: (subId: string, jugadores: { clubId: string; playerExternalId: string }[]) =>
    request(`/portal/mis-subagentes/${subId}/jugadores`, { method: "PUT", body: JSON.stringify({ jugadores }) }),
  cuantosSubagentes: () => request("/portal/mis-subagentes/cuantos") as Promise<{ n: number }>,
  crearUsuarioSubagente: (subId: string, data: { email: string; password: string }) =>
    request(`/portal/mis-subagentes/${subId}/usuario`, { method: "POST", body: JSON.stringify(data) }),
  cambiarUsuarioSubagente: (subId: string, data: { password?: string; active?: boolean }) =>
    request(`/portal/mis-subagentes/${subId}/usuario`, { method: "PATCH", body: JSON.stringify(data) }),
  guardarAcuerdoSubagente: (subId: string, data: { clubId: string; system: "PREPAGO" | "WIN_LOSE"; rakebackPct: number; rebatePct: number }) =>
    request(`/portal/mis-subagentes/${subId}/acuerdo`, { method: "PUT", body: JSON.stringify(data) }),
  miSubagente: () => request("/portal/mi-subagente"),
  crearUsuarioMiAgente: (agentId: string, data: { email: string; password: string }) =>
    request(`/portal/mi-supervision/mis-agentes/${agentId}/usuario`, { method: "POST", body: JSON.stringify(data) }),
  cambiarUsuarioMiAgente: (agentId: string, data: { password?: string; active?: boolean }) =>
    request(`/portal/mi-supervision/mis-agentes/${agentId}/usuario`, { method: "PATCH", body: JSON.stringify(data) }),
  guardarAcuerdoMiAgente: (agentId: string, data: { clubId: string; system: "PREPAGO" | "WIN_LOSE"; rakebackPct: number; rebatePct: number }) =>
    request(`/portal/mi-supervision/mis-agentes/${agentId}/acuerdo`, { method: "PUT", body: JSON.stringify(data) }),
  // Cierre semanal consolidado de agentes a cargo, en solo lectura para el propio supervisor
  // (14/10/2026) -- mismos endpoints que usa el admin en Supervisores, pero atados al login.
  // Calculadora de cierre del portal (21/10/2026): simula con la fórmula real, sin guardar nada.
  calcularCierrePortal: (lineas: { sistema: "PREPAGO" | "WIN_LOSE"; resultado: number; rake: number; rakebackPct: number; rebatePct: number; rodeo?: number; ajuste?: number }[]) =>
    request("/portal/calculadora-cierre", { method: "POST", body: JSON.stringify({ lineas }) }),
  miSupervisionSemanasCierre: () => request("/portal/mi-supervision/cierre-semanal/semanas"),
  miSupervisionCierreSemanal: (weekStart: string) => request(`/portal/mi-supervision/cierre-semanal/${weekStart}`),
  // Solicitudes de retiro/pago del propio supervisor (16/10/2026, pedido de Leo) -- ver
  // repo/supervisores.ts. El lado admin (listar todas, marcar enviada, rechazar) está más abajo.
  misSolicitudesRetiro: () => request("/portal/mi-supervision/solicitudes-retiro"),
  solicitarRetiro: (data: { amount: number; nota?: string | null }) =>
    request("/portal/mi-supervision/solicitudes-retiro", { method: "POST", body: JSON.stringify(data) }),
  // Rol PROVEEDOR (16/10/2026, pedido de Leo) -- portal de solo lectura, ver routes/portal.ts.
  miProveedor: () => request("/portal/mi-proveedor"),
  miSocio: () => request("/portal/mi-socio"),
  miProveedorDetalleCierre: (cierreId: string) => request(`/portal/mi-proveedor/cierres/${cierreId}/detalle`),
  miProveedorLineasCierre: (cierreId: string) => request(`/portal/mi-proveedor/cierres/${cierreId}/lineas`),
  // Solicitudes de retiro/pago del propio proveedor (16/10/2026, pedido de Leo: "necesito todo
  // esto mismo para la sección de proveedores") -- ver repo/proveedores.ts. El lado admin
  // (listar todas, marcar enviada, rechazar) está más abajo.
  misSolicitudesRetiroProveedor: () => request("/portal/mi-proveedor/solicitudes-retiro"),
  solicitarRetiroProveedor: (data: { amount: number; nota?: string | null }) =>
    request("/portal/mi-proveedor/solicitudes-retiro", { method: "POST", body: JSON.stringify(data) }),
  // Comisión por referido de supervisor: agente referido + % sobre su rake semanal, auto-
  // acreditado en cada cierre. Cuelga del LOGIN (userId), no de la cuenta principal del
  // usuario — se gestiona desde Usuarios y permisos, dentro de la edición del usuario
  // Supervisor (ver PanelSupervisor en Usuarios.tsx).
  referidosDeSupervisor: (userId: string) => request(`/users/${userId}/referidos`),
  movimientosReferidos: (userId: string) => request(`/users/${userId}/referidos/movimientos`),
  eliminarMovimientoReferido: (movementId: string) => request(`/users/referidos/movimientos/${movementId}`, { method: "DELETE" }),
  crearReferido: (userId: string, data: { agenteReferidoId: string; porcentaje: number }) =>
    request(`/users/${userId}/referidos`, { method: "POST", body: JSON.stringify(data) }),
  actualizarReferido: (id: string, data: { porcentaje?: number; active?: boolean }) =>
    request(`/users/referidos/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  // Mismo shape que miCuenta pero para que un admin vea el estado de cuenta de CUALQUIER agente
  // (saldo por club, garantía, cierres y movimientos) en vez de solo el historial crudo.
  cuentaDeAgente: (agentId: string) => request(`/catalog/agents/${agentId}/cuenta`),
  // Resumen de liquidación (rakeback por club) de una semana puntual, combinando uno o varios
  // agentes/clubes en un solo total (ej. "Prodigio" = varias identidades de agente juntas) — no
  // confundir con cuentaDeAgente (que es el estado de cuenta completo con saldo histórico).
  // system (30/09/2026, pedido de Leo: "separar... que al ir a liquidaciones aparezca que
  // queremos liquidar si win lose o prepago, así los motores quedan independiente y no se
  // pisan") -- opcional, filtra los cierres al sistema elegido (además del filtro que ya hace
  // el frontend sobre la lista de agentes por default_system, esto es la red de seguridad del
  // lado del servidor: aunque se cuele un agentId del otro sistema, sus cierres no entran).
  semanasLiquidacion: (agentIds: string[], system?: "WIN_LOSE" | "PREPAGO") =>
    request(`/catalog/liquidacion/semanas?agentIds=${agentIds.join(",")}${system ? `&system=${system}` : ""}`),
  liquidacion: (agentIds: string[], weekStart: string, system?: "WIN_LOSE" | "PREPAGO") =>
    request(`/catalog/liquidacion?agentIds=${agentIds.join(",")}&weekStart=${weekStart}${system ? `&system=${system}` : ""}`),
  // Historial: guarda una foto congelada de la liquidación (para consultar después "qué le
  // mandamos") — separado de liquidacion() de arriba, que siempre recalcula en vivo.
  guardarLiquidacion: (data: {
    nombreGrupo: string;
    agentIds: string[];
    weekStart: string;
    weekEnd: string;
    filas: any[];
    total: number;
    adelantosAplicados: number;
    adelantosManual: number;
    cargasAplicadas: number;
    totalAPagar: number;
    nota?: string | null;
    adelantoMovIds?: string[];
    cargaMovIds?: string[];
    // Pagos reales (Enviar/Recibir) ya aplicados en esta liquidación -- para poder revertirlos
    // si se borra (28/09/2026, pedido de Leo). Ver nota en repo/rakebackPendiente.ts.
    pagoPendienteMovIds?: string[];
    pagoLedgerMovIds?: string[];
    // Si viene, pisa esa fila del historial en vez de crear una nueva -- se usa al rehacer una
    // liquidación ya Pagada después de "Liberar cruces de esta liquidación".
    reemplazarId?: string;
    // "Cerrar liquidación" (29/09/2026): la arma y la guarda como 'CERRADA' -- lista en el
    // historial para elegir después y recién ahí mandar/recibir el pago, sin marcarla Pagada
    // todavía.
    cerrar?: boolean;
  }) => request("/catalog/liquidacion/guardar", { method: "POST", body: JSON.stringify(data) }),
  // Autoguardado (24/09/2026): mismo payload que guardarLiquidacion, pero pisa el borrador
  // PENDIENTE de este grupo+semana en vez de crear una fila nueva cada vez -- se llama solo,
  // sin que el usuario aprete nada.
  autoguardarLiquidacion: (data: {
    nombreGrupo: string;
    agentIds: string[];
    weekStart: string;
    weekEnd: string;
    filas: any[];
    total: number;
    adelantosAplicados: number;
    adelantosManual: number;
    cargasAplicadas: number;
    totalAPagar: number;
    nota?: string | null;
    adelantoMovIds?: string[];
    cargaMovIds?: string[];
    pagoPendienteMovIds?: string[];
    pagoLedgerMovIds?: string[];
  }) => request("/catalog/liquidacion/autoguardar", { method: "POST", body: JSON.stringify(data) }),
  // Marca como resuelto el autoguardado pendiente de este grupo+semana (si había uno) -- se
  // llama apenas se registra un pago o cobro real para estos mismos agentes.
  resolverLiquidacionPendiente: (agentIds: string[], weekStart: string) =>
    request("/catalog/liquidacion/resolver", { method: "POST", body: JSON.stringify({ agentIds, weekStart }) }),
  // "Revisar" una liquidación ya Pagada -> "Liberar cruces de esta liquidación": deshace los
  // consumos de adelantos/cargas que le quedaron asociados, para poder recalcular y reasignar.
  liberarCrucesLiquidacion: (id: string) =>
    request("/catalog/liquidacion/liberar-cruces", { method: "POST", body: JSON.stringify({ id }) }),
  // "Reabrir para editar" una liquidación Cerrada -- la vuelve a Pendiente (autoguardándose de
  // nuevo) sin revertir ningún cruce/pago real.
  reabrirLiquidacion: (id: string) => request(`/catalog/liquidacion/${id}/reabrir`, { method: "POST" }),
  historialLiquidaciones: () => request("/catalog/liquidacion/historial"),
  crucesDetalleLiquidacion: (id: string) => request(`/catalog/liquidacion/${id}/cruces-detalle`),
  eliminarLiquidacionGuardada: (id: string) => request(`/catalog/liquidacion/historial/${id}`, { method: "DELETE" }),

  // Drill-down de movimientos y tesorería
  movimientos: (params: { agentId?: string; clubId?: string; type?: string; desde?: string; hasta?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.agentId) qs.set("agentId", params.agentId);
    if (params.clubId) qs.set("clubId", params.clubId);
    if (params.type) qs.set("type", params.type);
    if (params.desde) qs.set("desde", params.desde);
    if (params.hasta) qs.set("hasta", params.hasta);
    if (params.limit) qs.set("limit", String(params.limit));
    const q = qs.toString();
    return request(`/dashboard/movimientos${q ? `?${q}` : ""}`);
  },
  // Evolución del saldo acumulado (30/09/2026) -- uno o varios agentes juntos, club opcional
  // (si no se pasa, suma todos los clubes de esos agentes), rango de fechas libre.
  saldoHistorico: (params: { agentIds: string[]; clubId?: string; desde?: string; hasta?: string }) => {
    const qs = new URLSearchParams();
    qs.set("agentIds", params.agentIds.join(","));
    if (params.clubId) qs.set("clubId", params.clubId);
    if (params.desde) qs.set("desde", params.desde);
    if (params.hasta) qs.set("hasta", params.hasta);
    return request(`/dashboard/movimientos/saldo-historico?${qs.toString()}`);
  },
  tesoreria: (params: { ledger?: "WALLET_MANOS" | "CAJA_EFECTIVO" | "ZELLE" } = {}) =>
    request(`/dashboard/tesoreria${params.ledger ? `?ledger=${params.ledger}` : ""}`),
  // Resumen financiero (18/09/2026): ganancias generadas + ingresos/egresos reales de todo el
  // sistema, filtrable por rango de fechas — ver repo/resumenFinanciero.ts.
  resumenFinanciero: (desde: string, hasta: string) =>
    request(`/dashboard/resumen-financiero?desde=${desde}&hasta=${hasta}`),
  // Revierten (nunca borran) — ver nota de ledger inmutable: el original queda en el
  // historial marcado como revertido y se genera un movimiento/ajuste opuesto.
  revertirMovimiento: (id: string, motivo?: string) =>
    request(`/movements/${id}`, { method: "DELETE", body: JSON.stringify({ motivo }) }),
  // Borrado real (no reversa) -- solo para el último movimiento de ese agente+club. Ver nota
  // en repo/ledger.ts (eliminarMovimiento).
  eliminarMovimiento: (id: string) => request(`/movements/${id}/definitivo`, { method: "DELETE" }),
  revertirAjusteTesoreria: (id: string, motivo?: string) =>
    request(`/dashboard/tesoreria/ajuste/${id}`, { method: "DELETE", body: JSON.stringify({ motivo }) }),
  revertirCierre: (id: string, motivo?: string) =>
    request(`/movements/cierre-semanal/${id}`, { method: "DELETE", body: JSON.stringify({ motivo }) }),
  // BORRADO REAL, no reversión — solo para limpiar datos de prueba (ver eliminarCierreSemanalDefinitivo).
  // Nunca usar sobre plata real ya operada: para eso está revertirCierre de arriba.
  eliminarCierreDefinitivo: (id: string) =>
    request(`/movements/cierre-semanal/${id}/definitivo`, { method: "DELETE" }),
  // BORRADO REAL en bloque — toda una semana (opcionalmente un solo club) de un saque, misma
  // salvedad: solo para limpiar datos de PRUEBA, nunca plata real ya operada.
  eliminarCierresSemanaDefinitivo: (weekStart: string, clubId?: string) =>
    request(
      `/movements/cierre-semanal/semana/${weekStart}/definitivo${clubId ? `?clubId=${clubId}` : ""}`,
      { method: "DELETE" }
    ),
  // Mover plata entre USDT y Zelle (13/11/2026, mockup 93).
  paseTesoreria: (data: { desde: "WALLET_MANOS" | "ZELLE"; hacia: "WALLET_MANOS" | "ZELLE"; montoSale: number; montoEntra: number; motivo?: string; occurredAt?: string }) =>
    request("/dashboard/tesoreria/pase", { method: "POST", body: JSON.stringify(data) }),
  ajustarTesoreria: (data: {
    ledger: "WALLET_MANOS" | "CAJA_EFECTIVO" | "ZELLE";
    direction: "INGRESO" | "EGRESO";
    amount: number;
    custodian?: string;
    reason: string;
    occurredAt?: string;
  }) => request("/dashboard/tesoreria/ajuste", { method: "POST", body: JSON.stringify(data) }),

  // Catálogo (alta/edición)
  clubes: () => request("/catalog/clubs"),
  // Grupos de liquidación (09/10/2026, pedido de Leo: "agrupar agentes para que en Liquidación
  // aparezcan todos juntos", ej. "Sixto") -- plantilla de agentIds con nombre, para elegir de un
  // desplegable en vez de rearmar la selección a mano cada semana. No toca balances/cierres.
  gruposLiquidacion: () => request("/catalog/grupos-liquidacion"),
  crearGrupoLiquidacion: (data: { name: string; agentIds: string[] }) =>
    request("/catalog/grupos-liquidacion", { method: "POST", body: JSON.stringify(data) }),
  editarGrupoLiquidacion: (id: string, data: { name?: string; agentIds?: string[]; active?: boolean }) =>
    request(`/catalog/grupos-liquidacion/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  eliminarGrupoLiquidacion: (id: string) => request(`/catalog/grupos-liquidacion/${id}`, { method: "DELETE" }),
  // (25/09/2026, pedido de Leo: PRUEBA para Tiny) -- cotizacion en vivo de USDT/TWD via MAX
  // (max.maicoin.com), para no tener que cargar el valor de la ficha a mano cada vez.
  cotizacionUsdtTwd: () => request("/market-rates/usdttwd"),
  crearClub: (data: { name: string; unit?: string; currentRate?: number }) =>
    request("/catalog/clubs", { method: "POST", body: JSON.stringify(data) }),
  configurarClub: (
    id: string,
    data: {
      name?: string;
      unit?: string;
      currentRate?: number;
      defaultRakebackPct?: number;
      defaultRebatePct?: number;
      rebateDestino?: "SALDO_OPERATIVO" | "RAKEBACK_SUPERVISOR";
      feePct?: number;
      platformPct?: number;
      unionPct?: number;
      active?: boolean;
      notes?: string | null;
      importSource?: string | null;
      importPlatform?: string | null;
    }
  ) => request(`/catalog/clubs/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  // Super agencias (01/12/2026): catálogo solo informativo, ver components/SelectorSuperAgencia.tsx.
  superAgencias: () => request("/catalog/super-agencias"),
  resumenSuperAgencias: (weekStart?: string) => request(`/dashboard/super-agencias${weekStart ? `?weekStart=${weekStart}` : ""}`),
  asignarProveedorSuperAgencia: (id: string, proveedorId: string | null) =>
    request(`/catalog/super-agencias/${id}`, { method: "PATCH", body: JSON.stringify({ proveedorId }) }),
  // Super agencia por club (02/12/2026): "general" = la del agente, null = ninguna en ese club.
  asignarSuperAgenciaClub: (agentId: string, clubId: string, superAgenciaId: string | null | "general") =>
    request(`/catalog/agents/${agentId}/super-agencia-club/${clubId}`, { method: "PUT", body: JSON.stringify({ superAgenciaId }) }),
  crearSuperAgencia: (name: string) => request("/catalog/super-agencias", { method: "POST", body: JSON.stringify({ name }) }),
  crearAgente: (data: { name: string; defaultSystem: "PREPAGO" | "WIN_LOSE"; supervisor?: string; accountType?: AccountType; superAgenciaId?: string }) =>
    request("/catalog/agents", { method: "POST", body: JSON.stringify(data) }),
  editarAgente: (
    id: string,
    data: {
      name?: string;
      defaultSystem?: "PREPAGO" | "WIN_LOSE";
      supervisor?: string | null;
      accountType?: AccountType;
      // ID del agente en la plataforma de origen (ej. "Agent ID" del reporte Suprema/Tiny) —
      // permite que el importador lo reconozca aunque el nombre venga distinto o con typos.
      externalId?: string | null;
      // Dar de baja (no borra nada: el agente deja de aparecer para cargar cierres nuevos,
      // pero su historial de movimientos/cierres queda intacto).
      active?: boolean;
      // Cuenta de socio (caso Juan): nombre de una cuenta en Cuentas de socios. Si se setea,
      // el cierre semanal de este agente deja de tocar su balance y se rutea entero ahí.
      personKey?: string | null;
      // Cuentas consolidadas para supervisores (30/09/2026) — ver src/db/schema.sql.
      usaCuentaConsolidada?: boolean;
      soloReferencia?: boolean;
      superAgenciaId?: string | null;
      modeloCuenta?: "PREPAGO" | "WIN_LOSE" | null;
      exigirAgenteEnMovimientos?: boolean;
      consolidarCierres?: boolean;
    }
  ) => request(`/catalog/agents/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  // BORRADO REAL (no "dar de baja") — solo funciona si el agente no tiene ningún rastro
  // (players/ledger/deals/etc, ver eliminarAgenteDefinitivo). Para duplicados de prueba o
  // auto-creados por error del importador; un agente con historial real se da de baja, no se borra.
  eliminarAgente: (id: string) => request(`/catalog/agents/${id}`, { method: "DELETE" }),
  // Antes de dar de baja (19/11/2026, mockup 99): saldos en cada lugar y qué lo impide.
  chequeoBajaAgente: (id: string) =>
    request(`/catalog/agents/${id}/chequeo-baja`) as Promise<{ agentId: string; name: string; saldos: { donde: string; monto: number }[]; bloqueos: string[]; puede: boolean }>,

  // Cuentas consolidadas para supervisores (30/09/2026) -- sistema aislado, ver
  // src/repo/supervisores.ts. supervisorId es el id del agente que tiene usa_cuenta_consolidada.
  supervisoresConsolidados: (incluirBaja?: boolean) => request(`/supervisores${incluirBaja ? "?incluirBaja=true" : ""}`),
  // Sección "Agentes" (20/10/2026): cuentas de agentes individuales (mismo motor que las de supervisores).
  cuentasAgentes: (incluirBaja?: boolean) => request(`/supervisores/cuentas-agentes${incluirBaja ? "?incluirBaja=true" : ""}`),
  agentesSinCuenta: () => request("/supervisores/cuentas-agentes/sin-cuenta"),
  pdfDatosCuentasAgentes: (week?: string) => request(`/supervisores/cuentas-agentes/pdf-datos${week ? `?week=${week}` : ""}`),
  activarCuentaAgente: (agentId: string) => request(`/supervisores/cuentas-agentes/${agentId}/activar`, { method: "POST" }),
  supervisorConsolidado: (supervisorId: string) => request(`/supervisores/${supervisorId}`),
  subordinadosSupervisor: (supervisorId: string) => request(`/supervisores/${supervisorId}/subordinados`),
  movimientosSupervisor: (supervisorId: string) => request(`/supervisores/${supervisorId}/movimientos`),
  registrarMovimientoSupervisor: (
    supervisorId: string,
    data: {
      clubId?: string | null; // obligatorio salvo en PAGO/COBRO
      agentId?: string | null;
      type: "CARGA" | "DESCARGA" | "AJUSTE" | "PAGO" | "COBRO" | "DESCUENTO";
      amount: number;
      // Solo DESCUENTO (cuentas de agentes): concepto y semana del cierre (lunes, YYYY-MM-DD) opcional.
      concepto?: string | null;
      semana?: string | null;
      campoAjuste?: "FICHAS" | "CUENTA_CORRIENTE";
      usdtReal?: boolean;
      notes?: string | null;
      // Link de pago/trackeo (16/10/2026, pedido de Leo) -- opcional, queda en el historial.
      paymentLink?: string | null;
      // Comisión en Pagar/Cobrar (27/11/2026, mockup 100).
      comisionPct?: number | null;
      comisionQuien?: "NOSOTROS" | "ELLOS" | null;
    }
  ) => request(`/supervisores/${supervisorId}/movimientos`, { method: "POST", body: JSON.stringify(data) }),
  revertirMovimientoSupervisor: (movId: string) => request(`/supervisores/movimientos/${movId}/revertir`, { method: "POST" }),
  eliminarMovimientoSupervisor: (movId: string) => request(`/supervisores/movimientos/${movId}`, { method: "DELETE" }),
  // Editar un movimiento (18/11/2026, mockup 98): undefined = no se toca. Importe o club revierte y recarga corregido.
  editarMovimientoSupervisor: (
    movId: string,
    data: { occurredAt?: string; agentId?: string | null; notes?: string | null; paymentLink?: string | null; concepto?: string; amount?: number; clubId?: string; comisionPct?: number | null; comisionQuien?: "NOSOTROS" | "ELLOS" | null }
  ) => request(`/supervisores/movimientos/${movId}`, { method: "PUT", body: JSON.stringify(data) }),
  linkPagoMovimientoSupervisor: (movId: string, paymentLink: string | null) =>
    request(`/supervisores/movimientos/${movId}/link-pago`, { method: "PUT", body: JSON.stringify({ paymentLink }) }),
  historialSaldoSupervisor: (supervisorId: string) => request(`/supervisores/${supervisorId}/historial-saldo`),
  migracionHistoricaSupervisor: (supervisorId: string) => request(`/supervisores/${supervisorId}/migracion-historica`),
  previsualizarImportacionSaldos: (supervisorId: string) => request(`/supervisores/${supervisorId}/importar-saldos`),
  importarSaldosSupervisor: (supervisorId: string, agentIds: string[]) =>
    request(`/supervisores/${supervisorId}/importar-saldos`, { method: "POST", body: JSON.stringify({ agentIds }) }),
  saldosPorAgenteSupervisor: (supervisorId: string) => request(`/supervisores/${supervisorId}/saldos-por-agente`),
  // Ocultar/mostrar un subordinado (01/10/2026, caso Uriel): mueve el pool de Uriel de verdad
  // (resta/suma el saldo actual del agente), ver repo/supervisores.ts setOcultoSubordinado.
  ocultarAgenteSupervisor: (supervisorId: string, agentId: string, ocultar: boolean) =>
    request(`/supervisores/${supervisorId}/agentes/${agentId}/ocultar`, { method: "POST", body: JSON.stringify({ ocultar }) }),
  registrarMigracionHistoricaSupervisor: (
    supervisorId: string,
    data: { lineas: { agentId: string; clubId?: string | null; fichasMigradas: number; pendienteMigrado: number; notes?: string | null }[] }
  ) => request(`/supervisores/${supervisorId}/migracion-historica`, { method: "POST", body: JSON.stringify(data) }),
  // Cierre semanal consolidado (14/10/2026, pedido de Leo) -- ver repo/supervisores.ts.
  historialCierresSupervisor: (supervisorId: string) => request(`/supervisores/${supervisorId}/cierre-semanal/historial`),
  semanasCierreSupervisor: (supervisorId: string) => request(`/supervisores/${supervisorId}/cierre-semanal/semanas`),
  cierreSemanalSupervisor: (supervisorId: string, weekStart: string) =>
    request(`/supervisores/${supervisorId}/cierre-semanal/${weekStart}`),
  aplicarCierreSupervisor: (supervisorId: string, weekStart: string, weekEnd: string) =>
    request(`/supervisores/${supervisorId}/cierre-semanal/aplicar`, { method: "POST", body: JSON.stringify({ weekStart, weekEnd }) }),
  revertirCierreSupervisor: (cierreId: string, motivo?: string) =>
    request(`/supervisores/cierre-semanal/${cierreId}/revertir`, { method: "POST", body: JSON.stringify({ motivo: motivo ?? null }) }),
  // Solicitudes de retiro/pago, lado admin (16/10/2026, pedido de Leo) -- ver repo/supervisores.ts.
  solicitudesRetiroPendientes: () => request("/supervisores/solicitudes-retiro"),
  marcarSolicitudRetiroEnviada: (solicitudId: string, data: { clubId?: string | null; agentId?: string | null; paymentLink: string }) =>
    request(`/supervisores/solicitudes-retiro/${solicitudId}/marcar-enviado`, { method: "POST", body: JSON.stringify(data) }),
  rechazarSolicitudRetiro: (solicitudId: string, motivo?: string | null) =>
    request(`/supervisores/solicitudes-retiro/${solicitudId}/rechazar`, { method: "POST", body: JSON.stringify({ motivo: motivo ?? null }) }),

  // Garantías: alta/ajuste con historial, separadas del saldo operativo.
  garantias: () => request("/guarantees"),
  garantiasHistorial: (agentId?: string) => request(`/guarantees/historial${agentId ? `?agentId=${agentId}` : ""}`),
  ajustarGarantia: (data: { agentId: string; type: "ALTA" | "AUMENTO" | "REDUCCION" | "CONSUMO" | "BAJA"; amount: number; notes?: string }) =>
    request("/guarantees/ajuste", { method: "POST", body: JSON.stringify(data) }),

  // Proveedores (22/09/2026): entidad separada de agentes/clubes -- ej. Manzur como "unión"
  // en Fénix GG, que nos entrega el 75% del rake TOTAL del club (no un agente al 75% de sus
  // propios jugadores, ver Cierres/Liquidaciones para ese caso). Nunca se mezcla con agents.
  proveedores: (includeInactive?: boolean) => request(`/proveedores${includeInactive ? "?includeInactive=1" : ""}`),
  crearProveedor: (data: {
    name: string;
    notes?: string;
    autoCierreClubId?: string | null;
    autoCierreRakebackPct?: number | null;
  }) => request("/proveedores", { method: "POST", body: JSON.stringify(data) }),
  actualizarProveedor: (
    id: string,
    data: {
      name?: string;
      notes?: string | null;
      active?: boolean;
      autoCierreClubId?: string | null;
      autoCierreRakebackPct?: number | null;
      rodeoAFavorNuestro?: boolean;
    }
  ) => request(`/proveedores/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  proveedoresClubes: () => request("/proveedores/clubes"),
  agentesProveedores: () => request("/proveedores/agentes"),
  saldosProveedores: () => request("/proveedores/saldos"),
  movimientosSaldoProveedor: (proveedorId: string, clubId: string) =>
    request(`/proveedores/saldos/movimientos?proveedorId=${proveedorId}&clubId=${clubId}`),
  cierresProveedor: (proveedorId?: string) => request(`/proveedores/cierres${proveedorId ? `?proveedorId=${proveedorId}` : ""}`),
  historialCierresProveedor: (proveedorId: string) => request(`/proveedores/${proveedorId}/historial-cierres`),
  lineasCierreProveedor: (cierreId: string) => request(`/proveedores/cierres/${cierreId}/lineas`),
  cierreAgentePreview: (agentId: string, clubId: string, weekStart: string) =>
    request(`/proveedores/cierre-agente-preview?agentId=${agentId}&clubId=${clubId}&weekStart=${weekStart}`),
  cierreClubPreview: (clubId: string, weekStart: string, rakebackPct: number, proveedorId?: string, excluirSuperAgencias: string[] = []) =>
    request(
      `/proveedores/cierre-club-preview?clubId=${clubId}&weekStart=${weekStart}&rakebackPct=${rakebackPct}${proveedorId ? `&proveedorId=${proveedorId}` : ""}${excluirSuperAgencias.length ? `&excluirSuperAgencias=${excluirSuperAgencias.join(",")}` : ""}`
    ),
  cierreSuperAgenciaPreview: (superAgenciaId: string, weekStart: string, rakebackPct: number) =>
    request(`/proveedores/cierre-super-agencia-preview?superAgenciaId=${superAgenciaId}&weekStart=${weekStart}&rakebackPct=${rakebackPct}`),
  aplicarCierreProveedor: (data: {
    proveedorId: string;
    weekStart: string;
    lineas: Array<{
      tipo: "CLUB" | "AGENTE" | "AJUSTE" | "SUPER_AGENCIA";
      clubId: string;
      rakebackPct?: number;
      agentId?: string;
      superAgenciaId?: string;
      /** Solo AJUSTE: monto con signo que se suma al cierre. */
      monto?: number;
      notes?: string;
    }>;
    notes?: string;
    /** Si ya hay un cierre de ese proveedor esa semana, sumarle estas líneas (revierte y vuelve a aplicar todo junto). */
    sumarAlExistente?: boolean;
  }) => request("/proveedores/cierres", { method: "POST", body: JSON.stringify(data) }),
  revertirCierreProveedor: (id: string) => request(`/proveedores/cierres/${id}`, { method: "DELETE" }),
  recalcularCierreProveedor: (id: string) => request(`/proveedores/cierres/${id}/recalcular`, { method: "POST" }),
  eliminarCierreProveedorDefinitivo: (id: string) => request(`/proveedores/cierres/${id}/definitivo`, { method: "DELETE" }),
  pagosProveedor: (proveedorId?: string) => request(`/proveedores/pagos${proveedorId ? `?proveedorId=${proveedorId}` : ""}`),
  registrarPagoProveedor: (data: {
    proveedorId: string;
    clubId: string;
    amount: number;
    medio: "USDT" | "EFECTIVO" | "ZELLE" | "OTRO" | "SIN_TESORERIA";
    direction: "PAGO" | "COBRO";
    notes?: string;
    // cierreLineaId/origen (30/09/2026): opcionales -- ver comentario largo en
    // repo/proveedores.ts (PagoProveedorInput).
    cierreLineaId?: string | null;
    origen?: "PAGO_COBRO" | "AJUSTE";
    // custodian (07/10/2026, fix wallet): obligatorio si medio = EFECTIVO.
    custodian?: string;
    // paymentLink (16/10/2026, pedido de Leo): ver repo/proveedores.ts (PagoProveedorInput).
    paymentLink?: string | null;
    // Comisión (27/11/2026, mismo criterio que Supervisores / mockup 100).
    comisionPct?: number | null;
    comisionQuien?: "NOSOTROS" | "ELLOS" | null;
  }) => request("/proveedores/pagos", { method: "POST", body: JSON.stringify(data) }),
  revertirPagoProveedor: (id: string) => request(`/proveedores/pagos/${id}`, { method: "DELETE" }),
  editarComisionPagoProveedor: (id: string, data: { comisionPct: number; comisionQuien?: "NOSOTROS" | "ELLOS" | null }) =>
    request(`/proveedores/pagos/${id}/comision`, { method: "PUT", body: JSON.stringify(data) }),
  // Líneas con saldo pendiente de un proveedor (30/09/2026) -- para el picker de Pago/Cobro.
  lineasPendientesProveedor: (proveedorId: string) => request(`/proveedores/${proveedorId}/lineas-pendientes`),
  eliminarPagoProveedorDefinitivo: (id: string) => request(`/proveedores/pagos/${id}/definitivo`, { method: "DELETE" }),
  garantiasProveedores: () => request("/proveedores/garantias"),
  garantiasProveedoresHistorial: (proveedorId?: string) =>
    request(`/proveedores/garantias/historial${proveedorId ? `?proveedorId=${proveedorId}` : ""}`),
  eliminarGarantiaProveedorDefinitivo: (id: string) => request(`/proveedores/garantias/${id}/definitivo`, { method: "DELETE" }),
  eliminarProveedorDefinitivo: (id: string) => request(`/proveedores/${id}`, { method: "DELETE" }),
  // Solicitudes de retiro/pago de proveedores, lado admin (16/10/2026, pedido de Leo) -- ver
  // repo/proveedores.ts.
  solicitudesRetiroPendientesProveedor: () => request("/proveedores/solicitudes-retiro"),
  marcarSolicitudRetiroEnviadaProveedor: (solicitudId: string, data: { clubId: string; paymentLink: string }) =>
    request(`/proveedores/solicitudes-retiro/${solicitudId}/marcar-enviado`, { method: "POST", body: JSON.stringify(data) }),
  rechazarSolicitudRetiroProveedor: (solicitudId: string, motivo?: string | null) =>
    request(`/proveedores/solicitudes-retiro/${solicitudId}/rechazar`, { method: "POST", body: JSON.stringify({ motivo: motivo ?? null }) }),

  // Auto-cierre multi-club (22/09/2026): un proveedor puede tener cualquier cantidad de
  // clubes configurados (ej. Manzur: M CHOCO Y Fénix GG a la vez).
  autoCierreClubesProveedor: (proveedorId: string) => request(`/proveedores/${proveedorId}/auto-cierre-clubes`),
  autoCierreClubesTodos: () => request("/proveedores/auto-cierre-clubes"),
  agregarAutoCierreClub: (proveedorId: string, data: { clubId: string; rakebackPct: number }) =>
    request(`/proveedores/${proveedorId}/auto-cierre-clubes`, { method: "POST", body: JSON.stringify(data) }),
  eliminarAutoCierreClub: (configId: string) => request(`/proveedores/auto-cierre-clubes/${configId}`, { method: "DELETE" }),
  ajustarGarantiaProveedor: (data: {
    proveedorId: string;
    sentido: "A_FAVOR" | "EN_CONTRA";
    type: "ALTA" | "AUMENTO" | "REDUCCION" | "CONSUMO" | "BAJA";
    amount: number;
    notes?: string;
  }) => request("/proveedores/garantias/ajuste", { method: "POST", body: JSON.stringify(data) }),

  // Adelantos de rakeback: por agente, pero cada adelanto es independiente — un agente puede
  // tener varios a la vez (distintos momentos, distintos clubes de origen).
  adelantos: () => request("/advances"),
  adelantosHistorial: (agentId?: string) => request(`/advances/historial${agentId ? `?agentId=${agentId}` : ""}`),
  altaAdelanto: (data: { agentId: string; amount: number; medio?: "FICHAS" | "USDT" | null; clubOrigenId?: string | null; kind?: "RAKEBACK" | "FICHAS_PENDIENTE"; notes?: string }) =>
    request("/advances/alta", { method: "POST", body: JSON.stringify(data) }),
  ajustarAdelanto: (data: { advanceId: string; type: "AUMENTO" | "REDUCCION" | "CONSUMO" | "BAJA"; amount: number; notes?: string }) =>
    request("/advances/ajuste", { method: "POST", body: JSON.stringify(data) }),
  // Cruce de cargas de tesorería pendientes contra una liquidación (21/09/2026) — mismo efecto
  // que ajustarAdelanto CONSUMO, pero sobre carga_pendientes_cruce (ver repo/cargaCruces.ts).
  consumirCarga: (data: { cargaId: string; amount: number; notes?: string }) =>
    request("/catalog/liquidacion/carga/consumir", { method: "POST", body: JSON.stringify(data) }),
  // Borrado real de una carga pendiente (ej. cargada de prueba) -- no queda en historial.
  eliminarCarga: (cargaId: string) => request(`/catalog/liquidacion/carga/${cargaId}`, { method: "DELETE" }),
  eliminarMovimientoCarga: (movementId: string) => request(`/catalog/liquidacion/carga/movimientos/${movementId}`, { method: "DELETE" }),
  corregirAdelanto: (data: { advanceId: string; amount?: number; consumed?: number; clubOrigenId?: string | null; notes?: string; notasAdelanto?: string | null }) =>
    request("/advances/correccion", { method: "POST", body: JSON.stringify(data) }),
  eliminarAdelanto: (advanceId: string) => request(`/advances/${advanceId}`, { method: "DELETE" }),

  // Rakeback pendiente (22/09/2026): lo que un cierre semanal genera además del Win/Lose
  // (rakeback, rebate, Rodeo, ajuste manual) -- ver repo/rakebackPendiente.ts.
  rakebackPendiente: () => request("/rakeback-pendiente"),
  pagarRakebackPendiente: (data: { pendienteId: string; amount: number; medio: "FICHAS" | "USDT" | "EFECTIVO" | "ZELLE"; custodian?: string; notes?: string }) =>
    request("/rakeback-pendiente/pagar", { method: "POST", body: JSON.stringify(data) }),
  // Cobra (total o parcial) un rakeback pendiente NEGATIVO -- contraparte de pagarRakebackPendiente,
  // para cuando el agente nos manda plata (06/10/2026, ver repo/rakebackPendiente.ts).
  cobrarRakebackPendienteNegativo: (data: { pendienteId: string; amount: number; medio: "USDT" | "EFECTIVO" | "ZELLE"; custodian?: string; notes?: string }) =>
    request("/rakeback-pendiente/cobrar-negativo", { method: "POST", body: JSON.stringify(data) }),
  // Alta manual de un rakeback pendiente viejo que nunca se cargó en el sistema (06/10/2026,
  // pedido de Leo) -- crea un cierre "fantasma" (is_manual=true) como ancla, ver
  // crearRakebackPendienteManual en repo/rakebackPendiente.ts. Afecta el cierre del agente
  // exactamente igual que uno real (Saldo anterior, Liquidaciones, esta misma pantalla).
  crearRakebackPendienteManual: (data: { agentId: string; clubId: string; weekStart: string; weekEnd: string; amount: number; notes?: string }) =>
    request("/rakeback-pendiente/manual", { method: "POST", body: JSON.stringify(data) }),
  // Salda un rakeback pendiente cruzándolo contra un adelanto (sin movimiento de plata nuevo --
  // ver repo/rakebackPendiente.ts). Se usa desde Liquidaciones.tsx al cruzar un adelanto contra
  // una fila que tiene rakebackPendienteId.
  saldarRakebackPendienteConCruce: (data: { pendienteId: string; amount: number; notes?: string }) =>
    request("/rakeback-pendiente/saldar-cruce", { method: "POST", body: JSON.stringify(data) }),
  // Salda un rakeback pendiente NEGATIVO compensándolo contra el resto de la misma liquidación
  // (sin movimiento de plata nuevo -- ver repo/rakebackPendiente.ts). Se usa desde
  // Liquidaciones.tsx cuando un club de la liquidación quedó debiendo y otro club de la misma
  // la cubre.
  compensarRakebackPendienteNegativo: (data: { pendienteId: string; amount: number; notes?: string }) =>
    request("/rakeback-pendiente/compensar-negativo", { method: "POST", body: JSON.stringify(data) }),
  // Liga un movimiento de ledger YA EXISTENTE (cargado directo en Movimientos, por afuera de
  // Liquidaciones) contra un rakeback pendiente, sin crear movimiento nuevo -- ver
  // repo/rakebackPendiente.ts. Sirve tanto para un pago (pendiente positivo) como para un cobro
  // (pendiente negativo, caso WIN_LOSE).
  vincularMovimientoAPendiente: (data: { pendienteId: string; movementId: string; amount: number; notes?: string }) =>
    request("/rakeback-pendiente/vincular-movimiento", { method: "POST", body: JSON.stringify(data) }),
  darDeBajaRakebackPendiente: (id: string, notes?: string) =>
    request(`/rakeback-pendiente/${id}/baja`, { method: "POST", body: JSON.stringify({ notes }) }),
  eliminarRakebackPendiente: (id: string) => request(`/rakeback-pendiente/${id}`, { method: "DELETE" }),
  // Revierte/borra UN pago puntual ya aplicado (PAGO_FICHAS/PAGO_USDT) -- ver repo/rakebackPendiente.ts.
  eliminarPagoRakebackPendiente: (movementId: string) => request(`/rakeback-pendiente/movimientos/${movementId}`, { method: "DELETE" }),
  // Borra UN movimiento puntual (solo el más reciente de su adelanto) — para corregir pruebas
  // sin tener que eliminar el adelanto entero. Ver nota en repo/advances.ts.
  eliminarMovimientoAdelanto: (movementId: string) => request(`/advances/movimientos/${movementId}`, { method: "DELETE" }),

  // Cuentas de socios ("Cuentas y memorias" de la planilla: Saldo Uriel, Compensación Juan,
  // etc.) — plata de los socios, no de agentes. Control total: editar y eliminar directo.
  cuentasSocios: () => request("/partner-accounts"),
  cuentasSociosAgregados: () => request("/partner-accounts/agregados"),
  crearCuentaSocio: (data: { name: string; description?: string; kind?: "SOCIO" | "OPERATIVA" }) =>
    request("/partner-accounts", { method: "POST", body: JSON.stringify(data) }),
  editarCuentaSocio: (id: string, data: { name?: string; description?: string; kind?: "SOCIO" | "OPERATIVA" }) =>
    request(`/partner-accounts/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  eliminarCuentaSocio: (id: string) => request(`/partner-accounts/${id}`, { method: "DELETE" }),
  movimientosCuentasSocios: (accountId?: string) =>
    request(`/partner-accounts/movimientos${accountId ? `?accountId=${accountId}` : ""}`),
  crearMovimientoCuentaSocio: (data: {
    accountId: string;
    category: "COMPENSACION" | "COMISION" | "PAGO" | "RETIRO" | "GASTO" | "AJUSTE" | "OTRO";
    concept: string;
    amount: number;
    entryDate?: string;
    notes?: string;
    moveWallet?: boolean;
  }) => request("/partner-accounts/movimientos", { method: "POST", body: JSON.stringify(data) }),
  editarMovimientoCuentaSocio: (
    id: string,
    data: Partial<{
      category: "COMPENSACION" | "COMISION" | "PAGO" | "RETIRO" | "GASTO" | "AJUSTE" | "OTRO";
      concept: string;
      amount: number;
      entryDate: string;
      notes: string;
      moveWallet: boolean;
    }>
  ) => request(`/partner-accounts/movimientos/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  eliminarMovimientoCuentaSocio: (id: string) => request(`/partner-accounts/movimientos/${id}`, { method: "DELETE" }),
  crearRetiroSocio: (data: { socioAccountId: string; monto: number; concepto: string; entryDate?: string; notes?: string; moveWallet?: boolean; compensa?: boolean }) =>
    request("/partner-accounts/retiro-socio", { method: "POST", body: JSON.stringify(data) }),
  deshacerRetiro: (id: string) => request(`/partner-accounts/retiros/${id}`, { method: "DELETE" }) as Promise<{ compensacionesBorradas: number }>,

  // Ajuste histórico de "Ganancia operativa histórica" (01/10/2026, caso planilla pre-sistema):
  // suma un total aparte arriba del cálculo en vivo de los cierres reales -- ver
  // repo/partnerAccounts.ts para por qué está separado de los movimientos de cuenta normales.
  gananciaHistoricaAjustes: () => request("/partner-accounts/ganancia-historica"),
  crearGananciaHistoricaAjuste: (data: { amount: number; concept: string; notes?: string }) =>
    request("/partner-accounts/ganancia-historica", { method: "POST", body: JSON.stringify(data) }),
  editarGananciaHistoricaAjuste: (id: string, data: Partial<{ amount: number; concept: string; notes: string }>) =>
    request(`/partner-accounts/ganancia-historica/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  eliminarGananciaHistoricaAjuste: (id: string) =>
    request(`/partner-accounts/ganancia-historica/${id}`, { method: "DELETE" }),

  // Ganancias por período + Ajustes extraordinarios (recreación de esas dos pestañas de la
  // planilla, 15/09/2026). Un período agrupa semanas ya cerradas bajo un nombre y, al cerrarlo,
  // congela los números y consume una cuota de cada ajuste extraordinario todavía activo.
  ajustesExtraordinarios: () => request("/profit-periods/ajustes"),
  crearAjusteExtraordinario: (data: {
    occurredAt?: string;
    tipo: string;
    descripcion: string;
    responsable?: string | null;
    clubAgencia?: string | null;
    montoOriginal: number;
    absorbeDigiplayers?: number;
    absorbeAgente?: number;
    absorbeSupervisor?: number;
    modoDistribucion?: "IGUAL_POR_PERIODO" | "PERSONALIZADO";
    periodosTotales?: number;
    afectadoTipo?: string | null;
    afectadoNombre?: string | null;
    observaciones?: string | null;
    cargos?: { cuentaAgentId: string; monto: number; cuotas?: number }[];
  }) => request("/profit-periods/ajustes", { method: "POST", body: JSON.stringify(data) }),
  editarAjusteExtraordinario: (id: string, data: Record<string, any>) =>
    request(`/profit-periods/ajustes/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  eliminarAjusteExtraordinario: (id: string) => request(`/profit-periods/ajustes/${id}`, { method: "DELETE" }),

  semanasDisponiblesPeriodo: () => request("/profit-periods/semanas-disponibles"),
  previewPeriodo: (weekStarts: string[]) =>
    request("/profit-periods/preview", { method: "POST", body: JSON.stringify({ weekStarts }) }),
  periodos: () => request("/profit-periods"),
  periodoDetalle: (id: string) => request(`/profit-periods/${id}`),
  crearPeriodo: (name: string, weekStarts: string[]) =>
    request("/profit-periods", { method: "POST", body: JSON.stringify({ name, weekStarts }) }),
  editarPeriodo: (id: string, data: { name?: string; weekStarts?: string[] }) =>
    request(`/profit-periods/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  revisionCierrePeriodo: (id: string) => request(`/profit-periods/${id}/revision-cierre`),
  cerrarPeriodo: (id: string) => request(`/profit-periods/${id}/cerrar`, { method: "POST" }),
  reabrirPeriodo: (id: string) => request(`/profit-periods/${id}/reabrir`, { method: "POST" }),
  eliminarPeriodo: (id: string) => request(`/profit-periods/${id}`, { method: "DELETE" }),
  pagarSueldoManos: (
    id: string,
    data: {
      fechaPago: string;
      observaciones?: string | null;
      partes: { medio: "PESOS" | "USDT" | "CUENTA_MANOS" | "CUENTA_JUAN"; monto?: number; pesos?: number; cotizacion?: number; moverWallet?: boolean }[];
    }
  ) =>
    request(`/profit-periods/sueldos-manos/${id}/pagar`, { method: "POST", body: JSON.stringify(data) }),
  aceptarDiferenciaSueldoManos: (id: string) => request(`/profit-periods/sueldos-manos/${id}/aceptar-diferencia`, { method: "POST" }),
  revisionSueldoManos: (id: string, data: { accion: "MANTENER" | "AJUSTAR"; fechaPago?: string; pesos?: number; cotizacion?: number }) =>
    request(`/profit-periods/sueldos-manos/${id}/revision`, { method: "POST", body: JSON.stringify(data) }),

  crearDeal: (data: {
    agentId: string;
    clubId: string;
    system: "PREPAGO" | "WIN_LOSE";
    rakebackPct: number;
    rebatePct?: number;
    notes?: string;
    validFrom?: string;
  }) => request("/catalog/deals", { method: "POST", body: JSON.stringify(data) }),
  // Todos los deals vigentes de todos los agentes de una — para pintar el % en la lista
  // principal sin pedir agente por agente.
  todosLosDeals: () => request("/catalog/deals"),

  // Motor de reglas configurable: reglas especiales versionadas por agente (ej. Manzur = 75%
  // del rake), en vez de "if agente === X" hardcodeado en el motor de cierre.
  agentRules: (agentId: string) => request(`/catalog/agents/${agentId}/rules`),
  // Vista global: todas las reglas especiales de todos los agentes en un solo listado (evita
  // tener que entrar agente por agente a buscar cuáles tienen algo activo).
  todasLasReglas: () => request(`/catalog/rules`),
  // Árbol Club -> Agentes (con % vigente) para la pestaña "Árbol de clubes" en Administración.
  arbolClubes: () => request(`/catalog/arbol`),
  jugadoresDeAgenteEnClub: (clubId: string, agentId: string) => request(`/catalog/clubs/${clubId}/agents/${agentId}/players`),
  jugadoresDeAgente: (agentId: string) => request(`/catalog/agents/${agentId}/players`),
  // Borra una fila de jugador mal asignada a un club (ej. por el bug viejo del import_source),
  // para poder recargarla a mano en el club correcto. No toca cierres ni ledger.
  eliminarJugador: (playerId: string) => request(`/catalog/players/${playerId}`, { method: "DELETE" }),
  setSubagenteJugador: (playerId: string, subagenteName: string | null, rakebackPct: number | null) =>
    request(`/catalog/players/${playerId}/subagente`, { method: "PATCH", body: JSON.stringify({ subagenteName, rakebackPct }) }),
  // "Jugadores bancados": jugadores puntuales que se excluyen del cierre agregado de su agente
  // (se contabilizan aparte). Ver players.bancado en schema.sql y repo/imports.ts.
  jugadoresBancados: () => request(`/catalog/jugadores-bancados`),
  buscarJugadores: (q: string) => request(`/catalog/players/buscar?q=${encodeURIComponent(q)}`),
  setJugadorBancado: (playerId: string, bancado: boolean) =>
    request(`/catalog/players/${playerId}/bancado`, { method: "PATCH", body: JSON.stringify({ bancado }) }),
  // Motor de liquidación de banca (capital/makeup/rakeback) por jugador bancado — ver
  // engine/bancados.ts.
  bancadoConfig: (playerId: string) => request(`/bancados/config/${playerId}`),
  guardarBancadoConfig: (
    playerId: string,
    data: {
      pctJugador: number;
      pctBanca: number;
      rakebackPct: number;
      rakebackBancaPct: number;
      unionSharePct: number;
      capitalInicial: number;
      makeupInicial: number;
      moneda?: string;
      regla?: string;
      observaciones?: string;
      recuperacionMakeup?: string;
    }
  ) => request(`/bancados/config/${playerId}`, { method: "PUT", body: JSON.stringify(data) }),
  bancadoEstado: (playerId: string) => request(`/bancados/estado/${playerId}`),
  previsualizarCierreBancado: (playerId: string, resultadoMesas: number, rakeTotal: number, ticketPromocional?: number) =>
    request(`/bancados/previsualizar`, { method: "POST", body: JSON.stringify({ playerId, resultadoMesas, rakeTotal, ticketPromocional }) }),
  cerrarCierreBancado: (data: {
    playerId: string;
    weekStart: string;
    weekEnd: string;
    resultadoMesas: number;
    rakeTotal: number;
    // Ticket promocional (21/09/2026): regalo a un jugador bancado pagado por nosotros -- resta
    // solo de nuestra ganancia (gananciaBancaMesas), nunca del bancado. Nota obligatoria si no es 0.
    ticketPromocional?: number;
    ticketPromocionalNota?: string;
    observaciones?: string;
  }) => request(`/bancados/cerrar`, { method: "POST", body: JSON.stringify(data) }),
  // Recarga/ajuste manual de capital (monto negativo = descuento) — para cuando el jugador
  // pierde todo el capital y hay que volver a cargarle fichas.
  recargarCapitalBancado: (data: { playerId: string; monto: number; fecha: string; observaciones?: string }) =>
    request(`/bancados/recargar`, { method: "POST", body: JSON.stringify(data) }),
  // (28/09/2026, pedido de Leo: filtros por semana y por bancado(s)) -- todos opcionales; sin
  // ninguno se comporta igual que antes (trae todo).
  historialBancadoGlobal: (filtro?: { weekStart?: string; weekEnd?: string; playerIds?: string[] }) =>
    request(`/bancados/historial${armarQueryFiltroBancados(filtro)}`),
  historialBancado: (playerId: string) => request(`/bancados/historial/${playerId}`),
  revertirCierreBancado: (id: string, motivo?: string) =>
    request(`/bancados/historial/${id}`, { method: "DELETE", body: JSON.stringify({ motivo }) }),
  // Borrado real (no queda en el historial) — solo para datos de prueba, nunca plata real.
  eliminarCierreBancadoDefinitivo: (id: string) =>
    request(`/bancados/historial/${id}/definitivo`, { method: "DELETE" }),

  pagarCierreBancado: (id: string) =>
    request(`/bancados/historial/${id}/pagar`, { method: "POST" }),
  resumenBancados: (filtro?: { weekStart?: string; weekEnd?: string; playerIds?: string[] }) =>
    request(`/bancados/resumen${armarQueryFiltroBancados(filtro)}`),
  resumenRodeo: () => request(`/rodeo/resumen`),
  // "Resumen por agente" en PDF (23/09/2026) -- ver repo/agentesResumen.ts.
  semanasConResumenAgente: () => request(`/agentes-resumen/semanas`),
  resumenAgentePDF: (agentId: string, weekStart: string, sistema: "WIN_LOSE" | "PREPAGO" = "WIN_LOSE") =>
    request(`/agentes-resumen/${agentId}/${weekStart}?sistema=${sistema}`),
  // Saldos actuales (01/10/2026, pedido de Leo) -- foto de hoy de todos los agentes, o
  // reconstruido a una fecha puntual si se pasa fecha (YYYY-MM-DD).
  saldosActualesAgentes: (fecha?: string) =>
    request(`/agentes-resumen/saldos-actuales${fecha ? `?fecha=${fecha}` : ""}`),
  // Historial de resúmenes guardados (30/09/2026, pedido de Leo) -- se guarda automático al
  // bajar el PDF (ver ResumenAgentes.tsx), con filtro de fechas y borrado real para pruebas.
  guardarResumenHistorial: (data: {
    nombreGrupo: string;
    agentIds: string[];
    weekStart: string;
    weekEnd: string;
    sistema: "WIN_LOSE" | "PREPAGO";
    data: any;
  }) => request(`/agentes-resumen/historial`, { method: "POST", body: JSON.stringify(data) }),
  listResumenesHistorial: (desde?: string, hasta?: string) => {
    const params = new URLSearchParams();
    if (desde) params.set("desde", desde);
    if (hasta) params.set("hasta", hasta);
    const qs = params.toString();
    return request(`/agentes-resumen/historial${qs ? `?${qs}` : ""}`);
  },
  getResumenHistorial: (id: string) => request(`/agentes-resumen/historial/${id}`),
  eliminarResumenHistorial: (id: string) => request(`/agentes-resumen/historial/${id}`, { method: "DELETE" }),
  // Marcar/editar/quitar cuánto de un AJUSTE/COBRO/PAGO sigue "pendiente" (05/10/2026, pedido
  // de Leo, soporta pago parcial: "restante" es lo que todavía falta de ESE movimiento, no el
  // monto original) -- se arrastra en "Saldo anterior" hasta que se ponga null, editable en
  // cualquier momento, ver marcarSaldoPendiente en repo/agentesResumen.ts.
  marcarSaldoPendiente: (movementId: string, restante: number | null) =>
    request(`/agentes-resumen/movimiento/${movementId}/saldo-pendiente`, {
      method: "POST",
      body: JSON.stringify({ restante }),
    }),
  // Campana de notificaciones del sistema (06/10/2026, pedido de Leo) -- se recalcula en
  // caliente en cada pedido, ver repo/alertas.ts.
  alertas: () => request(`/alertas?v=2`) as Promise<{ alertas: any[]; descartadas: number; semanaCierres?: { desde: string; hasta: string; descartadas: number } }>,
  // "Limpiar" / ✕ de la campana (10/12/2026): lo descartado queda guardado por login y no vuelve.
  descartarAlertas: (ids: string[]) => request(`/alertas/descartar`, { method: "POST", body: JSON.stringify({ ids }) }),
  restaurarAlertas: () => request(`/alertas/restaurar`, { method: "POST" }),
  // Config vigente (deal propio o default del club) AHORA MISMO — para refrescar una fila de
  // importación cuyo % pudo haber cambiado después de analizar el archivo.
  configVigente: (agentId: string, clubId: string, fecha?: string) =>
    request(`/catalog/agents/${agentId}/clubs/${clubId}/config-vigente${fecha ? `?fecha=${fecha}` : ""}`),
  // Mueve TODOS los jugadores de un agente de un club a otro de una — para arreglar un agente
  // entero mal cargado (ver árbol de clubes). No toca cierres ni ledger.
  moverAgenteDeClub: (clubId: string, agentId: string, toClubId: string) =>
    request(`/catalog/clubs/${clubId}/agents/${agentId}/move`, { method: "POST", body: JSON.stringify({ toClubId }) }),
  crearRegla: (agentId: string, data: { ruleKey: "MANZUR_75_RAKE"; params: Record<string, number>; description: string; clubId?: string | null }) =>
    request(`/catalog/agents/${agentId}/rules`, { method: "POST", body: JSON.stringify(data) }),
  terminarRegla: (ruleId: string) => request(`/catalog/rules/${ruleId}`, { method: "DELETE" }),

  // Movimientos y cierres (escritura sobre el ledger)
  crearMovimiento: (data: {
    type: string;
    clubId: string;
    clubDestinoId?: string;
    agentId: string;
    amount: number;
    // (25/09/2026) Cuando el club carga en fichas (Tiny, X-Poker) -- el importe original antes
    // de convertir a USD, solo para registro/auditoría (ver ledger_movements.original_amount /
    // original_unit, ya soportados por el backend).
    originalAmount?: number;
    originalUnit?: string;
    paymentMethod?: string;
    occurredAt: string;
    observation?: string;
    custodian?: string;
  }) => request("/movements", { method: "POST", body: JSON.stringify({ ...data, idempotencyKey: idempotencyKey() }) }),

  // Avisos push a supervisores, proveedores y agentes (21/10/2026): siempre manuales, el admin elige a quién.
  notificaciones: {
    destinatarios: () => request("/notificaciones/destinatarios"),
    historial: () => request("/notificaciones/historial"),
    enviar: (data: { userIds: string[]; titulo: string; mensaje: string; imagenIds?: string[] }) => request("/notificaciones/enviar", { method: "POST", body: JSON.stringify(data) }),
    // Imágenes de los avisos: se suben de a una, en crudo (ya achicadas), y se bajan con la sesión.
    subirImagen: async (blob: Blob, nombre: string): Promise<{ id: string; nombre: string; size: number }> => {
      const res = await fetch(`${API_URL}/notificaciones/imagen`, {
        method: "POST",
        headers: { "Content-Type": blob.type || "image/jpeg", "x-nombre": encodeURIComponent(nombre), ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
        body: blob,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `No se pudo subir la imagen (${res.status}).`);
      return data;
    },
    imagenBlob: async (id: string): Promise<Blob> => {
      const res = await fetch(`${API_URL}/notificaciones/imagen/${id}`, { headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {} });
      if (!res.ok) throw new Error("No se pudo bajar la imagen.");
      return res.blob();
    },
    bandeja: () => request("/notificaciones/bandeja"),
    eliminarAviso: (id: string) => request(`/notificaciones/aviso/${id}`, { method: "DELETE" }),
    marcarLeidos: (ids: string[]) => request("/notificaciones/bandeja/leidos", { method: "POST", body: JSON.stringify({ ids }) }),
    // Lo que usa cada portal para activar los avisos en su propio celular
    miEstado: () => request("/notificaciones/mi-estado"),
    suscribir: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) => request("/notificaciones/suscribir", { method: "POST", body: JSON.stringify(sub) }),
    desuscribir: (endpoint: string) => request("/notificaciones/desuscribir", { method: "POST", body: JSON.stringify({ endpoint }) }),
  },

  // Usuarios de acceso (login) y permisos
  usuarios: () => request("/users"),
  // agentIds: uno o varios — el primero queda como "cuenta principal" (la que usa el login por
  // default), el resto solo agrega opciones al selector de "Mi cuenta" de ese usuario.
  // Rol PROVEEDOR (16/10/2026, pedido de Leo) -- agentIds/defaultAgentId y proveedorId son
  // mutuamente excluyentes: se manda uno u otro según el role elegido (ver Usuarios.tsx).
  crearUsuario: (data: {
    agentIds?: string[];
    defaultAgentId?: string;
    proveedorId?: string;
    partnerAccountId?: string;
    email: string;
    password: string;
    role: "ADMIN" | "AGENT" | "SUPERVISOR" | "PROVEEDOR" | "SOCIO";
  }) => request("/users", { method: "POST", body: JSON.stringify(data) }),
  actualizarUsuario: (
    id: string,
    data: {
      email?: string;
      role?: "ADMIN" | "AGENT" | "SUPERVISOR" | "PROVEEDOR" | "SOCIO";
      active?: boolean;
      password?: string;
      agentIds?: string[];
      // Obligatorio si se manda agentIds: cuál de esos usar como cuenta de acceso por defecto.
      defaultAgentId?: string;
      proveedorId?: string;
      partnerAccountId?: string;
    }
  ) => request(`/users/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  eliminarUsuario: (id: string) => request(`/users/${id}`, { method: "DELETE" }),

  aplicarCierre: (data: {
    agentId: string;
    clubId: string;
    weekStart: string;
    weekEnd: string;
    system: "PREPAGO" | "WIN_LOSE";
    result: number;
    rakeTotal: number;
    rakebackPct: number;
    rebatePct?: number;
    observation?: string;
    // "Rodeo" (solo SupremaPoker): lista cruda por jugador — NUNCA un total ya calculado. El
    // backend aplica la memoria por jugador de forma transaccional (repo/rodeo.ts) y recién ahí
    // sale el monto real que se le suma al cierre del agente.
    rodeoJugadores?: { playerExternalId: string; baseRodeo: number }[];
    // Detalle por jugador (23/09/2026, "Resumen por agente" en PDF) -- ver repo/closings.ts.
    jugadoresDetalle?: { playerExternalId: string; playerName: string; resultado: number; rake: number }[];
    // Clubes en fichas (hoy: X-Poker): valor de la ficha en USD usado para convertir result/
    // rakeTotal ANTES de mandarlos (esos dos campos siempre viajan ya en USD) — se guarda solo
    // como registro histórico de qué tasa estaba vigente ese cierre, el motor no la usa para
    // calcular nada (ver engine/cierre.ts, ClosingInput.rateSnapshot).
    rateSnapshot?: number;
    // Desglose por tipo de juego (solo importación SupremaPoker) para el resumen por club.
    jugadores?: number;
    ringGame?: number;
    mtt?: number;
    sng?: number;
    spin?: number;
    // Ajuste manual ("tickets promocionales", 18/09/2026): monto libre en USD que se suma/resta
    // directo al cierre final del agente, cargado a mano en la grilla — ver engine/cierre.ts.
    ajusteManual?: number;
    // Obligatorio en la UI si ajusteManual != 0 (ver Cierres.tsx), para que quede rastreable.
    ajusteManualNota?: string | null;
    // Solo Tiny GG: informativo, ver repo/closings.ts.
    bbjContribution?: number;
  }) => request("/movements/cierre-semanal", { method: "POST", body: JSON.stringify(data) }),
  // Corre la misma lógica que aplicarCierre (idempotencia, reglas especiales, supervisor,
  // memoria de bancado, y ahora memoria de rodeo) pero nunca escribe nada (rollback) — para
  // mostrar el número real antes de aplicar.
  previsualizarCierre: (data: {
    agentId: string;
    clubId: string;
    weekStart: string;
    weekEnd: string;
    system: "PREPAGO" | "WIN_LOSE";
    result: number;
    rakeTotal: number;
    rakebackPct: number;
    rebatePct?: number;
    observation?: string;
    rodeoJugadores?: { playerExternalId: string; baseRodeo: number }[];
    jugadoresDetalle?: { playerExternalId: string; playerName: string; resultado: number; rake: number }[];
    rateSnapshot?: number;
    jugadores?: number;
    ringGame?: number;
    mtt?: number;
    sng?: number;
    spin?: number;
    ajusteManual?: number;
    ajusteManualNota?: string | null;
    // Solo Tiny GG: informativo, ver repo/closings.ts.
    bbjContribution?: number;
  }) => request("/movements/cierre-semanal/preview", { method: "POST", body: JSON.stringify(data) }),

  // Importador de cierres (BIT-nueva): analiza un archivo semanal (hoy formato SupremaPoker,
  // hojas Fénix/TeamBack) y arma la previa por agente usando SIEMPRE la configuración de
  // rakeback/rebate ya cargada en el sistema — el archivo nunca trae su propio %. No aplica
  // nada; el frontend reutiliza previsualizarCierre/aplicarCierre fila por fila después.
  // sheetClubOverrides: elección explícita del club para cada hoja (siempre gana sobre
  // cualquier auto-match por nombre). sheetsIgnoradas: hojas que el usuario decide no procesar
  // esta semana (no hace falta elegirles club) — el archivo se vuelve a mandar entero cada vez.
  // Fichas Suprema (23/12/2026): cargas y descargas del reporte del club. Solo consulta, no toca saldos.
  fichasSuprema: (f: { clubId?: string; desde?: string; hasta?: string } = {}) => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
    return request(`/fichas-suprema${q ? `?${q}` : ""}`);
  },
  importarFichasSuprema: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return requestForm("/fichas-suprema/importar", form);
  },
  quitarFichasSuprema: (id: string) => request(`/fichas-suprema/importaciones/${encodeURIComponent(id)}`, { method: "DELETE" }),
  previsualizarImportacion: (
    file: File,
    weekEnd?: string,
    sheetClubOverrides?: Record<string, string>,
    sheetsIgnoradas?: string[]
  ) => {
    const form = new FormData();
    form.append("file", file);
    if (weekEnd) form.append("weekEnd", weekEnd);
    if (sheetClubOverrides && Object.keys(sheetClubOverrides).length > 0) {
      form.append("sheetClubOverrides", JSON.stringify(sheetClubOverrides));
    }
    if (sheetsIgnoradas && sheetsIgnoradas.length > 0) {
      form.append("sheetsIgnoradas", JSON.stringify(sheetsIgnoradas));
    }
    return requestForm("/imports/suprema/preview", form);
  },
  // Mismo endpoint que arriba pero para la plataforma "GG Poker / TeamBack GG" (club "TeamBack
  // GG" en el catálogo) — mismo formato de respuesta (ResultadoImportacion), reutilizado tal
  // cual por toda la UI de "Jugadores sin agente"/"Cierres a aplicar".
  previsualizarImportacionTeamBackGG: (
    file: File,
    weekEnd?: string,
    sheetClubOverrides?: Record<string, string>,
    sheetsIgnoradas?: string[]
  ) => {
    const form = new FormData();
    form.append("file", file);
    if (weekEnd) form.append("weekEnd", weekEnd);
    if (sheetClubOverrides && Object.keys(sheetClubOverrides).length > 0) {
      form.append("sheetClubOverrides", JSON.stringify(sheetClubOverrides));
    }
    if (sheetsIgnoradas && sheetsIgnoradas.length > 0) {
      form.append("sheetsIgnoradas", JSON.stringify(sheetsIgnoradas));
    }
    return requestForm("/imports/teamback-gg/preview", form);
  },
  // Plataforma "Tiny GG" (club "Tiny"): a diferencia de Suprema/TeamBack GG, cada super agente
  // baja su PROPIO archivo — este endpoint recibe VARIOS archivos juntos (campo "files") y arma
  // una sola previa agrupada. sheetClubOverrides/sheetsIgnoradas quedan indexados por NOMBRE DE
  // ARCHIVO (no hay "hoja" acá, cada archivo entero es la unidad).
  previsualizarImportacionTinyGG: (
    files: File[],
    weekEnd?: string,
    sheetClubOverrides?: Record<string, string>,
    sheetsIgnoradas?: string[]
  ) => {
    const form = new FormData();
    for (const f of files) form.append("files", f);
    if (weekEnd) form.append("weekEnd", weekEnd);
    if (sheetClubOverrides && Object.keys(sheetClubOverrides).length > 0) {
      form.append("sheetClubOverrides", JSON.stringify(sheetClubOverrides));
    }
    if (sheetsIgnoradas && sheetsIgnoradas.length > 0) {
      form.append("sheetsIgnoradas", JSON.stringify(sheetsIgnoradas));
    }
    return requestForm("/imports/tiny-gg/preview", form);
  },
  // Clubes elegibles en el selector "a qué club corresponde esta hoja" del importador —
  // filtrados por plataforma, para no mezclar clubes de otras redes (ej. Fénix GG).
  clubesImportacionSuprema: () => request("/imports/suprema/clubs"),
  clubesImportacionTeamBackGG: () => request("/imports/teamback-gg/clubs"),
  clubesImportacionTinyGG: () => request("/imports/tiny-gg/clubs"),
  // Asigna a mano un jugador que vino sin agente en el archivo (Agent Name vacío o agente no
  // reconocido) — queda guardado para siempre, así no vuelve a aparecer pendiente otra semana.
  asignarAgenteImportado: (data: { playerExternalId: string; clubId: string; agentId: string; reason?: string }) =>
    request("/imports/suprema/asignar-agente", { method: "POST", body: JSON.stringify(data) }),
  // Crea de un clic el agente que faltaba (superagente nuevo del archivo, todavía no existía en
  // el catálogo) — queda con external_id = agentIdRaw, matchea solo en la próxima vuelta.
  crearAgenteImportado: (data: { name: string; agentIdRaw?: string | null; defaultSystem?: "PREPAGO" | "WIN_LOSE" }) =>
    request("/imports/suprema/crear-agente", { method: "POST", body: JSON.stringify(data) }),

  // Resumen semanal por club (ver repo/clubResumen.ts) — desglose por agente + totales del
  // club, reproduce el bloque "RESUMEN DEL CLUB" de la planilla "automatizacion clubes".
  semanasResumenClub: (clubId?: string) => request(`/dashboard/resumen-club/semanas${clubId ? `?clubId=${clubId}` : ""}`),
  resumenClub: (clubId: string, weekStart: string) =>
    request(`/dashboard/resumen-club?clubId=${clubId}&weekStart=${weekStart}`),
  guardarExtrasResumenClub: (data: {
    clubId: string;
    weekStart: string;
    weekEnd: string;
    ingresoPorVentas: number;
    observaciones?: string;
  }) => request("/dashboard/resumen-club/extras", { method: "POST", body: JSON.stringify(data) }),

  // Resumen de club para Tiny GG (18/09/2026) — ver repo/tinyResumen.ts. Complementa a
  // resumenClub (que sigue trayendo el desglose por agente y el Cierre total agentes).
  resumenTinyExtra: (clubId: string, weekStart: string) =>
    request(`/dashboard/resumen-club/tiny-extra?clubId=${clubId}&weekStart=${weekStart}`),
  guardarTinyRebateUnion: (data: {
    clubId: string;
    weekStart: string;
    weekEnd: string;
    items: {
      fileName: string;
      superAgentNickname: string | null;
      rgPreRakeExclJp: number | null;
      rebateUnionCalculado: number;
      rebateUnionTiny: number | null;
      rakeTotalRingGame: number | null;
      ratePct: number | null;
      rakeShare: number | null;
      weeklySettlementOficial: number | null;
    }[];
  }) => request("/dashboard/resumen-club/tiny-rebate-union", { method: "POST", body: JSON.stringify(data) }),

  setToken: (t: string) => {
    localStorage.setItem("dp_token", t);
    // Arranca el reloj de inactividad (ver components/IdleGuard.tsx) recien ahora, no en
    // cualquier momento en que se haya cargado la pagina -- si no, alguien que dejaba una
    // pestaña de login abierta sin loguearse todavia podia "heredar" un reloj viejo.
    localStorage.setItem("dp_last_activity", String(Date.now()));
  },
  clearToken: () => {
    localStorage.removeItem("dp_token");
    localStorage.removeItem("dp_last_activity");
  },
  getToken,

  // ===================== TeamBack Affiliates V1 (25/09/2026) =====================
  // Sección TOTALMENTE APARTE del resto de la API -- ver src/routes/teamback.ts. Nada de esto
  // toca los endpoints de agentes/clubes/liquidaciones de arriba.
  teambackAuth: {
    // (25/09/2026) Login propio de la sección -- separado de api.login(). No hay token todavía
    // en este llamado (es el que lo consigue), por eso usa fetch directo y no requestTb.
    // (25/09/2026, pedido de Leo: "no sea obligacion el email, puede ser usuario y contraseña")
    // -- login por USUARIO, no por email.
    login: async (username: string, password: string) => {
      const res = await fetch(`${API_URL}/teamback/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ? (typeof body.error === "string" ? body.error : JSON.stringify(body.error)) : `Error ${res.status}`);
      }
      return res.json();
    },
  },

  // "Bancado — Contratos" (pedido Leo 02/10/2026) -- regla 100% elegida por contrato, ver
  // routes/bancadoContratos.ts. Independiente de api.bancados (el de "Jugadores bancados").
  bancadoContratos: {
    listar: () => request("/bancado-contratos"),
    candidatos: () => request("/bancado-contratos/candidatos"),
    crear: (data: {
      playerId?: string | null;
      agentId?: string | null;
      clubId?: string | null;
      moneda?: string;
      reglaKey: "RMF" | "REGLA_BANCADO_V1";
      observaciones?: string | null;
      rmfPctJugador?: number;
      rmfPctBanca?: number;
      rmfRakebackPct?: number;
      rmfRakebackBancaPct?: number;
      rmfUnionSharePct?: number;
      rmfCapitalInicial?: number;
      rmfMakeupInicial?: number;
      v1RakeDealPct?: number;
      v1RakeTeambackDirectoPct?: number;
      v1SplitJugadorPct?: number;
      v1SplitTeambackPct?: number;
      v1ModoMemoriaDefault?: "AUTOMATICO" | "PARCIAL_MANUAL";
    }) => request("/bancado-contratos", { method: "POST", body: JSON.stringify(data) }),
    obtener: (id: string) => request(`/bancado-contratos/${id}`),
    editar: (id: string, data: Record<string, unknown>) => request(`/bancado-contratos/${id}`, { method: "PUT", body: JSON.stringify(data) }),

    periodos: (contratoId: string) => request(`/bancado-contratos/${contratoId}/periodos`),
    abrirPeriodo: (contratoId: string, data: { anio: number; mes: number; memoriaInicial?: number; modoMemoria?: "AUTOMATICO" | "PARCIAL_MANUAL" }) =>
      request(`/bancado-contratos/${contratoId}/periodos`, { method: "POST", body: JSON.stringify(data) }),
    estadoPeriodo: (periodoId: string) => request(`/bancado-contratos/periodos/${periodoId}/estado`),
    reabrirPeriodo: (periodoId: string, motivo: string) =>
      request(`/bancado-contratos/periodos/${periodoId}/reabrir`, { method: "POST", body: JSON.stringify({ motivo }) }),
    editarMemoriaInicial: (periodoId: string, nuevoValor: number, motivo: string) =>
      request(`/bancado-contratos/periodos/${periodoId}/memoria-inicial`, { method: "POST", body: JSON.stringify({ nuevoValor, motivo }) }),

    parciales: (periodoId: string) => request(`/bancado-contratos/periodos/${periodoId}/parciales`),
    registrarParcial: (
      periodoId: string,
      data: { desde: string; hasta: string; resultadoMesas: number; rakeBruto: number; ajuste?: number; ajusteNota?: string | null; observaciones?: string | null }
    ) => request(`/bancado-contratos/periodos/${periodoId}/parciales`, { method: "POST", body: JSON.stringify(data) }),
    eliminarParcial: (parcialId: string) => request(`/bancado-contratos/parciales/${parcialId}`, { method: "DELETE" }),

    splitExtraordinario: (
      periodoId: string,
      data: { gananciaDisponible?: number; memoriaAplicada: number; motivo: string; observaciones?: string | null; pagoReal?: number }
    ) => request(`/bancado-contratos/periodos/${periodoId}/split-extraordinario`, { method: "POST", body: JSON.stringify(data) }),

    cerrarMes: (periodoId: string, data: { modoMemoria?: "AUTOMATICO" | "PARCIAL_MANUAL"; memoriaAplicadaManual?: number; pagoReal?: number }) =>
      request(`/bancado-contratos/periodos/${periodoId}/cerrar-mes`, { method: "POST", body: JSON.stringify(data) }),

    cierreRmf: (
      contratoId: string,
      data: {
        desde: string;
        hasta: string;
        resultadoMesas: number;
        rakeBruto: number;
        ticketPromocional?: number;
        ticketPromocionalNota?: string | null;
        observaciones?: string | null;
        pagoReal?: number;
      }
    ) => request(`/bancado-contratos/${contratoId}/cierre-rmf`, { method: "POST", body: JSON.stringify(data) }),

    historialRmf: (contratoId: string) => request(`/bancado-contratos/${contratoId}/historial-rmf`),
    eliminarLiquidacion: (liquidacionId: string) => request(`/bancado-contratos/liquidaciones/${liquidacionId}`, { method: "DELETE" }),
    revertirCierreRmf: (cierreId: string, motivo?: string) =>
      request(`/bancado-contratos/historial-rmf/${cierreId}`, { method: "DELETE", body: JSON.stringify({ motivo }) }),

    eliminar: (id: string) => request(`/bancado-contratos/${id}`, { method: "DELETE" }),

    liquidaciones: (contratoId: string, periodoId?: string) =>
      request(`/bancado-contratos/${contratoId}/liquidaciones${periodoId ? `?periodoId=${periodoId}` : ""}`),

    ajustes: (contratoId: string) => request(`/bancado-contratos/${contratoId}/ajustes`),
    crearAjuste: (
      contratoId: string,
      data: {
        periodoId?: string | null;
        tipo: string;
        importe: number;
        signo: "POSITIVO" | "NEGATIVO";
        fecha?: string;
        motivo: string;
        observaciones?: string | null;
      }
    ) => request(`/bancado-contratos/${contratoId}/ajustes`, { method: "POST", body: JSON.stringify(data) }),
    resolverAjuste: (ajusteId: string, estado: "APLICADO" | "REVERTIDO") =>
      request(`/bancado-contratos/ajustes/${ajusteId}/resolver`, { method: "POST", body: JSON.stringify({ estado }) }),

    costosFijos: (contratoId: string) => request(`/bancado-contratos/${contratoId}/costos-fijos`),
    registrarCostoFijo: (contratoId: string, data: { anio: number; mes: number; monto: number; moneda?: string; observaciones?: string | null }) =>
      request(`/bancado-contratos/${contratoId}/costos-fijos`, { method: "POST", body: JSON.stringify(data) }),
  },

  teamback: {
    getConfig: () => requestTb("/teamback/config"),
    updateConfig: (data: {
      pctBase: number;
      pctTier2: number;
      pctTier3: number;
      umbralVolumenTier2Usd: number;
      umbralVolumenTier3Usd: number;
      umbralReferidosTier2: number;
      umbralReferidosTier3: number;
      umbralReferidoActivoUsd: number;
      pctComisionReferido: number;
      aplicarUmbralAComision: boolean;
      ventanaActividadSemanas: number;
    }) => requestTb("/teamback/config", { method: "PUT", body: JSON.stringify(data) }),

    listPlayers: (includeInactive = true) => requestTb(`/teamback/players?includeInactive=${includeInactive}`),
    getPlayer: (id: string) => requestTb(`/teamback/players/${id}`),
    // Config POR JUGADOR (25/09/2026) -- getPlayerConfig devuelve null si todavía no tiene la
    // suya propia cargada (usar getConfig como plantilla para prellenar el formulario en ese caso).
    getPlayerConfig: (id: string) => requestTb(`/teamback/players/${id}/config`),
    updatePlayerConfig: (
      id: string,
      data: {
        pctBase: number;
        pctTier2: number;
        pctTier3: number;
        umbralVolumenTier2Usd: number;
        umbralVolumenTier3Usd: number;
        umbralReferidosTier2: number;
        umbralReferidosTier3: number;
        umbralReferidoActivoUsd: number;
        pctComisionReferido: number;
        aplicarUmbralAComision: boolean;
        ventanaActividadSemanas: number;
      }
    ) => requestTb(`/teamback/players/${id}/config`, { method: "PUT", body: JSON.stringify(data) }),
    // (13/10/2026, pedido de Leo: "que se modifique en tiempo real lo que tiene que pasar") --
    // prueba estos valores (todavía sin guardar) contra la semana más reciente importada, sin
    // tocar la base -- para ver "cómo quedaría" antes de confirmar un cambio de %.
    previsualizarPlayerConfig: (
      id: string,
      data: {
        pctBase: number;
        pctTier2: number;
        pctTier3: number;
        umbralVolumenTier2Usd: number;
        umbralVolumenTier3Usd: number;
        umbralReferidosTier2: number;
        umbralReferidosTier3: number;
        umbralReferidoActivoUsd: number;
        pctComisionReferido: number;
        aplicarUmbralAComision: boolean;
        ventanaActividadSemanas: number;
      }
    ) => requestTb(`/teamback/players/${id}/config/previsualizar`, { method: "POST", body: JSON.stringify(data) }),
    crearPlayer: (data: { supremaPlayerId: string; name: string; fechaAlta?: string; referidoPorId?: string | null; notes?: string | null }) =>
      requestTb("/teamback/players", { method: "POST", body: JSON.stringify(data) }),
    actualizarPlayer: (
      id: string,
      data: Partial<{ supremaPlayerId: string; name: string; fechaAlta: string; referidoPorId: string | null; notes: string | null; active: boolean }>
    ) => requestTb(`/teamback/players/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    eliminarPlayer: (id: string) => requestTb(`/teamback/players/${id}`, { method: "DELETE" }),
    arbol: () => requestTb("/teamback/arbol"),

    previsualizarImport: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return requestFormTb("/teamback/import/preview", form);
    },
    aplicarImport: (data: {
      weekStart: string;
      weekEnd: string;
      rows: { supremaPlayerId: string; supremaPlayerName: string; rake: number }[];
      importSource?: string;
    }) => requestTb("/teamback/import/aplicar", { method: "POST", body: JSON.stringify(data) }),

    calcularLiquidaciones: (weekStart: string, weekEnd: string) =>
      requestTb("/teamback/liquidaciones/calcular", { method: "POST", body: JSON.stringify({ weekStart, weekEnd }) }),
    liquidacionesSemana: (weekStart: string) => requestTb(`/teamback/liquidaciones/semana/${weekStart}`),
    semanasDisponibles: () => requestTb("/teamback/liquidaciones/semanas"),
    eliminarSemana: (weekStart: string) => requestTb(`/teamback/liquidaciones/semana/${weekStart}`, { method: "DELETE" }),

    // Historial de pagos (14/10/2026, pedido de Leo) -- todos los jugadores y todas las semanas
    // juntos, filtrable por fecha / jugador / medio de pago.
    historialPagos: (filtros: { desde?: string; hasta?: string; jugador?: string; medioPago?: string }) => {
      const params = new URLSearchParams();
      if (filtros.desde) params.set("desde", filtros.desde);
      if (filtros.hasta) params.set("hasta", filtros.hasta);
      if (filtros.jugador) params.set("jugador", filtros.jugador);
      if (filtros.medioPago) params.set("medioPago", filtros.medioPago);
      const qs = params.toString();
      return requestTb(`/teamback/liquidaciones/historial-pagos${qs ? `?${qs}` : ""}`);
    },

    // Ganancia por semana (25/09/2026, pedido de Leo).
    gananciaSemanal: () => requestTb("/teamback/ganancia-semanal"),

    // Wallet en modo espejo (09/10/2026, pedido de Leo) -- SOLO LECTURA, admin-only (ver
    // routes/teamback.ts). Nunca escribe ni mueve la Wallet real del sistema principal.
    walletEspejo: () => requestTb("/teamback/wallet-espejo"),

    // Pago de liquidaciones (25/09/2026, pedido de Leo) -- por liquidación individual, no por semana.
    // (09/10/2026: "que aparezcan en USDT o en Fichas") -- el medio de pago ahora es obligatorio.
    marcarLiquidacionPagada: (id: string, medioPago: "USDT" | "FICHAS") =>
      requestTb(`/teamback/liquidaciones/${id}/pagar`, { method: "POST", body: JSON.stringify({ medioPago }) }),
    // Cuenta de prueba (23/10/2026): jugadores marcados como prueba, con cierres cargados a mano. Ver repo/tbPrueba.ts.
    prueba: {
      listar: () => requestTb("/teamback/prueba"),
      crearJugador: (data: { name: string; username?: string | null; password?: string | null; referidoPorId?: string | null }) =>
        requestTb("/teamback/prueba/jugadores", { method: "POST", body: JSON.stringify(data) }),
      cargarRake: (data: { playerId: string; weekStart: string; rake: number }) =>
        requestTb("/teamback/prueba/rake", { method: "POST", body: JSON.stringify(data) }),
      borrarSemana: (playerId: string, weekStart: string) =>
        requestTb(`/teamback/prueba/rake?playerId=${encodeURIComponent(playerId)}&weekStart=${encodeURIComponent(weekStart)}`, { method: "DELETE" }),
      borrarJugador: (id: string) => requestTb(`/teamback/prueba/jugadores/${id}`, { method: "DELETE" }),
    },
    // Cuentas de jugadores (21/10/2026): cuenta corriente con deuda que se compensa sola contra las liquidaciones.
    cuentas: () => requestTb("/teamback/cuentas"),
    cuenta: (playerId: string) => requestTb(`/teamback/cuentas/${playerId}`),
    cargarMovimientoCuenta: (playerId: string, data: { tipo: "CARGO" | "COBRO" | "AJUSTE"; amount: number; concepto?: string; fecha?: string }) =>
      requestTb(`/teamback/cuentas/${playerId}/movimientos`, { method: "POST", body: JSON.stringify(data) }),
    anularMovimientoCuenta: (id: string) => requestTb(`/teamback/cuentas/movimientos/${id}`, { method: "DELETE" }),
    marcarLiquidacionNoPagada: (id: string) => requestTb(`/teamback/liquidaciones/${id}/pagar`, { method: "DELETE" }),
    historialJugador: (playerId: string) => requestTb(`/teamback/liquidaciones/jugador/${playerId}`),
    liquidacionIndividual: (playerId: string, weekStart: string) => requestTb(`/teamback/liquidaciones/individual/${playerId}/${weekStart}`),

    // Usuarios de la sección (25/09/2026) -- admin-only, ver routes/teamback.ts.
    listUsuarios: () => requestTb("/teamback/usuarios"),
    crearUsuario: (data: { role: "ADMIN" | "PLAYER"; username: string; password: string; name: string; playerId?: string | null }) =>
      requestTb("/teamback/usuarios", { method: "POST", body: JSON.stringify(data) }),
    actualizarUsuario: (id: string, data: Partial<{ name: string; active: boolean; password: string }>) =>
      requestTb(`/teamback/usuarios/${id}`, { method: "PATCH", body: JSON.stringify(data) }),

    // Portal del jugador (25/09/2026) -- autoservicio, requiere login de rol PLAYER.
    portal: {
      miCuenta: () => requestTb("/teamback/portal/mi-cuenta"),
      historial: () => requestTb("/teamback/portal/historial"),
      // Desglose por referido de una semana puntual (09/10/2026, pedido de Leo) -- mismo shape
      // que liquidacionIndividual del admin ({ player, liquidacion, referidos }), pero siempre
      // scopeado a uno mismo del lado del backend.
      liquidacionSemana: (weekStart: string) => requestTb(`/teamback/portal/liquidacion/${weekStart}`),
      avisos: () => requestTb("/teamback/portal/avisos"),
      marcarAvisosLeidos: (ids: string[]) => requestTb("/teamback/portal/avisos/leidos", { method: "POST", body: JSON.stringify({ ids }) }),
    },

    // Notificaciones push (13/10/2026, pedido de Leo) -- ver notifications.ts (lo usa el
    // jugador para suscribirse/desuscribirse) y las 4 acciones manuales del admin más abajo.
    push: {
      subscribe: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
        requestTb("/teamback/push/subscribe", { method: "POST", body: JSON.stringify(sub) }),
      unsubscribe: (endpoint: string) =>
        requestTb("/teamback/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint }) }),
      log: (params?: { tipo?: string; weekStart?: string }) => {
        const qs = new URLSearchParams();
        if (params?.tipo) qs.set("tipo", params.tipo);
        if (params?.weekStart) qs.set("weekStart", params.weekStart);
        const suffix = qs.toString() ? `?${qs.toString()}` : "";
        return requestTb(`/teamback/push/log${suffix}`);
      },
      notificarLiquidacionCerrada: (weekStart: string) =>
        requestTb("/teamback/push/notificar-liquidacion-cerrada", { method: "POST", body: JSON.stringify({ weekStart }) }),
      notificarLiquidacionPagada: (liquidacionId: string) =>
        requestTb(`/teamback/push/notificar-liquidacion-pagada/${liquidacionId}`, { method: "POST" }),
      notificarReferidosActivos: (weekStart: string) =>
        requestTb("/teamback/push/notificar-referidos-activos", { method: "POST", body: JSON.stringify({ weekStart }) }),
      broadcast: (titulo: string, mensaje: string, playerId?: string | null, imagenUrl?: string | null) =>
        requestTb("/teamback/push/broadcast", { method: "POST", body: JSON.stringify({ titulo, mensaje, playerId: playerId ?? null, imagenUrl: imagenUrl || null }) }),
      deleteLog: (id: string) => requestTb(`/teamback/push/log/${id}`, { method: "DELETE" }),
      // (13/10/2026, pedido de Leo: "podemos cargar nosotros la imagen?") -- sube el archivo al
      // backend, que lo manda a Vercel Blob y devuelve la URL pública ya lista para usar como
      // imagenUrl del aviso.
      subirImagen: (file: File) => {
        const form = new FormData();
        form.append("file", file);
        return requestFormTb("/teamback/push/upload-imagen", form) as Promise<{ url: string }>;
      },
    },
  },
};
