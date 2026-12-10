// Copia server-side (Conversions API) de los eventos del pixel de la landing.
// El navegador manda el mismo event_id que uso en fbq(), asi Meta deduplica pixel + CAPI.
// Aca se agregan IP y user agent reales, que mejoran la calidad de coincidencia.
//
// Variables de entorno (Vercel > Settings > Environment Variables):
//   META_ACCESS_TOKEN     obligatorio. Token de la Conversions API del dataset. Nunca va al cliente ni al repo.
//   META_PIXEL_ID         opcional. Default: dataset "win".
//   META_TEST_EVENT_CODE  opcional. Si esta, los eventos salen en Events Manager > Probar eventos.
//   GRAPH_VERSION         opcional. Default v21.0 (igual que los workers de postback).

const DEFAULT_PIXEL_ID = '1677437227204912';
const ALLOWED_EVENTS = new Set(['PageView', 'Lead', 'Contact']);

function clean(value, max, pattern) {
  if (typeof value !== 'string') return '';
  const v = value.trim().slice(0, max);
  return pattern && !pattern.test(v) ? '' : v;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false });
  }
  const token = process.env.META_ACCESS_TOKEN;
  if (!token) return res.status(500).json({ ok: false, error: 'falta META_ACCESS_TOKEN' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const eventName = clean(body.event_name, 40);
  const eventId = clean(body.event_id, 100, /^[A-Za-z0-9._-]+$/);
  if (!ALLOWED_EVENTS.has(eventName) || !eventId) return res.status(400).json({ ok: false });

  // Solo se acepta como URL de origen una pagina de este mismo host.
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  let sourceUrl = '';
  try {
    const u = new URL(clean(body.event_source_url, 2000));
    if (u.host === host) sourceUrl = u.toString();
  } catch {}
  if (!sourceUrl) return res.status(400).json({ ok: false });

  const ip = String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || '').split(',')[0].trim();
  const userData = {
    client_ip_address: ip || undefined,
    client_user_agent: clean(req.headers['user-agent'] || '', 500) || undefined,
    fbp: clean(body.fbp, 200, /^fb\.\d\.\d+\.\d+$/) || undefined,
    fbc: clean(body.fbc, 500, /^fb\.\d\.\d+\.[A-Za-z0-9_-]+$/) || undefined,
  };

  const payload = {
    data: [{
      event_name: eventName,
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId,
      action_source: 'website',
      event_source_url: sourceUrl,
      user_data: userData,
    }],
  };
  if (process.env.META_TEST_EVENT_CODE) payload.test_event_code = process.env.META_TEST_EVENT_CODE;

  const pixelId = process.env.META_PIXEL_ID || DEFAULT_PIXEL_ID;
  const version = process.env.GRAPH_VERSION || 'v21.0';
  try {
    const r = await fetch(`https://graph.facebook.com/${version}/${pixelId}/events?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = await r.json().catch(() => ({}));
    console.log(JSON.stringify({ eventName, eventId, status: r.status, hasFbp: !!userData.fbp, hasFbc: !!userData.fbc, error: result.error && result.error.message }));
    return res.status(r.ok ? 200 : 502).json({ ok: r.ok });
  } catch (e) {
    console.log(JSON.stringify({ eventName, eventId, error: String(e) }));
    return res.status(502).json({ ok: false });
  }
}
