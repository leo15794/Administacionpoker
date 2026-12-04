// 1win-postback (v3). Basado en epicbet-postback.
// Recibe el postback global de 1win y lo manda a Meta CAPI (y a RichAds si el sub1 es ra.*).
//
// URL a pegar en 1win (Perfil > Postback global), cambiando <subdominio> y TU_SECRETO.
// TIENE que llevar sub2, sub3 y sub4: ahi viaja el fbclid repartido por 1win-bridge.
//   https://1win-postback.<subdominio>.workers.dev/?key=TU_SECRETO&sub1={sub1}&sub2={sub2}&sub3={sub3}&sub4={sub4}&event={event}&amount={amount}&country={country}&user_id={user_id}&tx={transaction_id}&ts={date}
//
// Secrets: META_ACCESS_TOKEN, POSTBACK_SECRET
// Variables (no secretas, ver wrangler.toml):
//   META_PIXEL_ID  (default abajo)
//   CURRENCY       moneda de {amount} (default USD; 1win no manda la moneda en el postback)
//   CURRENCY_MAP   JSON opcional por pais, ej {"PE":"PEN","BR":"BRL"}; pisa a CURRENCY segun {country}
//   EVENT_MAP      JSON opcional que reemplaza al mapa de abajo. Para separar el primer deposito de
//                  las recargas: {"registration":"CompleteRegistration","first_deposit":"Purchase","deposit":"Recarga"}
//   ACTION_SOURCE  default 'other'
// Binding opcional:
//   DB             base D1 donde se guarda cada postback (ver schema.sql y README). Sin DB no se guarda nada.
//
// IMPORTANTE: los valores reales de {event} NO estan confirmados. Los eventos desconocidos NO se
// mandan a Meta: se registran (logs y D1) con el valor crudo y se responde ignored:true.

const DEFAULT_EVENT_MAP = {
  // ajustar cuando 1win confirme los valores de {event}
  registration: 'CompleteRegistration',
  reg: 'CompleteRegistration',
  deposit: 'Purchase',
  first_deposit: 'Purchase',
  ftd: 'Purchase',
};

// Pixel ID (no es secreto). Se puede pisar con env.META_PIXEL_ID.
const DEFAULT_PIXEL_ID = '1089915630582788';

// Meta acepta eventos de hasta 7 dias atras. Un poco de margen hacia adelante por relojes desfasados.
const MAX_AGE_SEC = 7 * 24 * 3600;
const MAX_FUTURE_SEC = 10 * 60;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Convierte {date} a segundos Unix. Acepta ms, segundos o una fecha en texto.
// Si falta, no se entiende o cae fuera de lo que Meta acepta, usa "ahora" y lo avisa en `note`.
export function parseEventTime(raw, nowSec) {
  if (!raw) return { time: nowSec, note: 'sin_fecha' };
  let sec = NaN;
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    if (n > 1e12) sec = Math.floor(n / 1000); // milisegundos
    else if (n > 1e9) sec = n; // segundos
  } else {
    const ms = Date.parse(raw.includes('T') ? raw : raw.replace(' ', 'T'));
    if (Number.isFinite(ms)) sec = Math.floor(ms / 1000);
  }
  if (!Number.isFinite(sec)) return { time: nowSec, note: 'fecha_invalida' };
  if (sec > nowSec + MAX_FUTURE_SEC || sec < nowSec - MAX_AGE_SEC) return { time: nowSec, note: 'fecha_fuera_de_rango' };
  return { time: sec, note: null };
}

// Guarda el postback en D1 si hay binding DB. Nunca rompe la respuesta: si falla, solo lo loguea.
function store(env, ctx, row) {
  if (!env.DB) return;
  const p = env.DB.prepare(
    `INSERT INTO postbacks (received_at, outcome, raw_event, event_name, event_id, tx, sub1, has_fbc,
       country, amount, currency, user_hash, event_time, time_note, meta_status, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      new Date().toISOString(),
      row.outcome,
      row.rawEvent ?? null,
      row.eventName ?? null,
      row.eventId ?? null,
      row.tx ?? null,
      row.sub1 ?? null,
      row.hasFbc ? 1 : 0,
      row.country ?? null,
      row.amount ?? null,
      row.currency ?? null,
      row.userHash ?? null,
      row.eventTime ?? null,
      row.timeNote ?? null,
      row.metaStatus ?? null,
      row.detail ? String(row.detail).slice(0, 2000) : null
    )
    .run()
    .catch((e) => console.error('d1_error', e.message));
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      // 1win manda el texto "null" cuando un macro esta vacio (ej. sub4=null, tx=null): se trata como vacio.
      const q = { get: (k) => { const v = url.searchParams.get(k); return v === 'null' || v === 'undefined' ? null : v; } };

      // Autenticacion simple: el endpoint es publico, sin esto cualquiera puede inyectar eventos.
      // (Los 401 no se guardan en D1 para que nadie pueda llenar la base desde afuera.)
      if (!env.POSTBACK_SECRET || q.get('key') !== env.POSTBACK_SECRET) {
        return json({ ok: false, error: 'unauthorized' }, 401);
      }

      const sub1 = q.get('sub1') || '';
      const rawEvent = (q.get('event') || '').toLowerCase().trim();
      const amountRaw = q.get('amount');
      const amountParsed = amountRaw ? parseFloat(amountRaw) : 0;
      const amount = Number.isFinite(amountParsed) ? amountParsed : 0;
      const country = q.get('country') || '';
      const userId = q.get('user_id') || '';
      const tx = q.get('tx') || '';
      const tsRaw = (q.get('ts') || '').trim();
      const testCode = q.get('test_event_code');
      const row = { rawEvent, tx, sub1, country, amount };

      let map = DEFAULT_EVENT_MAP;
      if (env.EVENT_MAP) {
        try { map = JSON.parse(env.EVENT_MAP); } catch (_) { console.error('EVENT_MAP invalido, uso el default'); }
      }
      const eventName = map[rawEvent];
      if (!eventName) {
        console.log('evento desconocido', JSON.stringify({ rawEvent, amountRaw, country, tx, hasSub1: !!sub1 }));
        store(env, ctx, { ...row, outcome: 'ignored', detail: url.search.replace(/key=[^&]*/, 'key=***') });
        return json({ ok: true, ignored: true, reason: 'unmapped_event', event: rawEvent });
      }
      row.eventName = eventName;

      // Moneda: CURRENCY_MAP (JSON por pais) y si no, CURRENCY.
      // IMPORTANTE: 1win no manda la moneda; confirmar con 1win en que moneda llega {amount}.
      let currency = env.CURRENCY || 'USD';
      if (env.CURRENCY_MAP && country) {
        try {
          const byCountry = JSON.parse(env.CURRENCY_MAP);
          currency = byCountry[country.toUpperCase()] || currency;
        } catch (_) { console.error('CURRENCY_MAP invalido, uso CURRENCY'); }
      }
      row.currency = currency;

      // RichAds (mismo prefijo que epicbet-postback). En la campaña de RichAds el link de 1win lleva
      // sub1=ra.1.0.[CLICK_ID]; RichAds reemplaza [CLICK_ID] y aca se toma todo lo que va despues del 3er punto.
      // Registro -> action=conversion ("Main conversion"); deposito -> action=conversion1 ("Approved Conversion").
      if (sub1.startsWith('ra.')) {
        const clickId = sub1.split('.').slice(3).join('.');
        const action = eventName === 'CompleteRegistration' ? 'conversion' : 'conversion1';
        const r = await fetch(
          'https://us.ahows.co/log?action=' + action + '&key=' + encodeURIComponent(clickId) + '&price=' + amount
        );
        console.log('richads', JSON.stringify({ eventName, rawEvent, action, status: r.status, tx, country }));
        store(env, ctx, { ...row, outcome: 'richads', metaStatus: r.status, detail: action });
        return json({ ok: true, eventName, sentTo: 'richads', action, status: r.status });
      }

      // Meta CAPI
      const userData = {};
      // 1win corta cada sub a 128 caracteres: el bridge reparte el fbclid en sub2+sub3+sub4 y deja el
      // momento del clic (ms) al final de sub1. Se rearma aca: fb.1.<ms>.<fbclid>.
      const fbclid = ['sub2', 'sub3', 'sub4'].map((k) => q.get(k) || '').join('');
      const msMatch = sub1.match(/(\d{12,})$/);
      if (fbclid && msMatch) {
        userData.fbc = 'fb.1.' + msMatch[1] + '.' + fbclid;
      } else {
        // Formato anterior (fbc completo dentro de sub1, con o sin corchetes).
        const legacy = sub1.match(/fb\.\d+\.\d+\..+$/);
        if (legacy) userData.fbc = legacy[0];
      }
      if (userId) userData.external_id = await sha256(userId);
      if (country) userData.country = await sha256(country.toLowerCase());
      row.hasFbc = !!userData.fbc;
      row.userHash = userData.external_id;

      const nowSec = Math.floor(Date.now() / 1000);
      const { time: eventTime, note: timeNote } = parseEventTime(tsRaw, nowSec);
      if (timeNote) console.log('event_time', JSON.stringify({ timeNote, tsRaw, tx }));
      row.eventTime = eventTime;
      row.timeNote = timeNote;

      // event_id: Meta deduplica eventos con el mismo nombre + event_id. Se usa el transaction_id;
      // si 1win no lo manda, se arma uno estable con usuario + evento + fecha para que un reintento
      // del mismo postback no cuente doble.
      let eventId = tx || undefined;
      if (!eventId && userId) eventId = 'h_' + (await sha256(userId + '|' + rawEvent + '|' + tsRaw)).slice(0, 32);
      row.eventId = eventId;

      // Valor y moneda: en Purchase siempre, y en cualquier otro evento que traiga monto
      // (por ejemplo una recarga mapeada a un evento personalizado con EVENT_MAP).
      const withValue = eventName === 'Purchase' || amount > 0;

      const payload = {
        data: [{
          event_name: eventName,
          event_time: eventTime,
          event_id: eventId,
          // Un postback servidor a servidor no tiene IP ni user agent del usuario, asi que
          // 'website' (que los exige) no aplica. Configurable por si Events Manager sugiere otro.
          action_source: env.ACTION_SOURCE || 'other',
          user_data: userData,
          custom_data: withValue ? { currency, value: amount } : {},
        }],
      };
      if (testCode) payload.test_event_code = testCode;

      const pixelId = env.META_PIXEL_ID || DEFAULT_PIXEL_ID;
      const metaUrl =
        `https://graph.facebook.com/v21.0/${pixelId}/events?access_token=${env.META_ACCESS_TOKEN}`;
      const res = await fetch(metaUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const metaText = await res.text();
      let metaResult;
      try { metaResult = JSON.parse(metaText); } catch (_) { metaResult = { raw: metaText.slice(0, 500) }; }

      if (!res.ok) {
        console.error('meta_error', JSON.stringify({ eventName, rawEvent, tx, status: res.status, metaResult }));
        store(env, ctx, { ...row, outcome: 'meta_error', metaStatus: res.status, detail: JSON.stringify(metaResult) });
        // Solo se pide reintento (502) si el fallo es pasajero: Meta caido (5xx) o limite de pedidos (429).
        // Un 4xx (dato rechazado) va a fallar igual en cada reintento: se responde 200 y queda registrado.
        const retry = res.status >= 500 || res.status === 429;
        return json({ ok: false, eventName, metaStatus: res.status, metaResult }, retry ? 502 : 200);
      }
      console.log(
        'meta_ok',
        JSON.stringify({ eventName, rawEvent, tx, country, hasFbc: row.hasFbc, amount, currency, timeNote })
      );
      store(env, ctx, { ...row, outcome: 'meta_ok', metaStatus: res.status });
      return json({ ok: true, eventName, country, hasFbc: row.hasFbc, metaResult });
    } catch (err) {
      console.error('error', err.message);
      return json({ ok: false, error: err.message }, 500);
    }
  },
};
