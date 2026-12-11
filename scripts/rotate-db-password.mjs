/**
 * Rotación de la contraseña de SQL Server con reinicio controlado y rollback.
 *
 * Uso (desde la raíz del repo, con el stack levantado):
 *   node scripts/rotate-db-password.mjs
 *
 * - Genera una contraseña nueva (cumple la política de SQL Server).
 * - La aplica con ALTER LOGIN sobre el usuario configurado.
 * - Actualiza .env (MSSQL_SA_PASSWORD y DATABASE_URL) y reinicia el backend.
 * - Verifica /api/health/db; si falla, restaura la contraseña anterior y el .env.
 *
 * La rotación de credenciales de la base necesita un reinicio: Prisma toma la URL
 * al arrancar. Por eso este paso es un comando programado y no automático (ver
 * docs/seguridad.md). La rotación de claves JWT sí es automática y sin downtime.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const ENV_FILE = ".env";
const DB_USER = process.env.DB_ROTATE_USER ?? "sa";
const HEALTH_URL = process.env.HEALTH_URL ?? "http://localhost:3000/api/health/db";
const BACKEND_CONTAINER = process.env.BACKEND_CONTAINER ?? "sysaplus-backend";
const DB_CONTAINER = process.env.DB_CONTAINER ?? "sysaplus-db";

function randomPassword() {
  // Sin comillas ni backslash: se escribe en un ALTER LOGIN y en una URL de conexión.
  return `SysA${randomBytes(18).toString("base64").replace(/[+/=]/g, "x")}9!`;
}

function readEnv() {
  return readFileSync(ENV_FILE, "utf8");
}

function setEnvValue(source, key, value) {
  const pattern = new RegExp(`^${key}=.*$`, "m");
  if (pattern.test(source)) return source.replace(pattern, `${key}=${value}`);
  return `${source.trimEnd()}\n${key}=${value}\n`;
}

function databaseUrl(password) {
  return `sqlserver://sqlserver:1433;database=sysaplus;user=${DB_USER};password=${password};encrypt=true;trustServerCertificate=true;`;
}

function alterLogin(currentPassword, nextPassword) {
  // sqlcmd dentro del contenedor: la base no está expuesta fuera de Docker.
  execFileSync(
    "docker",
    [
      "exec",
      DB_CONTAINER,
      "/opt/mssql-tools18/bin/sqlcmd",
      "-S",
      "localhost",
      "-U",
      DB_USER,
      "-P",
      currentPassword,
      "-C",
      "-Q",
      `ALTER LOGIN [${DB_USER}] WITH PASSWORD = '${nextPassword}'`,
    ],
    { stdio: "inherit" },
  );
}

async function waitForHealthy(attempts = 30) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(HEALTH_URL);
      if (response.ok) return true;
    } catch {
      // El backend todavía está reiniciando.
    }
    await sleep(2000);
  }
  return false;
}

async function main() {
  const originalEnv = readEnv();

  // La contraseña actual sale del .env (es la que usa el stack en este momento).
  const current = /^MSSQL_SA_PASSWORD=(.*)$/m.exec(originalEnv)?.[1]?.trim();
  if (!current) {
    console.error("No se encontró MSSQL_SA_PASSWORD en .env");
    process.exit(1);
  }

  const next = randomPassword();
  console.log("Rotando la contraseña de la base de datos…");

  try {
    alterLogin(current, next);

    const updated = setEnvValue(setEnvValue(originalEnv, "MSSQL_SA_PASSWORD", next), "DATABASE_URL", databaseUrl(next));
    writeFileSync(ENV_FILE, updated);

    execFileSync("docker", ["restart", BACKEND_CONTAINER], { stdio: "inherit" });

    if (await waitForHealthy()) {
      console.log("Rotación completada: /api/health/db responde OK.");
      return;
    }
    throw new Error("El backend no volvió a estar sano después de la rotación");
  } catch (error) {
    console.error(`Falló la rotación: ${error}`);
    console.log("Restaurando la contraseña anterior…");
    try {
      alterLogin(next, current);
      writeFileSync(ENV_FILE, originalEnv);
      execFileSync("docker", ["restart", BACKEND_CONTAINER], { stdio: "inherit" });
      await waitForHealthy();
      console.log("Rollback completado.");
    } catch (rollbackError) {
      console.error(`El rollback también falló: ${rollbackError}`);
      console.error("Revisar manually: docker compose logs backend / sqlserver");
    }
    process.exit(1);
  }
}

await main();
