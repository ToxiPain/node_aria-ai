import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  getToken,
  extractJwt,
  decodeJwtPayload,
  isJwtExpiringSoon,
  getSavedEncryptionKey,
  TOKEN_FILE,
} from "./get-token.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENDPOINT =
  process.env.ARIA_CHAT_ENDPOINT ||
  "https://composer.opera-api.com/api/v2/a-chat";
const ADMIN_FILE = path.join(__dirname, "admin.json");
const CHATS_FILE = path.join(__dirname, "chats.json");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const API_KEY = process.env.ARIA_API_KEY || "";

const DEFAULT_ADMIN = {
  systemPrompt: "",
  timezone: "-06:00",
  uiLanguage: "es_419",
  refreshBeforeSec: 60,
  maxHistoryPerChat: 50,
  defaultClientId: "default",
};

const DEFAULT_CHATS_STORE = {
  clients: {},
};

function sanitizeClientId(rawId) {
  if (typeof rawId !== "string") return "default";
  const cleaned = rawId.trim();
  return cleaned || "default";
}

function normalizeChatRecord(c, fallbackClientId) {
  return {
    id: c.id,
    title: c.title || "Nuevo chat",
    clientId: sanitizeClientId(c.clientId || fallbackClientId),
    systemPrompt: c.systemPrompt || "",
    createdAt: c.createdAt || new Date().toISOString(),
    updatedAt: c.updatedAt || new Date().toISOString(),
    lastMessage: c.lastMessage || "",
    lastReply: c.lastReply || "",
    messages: Array.isArray(c.messages) ? c.messages : [],
  };
}

function ensureClientBucket(store, clientId) {
  const cid = sanitizeClientId(clientId);
  if (!store.clients || typeof store.clients !== "object") {
    store.clients = {};
  }
  if (!store.clients[cid]) {
    store.clients[cid] = {
      activeChatId: null,
      chats: [],
    };
  } else {
    store.clients[cid].activeChatId =
      typeof store.clients[cid].activeChatId === "string"
        ? store.clients[cid].activeChatId
        : null;
    store.clients[cid].chats = Array.isArray(store.clients[cid].chats)
      ? store.clients[cid].chats.map((c) => normalizeChatRecord(c, cid))
      : [];
  }
  return store.clients[cid];
}

async function readJsonSafe(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return structuredClone(fallback);
  }
}

async function writeJsonAtomic(filePath, data) {
  const tmpFile = `${filePath}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(data, null, 2), "utf8");
  await fs.rename(tmpFile, filePath);
}

export async function loadAdminConfig() {
  const current = await readJsonSafe(ADMIN_FILE, DEFAULT_ADMIN);
  const merged = {
    ...DEFAULT_ADMIN,
    ...current,
    refreshBeforeSec: Number(
      current?.refreshBeforeSec ?? DEFAULT_ADMIN.refreshBeforeSec
    ),
    maxHistoryPerChat: Number(
      current?.maxHistoryPerChat ?? DEFAULT_ADMIN.maxHistoryPerChat
    ),
  };
  try {
    await fs.access(ADMIN_FILE);
  } catch {
    await writeJsonAtomic(ADMIN_FILE, merged);
  }
  return merged;
}

export async function saveAdminConfig(patch) {
  const current = await loadAdminConfig();
  const next = {
    ...current,
    ...patch,
    refreshBeforeSec: Number(
      patch?.refreshBeforeSec ?? current.refreshBeforeSec
    ),
    maxHistoryPerChat: Number(
      patch?.maxHistoryPerChat ?? current.maxHistoryPerChat
    ),
  };
  await writeJsonAtomic(ADMIN_FILE, next);
  return next;
}

export async function loadChatsStore() {
  const rawData = await readJsonSafe(CHATS_FILE, DEFAULT_CHATS_STORE);
  const store = { clients: {} };

  if (rawData?.clients && typeof rawData.clients === "object") {
    for (const [cid, bucket] of Object.entries(rawData.clients)) {
      const cleanCid = sanitizeClientId(cid);
      store.clients[cleanCid] = {
        activeChatId:
          typeof bucket?.activeChatId === "string" ? bucket.activeChatId : null,
        chats: Array.isArray(bucket?.chats)
          ? bucket.chats.map((c) => normalizeChatRecord(c, cleanCid))
          : [],
      };
    }
  } else if (Array.isArray(rawData?.chats)) {
    const bucket = ensureClientBucket(store, "default");
    bucket.activeChatId =
      typeof rawData.activeChatId === "string" ? rawData.activeChatId : null;
    bucket.chats = rawData.chats.map((c) => normalizeChatRecord(c, "default"));
  }

  try {
    await fs.access(CHATS_FILE);
  } catch {
    await writeJsonAtomic(CHATS_FILE, store);
  }

  return store;
}

async function saveChatsStore(store) {
  await writeJsonAtomic(CHATS_FILE, store);
}

function buildEffectiveQuery({ query, isNewChat, systemPrompt }) {
  const cleanPrompt =
    typeof systemPrompt === "string" ? systemPrompt.trim() : "";
  if (isNewChat && cleanPrompt) {
    return `[Instrucciones del sistema / contexto inicial]\n${cleanPrompt}\n\n[Mensaje del usuario]\n${query}`;
  }
  return query;
}

function appendChatExchange(
  store,
  {
    clientId,
    id,
    title,
    systemPrompt,
    userMessage,
    assistantReply,
    maxHistory,
  }
) {
  if (!id) return null;
  const cid = sanitizeClientId(clientId);
  const bucket = ensureClientBucket(store, cid);
  const now = new Date().toISOString();

  let chat = bucket.chats.find((c) => c.id === id);

  if (!chat) {
    chat = {
      id,
      title: title || userMessage.slice(0, 48) || "Nuevo chat",
      clientId: cid,
      systemPrompt: systemPrompt || "",
      createdAt: now,
      updatedAt: now,
      lastMessage: "",
      lastReply: "",
      messages: [],
    };
    bucket.chats.push(chat);
  } else if (title) {
    chat.title = title;
  }

  chat.updatedAt = now;
  chat.lastMessage = userMessage;
  chat.lastReply = assistantReply;
  chat.messages.push(
    { role: "user", content: userMessage, timestamp: now },
    { role: "assistant", content: assistantReply, timestamp: now }
  );

  const limit = Math.max(2, Number(maxHistory || 50) * 2);
  if (chat.messages.length > limit) {
    chat.messages = chat.messages.slice(-limit);
  }

  bucket.activeChatId = id;
  return chat;
}

export function createAriaClient(options = {}) {
  const clientId = sanitizeClientId(options.clientId || "default");

  async function getAuthStatus() {
    const admin = await loadAdminConfig();
    try {
      const raw = await fs.readFile(TOKEN_FILE, "utf8");
      const token = extractJwt(raw);
      if (!token) {
        return {
          hasToken: false,
          expiringSoon: true,
          expiresAt: null,
          secondsRemaining: 0,
        };
      }
      const payload = decodeJwtPayload(token);
      const nowSec = Math.floor(Date.now() / 1000);
      const exp = typeof payload?.exp === "number" ? payload.exp : null;
      const secondsRemaining = exp ? Math.max(0, exp - nowSec) : null;
      return {
        hasToken: true,
        expiringSoon: isJwtExpiringSoon(token, admin.refreshBeforeSec),
        expiresAt: exp ? new Date(exp * 1000).toISOString() : null,
        secondsRemaining,
        uid: payload?.uid ?? null,
      };
    } catch {
      return {
        hasToken: false,
        expiringSoon: true,
        expiresAt: null,
        secondsRemaining: 0,
      };
    }
  }

  async function resolveToken(forceRefresh = false) {
    const admin = await loadAdminConfig();

    if (!forceRefresh) {
      try {
        const raw = await fs.readFile(TOKEN_FILE, "utf8");
        const clean = extractJwt(raw);
        if (clean && !isJwtExpiringSoon(clean, admin.refreshBeforeSec)) {
          return clean;
        }
        if (clean) {
          console.log(
            `[Auth:${clientId}] Token próximo a vencer (<= ${admin.refreshBeforeSec}s). Renovando...`
          );
        }
      } catch {}
    } else {
      console.log(`[Auth:${clientId}] Renovación forzada de token...`);
    }

    return await getToken();
  }

  async function createNewChat({ systemPrompt } = {}) {
    const store = await loadChatsStore();
    const admin = await loadAdminConfig();
    const bucket = ensureClientBucket(store, clientId);
    bucket.activeChatId = null;
    await saveChatsStore(store);

    return {
      clientId,
      activeChatId: null,
      systemPrompt:
        typeof systemPrompt === "string"
          ? systemPrompt
          : options.systemPrompt ?? admin.systemPrompt,
    };
  }

  async function listChats() {
    const store = await loadChatsStore();
    const bucket = ensureClientBucket(store, clientId);
    return {
      clientId,
      activeChatId: bucket.activeChatId,
      chats: bucket.chats,
    };
  }

  async function getChat(chatId) {
    const store = await loadChatsStore();
    const bucket = ensureClientBucket(store, clientId);
    return bucket.chats.find((c) => c.id === chatId) || null;
  }

  async function setActiveChat(chatId) {
    const store = await loadChatsStore();
    const bucket = ensureClientBucket(store, clientId);
    const chat = bucket.chats.find((c) => c.id === chatId);
    if (!chat) {
      return null;
    }
    bucket.activeChatId = chatId;
    await saveChatsStore(store);
    return chat;
  }

  async function deleteChat(chatId) {
    const store = await loadChatsStore();
    const bucket = ensureClientBucket(store, clientId);
    const before = bucket.chats.length;
    bucket.chats = bucket.chats.filter((c) => c.id !== chatId);
    if (bucket.activeChatId === chatId) {
      bucket.activeChatId = bucket.chats[0]?.id || null;
    }
    await saveChatsStore(store);
    return bucket.chats.length < before;
  }

  async function sendMessage(
    query,
    {
      chatId = undefined,
      newChat = false,
      systemPrompt = undefined,
      onChunk = null,
      retried401 = false,
    } = {}
  ) {
    if (!query || typeof query !== "string" || !query.trim()) {
      throw new Error("El campo 'query' es obligatorio.");
    }

    const admin = await loadAdminConfig();
    const store = await loadChatsStore();
    const bucket = ensureClientBucket(store, clientId);
    const encryptionKey = await getSavedEncryptionKey();
    const token = await resolveToken(retried401);

    const requestedChatId =
      typeof chatId === "string" && chatId.trim() ? chatId.trim() : null;

    const targetConvId = newChat
      ? null
      : requestedChatId || bucket.activeChatId;

    const isStartingNewChat = !targetConvId;
    const effectiveSystemPrompt =
      typeof systemPrompt === "string"
        ? systemPrompt
        : options.systemPrompt ?? admin.systemPrompt;

    const finalQuery = buildEffectiveQuery({
      query: query.trim(),
      isNewChat: isStartingNewChat,
      systemPrompt: effectiveSystemPrompt,
    });

    const payload = {
      request_source: "side_panel",
      stream: true,
      supported_features: ["monetization_v3", "shopping_v2"],
      encryption: { key: encryptionKey },
      linkify_mode: "enabled",
      query: finalQuery,
      user_consent: { browsing_history: false, open_tabs_data: false },
    };

    if (targetConvId) {
      payload.conversation_id = targetConvId;
    }

    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        accept: "text/event-stream",
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "x-opera-timezone": admin.timezone,
        "x-opera-ui-language": admin.uiLanguage,
      },
      body: JSON.stringify(payload),
    });

    if (res.status === 401 && !retried401) {
      console.warn(`[401:${clientId}] Token rechazado/vencido. Renovando...`);
      return sendMessage(query, {
        chatId,
        newChat,
        systemPrompt,
        onChunk,
        retried401: true,
      });
    }

    if (res.status === 404 && targetConvId) {
      console.warn(
        `[404:${clientId}] Chat ${targetConvId} no encontrado. Creando nuevo...`
      );
      if (bucket.activeChatId === targetConvId) {
        bucket.activeChatId = null;
        await saveChatsStore(store);
      }
      return sendMessage(query, {
        chatId: null,
        newChat: true,
        systemPrompt,
        onChunk,
        retried401,
      });
    }

    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`Error HTTP ${res.status}: ${errBody}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let reply = "";
    let serverConvId = targetConvId;
    let title = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;

        const jsonStr = line.slice(5).trim();
        if (!jsonStr || jsonStr === "null") continue;

        let event;
        try {
          event = JSON.parse(jsonStr);
        } catch {
          continue;
        }

        if (event.metadata?.conversation_id) {
          serverConvId = event.metadata.conversation_id;
        }
        if (event.metadata?.title) {
          title = event.metadata.title;
        }
        if (
          event.response_type === "text" &&
          event.response?.content_type === "text" &&
          typeof event.response.message === "string"
        ) {
          reply += event.response.message;
          if (typeof onChunk === "function") {
            onChunk(event.response.message);
          }
        }
      }
    }

    const updatedStore = await loadChatsStore();
    let savedChat = null;
    if (serverConvId) {
      savedChat = appendChatExchange(updatedStore, {
        clientId,
        id: serverConvId,
        title: title || query.trim().slice(0, 48),
        systemPrompt: isStartingNewChat ? effectiveSystemPrompt : undefined,
        userMessage: query.trim(),
        assistantReply: reply,
        maxHistory: admin.maxHistoryPerChat,
      });
      await saveChatsStore(updatedStore);
    }

    return {
      ok: true,
      clientId,
      conversationId: serverConvId,
      reply,
      chat: savedChat,
    };
  }

  return {
    clientId,
    getAuthStatus,
    resolveToken,
    sendMessage,
    createNewChat,
    listChats,
    getChat,
    setActiveChat,
    deleteChat,
    getAdminConfig: loadAdminConfig,
    updateAdminConfig: saveAdminConfig,
  };
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
    "access-control-allow-headers":
      "content-type,authorization,x-api-key,x-client-id,cache-control,pragma",
  });
  res.end(JSON.stringify(data, null, 2));
}

async function readBodyJson(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function isAuthorized(req) {
  if (!API_KEY) return true;
  const headerKey = req.headers["x-api-key"];
  const authHeader = req.headers["authorization"] || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  return headerKey === API_KEY || bearer === API_KEY;
}

// ─── Streaming SSE helper ────────────────────────────────────────────────────
// Escribe headers SSE de inmediato y retorna helpers flush-safe.
// Node HTTP en modo chunked no tiene flush() nativo, pero escribir
// directamente al socket con socket.write() vacía el buffer de inmediato.
function startSseResponse(res) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",          // desactiva buffering en Nginx
    "access-control-allow-origin": "*",
    "access-control-allow-headers":
      "content-type,authorization,x-api-key,x-client-id,cache-control,pragma",
  });

  // Primer byte inmediato para que el cliente confirme la conexión
  res.write(": aria-stream-start\n\n");

  function sendEvent(data) {
    const line = `data: ${JSON.stringify(data)}\n\n`;
    // Escribir directo al socket underlyingSocket evita el buffer de Node
    if (res.socket && !res.socket.destroyed) {
      res.socket.write(line);
    } else {
      res.write(line);
    }
  }

  function end() {
    try { res.end(); } catch {}
  }

  return { sendEvent, end };
}
// ────────────────────────────────────────────────────────────────────────────

export function startApiServer() {
  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
        "access-control-allow-headers":
          "content-type,authorization,x-api-key,x-client-id,cache-control,pragma",
        "access-control-max-age": "86400",
      });
      res.end();
      return;
    }

    if (!isAuthorized(req)) {
      sendJson(res, 401, {
        ok: false,
        error: "No autorizado (API key inválida).",
      });
      return;
    }

    const url = new URL(
      req.url || "/",
      `http://${req.headers.host || "localhost"}`
    );
    const pathname = url.pathname;
    const rawClientId =
      req.headers["x-client-id"] || url.searchParams.get("clientId") || "";

    try {
      if (req.method === "GET" && pathname === "/health") {
        const client = createAriaClient({ clientId: rawClientId || "default" });
        const auth = await client.getAuthStatus();
        sendJson(res, 200, { ok: true, service: "aria-api", auth });
        return;
      }

      if (req.method === "GET" && pathname === "/auth/status") {
        const client = createAriaClient({ clientId: rawClientId || "default" });
        const auth = await client.getAuthStatus();
        sendJson(res, 200, { ok: true, auth });
        return;
      }

      if (req.method === "POST" && pathname === "/auth/refresh") {
        const client = createAriaClient({ clientId: rawClientId || "default" });
        await client.resolveToken(true);
        const auth = await client.getAuthStatus();
        sendJson(res, 200, { ok: true, refreshed: true, auth });
        return;
      }

      if (req.method === "GET" && pathname === "/admin") {
        const config = await loadAdminConfig();
        sendJson(res, 200, { ok: true, admin: config });
        return;
      }

      if (req.method === "PUT" && pathname === "/admin") {
        const body = await readBodyJson(req);
        const config = await saveAdminConfig(body);
        sendJson(res, 200, { ok: true, admin: config });
        return;
      }

      if (req.method === "GET" && pathname === "/clients") {
        const store = await loadChatsStore();
        const summary = Object.entries(store.clients).map(([cid, bucket]) => ({
          clientId: cid,
          activeChatId: bucket.activeChatId,
          totalChats: bucket.chats.length,
        }));
        sendJson(res, 200, { ok: true, clients: summary });
        return;
      }

      if (req.method === "GET" && pathname === "/chats") {
        const client = createAriaClient({ clientId: rawClientId || "default" });
        const data = await client.listChats();
        sendJson(res, 200, { ok: true, ...data });
        return;
      }

      if (req.method === "POST" && pathname === "/chats/new") {
        const body = await readBodyJson(req);
        const effectiveClientId =
          body.clientId || rawClientId || "default";
        const client = createAriaClient({ clientId: effectiveClientId });
        const result = await client.createNewChat({
          systemPrompt: body.systemPrompt,
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "PUT" && pathname === "/chats/active") {
        const body = await readBodyJson(req);
        const effectiveClientId =
          body.clientId || rawClientId || "default";
        if (!body.chatId) {
          sendJson(res, 400, { ok: false, error: "Falta 'chatId'." });
          return;
        }
        const client = createAriaClient({ clientId: effectiveClientId });
        const chat = await client.setActiveChat(body.chatId);
        if (!chat) {
          sendJson(res, 404, {
            ok: false,
            error: "Chat no encontrado para este cliente.",
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          clientId: client.clientId,
          activeChatId: chat.id,
          chat,
        });
        return;
      }

      const chatMatch = pathname.match(/^\/chats\/([^/]+)$/);
      if (chatMatch) {
        const chatId = decodeURIComponent(chatMatch[1]);
        const client = createAriaClient({ clientId: rawClientId || "default" });

        if (req.method === "GET") {
          const chat = await client.getChat(chatId);
          if (!chat) {
            sendJson(res, 404, { ok: false, error: "Chat no encontrado." });
            return;
          }
          sendJson(res, 200, { ok: true, chat });
          return;
        }
        if (req.method === "DELETE") {
          const deleted = await client.deleteChat(chatId);
          sendJson(res, 200, { ok: true, deleted });
          return;
        }
      }

      if (req.method === "POST" && pathname === "/chat") {
        const body = await readBodyJson(req);
        const query = body.message ?? body.query ?? body.prompt;
        const effectiveClientId =
          body.clientId || rawClientId || "default";

        if (!query || typeof query !== "string" || !query.trim()) {
          sendJson(res, 400, {
            ok: false,
            error: "Debes enviar 'message' o 'query' en el cuerpo JSON.",
          });
          return;
        }

        const client = createAriaClient({ clientId: effectiveClientId });

        if (body.stream === true) {
          // ── STREAMING REAL: headers + primer byte inmediatos ──────────────
          const sse = startSseResponse(res);

          try {
            const result = await client.sendMessage(query, {
              chatId: body.chatId,
              newChat: Boolean(body.newChat),
              systemPrompt: body.systemPrompt,
              onChunk: (delta) => {
                sse.sendEvent({ delta });
              },
            });

            sse.sendEvent({ done: true, ...result });
          } catch (err) {
            sse.sendEvent({ error: err.message });
          } finally {
            sse.end();
          }
          return;
        }

        // ── MODO NO-STREAMING ─────────────────────────────────────────────
        const result = await client.sendMessage(query, {
          chatId: body.chatId,
          newChat: Boolean(body.newChat),
          systemPrompt: body.systemPrompt,
        });

        sendJson(res, 200, result);
        return;
      }

      sendJson(res, 404, { ok: false, error: "Endpoint no encontrado." });
    } catch (err) {
      console.error(`[API Error] ${req.method} ${pathname}:`, err.message);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: err.message });
      } else {
        try {
          res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
          res.end();
        } catch {}
      }
    }
  });

  server.listen(PORT, HOST, () => {
    console.log(`[aria-api] Escuchando en http://${HOST}:${PORT}`);
  });

  return server;
}

await loadAdminConfig();
await loadChatsStore();
startApiServer();
