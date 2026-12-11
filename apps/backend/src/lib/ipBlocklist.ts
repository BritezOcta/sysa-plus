import { readFileSync } from "node:fs";
import { env } from "../config/env.js";

type Blocklist = Record<string, number>;

const CACHE_MS = 5_000;

let cached: Blocklist = {};
let loadedAt = 0;

/**
 * Lista de IPs bloqueadas que escribe security-guard: { "1.2.3.4": epochMs }.
 * Se cachea unos segundos para no leer el archivo en cada request.
 */
function current(): Blocklist {
  if (!env.SECURITY_BLOCKLIST_FILE) return {};
  const now = Date.now();
  if (now - loadedAt < CACHE_MS) return cached;
  loadedAt = now;
  try {
    const parsed: unknown = JSON.parse(readFileSync(env.SECURITY_BLOCKLIST_FILE, "utf8"));
    if (parsed && typeof parsed === "object") cached = parsed as Blocklist;
  } catch {
    // Archivo inexistente o a medio escribir: se mantiene la última lista válida.
  }
  return cached;
}

/** true si la IP tiene un bloqueo vigente. */
export function isIpBlocked(ip: string | undefined, now = Date.now()): boolean {
  if (!ip) return false;
  const until = current()[ip];
  return typeof until === "number" && until > now;
}
