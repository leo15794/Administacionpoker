# Landing simple 1win (pre-lander para test A/B)

Pre-lander mobile-first: hero con CTA, beneficios, 3 pasos, bloque de juego responsable y botón fijo abajo. Todos los botones llevan al `1win-bridge`.
Mismo contenido para todos los visitantes (sin cloaking). Se identifica como sitio de afiliado independiente.

## Rutas

| Landing      | Idioma | Bridge                |
|--------------|--------|-----------------------|
| `/`          | es     | `/` (link universal)  |
| `/br`        | pt-BR  | `/br`                 |
| `/br-bonus`  | pt-BR  | `/br-bonus`           |

El botón reenvía al bridge todos los parámetros de la URL (`fbclid`, `utm_content`, etc.),
así el bridge sigue armando `sub1..sub4` igual que con el link directo.

URL del anuncio en Meta: `https://<dominio>/?utm_content={{ad.name}}` (Meta agrega `fbclid`).

## Tracking

- Píxel `1089915630582788` (dataset "win"): `PageView` al cargar y `Lead` al tocar el botón.
- Cada evento se manda también por la Conversions API desde `api/event.js` con el mismo `event_id`
  (Meta deduplica), sumando IP y user agent reales, `_fbp` y `_fbc`.
- El registro y el depósito siguen llegando por `1win-postback` (CompleteRegistration / Purchase).
  `Lead` acá significa "clic al registro", no registro.

## Deploy en Vercel

Proyecto **nuevo** en Vercel, separado del de la app (que reescribe todo a `/api`):

1. Import del repo, **Root Directory = `landing`**, Framework = Other, sin build command.
2. Environment Variables: `META_ACCESS_TOKEN` (obligatorio). Opcionales: `META_TEST_EVENT_CODE`
   para probar en Events Manager > Probar eventos, `META_PIXEL_ID`, `GRAPH_VERSION`.
3. Dominio propio recomendado (no `*.vercel.app`): verificarlo en Meta Business > Seguridad de la marca > Dominios.

## Pendiente

- Host del bridge confirmado: `1win-bridge.digiplayers.workers.dev`.
- Texto legal por país con datos reales de licencia (hoy solo +18 y "afiliado independiente").
- Si se quiere usar `_fbp`/IP/UA también en el postback de registro/FTD, hay que guardarlos del lado
  del bridge (no entran en los sub de 1win). Va en un PR aparte.
