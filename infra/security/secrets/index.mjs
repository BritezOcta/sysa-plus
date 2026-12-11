/**
 * secrets-rotator: rotación periódica de datos sensibles.
 *
 * - Claves JWT: mantiene un keyring (jwt-keys.json). Cada JWT_KEY_MAX_AGE_DAYS
 *   genera una clave nueva y la marca activa. El backend firma con la activa y
 *   acepta las anteriores, así las sesiones abiertas no se cortan.
 * - API keys de terceros: no se pueden rotar desde acá sin el proveedor, pero se
 *   controla su antigüedad (api-keys.json) y se emite SECRET_STALE para que la
 *   alarma avise cuando toca cambiarlas.
 * - Credenciales de base de datos: rotación con reinicio controlado mediante
 *   scripts/rotate-db-password.mjs (ver docs/seguridad.md).
 */
import { appendFile, mkdirSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";

const DIR = process.env.SECRETS_DIR ?? "/secrets";
const LOG_DIR = process.env.LOG_DIR ?? "";
const KEYRING_FILE = join(DIR, "jwt-keys.json");
const API_KEYS_FILE = join(DIR, "api-keys.json");
const STATE_FILE = join(DIR, "rotation-state.json");

const JWT_MAX_AGE_DAYS = Number(process.env.JWT_KEY_MAX_AGE_DAYS ?? 30);
const JWT_RETENTION_HOURS = Number(process.env.JWT_KEY_RETENTION_HOURS ?? 720);
const API_KEY_MAX_AGE_DAYS = Number(process.env.API_KEY_MAX_AGE_DAYS ?? 90);
const CHECK_INTERVAL_MS = Number(process.env.ROTATION_CHECK_INTERVAL_MINUTES ?? 60) * 60_000;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function logEvent(event, fields = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), level: "warn", event, ...fields });
  console.log(line);
  if (!LOG_DIR) return;
  try {
    mkdirSync(LOG_DIR, { recursive: true });
    appendFile(join(LOG_DIR, "rotator.log"), `${line}\n`, () => undefined);
  } catch {
    // Sin permisos de escritura: queda en la salida del contenedor.
  }
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function writeJsonAtomic(file, value) {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(tmp, file);
}

async function rotateJwt(reason) {
  const ring = await readJson(KEYRING_FILE, { activeKid: null, keys: [] });
  const now = Date.now();

  // Se descartan las claves que ya superaron el período de gracia.
  const keys = (Array.isArray(ring.keys) ? ring.keys : []).filter(
    (key) => now - Date.parse(key.createdAt) < JWT_RETENTION_HOURS * HOUR_MS,
  );

  const kid = `k${now.toString(36)}`;
  keys.push({ kid, secret: randomBytes(48).toString("base64url"), createdAt: new Date(now).toISOString() });

  await writeJsonAtomic(KEYRING_FILE, { activeKid: kid, keys });
  logEvent("SECRET_ROTATED", { secret: "jwt", kid, reason, retained: keys.length - 1 });
}

async function rotateApiKeysIfStale() {
  const store = await readJson(API_KEYS_FILE, null);
  if (!store || typeof store.keys !== "object") return;

  const now = Date.now();
  for (const [name, meta] of Object.entries(store.keys)) {
    const updatedAt = Date.parse(meta?.updatedAt ?? "");
    if (Number.isNaN(updatedAt)) {
      logEvent("SECRET_STALE", { secret: name, reason: "sin fecha de actualización" });
      continue;
    }
    const ageDays = (now - updatedAt) / DAY_MS;
    if (ageDays >= API_KEY_MAX_AGE_DAYS) {
      logEvent("SECRET_STALE", { secret: name, ageDays: Math.round(ageDays), maxDays: API_KEY_MAX_AGE_DAYS });
    }
  }
}

async function tick() {
  const ring = await readJson(KEYRING_FILE, null);
  const active = ring?.keys?.find((key) => key.kid === ring.activeKid);
  const ageDays = active ? (Date.now() - Date.parse(active.createdAt)) / DAY_MS : Number.POSITIVE_INFINITY;

  if (!active || ageDays >= JWT_MAX_AGE_DAYS) {
    await rotateJwt(active ? "edad" : "bootstrap");
  }

  await rotateApiKeysIfStale();

  const state = await readJson(STATE_FILE, {});
  state.lastCheck = new Date().toISOString();
  await writeJsonAtomic(STATE_FILE, state);
}

mkdirSync(DIR, { recursive: true });
logEvent("ROTATOR_STARTED", {
  jwtMaxAgeDays: JWT_MAX_AGE_DAYS,
  jwtRetentionHours: JWT_RETENTION_HOURS,
  apiKeyMaxAgeDays: API_KEY_MAX_AGE_DAYS,
});

await tick();
setInterval(() => {
  void tick().catch((error) => logEvent("ROTATOR_ERROR", { message: String(error) }));
}, CHECK_INTERVAL_MS);
