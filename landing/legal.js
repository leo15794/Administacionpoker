// Pie legal + aviso de cookies, compartido por todas las rutas de la landing.
// No toca la ruleta, el pixel, la CAPI ni el bridge: solo reemplaza el contenido del <footer> y agrega un aviso abajo.
// El idioma sale de la ruta (/br y /br-bonus = pt, /en = en, el resto = es).
(function () {
  // Marca del operador en el pie (por defecto 1win; /1x pasa data-brand="1xBet").
  // data-brand="" = sin nombre de operador (texto generico).
  var bAttr = document.currentScript && document.currentScript.getAttribute('data-brand');
  var BRAND = bAttr === null ? '1win' : bAttr;
  var p = location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  var lang = (p === 'br' || p === 'br-bonus') ? 'pt' : (p === 'en' ? 'en' : 'es');
  var q = lang === 'es' ? '' : '?l=' + lang;

  var T = {
    es: {
      links: ['Privacidad', 'Términos', 'Cookies', 'Juego responsable'],
      age: 'Servicio solo para mayores de 18 años. Juega con responsabilidad.',
      guar: 'Ningún resultado está garantizado. Los bonos y promociones están sujetos a los <a href="/terminos">términos y condiciones</a> ' + (BRAND ? 'de ' + BRAND : 'del operador') + '.',
      meta: 'Este sitio no forma parte de Facebook, Instagram ni Meta Platforms, Inc. y no está respaldado por ellos. Facebook e Instagram son marcas de Meta Platforms, Inc.',
      aff: 'Sitio de afiliado independiente.',
      ck: 'Usamos cookies propias y de Meta para que el sitio funcione y para medir nuestra publicidad.',
      more: 'Más información', ok: 'Entendido'
    },
    pt: {
      links: ['Privacidade', 'Termos', 'Cookies', 'Jogo responsável'],
      age: 'Serviço apenas para maiores de 18 anos. Jogue com responsabilidade.',
      guar: 'Nenhum resultado é garantido. Bônus e promoções estão sujeitos aos <a href="/terminos?l=pt">termos e condições</a> ' + (BRAND ? 'da ' + BRAND : 'do operador') + '.',
      meta: 'Este site não faz parte do Facebook, Instagram ou Meta Platforms, Inc. e não é endossado por eles. Facebook e Instagram são marcas da Meta Platforms, Inc.',
      aff: 'Site afiliado independente.',
      ck: 'Usamos cookies próprios e da Meta para o funcionamento do site e para medir nossa publicidade.',
      more: 'Saiba mais', ok: 'Entendi'
    },
    en: {
      links: ['Privacy', 'Terms', 'Cookies', 'Responsible gambling'],
      age: '19+ only. Not available in Ontario. Play responsibly.',
      guar: 'No result is guaranteed. Bonuses and promotions are subject to ' + (BRAND ? BRAND + '’s' : 'the operator’s') + ' <a href="/terminos?l=en">terms and conditions</a>.',
      meta: 'This site is not part of Facebook, Instagram or Meta Platforms, Inc. and is not endorsed by them. Facebook and Instagram are trademarks of Meta Platforms, Inc.',
      aff: 'Independent affiliate site.',
      ck: 'We use our own and Meta cookies to run this site and measure our advertising.',
      more: 'Learn more', ok: 'Got it'
    }
  }[lang];
  var PAGES = ['/privacidad', '/terminos', '/cookies', '/juego-responsable'];

  var css = document.createElement('style');
  css.textContent =
    '.lg{position:relative;z-index:1;padding:8px 20px 18px;font-size:11px;line-height:1.5;color:#b3a8e0;max-width:520px;margin:0 auto;text-align:center}' +
    '.lg nav{display:flex;flex-wrap:wrap;justify-content:center;gap:4px 14px;margin-bottom:6px;font-size:12px}' +
    '.lg a{color:#d9d0ff}.lg p{margin:2px 0}.lg strong{color:#fff}' +
    '.ck{position:fixed;left:8px;right:8px;bottom:calc(8px + env(safe-area-inset-bottom));z-index:50;max-width:520px;margin:0 auto;display:flex;align-items:center;gap:10px;' +
    'padding:10px 10px 10px 14px;border-radius:14px;background:rgba(24,10,64,.96);border:1px solid rgba(195,184,239,.35);box-shadow:0 8px 24px rgba(0,0,0,.5);' +
    'font:400 12px/1.35 Inter,system-ui,sans-serif;color:#eee;text-align:left}' +
    '.ck a{color:#d9b3ff;font-weight:800}.ck button{flex:none;border:0;border-radius:10px;padding:10px 14px;background:#7c3aed;color:#fff;font:800 13px/1 Inter,system-ui,sans-serif;cursor:pointer}';
  document.head.appendChild(css);

  var f = document.querySelector('footer');
  if (f) {
    f.className = (f.className ? f.className + ' ' : '') + 'lg';
    f.innerHTML = '<nav>' + T.links.map(function (l, i) { return '<a href="' + PAGES[i] + q + '">' + l + '</a>'; }).join('') + '</nav>' +
      '<p><strong>' + T.age + '</strong></p><p>' + T.guar + '</p><p>' + T.meta + '</p><p>' + T.aff + '</p>';
  }

  var KEY = 'ck_ok';
  var seen = false;
  try { seen = localStorage.getItem(KEY) === '1'; } catch (e) {}
  if (seen) return;
  var b = document.createElement('div');
  b.className = 'ck'; b.setAttribute('role', 'region'); b.setAttribute('aria-label', 'Cookies');
  b.innerHTML = '<span>' + T.ck + ' <a href="/cookies' + q + '">' + T.more + '</a>.</span><button type="button">' + T.ok + '</button>';
  document.body.appendChild(b);
  // Reserva el alto del aviso abajo para que nunca tape el boton GIRAR ni el CTA.
  var pad = function () { document.body.style.paddingBottom = (b.offsetHeight + 16) + 'px'; };
  pad(); window.addEventListener('resize', pad);
  b.querySelector('button').addEventListener('click', function () {
    try { localStorage.setItem(KEY, '1'); } catch (e) {}
    window.removeEventListener('resize', pad);
    document.body.style.paddingBottom = '';
    b.remove();
  });
})();
