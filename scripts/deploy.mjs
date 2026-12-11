/**
 * Deploy local con verificación y rollback.
 *
 * Uso: node scripts/deploy.mjs [--skip-git]
 *
 * - Construye las imágenes del commit actual y levanta el stack con el perfil de seguridad.
 * - Espera /api/health, corre el smoke test y la suite de ataques.
 * - Si algo falla, vuelve al commit anterior, reconstruye y verifica de nuevo.
 *
 * El workflow .github/workflows/deploy.yml lo ejecuta desde un runner self-hosted
 * con aprobación manual (environment: production).
 */
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:5173";
const SKIP_GIT = process.argv.includes("--skip-git");
const COMPOSE = ["compose", "-f", "docker-compose.yml", "-f", "infra/security/compose.security.yml"];

function run(command, args, options = {}) {
  console.log(`\n> ${command} ${args.join(" ")}`);
  return execFileSync(command, args, { stdio: "inherit", ...options });
}

function capture(command, args) {
  return execFileSync(command, args, { encoding: "utf8" }).trim();
}

function compose(...args) {
  run("docker", [...COMPOSE, ...args]);
}

async function waitForApp(attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(`${BASE_URL}/api/health`);
      if (response.ok) return true;
    } catch {
      // Todavía arrancando.
    }
    await sleep(5000);
  }
  return false;
}

function verify() {
  run("node", ["scripts/smoke.mjs"], { env: { ...process.env, BASE_URL } });
  run("node", ["security/attacks/attack-suite.mjs"], { env: { ...process.env, BASE_URL } });
}

async function deploy() {
  compose("build");
  compose("up", "-d", "--remove-orphans");
  if (!(await waitForApp())) throw new Error("La app no respondió /api/health");
  verify();
}

async function main() {
  let previousSha = null;
  if (!SKIP_GIT) {
    previousSha = capture("git", ["rev-parse", "HEAD"]);
    console.log(`Commit a desplegar: ${previousSha}`);
  }

  try {
    await deploy();
    console.log("\nDeploy OK.");
    return;
  } catch (error) {
    console.error(`\nDeploy falló: ${error}`);
  }

  if (SKIP_GIT) {
    console.error("Sin --skip-git no se puede hacer rollback automático.");
    process.exit(1);
  }

  console.log("\nRollback al commit anterior…");
  try {
    run("git", ["checkout", `${previousSha}~1`]);
    await deploy();
    console.error("Rollback completado. Revisar por qué falló el deploy nuevo.");
  } catch (rollbackError) {
    console.error(`El rollback también falló: ${rollbackError}`);
    compose("logs", "--tail", "200");
  }
  process.exit(1);
}

await main();
