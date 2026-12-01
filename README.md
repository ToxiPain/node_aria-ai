# <p align="center">Node Aria AI ⭕</p> <p align="center"> <img src="src/logo.png" width="200px"> </p>

[![API](https://img.shields.io/badge/API-REST%20%2B%20SSE-6366f1?style=flat-square)](https://node-aria-ai.komodo-host.site/health)
[![Status](https://img.shields.io/badge/status-stable-22BC18?style=flat-square)](https://node-aria-ai.komodo-host.site)
[![Node](https://img.shields.io/badge/runtime-Node.js%2018%2B%20ESM-339933?style=flat-square)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-private-red?style=flat-square)]()

Node Aria AI es un wrapper API REST sobre la IA de Opera (Aria). Maneja sus funciones de chat mediante endpoints HTTP simples con soporte de streaming SSE en tiempo real. Gestiona tokens JWT automáticamente, mantiene historial de conversaciones por cliente, y permite múltiples usuarios independientes sobre una sola instancia con contextos de conversación aislados.

---

### Cómo funciona

Node Aria AI **no es oficial** y no requiere cuenta de pago ni API key de terceros. El token se obtiene automáticamente desde Opera mediante CDP (Chromium DevTools Protocol) en segundo plano usando Xvfb. Los tokens se renuevan automáticamente antes de que expiren. Cada chat recibe un ID único generado por el propio servidor de Opera para mantener conversaciones aisladas.

---

### Características

- 👍 Fácil de usar e integrar
- 📝 Chats distintos con ID único generado por Opera
- 🧠 Memoria stateful integrada (historial configurable)
- 📌 System prompt por chat o global
- 🔄 Streaming SSE en tiempo real o respuesta completa (configurable por request)
- 🛡️ Protección por API key opcional
- 👥 Multi-cliente: varios usuarios independientes sobre la misma instancia
- 🌐 CORS completo — accesible desde cualquier origen (navegador, bots, scripts)
- 🟢 API en línea y funcionando
- 🔁 Desarrollo activo

---

### Próximamente

- 🌐 Acceso full de IA a contenido web
- 📎 Adjuntar archivos/imágenes en peticiones
- 💡 Acciones de sugerencia de la IA

---

### Instalación

**Requisitos — Node.js 18+ y Opera:**
```bash
apt update && apt install -y wget apt-transport-https gnupg ca-certificates
wget -qO- https://deb.opera.com/archive.key | gpg --dearmor -o /usr/share/keyrings/opera-browser.gpg
echo "deb [signed-by=/usr/share/keyrings/opera-browser.gpg] https://deb.opera.com/opera-stable/ stable non-free" > /etc/apt/sources.list.d/opera-stable.list
apt update && apt install -y opera-stable
```

**Clonar y arrancar:**
```bash
git clone https://github.com/ToxiPain/aria-api.git
cd aria-api
ARIA_API_KEY=aria-key-77216-94821 node index.js
```

**Con PM2 (recomendado para producción):**
```bash
pm2 start index.js --name aria-api
pm2 save
```

---

### Variables de entorno

| Variable | Descripción | Default |
|---|---|---|
| `ARIA_API_KEY` | Clave para proteger todos los endpoints | `""` (sin auth) |
| `PORT` | Puerto del servidor HTTP | `3000` |
| `HOST` | IP de escucha | `0.0.0.0` |
| `OPERA_EXE` | Ruta al ejecutable de Opera | auto-detectado |
| `TOKEN_TIMEOUT_MS` | Timeout para captura del token (ms) | `120000` |
| `ARIA_CHAT_ENDPOINT` | Endpoint de la API de Opera | interno |
| `ARIA_ENCRYPTION_KEY` | Clave de cifrado manual | auto-capturado |

---

### Configuración por defecto (admin.json)

| Campo | Descripción | Default |
|---|---|---|
| `systemPrompt` | Prompt de sistema global para todos los chats | `""` |
| `timezone` | Zona horaria enviada a Opera | `"-06:00"` |
| `uiLanguage` | Idioma de la interfaz de Opera | `"es_419"` |
| `refreshBeforeSec` | Segundos antes de expiración para renovar el token | `60` |
| `maxHistoryPerChat` | Máximo de intercambios guardados por chat | `50` |
| `defaultClientId` | Cliente usado si no se especifica ninguno | `"default"` |

---

### Endpoints

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/health` | Estado del servidor y del token JWT |
| `GET` | `/auth/status` | Info detallada del JWT (expiración, uid, etc.) |
| `POST` | `/auth/refresh` | Fuerza renovación inmediata del token |
| `GET` | `/admin` | Leer configuración global del servidor |
| `PUT` | `/admin` | Actualizar configuración global |
| `GET` | `/clients` | Listar todos los clientes registrados |
| `GET` | `/chats` | Listar chats del cliente actual |
| `POST` | `/chats/new` | Crear un chat nuevo |
| `GET` | `/chats/:id` | Obtener chat con historial completo |
| `DELETE` | `/chats/:id` | Eliminar un chat |
| `PUT` | `/chats/active` | Cambiar el chat activo del cliente |
| `POST` | `/chat` | **Enviar mensaje — normal o streaming** |

#### Headers comunes

| Header | Descripción |
|---|---|
| `x-api-key` | API key de autenticación |
| `x-client-id` | ID del cliente (opcional, default: `"default"`) |
| `Content-Type` | `application/json` en requests con body |

---

### POST /chat — campos del body

| Campo | Tipo | Descripción |
|---|---|---|
| `message` | `string` | Mensaje a enviar. También acepta `query` o `prompt` |
| `stream` | `boolean` | `true` → SSE en tiempo real · `false` → respuesta completa JSON. Default: `false` |
| `clientId` | `string` | ID del cliente (alternativa al header `x-client-id`) |
| `chatId` | `string` | ID del chat al que continuar. Si se omite usa el chat activo |
| `newChat` | `boolean` | `true` → ignora el chat activo y crea uno nuevo |
| `systemPrompt` | `string` | System prompt solo para este chat (solo aplicado al primer mensaje) |

---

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
  -d '{"clientId": "mi-bot", "systemPrompt": "Eres un asistente de soporte técnico."}' \
  https://node-aria-ai.komodo-host.site/chats/new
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

**Ver chats de un cliente:**
```bash
curl -s \
  -H "x-api-key: aria-key-77216-94821" \
  -H "x-client-id: mi-bot" \
  https://node-aria-ai.komodo-host.site/chats
```

**Eliminar un chat:**
```bash
curl -s -X DELETE \
  -H "x-api-key: aria-key-77216-94821" \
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

---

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
$body = @{ clientId = "mi-bot"; systemPrompt = "Eres un asistente técnico." } | ConvertTo-Json
Invoke-RestMethod -Method POST `
  -Uri "https://node-aria-ai.komodo-host.site/chats/new" `
  -Headers @{ "x-api-key" = "aria-key-77216-94821"; "Content-Type" = "application/json" } `
  -Body $body
```

---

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
    "messages": [...]
  }
}
```

### Respuesta de /chat con streaming (`stream: true`) — SSE

```
: aria-stream-start

data: {"delta":"La "}

data: {"delta":"inteligencia "}

data: {"delta":"artificial "}

data: {"done":true,"ok":true,"clientId":"default","conversationId":"conv_abc123","reply":"La inteligencia artificial..."}
```

Cada `data:` es un objeto JSON. Campos posibles:

| Campo | Cuándo aparece | Descripción |
|---|---|---|
| `delta` | Durante el stream | Fragmento de texto de la respuesta |
| `done` | Al finalizar | `true` cuando el stream termina |
| `conversationId` | En el evento `done` | ID del chat creado o continuado |
| `reply` | En el evento `done` | Respuesta completa ensamblada |
| `error` | Si hay error | Mensaje de error del servidor |

> **Nota CORS:** el servidor incluye `Access-Control-Allow-Headers: cache-control, pragma` para compatibilidad total con navegadores y GitHub Pages.

---

### Bot de consola (Windows)

El proyecto incluye `bot.js`, un cliente de consola interactivo para probar la API directamente desde Windows sin escribir curl. Solo requiere Node.js 18+, sin dependencias externas.

**Arrancar:**
```
node bot.js
```

**Comandos disponibles dentro del bot:**

| Comando | Descripción |
|---|---|
| `/nuevo` | Empezar un chat nuevo |
| `/chats` | Ver todos los chats guardados del cliente |
| `/id` | Ver el ID del chat activo |
| `/stream` | Alternar streaming ON/OFF por request |
| `/ayuda` | Mostrar ayuda |
| `/salir` | Cerrar el bot |

> El modo stream es **local al bot** — solo cambia cómo ese proceso hace el fetch. No afecta al servidor ni a otros clientes. Se puede cambiar en caliente sin reiniciar.

Configuración en las primeras líneas de `bot.js`:
```js
const API_URL   = "https://node-aria-ai.komodo-host.site";
const API_KEY   = "aria-key-77216-94821";
const CLIENT_ID = "test-bot";
```

---

### Panel web

El proyecto incluye `index.html`: un panel visual de una sola página alojado en **GitHub Pages**. Permite gestionar chats, clientes, historial, configuración del servidor y hablar con Aria directamente desde el navegador con soporte de streaming real.

---

### Archivos de datos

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
