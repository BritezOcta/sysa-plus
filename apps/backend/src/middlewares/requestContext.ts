import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { logInfo, logSecurity } from "../lib/logger.js";

/** Respuestas que security-guard usa como señal de abuso (escaneos, fuerza bruta). */
const SECURITY_EVENTS: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  429: "RATE_LIMITED",
};

/**
 * Da a cada request un id (para correlacionar logs) y registra el resultado en JSON.
 * Los 4xx de /api/ se marcan como evento de seguridad; el resto como request normal.
 */
export function requestContext(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime.bigint();
  const requestId = req.get("x-request-id")?.trim() || randomUUID();
  res.setHeader("X-Request-Id", requestId);

  res.on("finish", () => {
    const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1e6) / 10;
    const path = (req.originalUrl || req.path).split("?")[0] ?? req.path;
    const fields = {
      requestId,
      method: req.method,
      path,
      status: res.statusCode,
      durationMs,
      ip: req.ip ?? null,
      userId: req.user?.userId ?? null,
    };

    const event = SECURITY_EVENTS[res.statusCode];
    if (event && path.startsWith("/api/")) {
      logSecurity(event, { ...fields, userAgent: req.get("user-agent") ?? null });
    } else {
      logInfo("http_request", fields);
    }
  });

  next();
}
