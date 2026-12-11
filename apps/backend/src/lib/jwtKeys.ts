import { readFileSync, statSync } from "node:fs";
import { env } from "../config/env.js";

export interface JwtKey {
  kid: string;
  secret: string;
  createdAt: string;
}

export interface JwtKeyring {
  activeKid: string;
  keys: JwtKey[];
}

// El keyring lo reescribe el rotador; se relee como mucho cada 5 s para no
// hacer stat() en cada request.
const RECHECK_MS = 5_000;

let cached: JwtKeyring | null = null;
let cachedMtime = 0;
let checkedAt = 0;

function read(): JwtKeyring | null {
  if (!env.JWT_KEYS_FILE) return null;
  if (cached && Date.now() - checkedAt < RECHECK_MS) return cached;
  try {
    checkedAt = Date.now();
    const stat = statSync(env.JWT_KEYS_FILE);
    if (cached && stat.mtimeMs === cachedMtime) return cached;
    const parsed = JSON.parse(readFileSync(env.JWT_KEYS_FILE, "utf8")) as Partial<JwtKeyring>;
    if (!parsed.activeKid || !Array.isArray(parsed.keys)) return null;
    cached = { activeKid: parsed.activeKid, keys: parsed.keys as JwtKey[] };
    cachedMtime = stat.mtimeMs;
    return cached;
  } catch {
    // Todavía no existe (el backend puede arrancar antes que el rotador).
    return null;
  }
}

/** Clave con la que se firma: la activa del keyring o, si no hay keyring, JWT_SECRET. */
export function signingKey(): { kid?: string; secret: string } {
  const ring = read();
  const active = ring?.keys.find((k) => k.kid === ring.activeKid);
  return active ? { kid: active.kid, secret: active.secret } : { secret: env.JWT_SECRET };
}

/**
 * Claves con las que se aceptan tokens. Con keyring se aceptan todas: al rotar,
 * las sesiones firmadas con la clave anterior siguen válidas hasta que expiran.
 */
export function verificationKeys(): string[] {
  const ring = read();
  if (!ring) return [env.JWT_SECRET];
  // Se incluye JWT_SECRET como última opción: cubre el arranque previo al keyring
  // y los tokens firmados antes de la primera rotación.
  return [...new Set([...ring.keys.map((k) => k.secret), env.JWT_SECRET])];
}
