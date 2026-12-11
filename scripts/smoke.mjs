/**
 * Smoke test de despliegue: lo mínimo para saber que la app quedó operativa
 * después de un deploy. Uso: BASE_URL=http://localhost:5173 node scripts/smoke.mjs
 */
const BASE_URL = (process.env.BASE_URL ?? "http://localhost:5173").replace(/\/+$/, "");

const checks = [
  {
    name: "API health",
    run: async () => {
      const response = await fetch(`${BASE_URL}/api/health`);
      return response.ok ? null : `HTTP ${response.status}`;
    },
  },
  {
    name: "Base de datos conectada",
    run: async () => {
      const response = await fetch(`${BASE_URL}/api/health/db`);
      return response.ok ? null : `HTTP ${response.status}`;
    },
  },
  {
    name: "SPA servida",
    run: async () => {
      const response = await fetch(`${BASE_URL}/`);
      const body = await response.text();
      return response.ok && body.includes('<div id="root">') ? null : `HTTP ${response.status}`;
    },
  },
  {
    name: "Login rechaza credenciales inválidas",
    run: async () => {
      const response = await fetch(`${BASE_URL}/api/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dni: "00000000", password: "no-es-la-clave" }),
      });
      return [400, 401, 423, 429].includes(response.status) ? null : `HTTP ${response.status}`;
    },
  },
];

let failed = 0;
for (const check of checks) {
  try {
    const error = await check.run();
    if (error) {
      failed += 1;
      console.error(`  FAIL  ${check.name} — ${error}`);
    } else {
      console.log(`  PASS  ${check.name}`);
    }
  } catch (error) {
    failed += 1;
    console.error(`  FAIL  ${check.name} — ${error}`);
  }
}

console.log(failed === 0 ? "\nSmoke test OK." : `\n${failed} checks fallidos.`);
process.exit(failed === 0 ? 0 : 1);
