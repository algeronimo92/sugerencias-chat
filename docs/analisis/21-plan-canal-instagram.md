# 21. Plan: canal de mensajes directos de Instagram

Fecha: 2026-12-11. Estado: fases 1 y 2 implementadas en la rama `claude/feat-canal-instagram-49ff1a`
(sin publicar); el envío está sin probar contra Meta (§4, "Riesgos a verificar"); fase 3
fuera del alcance (a investigar).

## 1. Objetivo

Que el equipo reciba y responda los DM de la cuenta profesional de Instagram del negocio
desde la misma bandeja que WhatsApp, sobre el mismo lead.

Decisión previa (no se discute acá): **Instagram API with Unified Login**. Se construye sobre
Facebook Login for Business con un `config_id` propio ("Instagram Login Compatible"),
devuelve un token de *Business Integration System User* del portfolio del cliente y no
necesita página de Facebook.

## 2. Lo confirmado en la documentación de Meta (2026-12-11)

Fuentes: `developers.facebook.com/documentation/instagram-platform/` (`llms.txt`,
`instagram-api-with-unified-login/{get-started,authentication,permissions}`,
`webhooks/{setup,fields,examples}`, `instagram-api-with-instagram-login/messaging-api`)
y `business-messaging/instagram-messaging/{webhooks,features/send-message}`.

| Tema | Confirmado | Sin confirmar |
|---|---|---|
| Login | `FB.login` con `config_id`, `response_type=code`. El `code` se cambia en `GET graph.facebook.com/v27.0/oauth/access_token` con App ID/Secret de la app Meta (el mismo `_exchange_code` de WhatsApp). | — |
| Cuenta | `GET /me/assigned_instagram_accounts?fields=id,username` con el token (pide `instagram_basic`). `/me` devuelve el system user, no la cuenta. | — |
| Suscripción | `POST graph.facebook.com/v27.0/<IG_ID>/subscribed_apps` con `subscribed_fields=messages,...` y el token. Responde `{"success": true}`. | — |
| Webhook | `object = "instagram"`. Los mensajes llegan en `entry[].messaging[]` (no en `changes[]`): `sender.id` (IGSID), `recipient.id` (cuenta), `timestamp` en ms, `message.{mid,text,attachments[],is_echo,is_deleted,reply_to}`, `read`, `reaction`, `postback`, `referral`. `entry[].id` es la cuenta profesional. Firma `X-Hub-Signature-256` con el App Secret de la misma app; verificación GET con `hub.*`. | Ejemplo literal de mensaje con Unified Login (la doc solo lo muestra genérico). |
| Envío de DM | Con token de página: `POST graph.facebook.com/<ver>/me/messages`. Con token de Instagram Login: `POST graph.instagram.com/<ver>/<IG_ID>/messages`. | **El endpoint con el token de Unified Login.** La doc dice que todo va a `graph.facebook.com` con el id de la cuenta en la ruta: lo más probable es `POST graph.facebook.com/v27.0/<IG_ID>/messages`. Se prueba en la fase 2 con la cuenta de DermicaPro antes de construir encima. |
| Ventana | 24 h estándar; hasta 7 días tras un anuncio Click-to-Direct; 7 días con la etiqueta *Human Agent*. | Nombre exacto del parámetro de la etiqueta y del permiso de App Review con Unified Login. |
| Perfil del remitente | Con Instagram Login: `GET graph.instagram.com/<IGSID>?fields=name,username,profile_pic`. Requiere que la persona haya escrito. | Host y token con Unified Login. La fase 1 lo intenta en `graph.facebook.com` y, si falla, sigue sin nombre. |
| Adjuntos | Imagen png/jpeg 8 MB; audio/video/pdf 25 MB. Las URL de `attachments[].payload.url` son de CDN y caducan. | Rate limits de mensajería. |

Acceso: con acceso estándar solo funciona con personas con rol en la app (sirve para
DermicaPro, cuyo dueño es el de la app). Producción para otros negocios pide revisión de la
app con `instagram_basic` e `instagram_manage_messages`, acceso avanzado y la verificación del negocio de CliniVentas.

## 3. Decisiones de modelo

### 3.1 Ruteo del webhook: tabla `public.instagram_connections`

El webhook llega antes de conocer el negocio. WhatsApp rutea por `phone_number_id` en
`public.whatsapp_connections`. Para Instagram se crea una tabla hermana en el plano de control:

```
public.instagram_connections(
  id uuid PK, organization_id uuid FK organizations ON DELETE CASCADE,
  instagram_account_id text UNIQUE NOT NULL, username text,
  status text CHECK IN ('active','disabled'), created_at, updated_at)
```

Se descartó guardar la cuenta en `whatsapp_connections.phone_number_id` con
`provider='instagram'`: funcionaría sin DDL, pero cada consulta de WhatsApp tendría que
recordar filtrar por proveedor (el resolver por WABA ya no lo hace) y el nombre de la columna
mentiría. La tabla va a `CONTROL_READ_TABLES`, como su hermana.

### 3.2 Credenciales por negocio: `app_settings`

Como `meta_access_token`: `instagram_access_token` (secreta), `instagram_account_id` e
`instagram_username`, grupo `instagram`. El `config_id` de Instagram es de la plataforma:
`meta_instagram_config_id` en `platform_settings`, junto al de WhatsApp.

### 3.3 Identidad del lead: `whatsapp_identities` con `kind = 'igsid'`

El IGSID es el identificador de la persona *para esta cuenta* (como el BSUID de WhatsApp es
por negocio). Se agrega como un tipo más de alias del lead: `kind IN ('wa_id','user_id','igsid')`,
y `phone_number_id` guarda la cuenta de Instagram por la que se vio. Así se reutiliza todo
`resolve_whatsapp_identity`: el lock por alias, la creación del lead, el reparto automático
de vendedor y el `UNIQUE (kind, identifier)`.

Consecuencias aceptadas:
- Una persona que escribe por los dos canales queda, al principio, como **dos leads**: Meta no
  da ningún dato que una el IGSID con el teléfono. Unirlos es una acción manual (fase 2:
  "vincular con el lead de WhatsApp", que mueve el alias `igsid`).
- El nombre de la tabla queda corto ("identidades de Meta"). Renombrarla es un traslado
  aparte, sin cambio de comportamiento, si algún día molesta.

### 3.4 Mensajes: `wsp_messages.channel`

Una columna `channel text NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp','instagram'))`.
Se descartó una tabla aparte: el hilo, la paginación, el último mensaje del lead (trigger
`bump_lead_last_message_at`), las reacciones, fijados, notas y búsqueda ya funcionan sobre
`wsp_messages`, y un lead con los dos canales debe ver un solo hilo. El `DEFAULT` hace que el
color viejo de un deploy blue-green siga insertando WhatsApp sin conocer la columna, y en
PostgreSQL ≥ 11 agregarla no reescribe la tabla.

- `wa_message_id` guarda el `mid` de Instagram. El índice único ya deduplica los reintentos;
  un `mid` y un `wamid` no colisionan (formatos distintos).
- `message_type` usa los nombres de WhatsApp cuando el contenido es el mismo (`text`, `image`,
  `video`, `audio`; `file` → `document`) para reutilizar las burbujas. Lo propio de Instagram
  (`share`, `story_mention`, `ig_reel`, `ig_post`, `ig_story`, `reel`, `story`) se guarda con su
  nombre literal y la burbuja genérica lo muestra con su enlace.
- `provider_payload` guarda el `messaging[]` completo, como hoy con WhatsApp.

`wsp_messages` está en `EXTERNAL_TABLES`: la migración es explícita.

### 3.5 Webhook: mismo endpoint, evento propio en el inbox

Se reutiliza `POST /api/webhooks/meta/whatsapp` (misma app, misma firma, mismo verify token):
en el App Dashboard se configura el webhook de Instagram con esa misma URL. No se agrega una
ruta pública nueva (`PUBLIC_ROUTES` solo se achica).

`split_changes` reconoce `object == "instagram"` y guarda **un registro del inbox por cada
`messaging[]`** con `event_type = "instagram_messaging"` y `connection_key` = la cuenta. Los
`changes[]` de un objeto `instagram` se guardan como `instagram_<field>` para no chocar con los
handlers de WhatsApp (`messages`): quedan sin handler y suman a la métrica de campos
ignorados. El worker, el carril, los reintentos y la purga son los mismos.

**Corrección del 2026-12-12.** La página `webhooks/examples` dice que una app con Unified Login
recibe los objetos de *Facebook Login for Business*, que vienen en `changes[]`, y no muestra
un mensaje con ese login. Por eso un `change` cuyo campo es uno de los suscritos
(`messages`, `messaging_seen`, `messaging_postbacks`, `messaging_referral`,
`message_reactions`) se guarda también como `instagram_messaging`, con su `value` como el
evento: antes caía en `instagram_messages`, sin handler, y el DM se perdía sin error. La fecha
se acepta en segundos o en milisegundos. Cuál de las dos formas manda Meta de verdad sigue sin
confirmar con un evento real de DermicaPro.

### 3.6 Qué no aplica en Instagram

| Función de WhatsApp | En Instagram |
|---|---|
| Plantillas (HSM) para escribir fuera de ventana | No existen. Fuera de la ventana no se puede escribir. |
| Llamadas (Calling API) | No. |
| Número de avisos de cita | No (es de WhatsApp). |
| Estados `sent/delivered/read/failed` | Solo `read` (`messaging_seen`), guardado como el `read` de WhatsApp (fase 2). El "enviado" es la respuesta del envío; no hay "entregado". |
| Editar mensaje | Instagram no avisa ediciones. Borrado sí (`is_deleted`). |
| Coexistencia / historial del celular | No. Los ecos (`is_echo`) cubren lo que se responde desde la app de Instagram. |
| Interactivos, catálogo, flows, ubicación, contactos | No en esta integración. |
| Costos de conversación | Instagram no cobra por mensaje. |
| Click-to-WhatsApp (`ctwa_clid`) | Su par es Click-to-Instagram-Direct (`referral.ad_id`); fase 3. |

### 3.7 Permisos

- Conectar, ver el estado y desconectar Instagram: `Permission.SETTINGS_MANAGE`, como el
  Embedded Signup de WhatsApp (router de `settings_api`). En la fase 1 nadie más lo necesita;
  si la bandeja llega a avisar "Instagram desconectado", ese estado irá con
  `Permission.CONVERSATIONS_VIEW`, como `/api/whatsapp/status`.
- Responder (fase 2): `Permission.CONVERSATIONS_SEND`, el mismo de WhatsApp.
- `TABLE_GROUPS`: no cambia. No hay tablas de negocio nuevas (`whatsapp_identities` y
  `wsp_messages` ya están en `leads` y `conversations`); `instagram_connections` es del plano
  de control y va a `CONTROL_READ_TABLES`.

## 4. Fases

### Fase 1: conectar y recibir (esta rama)

Dos commits que pueden ir en dos PR, en este orden (DDL aparte de comportamiento):

1. **DDL** (`feat(db): ...`): migración Alembic con `public.instagram_connections`,
   `wsp_messages.channel` y el `CHECK` de `whatsapp_identities.kind` con `igsid`. ORM al día.
   Sin cambio de comportamiento.
2. **Comportamiento** (`feat: ...`):
   - Plataforma: `meta_instagram_config_id`; `GET /api/settings/meta/public-config` devuelve
     también `instagram_config_id`.
   - `app/integrations/meta/instagram.py`, independiente de `meta/client.py` (que es de
     WhatsApp: marca el número como desconectado si Meta rechaza un token, y
     `test_layering` no deja sumar consumidores): `complete_instagram_signup(code)` cambia el code,
     lee `/me/assigned_instagram_accounts`, suscribe la cuenta (`subscribed_apps` con
     `messages,messaging_seen,messaging_postbacks,messaging_referral,message_reactions`),
     guarda las credenciales y registra la conexión en el plano de control;
     `fetch_instagram_profile` (mejor esfuerzo); `download_attachment`.
   - `GET /api/settings/instagram`, `POST /api/settings/instagram/connect` y
     `DELETE /api/settings/instagram` (deja de rutear y borra el token; no le pide nada a Meta).
   - Webhook: `split_changes` y `processor` con el handler `instagram_messaging`: texto,
     adjuntos (se bajan de la URL del CDN a MinIO), respuesta (`reply_to.mid`), ecos como
     respuesta del vendedor, borrado y reacciones. `read`, `postback` y `referral` sin mensaje
     se ignoran con métrica.
   - El evento `ProviderMessageStored` lleva el canal y las automatizaciones **no** corren con
     mensajes de Instagram: hoy responderían por WhatsApp a un lead que no tiene WhatsApp.
   - El hilo expone `channel` en cada mensaje.
   - Si alguien responde desde el CRM a un lead que solo tiene Instagram, el envío falla con un
     motivo claro ("respóndele desde la app de Instagram") en vez del error genérico.
   - Frontend: tarjeta "Instagram" en Integraciones con el botón "Conectar Instagram"
     (`FB.login` con el `config_id` de Instagram, sin `extras` de WhatsApp), estado
     `@usuario` y "Desconectar"; etiqueta "Instagram" en la burbuja de los mensajes de ese canal.

### Fase 2: responder desde el CRM (esta rama)

Dos commits, como en la fase 1. El DDL resultó vacío: no hizo falta migración (ver 1).

1. **Canal del envío, sin DDL.** El plan pedía una columna de canal en `message_outbox`; no
   hace falta. Al encolar, `queue_messages` toma el canal de la ventana (el del último
   mensaje del cliente, `reply_channel_query`) y lo guarda en `wsp_messages.channel` (ya
   existía desde la fase 1) y en el `payload` JSONB del trabajo, que el worker lee. Un trabajo
   anterior sin `channel` es de WhatsApp.
2. **Ventana por canal** (`domain/service_window.py`, `chat_queries.get_customer_service_window`):
   en Instagram, 24 h desde el último DM; 7 días desde un DM con `message.referral`
   (Click-to-Direct), para cualquier envío; y 7 días desde el último DM para lo que manda una
   **persona** (Human Agent): el envío manual lo permite (`window_is_open_for_person`), las
   automatizaciones y los programados no. La respuesta de `/service-window` suma `channel`,
   `human_agent_open` y `human_agent_expires_at`.
3. **Envío** (`meta/instagram.py`, `InstagramMessageSender`, aislado ahí): `POST
   graph.facebook.com/v27.0/<IG_ID>/messages` con el token de Unified Login,
   `{"recipient":{"id":IGSID},"message":{"text":...}}`, y `messaging_type: MESSAGE_TAG` +
   `tag: HUMAN_AGENT` cuando corresponde. El `message_id` de la respuesta queda como
   `wa_message_id`, así el eco del mismo `mid` no duplica. Errores traducidos para el vendedor
   (ventana 10/2534022, usuario no disponible 551 y 200/1545041, 2534014, 2534037, token 190);
   los límites de velocidad (4, 17, 32, 613) y los temporales (1, 2) se reintentan.
4. **Solo texto**, hasta 1000 bytes. Adjuntos, plantillas, interactivos, ubicación, contactos,
   stickers, audio y reacciones se rechazan antes de encolar (`NotSendableOnChannel`, 409).
   Motivo de los adjuntos: Meta los baja de una URL pública y el bucket de MinIO es privado;
   hace falta una URL firmada alcanzable desde afuera o la subida de adjuntos de Meta. Pendiente.
5. **Visto**: `messaging_seen` (`read.mid`) se guarda con `record_provider_status` como `read`
   del mensaje visto. Los recibos de lectura que el CRM manda a WhatsApp al abrir un chat
   filtran los mensajes de Instagram (antes harían fallar el lote).
6. **Pantalla** (chat de un lead de Instagram, decidido por `channel` de la ventana): el
   compositor dice "Mensaje de Instagram" y muestra solo texto (sin adjuntar, stickers, grabar
   audio, plantillas ni flujos); la cabecera oculta "Llamar"; los mensajes de Instagram no
   ofrecen Responder ni Reaccionar; los avisos de ventana hablan de Instagram y de Human Agent,
   no de plantillas. WhatsApp no cambia.

Pendiente de la fase 2 original, sin hacer en esta rama:

- Adjuntos salientes (punto 4), citar (`reply_to`) y reaccionar desde el CRM.
- Marcar como visto en Instagram (`sender_action: mark_seen`) al abrir el chat.
- Automatizaciones por canal: siguen sin correr con mensajes de Instagram.
- "Vincular con el lead de WhatsApp" e indicador de canal en la lista de chats.

**Riesgos a verificar en la primera prueba real** (con la cuenta de DermicaPro):

1. **El endpoint de envío.** La documentación no muestra un envío con el token de Unified
   Login. Se usa lo más probable (`graph.facebook.com/v27.0/<IG_ID>/messages`). Si Meta lo
   rechaza, el cambio es solo `InstagramMessageSender.send`; las alternativas son
   `graph.facebook.com/v27.0/me/messages` o el host `graph.instagram.com`.
2. **Human Agent.** El formato (`messaging_type`/`tag`) es el de Messenger; para Instagram la
   doc solo lo nombra, y pide el permiso Human Agent aprobado en la revisión de la app (nombre
   exacto sin confirmar). Sin él, una respuesta entre las 24 h y los 7 días queda fallida con
   el motivo de Meta.
3. **`referral` del anuncio.** Se busca en `message.referral` del primer DM. Si Meta lo manda
   solo como evento `messaging_referral` aparte (hoy ignorado), la ventana de 7 días por
   anuncio no se activa y rige la de 24 h.
4. **Eco antes de la respuesta.** Si el eco (`is_echo`) del mensaje enviado llega antes de que
   el worker guarde el `message_id`, el hilo muestra el mensaje dos veces. Es improbable (el
   eco se procesa por el inbox, después) pero no está descartado.
5. **Perfil del remitente** (`fetch_instagram_profile`): sigue sin confirmar; si falla, el lead
   nace sin nombre.

### Fase 3: conversiones de Instagram (fuera del alcance actual, a investigar)

**No sale del token de Unified Login.** Al armar la configuración en Meta (2026-12-11) se vio
que agregarle el producto *Conversions API for Business Messaging* la deja de marcar como
*Instagram Login Compatible*. Por eso la configuración de Unified Login va sin él: solo el
activo "Cuentas de Instagram" y los permisos `instagram_basic` e `instagram_manage_messages`.
No pide píxel ni da un dataset, y el token no tiene `instagram_manage_events`. Mandar eventos
de conversión de Instagram necesita una conexión o configuración aparte, a diseñar.

Lo que dice la documentación de Meta (guía *Conversions API for Business Messaging*, sección
"Ads That Click to Instagram Direct", leída el 2026-12-11), para cuando se retome:

- El dataset se obtiene con `POST graph.facebook.com/v27.0/{ig-user-id}/dataset` (devuelve el
  existente si ya hay uno). Pide `instagram_manage_events` con acceso avanzado y el nivel de
  acceso de Marketing API. No se usa el id de un píxel elegido en el login: Facebook Login for
  Business recomienda obtener el dataset con la Dataset API después del login. Para Instagram
  no hay `GET` documentado, ni un endpoint para listar los píxeles compartidos con el system user.
- Envío: `POST /{dataset_id}/events` con `action_source: "business_messaging"`,
  `messaging_channel: "instagram"` y `user_data: {instagram_business_account_id, ig_sid}`.
  El ejemplo y el texto de la guía no coinciden en ese primer campo (`instagram_user_id`).
  Eventos: `LeadSubmitted`, `Purchase`, `QualifiedLead`, `InitiateCheckout`, etc.
- No hay `ctwa_clid` ni otro identificador de clic: el evento se identifica con el `ig_sid` y
  Meta atribuye por página o dataset. La optimización por compra no existe todavía para anuncios
  de Instagram. Meta no deduplica: hay que hacerlo antes de mandar.

Si se retoma, reutilizar `backend/app/modules/leads/attribution/`. El `ad_id` del `referral` de
Click-to-Direct sirve igual para mostrar de qué anuncio vino el lead, sin enviarle nada a Meta.

## 5. Qué hace falta del lado de Meta

1. En la app "CliniVentas", producto Instagram, **API setup with Unified Login**: crear una
   configuración de Facebook Login for Business marcada *Instagram Login Compatible*, con los
   permisos `instagram_basic` e `instagram_manage_messages` y el token de *system user*. El
   único activo es "Cuentas de Instagram". **Sin** el producto *Conversions API for Business
   Messaging*: con él la configuración deja de ser compatible con Unified Login (fase 3). Su id
   va al panel de plataforma como "Configuration ID (Instagram)".
2. Configurar el webhook de Instagram con la misma URL de WhatsApp
   (`https://<dominio-plataforma>/api/webhooks/meta/whatsapp`) y el mismo verify token, y
   suscribir los campos `messages`, `messaging_seen`, `messaging_postbacks`,
   `messaging_referral`, `message_reactions`.
3. Mientras la app tenga acceso estándar, solo cuentas de personas con rol en la app
   (DermicaPro). Para otros negocios: revisión de la app con esos permisos, acceso avanzado y
   verificación del negocio de CliniVentas.
4. La cuenta de Instagram del negocio tiene que ser profesional (empresa o creador), estar en
   un portfolio distinto al de CliniVentas, y tener activado "Permitir acceso a mensajes" en
   la app de Instagram (Configuración > Mensajes > Herramientas conectadas).
