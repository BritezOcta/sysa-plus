/**
 * Suite de ataques: intenta los ataques más comunes contra el stack real y falla
 * si alguna defensa no responde como corresponde. La corre el pipeline de
 * seguridad (.github/workflows/security.yml) contra el WAF.
 *
 * Uso: BASE_URL=http://localhost:5173 node security/attacks/attack-suite.mjs
 */
import http from "node:http";
import https from "node:https";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:5173").replace(/\/+$/, "");
const parsedBase = new URL(BASE_URL);
const transport = parsedBase.protocol === "https:" ? https : http;

let passed = 0;
let failed = 0;

function ok(name, detail = "") {
  passed += 1;
  console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ""}`);
}

function fail(name, detail) {
  failed += 1;
  console.error(`  FAIL  ${name} — ${detail}`);
}

function request(path, init = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const headers = { ...init.headers };
    if (init.body !== undefined && !Object.keys(headers).some((k) => k.toLowerCase() === "content-length")) {
      headers["content-length"] = Buffer.byteLength(init.body);
    }
    const req = transport.request(
      {
        hostname: parsedBase.hostname,
        port: parsedBase.port || (parsedBase.protocol === "https:" ? 443 : 80),
        method: init.method ?? "GET",
        path,
        headers,
      },
      (res) => {
        res.resume();
        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (Array.isArray(value)) responseHeaders.set(key, value.join(", "));
          else if (value !== undefined) responseHeaders.set(key, value);
        }
        if (!settled) {
          settled = true;
          resolve({ status: res.statusCode ?? 0, headers: responseHeaders });
        }
      },
    );
    req.on("error", (error) => {
      if (!settled) {
        settled = true;
        reject(new Error(`No se pudo conectar a ${BASE_URL}: ${error}`));
      }
    });
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}

async function expectStatus(name, path, expected, init) {
  const response = await request(path, init);
  if (expected.includes(response.status)) ok(name, `HTTP ${response.status}`);
  else fail(name, `esperaba ${expected.join("/")} y recibió ${response.status}`);
  return response;
}

async function expectBlocked(name, path, init) {
  const response = await request(path, init);
  // Un WAF que bloquea responde 403 (o 400 si el request ni se parsea).
  if (response.status === 403 || response.status === 400) ok(name, `HTTP ${response.status}`);
  else fail(name, `el ataque no fue bloqueado (HTTP ${response.status})`);
}

const SQLI = "' OR 1=1--";
const XSS = "<script>alert(1)</script>";

console.log(`Suite de ataques contra ${BASE_URL}\n`);

// 1. La app responde
await expectStatus("healthcheck", "/api/health", [200]);

// 2. Inyección SQL en query string
await expectBlocked("SQL injection", `/api/health?q=${encodeURIComponent(SQLI)}`);

// 3. XSS reflejado
await expectBlocked("XSS reflejado", `/api/health?q=${encodeURIComponent(XSS)}`);

// 4. Path traversal
const traversal = await request("/%2e%2e/%2e%2e/%2e%2e/etc/passwd");
if (traversal.status !== 200 && traversal.status !== 301) ok("path traversal", `HTTP ${traversal.status}`);
else fail("path traversal", `devolvió ${traversal.status}`);

// 5. Acceso a archivos sensibles
const envFile = await request("/.env");
if (envFile.status !== 200) ok("archivo .env inaccesible", `HTTP ${envFile.status}`);
else fail("archivo .env inaccesible", "el .env se sirvió públicamente");

// 6. User-Agent de escáner conocido
await expectBlocked("scanner (sqlmap)", "/api/health", { headers: { "user-agent": "sqlmap/1.8 (https://sqlmap.org)" } });

// 7. Bypass de autenticación
await expectStatus("ruta admin sin sesión", "/api/admin/users", [401, 403]);

// 8. Manipulación de método
await expectStatus("método TRACE", "/api/health", [400, 403, 405], { method: "TRACE" });

// 9. Payload gigante
const oversized = await request("/api/auth/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ dni: "1".repeat(3_000_000), password: "x" }),
});
if (oversized.status === 413 || oversized.status === 400 || oversized.status === 403) {
  ok("payload gigante", `HTTP ${oversized.status}`);
} else {
  fail("payload gigante", `devolvió ${oversized.status}`);
}

// 10. Fuerza bruta de login (va al final: deja la IP limitada unos minutos)
let throttled = false;
for (let i = 0; i < 25; i += 1) {
  const response = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ dni: "0000000", password: `intento-${i}` }),
  });
  if (response.status === 429 || response.status === 423) {
    throttled = true;
    break;
  }
}
if (throttled) ok("fuerza bruta limitada");
else fail("fuerza bruta limitada", "25 intentos sin 429/423");

// 11. Cabeceras de seguridad
const headersResponse = await request("/");
const csp = headersResponse.headers.get("content-security-policy");
const frame = headersResponse.headers.get("x-frame-options");
if (csp && frame) ok("cabeceras de seguridad", "CSP + X-Frame-Options");
else fail("cabeceras de seguridad", `CSP=${Boolean(csp)} X-Frame-Options=${Boolean(frame)}`);

console.log(`\n${passed} checks OK, ${failed} fallidos.`);
process.exit(failed === 0 ? 0 : 1);
