import type { NextFunction, Request, Response } from "express";
import { isIpBlocked } from "../lib/ipBlocklist.js";
import { logSecurity } from "../lib/logger.js";

/**
 * Corta en la puerta las IPs que security-guard marcó por abuso sostenido
 * (escaneos, fuerza bruta). El WAF filtra además los payloads maliciosos.
 */
export function blockBannedIps(req: Request, res: Response, next: NextFunction) {
  if (!isIpBlocked(req.ip)) {
    next();
    return;
  }

  logSecurity("IP_BLOCKED", { ip: req.ip, method: req.method, path: req.originalUrl });
  res.status(403).json({
    status: "ERROR",
    code: "IP_BLOCKED",
    message: "El acceso desde tu red está bloqueado temporalmente",
  });
}
