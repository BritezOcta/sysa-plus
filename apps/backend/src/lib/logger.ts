import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { join } from "node:path";
import { env } from "../config/env.js";

export type LogLevel = "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

const streams = new Map<string, WriteStream>();

/**
 * Stream de append al LOG_DIR. Sin LOG_DIR (desarrollo local) solo se escribe
 * a la consola. Un error de disco no debe tirar la API.
 */
function streamFor(file: string): WriteStream | null {
  if (!env.LOG_DIR) return null;
  const cached = streams.get(file);
  if (cached) return cached;
  try {
    mkdirSync(env.LOG_DIR, { recursive: true });
    const stream = createWriteStream(join(env.LOG_DIR, file), { flags: "a" });
    stream.on("error", () => undefined);
    streams.set(file, stream);
    return stream;
  } catch {
    return null;
  }
}

function writeLine(file: string, line: string) {
  streamFor(file)?.write(`${line}\n`);
}

function encode(level: LogLevel, payload: LogFields): string {
  return JSON.stringify({ time: new Date().toISOString(), level, ...payload });
}

/** Log de aplicación en JSON: una línea por evento, legible por Promtail/Loki. */
export function logInfo(message: string, fields: LogFields = {}) {
  const line = encode("info", { message, ...fields });
  writeLine("backend.log", line);
}

export function logWarn(message: string, fields: LogFields = {}) {
  const line = encode("warn", { message, ...fields });
  writeLine("backend.log", line);
  console.warn(line);
}

export function logError(message: string, fields: LogFields = {}) {
  const line = encode("error", { message, ...fields });
  writeLine("backend.log", line);
  console.error(line);
}

/**
 * Evento de seguridad (401/403/429, bloqueo de IP, rotación de secretos).
 * Se escribe al archivo que leen Promtail y security-guard, y también a la consola.
 */
export function logSecurity(event: string, fields: LogFields = {}) {
  const line = encode("warn", { event, ...fields });
  writeLine("backend.log", line);
  console.warn(line);
}
