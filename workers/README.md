# Cloudflare Workers (Epicbet / SISU)

Codigo traido desde Cloudflare el 2026-10-19 (sin cambios de logica, solo reformateado).

- `epicbet-bridge`: clic de Meta -> arma `afp` -> redirige a SISU.
- `epicbet-postback`: postback de SISU (registro/deposito) -> Meta CAPI.

Ambos deben mantenerse sincronizados: si cambia el formato de `afp` en el bridge,
se actualiza la extraccion de `fbc` en el postback.

- `1win-postback`: postback global de 1win -> Meta CAPI (o RichAds si `sub1` empieza con `ra.`).
- `1win-bridge`: clic del anuncio -> arma `sub1..sub4` -> redirige (302) a 1win. Rutas: `/` = link general (`DEST_URL`),
  `/br` = Brasil (p=vnxp), `/br-bonus` = Brasil con bono (p=9cal); otra ruta = 404. Todas usan el mismo postback.

Ambos deben mantenerse sincronizados: si cambia el formato de los `sub` en el bridge, se actualiza el postback
y la URL del postback cargada en 1win.

### 1win-bridge (puente de clic)

1win corta cada sub a 128 caracteres y el `fbclid` mide 150-190, por eso va repartido:

- `sub1` = `<utm_content>_<ms del clic>` (o `<utm_content>_noclid_<ms>` si no hay fbclid). El nombre se limpia a
  letras, numeros, `-` y `_`, maximo 60 caracteres.
- `sub2`, `sub3`, `sub4` = el fbclid en trozos de 100 caracteres.

El postback rearma `fbc = fb.1.<ms>.<sub2+sub3+sub4>`. Redireccion simple: todos los visitantes van al mismo
destino, sin logica por bot ni revisor.

- Variable: `DEST_URL` (link general de 1win).
- URL del anuncio en Meta: `https://1win-bridge.<subdominio>.workers.dev/?utm_content={{ad.name}}` (Meta agrega `fbclid` solo).
- Prueba: abrir esa URL con `&fbclid=PRUEBA123` y mirar que redirija con `sub1` y `sub2` en la query.
- El link de 1win tiene que ser de la MISMA cuenta que tiene configurado el Postback global; si no, el postback no llega.

### Datos del clic para Meta (bridge + postback, misma base D1)

Con solo el fbc Meta une pocos registros al anuncio. Por eso, en cada clic el bridge guarda en D1 (tabla `clicks`,
clave `sub1`) la IP y el navegador (user agent) del usuario, el `fbc` (cookie `_fbc` o armado con el fbclid), el
`fbp` si la landing lo pasa en la URL (`?fbp=...&fbc=...`) y la pagina de origen. Cuando llega el registro, el
postback busca ese `sub1` y manda todo a Meta como evento `website` con `event_source_url`. Los clics se borran a
los 30 dias. Si no hay D1 o falla, la redireccion y el postback siguen funcionando igual.

Los registros **sin `sub1`** no pasaron por el bridge (otro trafico del link de afiliado): por defecto ya no se
mandan a Meta (quedan en D1 con `outcome = 'sin_sub1'`). Para volver a mandarlos: variable `SEND_WITHOUT_SUB1=1`.

### 1win-postback: puesta en marcha

1. Cargar secrets en Cloudflare: `META_ACCESS_TOKEN` y `POSTBACK_SECRET` (cualquier texto largo y aleatorio).
2. En `wrangler.toml` confirmar `META_PIXEL_ID` y `CURRENCY` (moneda en la que 1win manda `{amount}`).
3. En 1win Partners, Perfil > Postback global, pegar (cambiando `<subdominio>` y `TU_SECRETO`).
   **Tiene que incluir `sub2`, `sub3` y `sub4`**, si no se pierde el fbc:

```
https://1win-postback.<subdominio>.workers.dev/?key=TU_SECRETO&sub1={sub1}&sub2={sub2}&sub3={sub3}&sub4={sub4}&event={event}&amount={amount}&country={country}&user_id={user_id}&tx={transaction_id}&ts={date}
```

4. Probar sin tocar produccion: mandar un evento falso con `test_event_code` (sale en Events Manager > Probar eventos):

```bash
curl "https://1win-postback.<subdominio>.workers.dev/?key=TU_SECRETO&event=registration&sub1=Prueba_1700000000000&sub2=CLICKTEST&country=PE&user_id=prueba1&tx=prueba-1&test_event_code=TEST12345"
```

5. Los valores reales de `{event}` quedan en los logs y en D1 (`evento desconocido` / `meta_ok`). Si 1win usa otros
   nombres, definir `EVENT_MAP`.

### 1win-postback: como trata cada dato

- **Fecha (`ts={date}`)**: acepta milisegundos, segundos o fecha en texto. Si falta, no se entiende, o cae a mas
  de 7 dias atras (Meta no lo acepta), se usa la hora actual y queda anotado en `time_note`.
- **Deduplicacion**: `event_id` = `{transaction_id}`. Si 1win no lo manda, se arma uno estable con
  usuario + evento + fecha, asi un reintento del mismo postback no cuenta doble.
- **Errores de Meta**: si Meta esta caido (5xx) o limita (429) se responde 502 para que 1win reintente. Si Meta
  rechaza el dato (4xx), reintentar no sirve: se responde 200 y el error queda guardado.
- **Moneda**: `CURRENCY` (default USD) o `CURRENCY_MAP` (JSON por pais, ej. `{"PE":"PEN","BR":"BRL"}`).
  1win no manda la moneda: confirmarla con 1win antes de usar valores u optimizar por ROAS.
- **Primer deposito vs recargas**: por defecto `deposit`, `first_deposit` y `ftd` van todos a `Purchase`. Cuando
  1win confirme que valores manda, separar con `EVENT_MAP`, por ejemplo
  `{"registration":"CompleteRegistration","first_deposit":"Purchase","ftd":"Purchase","deposit":"Recarga"}`.
  `Recarga` llega a Meta como evento personalizado, con valor y moneda. En RichAds, todo lo que no es registro va
  como `conversion1`.

### 1win-postback: guardar cada postback en D1 (opcional)

Sin esto solo quedan los logs de Observability. Con D1 queda una fila por postback (tambien los eventos
desconocidos y los errores de Meta) para auditar cuando haga falta. Entra de sobra en el plan gratis.

```bash
cd workers/1win-postback
npx wrangler d1 create 1win-postbacks            # devuelve un database_id
# pegar ese id en wrangler.toml y descomentar el bloque [[d1_databases]]
npx wrangler d1 execute 1win-postbacks --remote --file=schema.sql
npx wrangler deploy
# consultar:
npx wrangler d1 execute 1win-postbacks --remote --command "SELECT received_at, outcome, raw_event, amount, tx FROM postbacks ORDER BY id DESC LIMIT 20"
```

El bridge usa la misma base: en el panel de 1win-bridge, Settings > Bindings, agregar D1 `DB` = `1win-postbacks`.

## Deploy

```bash
cd workers/epicbet-postback
npx wrangler deploy
```

Requiere `wrangler login` o un `CLOUDFLARE_API_TOKEN` con permiso de edicion de Workers.
Los secrets `META_PIXEL_ID` y `META_ACCESS_TOKEN` ya existen en Cloudflare; `wrangler deploy`
no los borra. Nunca commitear tokens.
