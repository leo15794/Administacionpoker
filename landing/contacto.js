// Botones flotantes de Telegram y WhatsApp (abajo a la derecha), compartidos por / /br /br-bonus /en y /bono.
// No tocan la ruleta, el Lead ni el bridge: el clic manda un evento Contact (content_name telegram|whatsapp) por pixel + CAPI.
// Se esconden mientras esta abierto el popup del bono y se ubican por encima del aviso de cookies.
(function () {
  var CHANNEL = 'onewinbono';
  var TG = 'https://t.me/' + CHANNEL;
  var WA = 'https://wa.link/uznqgt';

  var p = location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  var lang = (p === 'br' || p === 'br-bonus') ? 'pt' : (p === 'en' ? 'en' : 'es');
  var L = { es: ['Únete en Telegram', 'Escríbenos por WhatsApp', 'Ayuda'], pt: ['Entre no Telegram', 'Fale no WhatsApp', 'Ajuda'], en: ['Join on Telegram', 'Chat on WhatsApp', 'Help'] }[lang];

  var ua = navigator.userAgent || '';
  var isAndroid = /Android/i.test(ua);
  var isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var mobile = isAndroid || isIOS;
  var TG_APP = isAndroid
    ? 'intent://resolve?domain=' + CHANNEL + '#Intent;scheme=tg;package=org.telegram.messenger;S.browser_fallback_url=' + encodeURIComponent(TG) + ';end'
    : 'tg://resolve?domain=' + CHANNEL;

  var css = document.createElement('style');
  css.textContent =
    '.fab{position:fixed;right:calc(12px + env(safe-area-inset-right));bottom:calc(16px + env(safe-area-inset-bottom));z-index:55;display:flex;flex-direction:column;align-items:center;gap:10px;transition:bottom .2s,opacity .2s}' +
    '.fab .lb{font:900 13px/1 Inter,system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#1a0b4a;background:#fff;padding:7px 11px;border-radius:999px;box-shadow:0 4px 12px rgba(0,0,0,.4);white-space:nowrap;position:relative;margin-bottom:-2px}' +
    '.fab .lb:after{content:"";position:absolute;left:50%;bottom:-4px;margin-left:-4px;border:4px solid transparent;border-bottom:0;border-top-color:#fff}' +
    '.fab a{position:relative;overflow:hidden;width:68px;height:68px;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 18px rgba(0,0,0,.45),inset 0 0 0 2px rgba(255,255,255,.25);-webkit-tap-highlight-color:transparent}' +
    '.fab a:active{transform:scale(.92)}.fab svg{position:relative;z-index:1;width:38px;height:38px;display:block}' +
    '.fab .tg{background:#29a9eb}.fab .wa{background:#25d366}' +
    '.won .fab{opacity:0;pointer-events:none}' +
    '.fab a span{position:relative;z-index:1}' +
    '.fab a:before{content:"";position:absolute;top:0;bottom:0;left:-60%;width:40%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.55),transparent);transform:skewX(-20deg)}' +
    '@media (prefers-reduced-motion:no-preference){' +
      '.fab .tg{animation:fpt 1.8s ease-out infinite}.fab .wa{animation:fpw 1.8s ease-out .9s infinite}' +
      '.fab a:before{animation:fsh 3s ease-in-out infinite}.fab .wa:before{animation-delay:1.5s}' +
      '.fab .lb{animation:flb 1.8s ease-in-out infinite}' +
      '@keyframes fpt{0%{box-shadow:0 0 0 0 rgba(41,169,235,.75),0 6px 18px rgba(0,0,0,.45)}70%,100%{box-shadow:0 0 0 16px rgba(41,169,235,0),0 6px 18px rgba(0,0,0,.45)}}' +
      '@keyframes fpw{0%{box-shadow:0 0 0 0 rgba(37,211,102,.75),0 6px 18px rgba(0,0,0,.45)}70%,100%{box-shadow:0 0 0 16px rgba(37,211,102,0),0 6px 18px rgba(0,0,0,.45)}}' +
      '@keyframes fsh{0%,60%{left:-60%}100%{left:130%}}' +
      '@keyframes flb{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}' +
    '}' +
    '@media (max-width:379px){.fab{gap:8px}.fab .lb{font-size:12px;padding:6px 9px}.fab a{width:60px;height:60px}.fab svg{width:34px;height:34px}}' +
    '@media (min-width:600px){.fab{right:24px}.fab a{width:72px;height:72px}}';
  document.head.appendChild(css);

  var box = document.createElement('div');
  box.className = 'fab';
  box.innerHTML =
    '<span class="lb">' + L[2] + '</span>' +
    '<a class="tg" href="' + TG + '" rel="nofollow noopener" aria-label="' + L[0] + '" title="' + L[0] + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M2.6 11.2l17.4-6.7c.8-.3 1.5.2 1.2 1.4l-3 14c-.2 1-.8 1.2-1.6.8l-4.5-3.3-2.2 2.1c-.2.2-.4.4-.9.4l.3-4.6 8.4-7.6c.4-.3-.1-.5-.6-.2L6.8 14.1l-4.5-1.4c-1-.3-1-1 .3-1.5z"/></svg></a>' +
    '<a class="wa" href="' + WA + '" rel="nofollow noopener" aria-label="' + L[1] + '" title="' + L[1] + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.6 0-3.1-.4-4.4-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1-.7-.3-1.4-.7-2-1.3-.6-.5-1.1-1.1-1.4-1.8-.1-.2 0-.4.1-.5l.4-.5.3-.4v-.5l-.8-1.9c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.5.1-.7.3-.6.6-.9 1.4-.9 2.2 0 .9.4 1.8 1 2.6 1.1 1.6 2.5 2.8 4.2 3.5.5.2.9.3 1.3.4.5.1 1 .1 1.4 0 .5-.1 1.4-.6 1.6-1.1.2-.5.2-1 .1-1.1l-.6-.3z"/></svg></a>';
  // Si la pagina tiene #ayuda (landing "/"), los botones van en linea ahi, con texto, y no flotan.
  var slot = document.getElementById('ayuda');
  if (slot) {
    box.querySelector('.tg').insertAdjacentHTML('beforeend', '<span>Telegram</span>');
    box.querySelector('.wa').insertAdjacentHTML('beforeend', '<span>WhatsApp</span>');
    slot.appendChild(box);
  } else {
    document.body.appendChild(box);
  }

  // Por encima del aviso de cookies mientras este visible (legal.js lo agrega y lo saca al tocar "Entendido").
  function place() {
    if (slot) return;
    var ck = document.querySelector('.ck');
    box.style.bottom = ck ? 'calc(' + (ck.offsetHeight + 18) + 'px + env(safe-area-inset-bottom))' : '';
  }
  place();
  window.addEventListener('resize', place);
  if (window.MutationObserver) new MutationObserver(place).observe(document.body, { childList: true });

  // Evento Contact por pixel + CAPI (mismo event_id para deduplicar). /api/event ya acepta Contact.
  var params = new URLSearchParams(location.search);
  var fbclid = params.get('fbclid') || '';
  function cookie(n) { var m = document.cookie.match('(?:^|; )' + n + '=([^;]*)'); return m ? decodeURIComponent(m[1]) : ''; }
  function fbc() { return cookie('_fbc') || (fbclid ? 'fb.1.' + Date.now() + '.' + fbclid : ''); }
  var sent = {};
  function track(name) {
    if (sent[name]) return;
    sent[name] = true;
    var id = 'contact.' + ((window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now());
    try { if (window.fbq) fbq('track', 'Contact', { content_name: name }, { eventID: id }); } catch (e) {}
    var body = JSON.stringify({ event_name: 'Contact', event_id: id, event_source_url: location.href, fbp: cookie('_fbp'), fbc: fbc() });
    try { if (navigator.sendBeacon && navigator.sendBeacon('/api/event', new Blob([body], { type: 'application/json' }))) return; } catch (e) {}
    try { fetch('/api/event', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }); } catch (e) {}
  }

  box.querySelector('.tg').addEventListener('click', function (e) {
    e.preventDefault();
    track('telegram');
    setTimeout(function () {
      if (!mobile) { window.open(TG, '_blank', 'noopener'); return; }
      // Intenta abrir la app; si a los 1,6 s la pagina sigue visible, va al t.me (que ofrece abrir o instalar Telegram).
      var t = setTimeout(function () { if (!document.hidden) location.href = TG; }, 1600);
      document.addEventListener('visibilitychange', function () { if (document.hidden) clearTimeout(t); }, { once: true });
      location.href = TG_APP;
    }, 150);
  });
  box.querySelector('.wa').addEventListener('click', function (e) {
    e.preventDefault();
    track('whatsapp');
    setTimeout(function () {
      if (!mobile) window.open(WA, '_blank', 'noopener'); else location.href = WA;
    }, 150);
  });
})();
