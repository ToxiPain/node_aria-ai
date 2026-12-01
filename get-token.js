import fsSync from "node:fs";
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const TOKEN_FILE = path.join(__dirname, "token.txt");
export const META_FILE = path.join(__dirname, "aria-meta.json");
export const DEFAULT_ENCRYPTION_KEY =
  "pE4GbQKWKwj9A7sBUUtAkDgYQ0m7c60CQPmlF91iGdA=";

function resolveOperaExe() {
  if (process.env.OPERA_EXE) return process.env.OPERA_EXE;
  if (process.env.BROWSER_EXE) return process.env.BROWSER_EXE;

  const candidates = [
    "/usr/bin/opera",
    "/usr/bin/opera-stable",
    "/snap/bin/opera",
  ];

  for (const exe of candidates) {
    if (fsSync.existsSync(exe)) return exe;
  }

  return "/usr/bin/opera";
}

const OPERA_EXE = resolveOperaExe();
const DEBUG_PORT = Number(process.env.OPERA_DEBUG_PORT || 9333);
const USER_DATA_DIR =
  process.env.OPERA_USER_DATA || path.join(__dirname, ".opera-cdp-profile");
const PROBE_MESSAGE = process.env.ARIA_PROBE_MSG || "hola";
const FOLLOWUP_MESSAGE = "ok";
const FOLLOWUP_DELAY_MS = 3000;
const AFTER_OK_RETRY_MS = 10000;
const INITIAL_WAIT_MS = Number(process.env.INITIAL_WAIT_MS || 4500);
const RETRY_CTRL_O_MS = Number(process.env.RETRY_CTRL_O_MS || 5000);
const TIMEOUT_MS = Number(process.env.TOKEN_TIMEOUT_MS || 120000);
const XVFB_SCREEN = process.env.XVFB_SCREEN || "1280x800x24";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function extractJwt(val) {
  if (!val || typeof val !== "string") return null;
  const trimmed = val.trim();
  const bearerMatch = trimmed.match(
    /Bearer\s+(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/i
  );
  if (bearerMatch) return bearerMatch[1];

  const rawMatch = trimmed.match(
    /^(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/
  );
  return rawMatch ? rawMatch[1] : null;
}

export function decodeJwtPayload(token) {
  const clean = extractJwt(token);
  if (!clean) return null;
  try {
    const parts = clean.split(".");
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function isJwtExpiringSoon(token, bufferSeconds = 60) {
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload.exp !== "number") return false;
  const nowSec = Math.floor(Date.now() / 1000);
  return payload.exp - nowSec <= bufferSeconds;
}

export async function getSavedEncryptionKey() {
  try {
    const raw = await fs.readFile(META_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.encryptionKey === "string" &&
      parsed.encryptionKey.trim()
    ) {
      return parsed.encryptionKey.trim();
    }
  } catch {}
  return process.env.ARIA_ENCRYPTION_KEY || DEFAULT_ENCRYPTION_KEY;
}

function extractAuthFromHeaders(headers) {
  if (!headers || typeof headers !== "object") return null;
  let jwt = null;
  let encKey = null;

  for (const [k, v] of Object.entries(headers)) {
    const lk = k.toLowerCase();
    if (lk === "authorization") {
      const found = extractJwt(v);
      if (found) jwt = found;
    } else if (
      lk === "x-aria-encryption-key" &&
      typeof v === "string" &&
      v.trim()
    ) {
      encKey = v.trim();
    }
  }

  return jwt ? { jwt, encKey } : null;
}

async function sendCtrlO() {
  try {
    const { stdout } = await execFileAsync("xdotool", [
      "search",
      "--onlyvisible",
      "--class",
      "opera",
    ]);
    const winIds = stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (winIds.length > 0) {
      await execFileAsync("xdotool", [
        "windowactivate",
        "--sync",
        winIds[0],
        "key",
        "--clearmodifiers",
        "ctrl+o",
      ]);
      return;
    }
  } catch {}

  await execFileAsync("xdotool", ["key", "--clearmodifiers", "ctrl+o"]);
}

function encodeWsTextFrame(str) {
  const payload = Buffer.from(str, "utf8");
  const mask = crypto.randomBytes(4);
  const len = payload.length;

  const header =
    len < 126
      ? Buffer.from([0x81, 0x80 | len])
      : len < 65536
        ? Buffer.concat([Buffer.from([0x81, 0x80 | 126]), Buffer.alloc(2)])
        : Buffer.concat([Buffer.from([0x81, 0x80 | 127]), Buffer.alloc(8)]);

  if (len >= 126 && len < 65536) header.writeUInt16BE(len, 2);
  if (len >= 65536) header.writeBigUInt64BE(BigInt(len), 2);

  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

function decodeWsFrames(state) {
  const out = [];
  let buf = state.buf;

  while (buf.length >= 2) {
    const opcode = buf[0] & 0x0f;
    const masked = (buf[1] & 0x80) !== 0;
    let len = buf[1] & 0x7f;
    let offset = 2;

    if (len === 126) {
      if (buf.length < offset + 2) break;
      len = buf.readUInt16BE(offset);
      offset += 2;
    } else if (len === 127) {
      if (buf.length < offset + 8) break;
      len = Number(buf.readBigUInt64BE(offset));
      offset += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (buf.length < offset + maskLen + len) break;

    const key = masked ? buf.subarray(offset, offset + 4) : null;
    offset += maskLen;

    const data = Buffer.from(buf.subarray(offset, offset + len));
    if (masked && key) {
      for (let i = 0; i < data.length; i++) data[i] ^= key[i & 3];
    }

    buf = buf.subarray(offset + len);
    if (opcode === 0x1) out.push(data.toString("utf8"));
    else if (opcode === 0x8) break;
  }

  state.buf = buf;
  return out;
}

function connectCdpSocket(wsUrl) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(wsUrl);
    const key = crypto.randomBytes(16).toString("base64");

    const req = http.request({
      hostname: parsed.hostname,
      port: Number(parsed.port || 80),
      path: `${parsed.pathname}${parsed.search}`,
      method: "GET",
      headers: {
        Upgrade: "websocket",
        Connection: "Upgrade",
        "Sec-WebSocket-Key": key,
        "Sec-WebSocket-Version": "13",
      },
    });

    req.on("upgrade", (_res, socket) => {
      const state = { buf: Buffer.alloc(0) };
      const listeners = new Set();
      const waiters = new Map();
      let nextId = 1;

      socket.on("data", (chunk) => {
        state.buf = Buffer.concat([state.buf, chunk]);
        for (const msg of decodeWsFrames(state)) {
          for (const fn of listeners) fn(msg);
          try {
            const parsedMsg = JSON.parse(msg);
            if (typeof parsedMsg.id === "number" && waiters.has(parsedMsg.id)) {
              const w = waiters.get(parsedMsg.id);
              waiters.delete(parsedMsg.id);
              parsedMsg.error
                ? w.reject(new Error(parsedMsg.error.message))
                : w.resolve(parsedMsg.result);
            }
          } catch {}
        }
      });

      socket.on("error", () => {});

      resolve({
        call(method, params = {}) {
          const id = nextId++;
          return new Promise((resFn, rejFn) => {
            waiters.set(id, { resolve: resFn, reject: rejFn });
            socket.write(
              encodeWsTextFrame(JSON.stringify({ id, method, params }))
            );
          });
        },
        onMessage(fn) {
          listeners.add(fn);
        },
        close() {
          listeners.clear();
          socket.destroy();
        },
      });
    });

    req.on("error", reject);
    req.end();
  });
}

async function listTargets(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

async function waitForPort(port, deadline) {
  while (Date.now() < deadline) {
    const targets = await listTargets(port);
    if (targets.length > 0) return targets;
    await sleep(300);
  }
  throw new Error(`No respondió el puerto CDP ${port} de Opera.`);
}

async function clickConsentIfPresent(client) {
  const consentRes = await client.call("Runtime.evaluate", {
    expression: `
      (() => {
        const btn =
          document.querySelector('button[data-testid="i-agree-consent-button"]') ||
          Array.from(document.querySelectorAll('button')).find((b) =>
            /^(aceptar|accept|agree|i agree)$/i.test((b.textContent || '').trim()) ||
            /aceptar|i agree/i.test((b.textContent || '').trim())
          );
        if (!btn || btn.disabled) return { clicked: false };
        const rect = btn.getBoundingClientRect();
        const style = getComputedStyle(btn);
        if (rect.width <= 0 || rect.height <= 0 || style.display === 'none' || style.visibility === 'hidden') {
          return { clicked: false };
        }
        btn.scrollIntoView({ block: 'center', inline: 'nearest' });
        btn.focus();
        for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
          btn.dispatchEvent(new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            view: window,
            buttons: 1
          }));
        }
        if (typeof btn.click === 'function') btn.click();
        return { clicked: true };
      })()
    `,
    returnByValue: true,
  });

  if (consentRes?.result?.value?.clicked) {
    console.log("[CDP] Botón de consentimiento pulsado");
    await sleep(400);
    return true;
  }
  return false;
}

async function sendTextAndSubmit(client, messageText) {
  await clickConsentIfPresent(client);

  const fillRes = await client.call("Runtime.evaluate", {
    expression: `
      ((msg) => {
        const el =
          document.querySelector('textarea#chat-input[data-testid="chat-input"]') ||
          document.querySelector('textarea#chat-input') ||
          document.querySelector('textarea[data-testid="chat-input"]');
        if (!el) return { found: false };

        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        el.focus();
        el.click();

        const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
        if (desc && typeof desc.set === 'function') {
          desc.set.call(el, msg);
        } else {
          el.value = msg;
        }

        el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        return { found: true };
      })(${JSON.stringify(messageText)})
    `,
    returnByValue: true,
  });

  if (!fillRes?.result?.value?.found) return false;

  await client
    .call("Runtime.evaluate", {
      expression: `
        (() => {
          const el = document.querySelector('textarea#chat-input') || document.querySelector('textarea[data-testid="chat-input"]');
          if (el) el.focus();
        })()
      `,
    })
    .catch(() => {});

  await client.call("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Enter",
    code: "Enter",
    text: "\r",
    unmodifiedText: "\r",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
  });
  await client.call("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
  });

  await client
    .call("Runtime.evaluate", {
      expression: `
        (() => {
          const el = document.querySelector('textarea#chat-input') || document.querySelector('textarea[data-testid="chat-input"]');
          if (!el) return;
          const form = el.closest('form');
          const btn =
            (form && form.querySelector('button[type="submit"], button[aria-label*="send" i], button[aria-label*="enviar" i]')) ||
            document.querySelector('button[data-testid*="send" i], button[aria-label*="send" i], button[aria-label*="enviar" i]');
          if (btn && !btn.disabled) btn.click();
        })()
      `,
    })
    .catch(() => {});

  return true;
}

async function tryInteractWithChat(
  target,
  messageText,
  state,
  stopSignal,
  onOkSent
) {
  if (stopSignal.done) return;
  const client = await connectCdpSocket(target.webSocketDebuggerUrl);
  try {
    await client.call("Runtime.enable");
    await client.call("Input.enable").catch(() => {});

    const url = target.webSocketDebuggerUrl;
    await clickConsentIfPresent(client);

    if (!state.typedTargets.has(url)) {
      const sent = await sendTextAndSubmit(client, messageText);
      if (sent) {
        state.typedTargets.add(url);
        state.sentAtByTarget.set(url, Date.now());
        console.log(`[CDP] Texto "${messageText}" escrito y envío disparado`);
      }
      return;
    }

    const sentAt = state.sentAtByTarget.get(url);
    if (
      !stopSignal.done &&
      sentAt &&
      !state.followupTargets.has(url) &&
      Date.now() - sentAt >= FOLLOWUP_DELAY_MS
    ) {
      const sentOk = await sendTextAndSubmit(client, FOLLOWUP_MESSAGE);
      if (sentOk) {
        state.followupTargets.add(url);
        console.log(`[CDP] Enviado "${FOLLOWUP_MESSAGE}" tras "${messageText}"`);
        if (typeof onOkSent === "function") onOkSent();
      }
    }
  } catch (err) {
    console.warn(`[CDP] Aviso en target: ${err.message}`);
  } finally {
    try {
      client.close();
    } catch {}
  }
}

async function attachListener(target, onCaptured, stopSignal) {
  const client = await connectCdpSocket(target.webSocketDebuggerUrl);

  client.onMessage((raw) => {
    if (stopSignal.done) return;
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }

    if (data.method === "Network.requestWillBeSentExtraInfo") {
      const res = extractAuthFromHeaders(data.params?.headers);
      if (res) onCaptured(res);
    } else if (data.method === "Network.requestWillBeSent") {
      const res = extractAuthFromHeaders(data.params?.request?.headers);
      if (res) onCaptured(res);
    }
  });

  await client.call("Network.enable");
  await client.call("Page.enable");

  return () => {
    try {
      client.close();
    } catch {}
  };
}

function launchOperaInCurrentEnv() {
  const args = [
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${USER_DATA_DIR}`,
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=WelcomePage,OperaWelcomePage",
    "--suppress-message-center-popups",
    "--disable-notifications",
    "--window-size=1280,800",
  ];

  const child = spawn(OPERA_EXE, args, {
    stdio: "ignore",
    detached: false,
    env: process.env,
  });

  child.on("error", (err) => {
    console.error(`[Opera] No se pudo iniciar (${OPERA_EXE}): ${err.message}`);
  });

  return child;
}

function isInteractiveTarget(t) {
  return t.type === "page" || t.type === "webview";
}

async function runSingleAttempt(attemptNum) {
  const deadline = Date.now() + TIMEOUT_MS;
  console.log(
    `[Opera] Intento #${attemptNum} - Lanzando (${OPERA_EXE}) en puerto ${DEBUG_PORT}...`
  );
  const operaProc = launchOperaInCurrentEnv();

  try {
    await waitForPort(DEBUG_PORT, deadline);
    console.log(`[Opera] Esperando ${INITIAL_WAIT_MS}ms para que cargue...`);
    await sleep(INITIAL_WAIT_MS);

    const attachedUrls = new Set();
    const cleanups = [];
    const stopSignal = { done: false };
    const interactionState = {
      typedTargets: new Set(),
      sentAtByTarget: new Map(),
      followupTargets: new Set(),
    };
    let lastCtrlO = 0;

    let resolveRace;
    let rejectRace;
    const racePromise = new Promise((res, rej) => {
      resolveRace = res;
      rejectRace = rej;
    });

    let afterOkTimer = null;
    const armAfterOkRetry = () => {
      if (afterOkTimer || stopSignal.done) return;
      afterOkTimer = setTimeout(() => {
        if (stopSignal.done) return;
        stopSignal.done = true;
        rejectRace(
          new Error(
            `No se detectó token ${AFTER_OK_RETRY_MS / 1000}s después de enviar "${FOLLOWUP_MESSAGE}".`
          )
        );
      }, AFTER_OK_RETRY_MS);
    };

    const totalTimer = setTimeout(() => {
      if (stopSignal.done) return;
      stopSignal.done = true;
      rejectRace(new Error("No se capturó ningún Bearer JWT a tiempo."));
    }, Math.max(1000, deadline - Date.now()));

    const onCaptured = (payload) => {
      if (stopSignal.done) return;
      stopSignal.done = true;
      resolveRace(payload);
    };

    const loopTask = (async () => {
      while (!stopSignal.done && Date.now() < deadline) {
        try {
          if (
            interactionState.typedTargets.size === 0 &&
            Date.now() - lastCtrlO >= RETRY_CTRL_O_MS
          ) {
            lastCtrlO = Date.now();
            console.log("[Keys] Enviando Ctrl + O via xdotool...");
            await sendCtrlO().catch((e) =>
              console.warn(`[Keys] Aviso xdotool: ${e.message}`)
            );
          }

          const targets = await listTargets(DEBUG_PORT);
          for (const t of targets) {
            if (
              !t.webSocketDebuggerUrl ||
              attachedUrls.has(t.webSocketDebuggerUrl)
            ) {
              continue;
            }
            attachedUrls.add(t.webSocketDebuggerUrl);
            console.log(
              `[CDP] Escuchando target (${t.type}): ${t.title || t.url || t.type}`
            );
            attachListener(t, onCaptured, stopSignal)
              .then((fn) => cleanups.push(fn))
              .catch(() => {});
          }

          for (const t of targets) {
            if (
              !t.webSocketDebuggerUrl ||
              !isInteractiveTarget(t) ||
              stopSignal.done
            ) {
              continue;
            }
            await tryInteractWithChat(
              t,
              PROBE_MESSAGE,
              interactionState,
              stopSignal,
              armAfterOkRetry
            );
          }
        } catch (err) {
          console.warn(`[Loop] Aviso: ${err.message}`);
        }
        await sleep(700);
      }
    })();

    try {
      return await Promise.race([
        racePromise,
        loopTask.then(() => {
          throw new Error("No se capturó ningún Bearer JWT a tiempo.");
        }),
      ]);
    } finally {
      stopSignal.done = true;
      if (afterOkTimer) clearTimeout(afterOkTimer);
      clearTimeout(totalTimer);
      for (const fn of cleanups) {
        try {
          fn();
        } catch {}
      }
    }
  } finally {
    try {
      operaProc.kill("SIGKILL");
    } catch {}
  }
}

async function acquireTokenInternal() {
  if (!fsSync.existsSync(OPERA_EXE)) {
    throw new Error(
      `No se encontró Opera en "${OPERA_EXE}". Define OPERA_EXE con la ruta exacta de opera.`
    );
  }

  let attempt = 1;
  let captured = null;

  while (!captured) {
    try {
      captured = await runSingleAttempt(attempt);
    } catch (err) {
      console.warn(`[Reintento] ${err.message} Cerrando y reintentando...`);
      attempt++;
      await sleep(1000);
    }
  }

  await fs.writeFile(TOKEN_FILE, captured.jwt, "utf8");

  if (captured.encKey) {
    await fs.writeFile(
      META_FILE,
      JSON.stringify(
        {
          encryptionKey: captured.encKey,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      "utf8"
    );
  }

  console.log("[OK] Bearer JWT guardado en token.txt");
  return captured.jwt;
}

function runInsideXvfb() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "xvfb-run",
      [
        "-a",
        "-s",
        `-screen 0 ${XVFB_SCREEN}`,
        process.execPath,
        fileURLToPath(import.meta.url),
        "--_internal-capture",
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: process.env,
      }
    );

    let stdoutBuf = "";
    child.stdout.on("data", (chunk) => {
      const str = chunk.toString("utf8");
      stdoutBuf += str;
      process.stdout.write(str);
    });
    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk.toString("utf8"));
    });

    child.on("error", reject);
    child.on("close", async (code) => {
      if (code !== 0) {
        reject(new Error(`xvfb-run finalizó con código ${code}`));
        return;
      }
      try {
        const raw = await fs.readFile(TOKEN_FILE, "utf8");
        const clean = extractJwt(raw);
        if (!clean) {
          reject(
            new Error(
              `No se encontró un JWT válido en token.txt. Salida:\n${stdoutBuf}`
            )
          );
          return;
        }
        resolve(clean);
      } catch (err) {
        reject(err);
      }
    });
  });
}

let inflightTokenPromise = null;

export async function getToken() {
  if (inflightTokenPromise) {
    return inflightTokenPromise;
  }

  inflightTokenPromise = (async () => {
    if (!process.env.DISPLAY) {
      return await runInsideXvfb();
    }
    return await acquireTokenInternal();
  })().finally(() => {
    inflightTokenPromise = null;
  });

  return inflightTokenPromise;
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const task = process.argv.includes("--_internal-capture")
    ? acquireTokenInternal()
    : getToken();

  task.catch((err) => {
    console.error("[Error]", err.message);
    process.exitCode = 1;
  });
}
