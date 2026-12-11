/**
 * security-guard: banea IPs con abuso sostenido.
 *
 * Lee los eventos JSON que escribe el backend (backend.log), cuenta por IP en una
 * ventana móvil y, al superar el umbral, escribe blocklist.json. El backend relee
 * esa lista cada 5 s y responde 403 a las IPs bloqueadas.
 *
 * Es intencionalmente simple: archivos, sin base de datos y sin socket de Docker.
 */
import { appendFile, createReadStream, existsSync, statSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

const LOG_DIR = process.env.LOG_DIR ?? "/var/log/sysaplus";
const LOG_FILE = join(LOG_DIR, "backend.log");
const GUARD_LOG = join(LOG_DIR, "guard.log");
const BLOCKLIST_FILE = process.env.BLOCKLIST_FILE ?? "/blocklist/blocklist.json";

const WINDOW_MS = Number(process.env.BAN_WINDOW_MINUTES ?? 10) * 60_000;
const THRESHOLD = Number(process.env.BAN_THRESHOLD ?? 30);
const BAN_MS = Number(process.env.BAN_MINUTES ?? 30) * 60_000;
const POLL_MS = Number(process.env.POLL_SECONDS ?? 5) * 1000;

/** Eventos que cuentan como abuso. NOT_FOUND incluido: los scanners barren rutas. */
const ABUSE_EVENTS = new Set([
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "BAD_REQUEST",
  "RATE_LIMITED",
]);

/** IP -> timestamps de eventos dentro de la ventana. */
const events = new Map();
/** IP -> epoch ms hasta el que está bloqueada. */
const bans = new Map();

let offset = 0;
let writing = false;

function logGuard(event, fields = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), level: "warn", event, ...fields });
  console.log(line);
  // Promtail también lo lee desde el volumen compartido.
  appendFile(GUARD_LOG, `${line}\n`, () => undefined);
}

async function loadBans() {
  try {
    const parsed = JSON.parse(await readFile(BLOCKLIST_FILE, "utf8"));
    const now = Date.now();
    for (const [ip, until] of Object.entries(parsed)) {
      if (typeof until === "number" && until > now) bans.set(ip, until);
    }
  } catch {
    // Primera ejecución: no hay lista todavía.
  }
}

async function persistBans() {
  if (writing) return;
  writing = true;
  try {
    const now = Date.now();
    for (const [ip, until] of bans) if (until <= now) bans.delete(ip);
    await mkdir(join(BLOCKLIST_FILE, ".."), { recursive: true });
    const tmp = `${BLOCKLIST_FILE}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(bans), null, 2));
    await rename(tmp, BLOCKLIST_FILE);
  } catch (error) {
    console.error(`No se pudo escribir la blocklist: ${error}`);
  } finally {
    writing = false;
  }
}

function registerEvent(ip, now) {
  const list = events.get(ip) ?? [];
  list.push(now);
  // Ventana móvil: se descartan los eventos viejos.
  while (list.length > 0 && now - list[0] > WINDOW_MS) list.shift();

  if (list.length >= THRESHOLD && !(bans.get(ip) > now)) {
    bans.set(ip, now + BAN_MS);
    events.delete(ip);
    logGuard("IP_BANNED", {
      ip,
      events: list.length,
      windowMinutes: WINDOW_MS / 60_000,
      minutes: BAN_MS / 60_000,
    });
    void persistBans();
    return;
  }
  events.set(ip, list);
}

function consumeLine(line) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return;
  }
  if (!entry || typeof entry !== "object") return;
  if (!ABUSE_EVENTS.has(entry.event)) return;
  if (typeof entry.ip !== "string" || entry.ip.length === 0) return;
  registerEvent(entry.ip, Date.now());
}

/** Lee solo los bytes nuevos del log (tail incremental). */
async function readNewLines() {
  if (!existsSync(LOG_FILE)) return;
  const size = statSync(LOG_FILE).size;
  // Log rotado o truncado: se vuelve a empezar.
  if (size < offset) offset = 0;
  if (size === offset) return;

  const stream = createReadStream(LOG_FILE, { start: offset, end: size - 1 });
  let buffer = "";
  for await (const chunk of stream) {
    buffer += chunk.toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) consumeLine(line);
  }
  offset = size;
}

async function tick() {
  try {
    await readNewLines();
    await persistBans();
  } catch (error) {
    console.error(`guard: ${error}`);
  }
}

await loadBans();
// Solo se juzga la actividad nueva: al reiniciar no se re-cuentan eventos viejos
// del log (si no, un reinicio del stack podría banear IPs por hechos pasados).
try {
  offset = existsSync(LOG_FILE) ? statSync(LOG_FILE).size : 0;
} catch {
  offset = 0;
}
logGuard("GUARD_STARTED", {
  windowMinutes: WINDOW_MS / 60_000,
  threshold: THRESHOLD,
  banMinutes: BAN_MS / 60_000,
  bannedNow: bans.size,
});

await tick();
setInterval(() => void tick(), POLL_MS);
