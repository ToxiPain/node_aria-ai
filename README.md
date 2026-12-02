# <p align="center">Node Aria AI ⭕</p> <p align="center"> <img src="src/logo.png" width="200px"> </p>

[![API](https://img.shields.io/badge/API-REST%20%2B%20SSE-6366f1?style=flat-square)](https://node-aria-ai.komodo-host.site/health)
[![Status](https://img.shields.io/badge/status-stable-22BC18?style=flat-square)](https://node-aria-ai.komodo-host.site)
[![Node](https://img.shields.io/badge/runtime-Node.js%2018%2B%20ESM-339933?style=flat-square)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-private-red?style=flat-square)]()

Node Aria AI es un wrapper API REST sobre la IA de Opera (Aria). Maneja sus funciones de chat mediante endpoints HTTP simples con soporte de streaming SSE en tiempo real. Gestiona tokens JWT automáticamente, mantiene historial de conversaciones por cliente, y permite múltiples usuarios independientes sobre una sola instancia con contextos de conversación aislados.

> **Este README tiene dos partes distintas:**
> - **[Parte 1 — Usar la API](#parte-1--usar-la-api)** → ya hay una instancia en línea, solo necesitas la URL y una API key.
> - **[Parte 2 — Montar tu propia instancia](#parte-2--montar-tu-propia-instancia)** → replicar el proyecto en tu propio servidor (Opera, Xvfb, token, PM2).

---

### Cómo funciona

Node Aria AI **no es oficial** y no requiere cuenta de pago ni API key de terceros. El token se obtiene automáticamente desde Opera mediante CDP (Chrome DevTools Protocol) en segundo plano usando Xvfb: el servidor abre Opera sin pantalla, le escribe un mensaje a Aria y captura el `Bearer JWT` de la petición. Los tokens se renuevan automáticamente antes de que expiren. Cada chat recibe un ID único generado por el propio servidor de Opera para mantener conversaciones aisladas.

---

### Características

- 👍 Fácil de usar e integrar
- 📝 Chats distintos con ID único
- 🧠 Memoria stateful integrada 
- 📌 System prompt por chat / global
- 🔄 Streaming SSE en tiempo real / respuesta completa
- 👥 Multi-cliente: varios usuarios independientes en misma instancia
- 🟢 API en línea y funcionando
- 🔁 Desarrollo activo

---

### Próximamente

- 🌐 Acceso full de IA a contenido web
- 📎 Adjuntar archivos/imágenes en peticiones
- 💡 Acciones de sugerencia de la IA
- 🤖 Gestión de chats y clientes desde bots / paneles externos consumiendo esta API (proyecto aparte)

---

# Parte 1 — Usar la API

Esta parte es para quien **solo quiere consumir** la API ya desplegada, sin instalar nada.

**URL base:** `https://node-aria-ai.komodo-host.site`

### Arquitectura

```
Tu app / bot / curl
        │  HTTP (JSON o SSE)
        ▼
   Node Aria AI  ──────────►  chats.json  (historial local por cliente)
   (index.js)    ──────────►  admin.json  (configuración global)
        │
        │  Bearer JWT (token.txt, se renueva solo)
        ▼
   API de Aria (Opera)  ◄── aquí vive la memoria real de cada conversación
```

- **Cliente (`clientId`)**: una identidad independiente (ej. `mi-bot`, `usuario-123`). Cada cliente tiene su propia lista de chats y su propio chat activo.
- **Chat**: una conversación con ID único (lo genera Opera). Se crea automáticamente al enviar el primer mensaje.
- **Chat activo**: el chat al que se envía el mensaje si no indicas `chatId`. Se actualiza solo con cada mensaje.
- **Memoria**: el contexto de la conversación lo mantiene Opera a través del `conversationId`. El historial que guarda este servidor en `chats.json` es un registro local (para listarlo/consultarlo) y está limitado por `maxHistoryPerChat`; recortarlo **no** hace que Aria olvide.

> ⚠️ **El aislamiento entre clientes es lógico, no de seguridad.** El `clientId` lo manda quien consume la API, así que cualquiera con la API key puede leer los chats de cualquier otro `clientId`. Úsalo para organizar usuarios de tus propios bots, no como control de acceso.

### Autenticación y headers

Si el servidor tiene `ARIA_API_KEY` configurada, **todos** los endpoints la exigen (incluido `/health`).

| Header | Descripción |
|---|---|
| `x-api-key` | API key de autenticación. También se acepta `Authorization: Bearer <API_KEY>` |
| `x-client-id` | ID del cliente (opcional, default: `"default"`). También se acepta `?clientId=` en la URL o `clientId` en el body |
| `Content-Type` | `application/json` en requests con body |

Orden de prioridad del cliente en endpoints con body: `body.clientId` → header `x-client-id` → `"default"`.

### Endpoints

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/health` | Estado del servidor y del token JWT |
| `GET` | `/auth/status` | Info detallada del JWT (expiración, uid, etc.) |
| `POST` | `/auth/refresh` | Fuerza renovación inmediata del token (puede tardar: abre Opera) |
| `GET` | `/admin` | Leer configuración global del servidor |
| `PUT` | `/admin` | Actualizar configuración global |
| `GET` | `/clients` | Listar todos los clientes registrados (con total de chats) |
| `GET` | `/chats` | Listar chats del cliente actual (incluye historial de mensajes) |
| `POST` | `/chats/new` | Reinicia el chat activo del cliente: el **próximo** mensaje abrirá un chat nuevo |
| `GET` | `/chats/:id` | Obtener chat con historial completo |
| `DELETE` | `/chats/:id` | Eliminar un chat del historial local |
| `PUT` | `/chats/active` | Cambiar el chat activo del cliente (body: `chatId`, opcional `clientId`) |
| `POST` | `/chat` | **Enviar mensaje — normal o streaming** |

Notas:

- `POST /chats/new` **no crea el chat todavía**, solo deja al cliente sin chat activo. El chat se crea (con su ID de Opera) cuando envías el siguiente mensaje a `/chat`. Para iniciar un chat con system prompt usa `POST /chat` con `newChat: true` + `systemPrompt`.
- `DELETE /chats/:id` borra el chat de este servidor; no lo elimina de los servidores de Opera. Si borras el chat activo, el activo pasa a ser el primero de la lista restante.
- `PUT /chats/active` responde `404` si el chat no pertenece al cliente indicado.
- Si envías un `chatId` que Opera ya no reconoce, el servidor **crea un chat nuevo automáticamente** y devuelve el nuevo `conversationId` (revísalo en la respuesta).

### POST /chat — campos del body

| Campo | Tipo | Descripción |
|---|---|---|
| `message` | `string` | Mensaje a enviar. También acepta `query` o `prompt` |
| `stream` | `boolean` | `true` → SSE en tiempo real · `false` → respuesta completa JSON. Default: `false` |
| `clientId` | `string` | ID del cliente (alternativa al header `x-client-id`) |
| `chatId` | `string` | ID del chat al que continuar. Si se omite usa el chat activo |
| `newChat` | `boolean` | `true` → ignora el chat activo y crea uno nuevo |
| `systemPrompt` | `string` | System prompt solo para este chat (solo aplicado al primer mensaje) |

Si no hay chat activo ni `chatId`, se crea un chat nuevo automáticamente. Si no envías `systemPrompt`, se usa el `systemPrompt` global de `admin.json`.

### Ejemplos de uso (curl)

**Health check:**
```bash
curl -s -H "x-api-key: aria-key-77216-94821" \
  https://node-aria-ai.komodo-host.site/health
```

**Enviar mensaje — respuesta completa:**
```bash
curl -s -X POST \
  -H "x-api-key: aria-key-77216-94821" \
  -H "Content-Type: application/json" \
  -d '{"message": "¿Qué es la inteligencia artificial?", "stream": false}' \
  https://node-aria-ai.komodo-host.site/chat
```

**Enviar mensaje — streaming SSE en tiempo real:**
```bash
# El flag -N desactiva el buffer de curl para ver el stream letra a letra
curl -s -N -X POST \
  -H "x-api-key: aria-key-77216-94821" \
  -H "Content-Type: application/json" \
  -d '{"message": "Explícame la IA", "stream": true}' \
  https://node-aria-ai.komodo-host.site/chat
```

**Nuevo chat con system prompt:**
```bash
curl -s -X POST \
  -H "x-api-key: aria-key-77216-94821" \
  -H "Content-Type: application/json" \
  -d '{"clientId": "mi-bot", "newChat": true, "systemPrompt": "Eres un asistente de soporte técnico.", "message": "Hola"}' \
  https://node-aria-ai.komodo-host.site/chat
```

**Continuar conversación con cliente específico:**
```bash
curl -s -X POST \
  -H "x-api-key: aria-key-77216-94821" \
  -H "x-client-id: mi-bot" \
  -H "Content-Type: application/json" \
  -d '{"message": "¿Recuerdas lo que hablamos?"}' \
  https://node-aria-ai.komodo-host.site/chat
```

**Iniciar chat nuevo ignorando el activo:**
```bash
curl -s -X POST \
  -H "x-api-key: aria-key-77216-94821" \
  -H "Content-Type: application/json" \
  -d '{"message": "Hola, empecemos desde cero", "newChat": true}' \
  https://node-aria-ai.komodo-host.site/chat
```

**Continuar un chat concreto (sin cambiar el activo manualmente):**
```bash
curl -s -X POST \
  -H "x-api-key: aria-key-77216-94821" \
  -H "x-client-id: mi-bot" \
  -H "Content-Type: application/json" \
  -d '{"message": "Sigamos con esto", "chatId": "CHAT_ID"}' \
  https://node-aria-ai.komodo-host.site/chat
```

**Listar clientes registrados:**
```bash
curl -s -H "x-api-key: aria-key-77216-94821" \
  https://node-aria-ai.komodo-host.site/clients
```

**Ver chats de un cliente:**
```bash
curl -s \
  -H "x-api-key: aria-key-77216-94821" \
  -H "x-client-id: mi-bot" \
  https://node-aria-ai.komodo-host.site/chats
```

**Ver un chat con su historial:**
```bash
curl -s \
  -H "x-api-key: aria-key-77216-94821" \
  -H "x-client-id: mi-bot" \
  https://node-aria-ai.komodo-host.site/chats/CHAT_ID
```

**Cambiar el chat activo:**
```bash
curl -s -X PUT \
  -H "x-api-key: aria-key-77216-94821" \
  -H "Content-Type: application/json" \
  -d '{"clientId": "mi-bot", "chatId": "CHAT_ID"}' \
  https://node-aria-ai.komodo-host.site/chats/active
```

**Eliminar un chat:**
```bash
curl -s -X DELETE \
  -H "x-api-key: aria-key-77216-94821" \
  -H "x-client-id: mi-bot" \
  https://node-aria-ai.komodo-host.site/chats/CHAT_ID
```

**Actualizar configuración global:**
```bash
curl -s -X PUT \
  -H "x-api-key: aria-key-77216-94821" \
  -H "Content-Type: application/json" \
  -d '{"systemPrompt": "Responde siempre en español.", "maxHistoryPerChat": 20}' \
  https://node-aria-ai.komodo-host.site/admin
```

**Forzar renovación del token:**
```bash
curl -s -X POST \
  -H "x-api-key: aria-key-77216-94821" \
  https://node-aria-ai.komodo-host.site/auth/refresh
```

### Uso desde Windows (PowerShell)

**Enviar mensaje (respuesta completa):**
```powershell
$body = @{ message = "Hola, ¿cómo estás?"; stream = $false } | ConvertTo-Json
Invoke-RestMethod -Method POST `
  -Uri "https://node-aria-ai.komodo-host.site/chat" `
  -Headers @{ "x-api-key" = "aria-key-77216-94821"; "Content-Type" = "application/json" } `
  -Body $body
```

**Nuevo chat con identidad y system prompt:**
```powershell
$body = @{ clientId = "mi-bot"; newChat = $true; systemPrompt = "Eres un asistente técnico."; message = "Hola" } | ConvertTo-Json
Invoke-RestMethod -Method POST `
  -Uri "https://node-aria-ai.komodo-host.site/chat" `
  -Headers @{ "x-api-key" = "aria-key-77216-94821"; "Content-Type" = "application/json" } `
  -Body $body
```

### Uso desde JavaScript (fetch)

**Respuesta completa:**
```js
const res = await fetch("https://node-aria-ai.komodo-host.site/chat", {
  method: "POST",
  headers: { "x-api-key": "aria-key-77216-94821", "Content-Type": "application/json" },
  body: JSON.stringify({ message: "Hola", clientId: "mi-bot" }),
});
const data = await res.json();
console.log(data.reply);
```

**Streaming** (`EventSource` no sirve porque el endpoint es `POST`; se lee el stream con `fetch`):
```js
const res = await fetch("https://node-aria-ai.komodo-host.site/chat", {
  method: "POST",
  headers: { "x-api-key": "aria-key-77216-94821", "Content-Type": "application/json" },
  body: JSON.stringify({ message: "Explícame la IA", stream: true }),
});

const reader = res.body.getReader();
const decoder = new TextDecoder();
let buffer = "";

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  const parts = buffer.split("\n\n");
  buffer = parts.pop();
  for (const part of parts) {
    if (!part.startsWith("data:")) continue;       // ignora el comentario ": aria-stream-start"
    const evt = JSON.parse(part.slice(5));
    if (evt.delta) process.stdout.write(evt.delta); // en navegador: añadir al DOM
    if (evt.error) console.error(evt.error);
    if (evt.done) console.log("\nchat:", evt.conversationId);
  }
}
```

### Respuesta de /chat sin streaming (`stream: false`)

```json
{
  "ok": true,
  "clientId": "default",
  "conversationId": "conv_abc123",
  "reply": "La inteligencia artificial es...",
  "chat": {
    "id": "conv_abc123",
    "title": "¿Qué es la inteligencia artificial?",
    "clientId": "default",
    "systemPrompt": "",
    "createdAt": "2026-01-01T00:00:00.000Z",
    "updatedAt": "2026-01-01T00:00:00.000Z",
    "lastMessage": "¿Qué es la inteligencia artificial?",
    "lastReply": "La inteligencia artificial es...",
    "messages": [
      { "role": "user", "content": "...", "timestamp": "..." },
      { "role": "assistant", "content": "...", "timestamp": "..." }
    ]
  }
}
```

### Respuesta de /chat con streaming (`stream: true`) — SSE

```
: aria-stream-start

data: {"delta":"La "}

data: {"delta":"inteligencia "}

data: {"delta":"artificial "}

data: {"done":true,"ok":true,"clientId":"default","conversationId":"conv_abc123","reply":"La inteligencia artificial...","chat":{...}}
```

Cada `data:` es un objeto JSON. Campos posibles:

| Campo | Cuándo aparece | Descripción |
|---|---|---|
| `delta` | Durante el stream | Fragmento de texto de la respuesta |
| `done` | Al finalizar | `true` cuando el stream termina |
| `conversationId` | En el evento `done` | ID del chat creado o continuado |
| `reply` | En el evento `done` | Respuesta completa ensamblada |
| `chat` | En el evento `done` | Registro del chat con su historial |
| `error` | Si hay error | Mensaje de error del servidor |

> **Nota CORS:** el servidor responde con `Access-Control-Allow-Origin: *` e incluye `Access-Control-Allow-Headers: cache-control, pragma` para compatibilidad total con navegadores y GitHub Pages. Ten en cuenta que si llamas la API desde un navegador, tu API key queda visible en el código del cliente.

### Códigos de error

Todas las respuestas de error tienen la forma `{ "ok": false, "error": "mensaje" }`.

| Código | Cuándo ocurre |
|---|---|
| `400` | Falta `message`/`query`/`prompt` en `/chat`, o falta `chatId` en `PUT /chats/active` |
| `401` | API key ausente o inválida |
| `404` | Chat no encontrado, o endpoint inexistente |
| `500` | Error interno (fallo al obtener token, error de Opera, etc.). Con `stream: true` el error llega como evento `{"error": "..."}` dentro del stream |

### Configuración global (admin.json)

Se lee y modifica con `GET /admin` y `PUT /admin`. Aplica a todos los clientes de la instancia.

| Campo | Descripción | Default |
|---|---|---|
| `systemPrompt` | Prompt de sistema global para todos los chats | `""` |
| `timezone` | Zona horaria enviada a Opera | `"-06:00"` |
| `uiLanguage` | Idioma de la interfaz de Opera | `"es_419"` |
| `refreshBeforeSec` | Segundos antes de expiración para renovar el token | `60` |
| `maxHistoryPerChat` | Máximo de intercambios (pregunta + respuesta) guardados por chat en el historial local | `50` |
| `defaultClientId` | Reservado. Aún no se aplica: el cliente por defecto siempre es `"default"` | `"default"` |

---

# Parte 2 — Montar tu propia instancia

Esta parte es para quien quiere **replicar el proyecto** en su propio servidor. No necesitas nada de esto para usar la API de la Parte 1.

### Requisitos

- **Linux** (probado en Debian/Ubuntu) con acceso a instalar paquetes
- **Node.js 18+** (usa `fetch` nativo y ESM, sin dependencias de npm)
- **Opera** — el navegador del que se extrae el token
- **Xvfb** — pantalla virtual para correr Opera sin entorno gráfico (`xvfb-run`)
- **xdotool** — simula el atajo `Ctrl + O` que abre a Aria dentro de Opera

```bash
apt update && apt install -y wget apt-transport-https gnupg ca-certificates xvfb xdotool
wget -qO- https://deb.opera.com/archive.key | gpg --dearmor -o /usr/share/keyrings/opera-browser.gpg
echo "deb [signed-by=/usr/share/keyrings/opera-browser.gpg] https://deb.opera.com/opera-stable/ stable non-free" > /etc/apt/sources.list.d/opera-stable.list
apt update && apt install -y opera-stable
```

### Instalación

**Clonar y arrancar:**
```bash
git clone https://github.com/ToxiPain/aria-api.git
cd aria-api
ARIA_API_KEY=pon-aqui-tu-clave-secreta node index.js
```

**Con PM2 (recomendado para producción):**
```bash
ARIA_API_KEY=pon-aqui-tu-clave-secreta pm2 start index.js --name aria-api
pm2 save
```

El servidor queda escuchando en `http://0.0.0.0:3000` (cámbialo con `PORT` / `HOST`). Si no defines `ARIA_API_KEY`, la API queda **abierta sin autenticación**.

### Primer arranque y token

El token **no se captura al arrancar**, sino la primera vez que se necesita (primer mensaje o `POST /auth/refresh`). Ese primer request puede tardar bastante porque abre Opera en segundo plano. Para dejarlo listo de antemano:

```bash
node get-token.js
```

Esto abre Opera dentro de Xvfb, captura el JWT y lo guarda en `token.txt` (y la clave de cifrado en `aria-meta.json`). Si no hay `DISPLAY` (servidor sin pantalla) se usa Xvfb automáticamente; si hay `DISPLAY` se usa tu pantalla real.

> Si la captura falla, el servidor **reintenta indefinidamente**: `TOKEN_TIMEOUT_MS` es el límite de **cada intento**, no del total. Si algo está mal configurado (Opera, Xvfb o xdotool ausentes) verás los reintentos en consola.

### Variables de entorno

| Variable | Descripción | Default |
|---|---|---|
| `ARIA_API_KEY` | Clave para proteger todos los endpoints | `""` (sin auth) |
| `PORT` | Puerto del servidor HTTP | `3000` |
| `HOST` | IP de escucha | `0.0.0.0` |
| `ARIA_CHAT_ENDPOINT` | Endpoint de la API de Opera | interno |
| `ARIA_ENCRYPTION_KEY` | Clave de cifrado manual (solo si no hay una capturada en `aria-meta.json`) | auto-capturado |
| `OPERA_EXE` | Ruta al ejecutable de Opera (también `BROWSER_EXE`) | auto-detectado (`/usr/bin/opera`, `/usr/bin/opera-stable`, `/snap/bin/opera`) |
| `OPERA_USER_DATA` | Carpeta del perfil de Opera para CDP | `./.opera-cdp-profile` |
| `OPERA_DEBUG_PORT` | Puerto de depuración remota de Opera | `9333` |
| `TOKEN_TIMEOUT_MS` | Timeout de cada intento de captura del token (ms) | `120000` |
| `INITIAL_WAIT_MS` | Espera tras lanzar Opera antes de interactuar (ms) | `4500` |
| `RETRY_CTRL_O_MS` | Intervalo para reenviar `Ctrl + O` mientras no se detecte el chat (ms) | `5000` |
| `ARIA_PROBE_MSG` | Mensaje de prueba que se envía a Aria para provocar la petición con token | `"hola"` |
| `XVFB_SCREEN` | Resolución de la pantalla virtual | `1280x800x24` |

La configuración global (`systemPrompt`, `timezone`, etc.) vive en `admin.json` y se edita por API; ver tabla en la Parte 1.

### Estructura del proyecto

| Archivo | Descripción |
|---|---|
| `index.js` | Servidor HTTP: endpoints, clientes, chats, streaming SSE |
| `get-token.js` | Captura/renueva el JWT de Opera vía CDP + Xvfb. También se puede ejecutar solo (`node get-token.js`) |
| `package.json` | Metadatos del proyecto (ESM, sin dependencias) |
| `src/logo.png` | Logo del README |

### Archivos de datos (se generan solos)

Ninguno de estos va a git (ver `.gitignore`).

| Archivo | Descripción |
|---|---|
| `token.txt` | JWT Bearer capturado de Opera |
| `aria-meta.json` | Clave de cifrado capturada |
| `admin.json` | Configuración global del servidor |
| `chats.json` | Historial de chats y clientes |
| `.opera-cdp-profile/` | Perfil de Opera para CDP |

---

### Disclaimer

Este proyecto no es oficial de Opera ni está afiliado con Opera Software. Aria es un producto de Opera. El uso de métodos no oficiales de acceso puede estar sujeto a restricciones. El uso de esta herramienta es bajo tu propia responsabilidad.

---

[![Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/toxipain)
