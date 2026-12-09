// 1win-bridge: recibe el clic del anuncio de Meta, arma los sub y redirige al link de 1win.
// Es una redireccion simple y transparente: todos los visitantes van al mismo destino.
// (No hace deteccion de bots, revisores ni user agents; no muestra contenido distinto a nadie.)
//
// 1win CORTA cada sub a 128 caracteres y el fbclid de Meta mide 150-190, por eso va repartido:
//   sub1 = [<AdName>_]<ms>        (o [<AdName>_]noclid_<ms> si no hay fbclid)
//   sub2 = fbclid[0..100)   sub3 = fbclid[100..200)   sub4 = fbclid[200..300)
// El postback rearma el fbc: fb.1.<ms>.<sub2+sub3+sub4>
// IMPORTANTE: si cambia este formato, hay que actualizar 1win-postback y la URL del postback de 1win
// (tiene que incluir sub2, sub3 y sub4).
//
// Variables (wrangler.toml / panel de Cloudflare):
//   DEST_URL  link de 1win al que se redirige (con ?p=...). Default abajo.
// Binding opcional:
//   DB        la misma base D1 que 1win-postback (1win-postbacks). Si esta, se guarda por cada clic
//             (clave = sub1) la IP, el navegador (user agent), fbc, fbp y la pagina de origen, para que el
//             postback se los mande a Meta con el registro. Se guardan 30 dias y despues se borran.
//             Si no hay DB o falla, la redireccion sigue igual (nunca se frena al usuario).

const DEFAULT_DEST = 'https://r1wqqtz.com/?open=register&p=dln1t';
const CHUNK = 100;
const KEEP_DAYS = 30;
const FBP_RE = /^fb\.\d\.\d{10,13}\.\d+$/;
const FBC_RE = /^fb\.\d\.\d{10,13}\..+$/;
// Pagina de origen por defecto (la landing de Vercel); Meta la pide para eventos 'website'.
const DEFAULT_SOURCE = 'https://landing-1win.vercel.app/';

// Guarda los datos del clic en D1 sin demorar la redireccion.
function saveClick(env, ctx, request, url, sub1, fbclid, ms) {
  if (!env.DB) return;
  const p0 = url.searchParams.get('fbp') || '';
  const c0 = url.searchParams.get('fbc') || '';
  const fbp = FBP_RE.test(p0) ? p0 : null;
  // fbc: la cookie _fbc que manda la landing, y si no hay, armado con el fbclid y el momento del clic.
  const fbc = FBC_RE.test(c0) ? c0 : fbclid ? 'fb.1.' + ms + '.' + fbclid : null;
  const ip = request.headers.get('CF-Connecting-IP') || null;
  const ua = (request.headers.get('User-Agent') || '').slice(0, 500) || null;
  let source = DEFAULT_SOURCE;
  const ref = request.headers.get('Referer');
  if (ref) { try { const r = new URL(ref); if (r.protocol === 'https:') source = r.origin + r.pathname; } catch (_) {} }
  const now = new Date(ms).toISOString();
  const work = env.DB.prepare(
    'INSERT OR REPLACE INTO clicks (sub1, created_at, fbc, fbp, ip, ua, source_url) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(sub1, now, fbc, fbp, ip, ua, source).run()
    .then(() => {
      // Limpieza de vez en cuando (1 de cada 50 clics): borra los clics de mas de 30 dias.
      if (Math.random() < 0.02) {
        const limit = new Date(ms - KEEP_DAYS * 86400e3).toISOString();
        return env.DB.prepare('DELETE FROM clicks WHERE created_at < ?').bind(limit).run();
      }
    })
    .catch((e) => console.error('d1_click_error', e.message));
  if (ctx && ctx.waitUntil) ctx.waitUntil(work);
}
// Destinos por ruta: "/" = link general (DEST_URL), "/br" y "/br-bonus" = Brasil. Ruta desconocida = 404 (no se redirige a otro pais).
const ROUTES = {
  br: 'https://r1wclcs.com/?open=register&p=vnxp',
  'br-bonus': 'https://r1wclcs.com/?open=register&p=9cal',
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const fbclid = url.searchParams.get('fbclid') || '';
    // Solo letras, numeros, guion y guion bajo: el nombre viaja dentro de sub1 y 1win lo repite en el postback.
    const adName = (url.searchParams.get('utm_content') || '').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 60);
    const ms = Date.now();

    let sub1 = fbclid ? String(ms) : 'noclid_' + ms;
    if (adName) sub1 = adName + '_' + sub1;

    const route = url.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
    if (route && !ROUTES[route]) return new Response('Not found', { status: 404 });
    let dest;
    try {
      dest = new URL(route ? ROUTES[route] : env.DEST_URL || DEFAULT_DEST);
    } catch (_) {
      return new Response('DEST_URL invalida', { status: 500 });
    }
    dest.searchParams.set('sub1', sub1);
    if (fbclid) {
      for (let i = 0; i < 3; i++) {
        const part = fbclid.slice(i * CHUNK, (i + 1) * CHUNK);
        if (part) dest.searchParams.set('sub' + (i + 2), part);
      }
    }

    saveClick(env, ctx, request, url, sub1, fbclid, ms);
    return Response.redirect(dest.toString(), 302);
  },
};
