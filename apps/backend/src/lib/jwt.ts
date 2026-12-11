import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { signingKey, verificationKeys } from "./jwtKeys.js";
import { isRole, type Role, type SessionTokenPayload } from "../types/auth.js";

const ISSUER = "sysaplus-api";

export function signSessionToken(userId: number, role: Role, expiresInSeconds: number): string {
  const payload: SessionTokenPayload = { sub: String(userId), role };
  const { kid, secret } = signingKey();
  return jwt.sign(payload, secret, {
    algorithm: "HS256",
    issuer: ISSUER,
    expiresIn: expiresInSeconds,
    ...(kid ? { keyid: kid } : {}),
  });
}

/** Devuelve el payload si el token es válido y no expiró; null en cualquier otro caso. */
export function verifySessionToken(token: string): { userId: number; role: Role } | null {
  for (const secret of verificationKeys()) {
    try {
      const decoded = jwt.verify(token, secret, { algorithms: ["HS256"], issuer: ISSUER });
      if (typeof decoded === "string") continue;

      const userId = Number(decoded.sub);
      const role = decoded["role"];
      if (!Number.isInteger(userId) || typeof role !== "string" || !isRole(role)) continue;

      return { userId, role };
    } catch {
      // Clave que no corresponde (o token inválido): se prueba la siguiente.
    }
  }
  return null;
}
