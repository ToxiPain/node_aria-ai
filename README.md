# <p align="center">Node Aria AI ⭕</p> <p align="center"> <img src="src/logo.png" width="200px"> </p>

[![API](https://img.shields.io/badge/API-REST%20%2B%20SSE-6366f1?style=flat-square)](https://node-aria-ai.komodo-host.site/health)
[![Status](https://img.shields.io/badge/status-stable-22BC18?style=flat-square)](https://node-aria-ai.komodo-host.site)
[![Node](https://img.shields.io/badge/runtime-Node.js%20ESM-339933?style=flat-square)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-private-red?style=flat-square)]()

Node Aria AI es un wrapper API REST sobre la IA de Opera (Aria), que maneja sus funciones de chat mediante endpoints HTTP simples con soporte de streaming en tiempo real. Tiene gestión de tokens JWT automáticamente, con memoria por chat que mantiene historial de conversaciones por cliente, y permite múltiples usuarios independientes con sobre una sola instancia permitiendo contextos de conversación separados.

---

### Información:
* **Node Aria AI no es oficial, por lo que no requiere cuenta de pago ni API key de terceros. El token se obtiene automáticamente desde Opera mediante CDP (Chronium Dev. Protocol) en segundo plano usando Xvfb. Inyectando tokens que se renuevan en cada sesión antes de que expire. Crea IDs unicos para cada chat para manejar aisladamente cada conversación**

---

### Características:

- 👍 Facil de usar e integrar.
- 📝 Chats distintos con ID único.
- 🧠 Memoria Stateful integrada.
- 📌 System prompt por chat / global.
- 🟢 API En linea funcionando.
- 🔁 Desarrollo activo

---

### Proximamente:

- 🌐 Acceso full de IA a contenido web.
- 📎 Adjuntar archivos/imagenes en peticiones
- 💡 Acciones de sugerencia de la IA

---

### Instalación (Servicio):

**Requisitos:**
```bash
# Node.js 18+ y Opera instalado
apt update && apt install -y wget apt-transport-https gnupg ca-certificates
wget -qO- https://deb.opera.com/archive.key | gpg --dearmor -o /usr/share/keyrings/opera-browser.gpg
echo "deb [signed-by=/usr/share/keyrings/opera-browser.gpg] https://deb.opera.com/opera-stable/ stable non-free" > /etc/apt/sources.list.d/opera-stable.list
apt update && apt install -y opera-stable
which opera
```

**Clonar y arrancar:**
```bash
git clone https://github.com/ToxiPain/aria-api.git
cd aria-api
ARIA_API_KEY=aria-key-77216-94821 node index.js
```

**Con PM2 (recomendado):**
```bash
pm2 start index.js --name aria-api
pm2 save
```

---

### Variables de entorno:

| Variable | Descripción | Default |
|----------|-------------|---------|
| `ARIA_API_KEY` | Clave para proteger la API | `""` (sin auth) |
| `PORT` | Puerto del servidor | `3000` |
| `HOST` | IP de escucha | `0.0.0.0` |
| `OPERA_EXE` | Ruta a Opera | auto-detectado |
| `TOKEN_TIMEOUT_MS` | Timeout captura de token | `120000` |
| `ARIA_ENCRYPTION_KEY` | Clave de cifrado manual | auto-capturado |

---

### Endpoints (API):

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/health` | Estado del servicio y token |
| `GET` | `/auth/status` | Info detallada del JWT |
| `POST` | `/auth/refresh` | Fuerza renovación del token |
| `GET` | `/admin` | Leer configuración del servidor |
| `PUT` | `/admin` | Actualizar configuración |
| `GET` | `/clients` | Listar todos los clientes |
| `GET` | `/chats` | Listar chats del cliente actual |
| `POST` | `/chats/new` | Crear nuevo chat |
| `GET` | `/chats/:id` | Obtener chat con historial |
| `DELETE` | `/chats/:id` | Eliminar chat |
| `PUT` | `/chats/active` | Cambiar chat activo |
| `POST` | `/chat` | **Enviar mensaje (normal o stream)** |

---

### Ejemplo de uso (API):

**Health check:**
```bash
curl -s -H "x-api-key: aria-key-77216-94821" \
  https://node-aria-ai.komodo-host.site/health
```

**Enviar mensaje (respuesta completa):**
```bash
curl -s -X POST \
  -H "x-api-key: aria-key-77216-94821" \
  -H "Content-Type: application/json" \
  -d '{"message": "¿Qué es la inteligencia artificial?"}' \
  https://node-aria-ai.komodo-host.site/chat
```

**Enviar mensaje con streaming (letras en tiempo real):**
```bash
curl -s -N -X POST \
  -H "x-api-key: aria-key-77216-94821" \
  -H "Content-Type: application/json" \
  -d '{"message": "Explícame la IA", "stream": true}' \
  https://node-aria-ai.komodo-host.site/chat
```
> El flag `-N` desactiva el buffer de curl para ver el stream en tiempo real.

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

---

### Uso desde Windows (PowerShell):

**Enviar mensaje:**
```powershell
$body = @{ message = "Hola, ¿cómo estás?" } | ConvertTo-Json
Invoke-RestMethod -Method POST `
  -Uri "https://node-aria-ai.komodo-host.site/chat" `
  -Headers @{"x-api-key"="aria-key-77216-94821"; "Content-Type"="application/json"} `
  -Body $body
```

**Nuevo chat con identidad:**
```powershell
$body = @{ clientId = "mi-bot"; systemPrompt = "Eres un asistente técnico." } | ConvertTo-Json
Invoke-RestMethod -Method POST `
  -Uri "https://node-aria-ai.komodo-host.site/chats/new" `
  -Headers @{"x-api-key"="aria-key-77216-94821"; "Content-Type"="application/json"} `
  -Body $body
```

---

### Respuesta del streaming (SSE):

```
: aria-stream-start

data: {"delta":"La "}

data: {"delta":"inteligencia "}

data: {"delta":"artificial "}

data: {"done":true,"ok":true,"clientId":"default","conversationId":"conv_abc","reply":"La inteligencia artificial..."}
```

---

### Archivos de datos:

| Archivo | Descripción |
|---------|-------------|
| `token.txt` | JWT Bearer capturado de Opera |
| `aria-meta.json` | Clave de cifrado capturada |
| `admin.json` | Configuración del servidor |
| `chats.json` | Historial de chats y clientes |
| `.opera-cdp-profile/` | Perfil de Opera para CDP |

---

### Panel web:

El proyecto incluye una visualización web: `index.html` con un panel visual de una sola página en **GitHub Pages**. Permite gestionar chats, clientes, historial, configuración del servidor y hablar con la IA directamente desde el navegador.

---

### Disclaimer:
Este proyecto no es oficial de Opera ni está afiliado con Opera Software. Aria es un producto de Opera. El uso de métodos no oficiales de acceso puede estar sujeto a restricciones. El uso de esta herramienta es bajo tu propia responsabilidad.

---

[![Ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/toxipain)
