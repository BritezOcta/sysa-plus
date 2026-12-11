/**
 * Motor de alarmas: consulta Loki con las reglas de abajo y emite eventos cuando
 * una condición se sostiene. Es la versión local y sin costo de un SIEM básico:
 * logs -> Loki -> reglas -> alerta (archivo, webhook y/o Telegram).
 *
 * GET /alerts  estado actual de cada regla
 * GET /health  el proceso está vivo
 */
import { appendFile, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";

const LOKI_URL = process.env.LOKI_URL ?? "http://loki:3100";
const ALERTS_FILE = process.env.ALERTS_FILE ?? "/alerts/alerts.jsonl";
const EVAL_INTERVAL_MS = Number(process.env.EVAL_INTERVAL_SECONDS ?? 60) * 1000;
const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const TELEGRAM_CHAT = process.env.TELEGRAM_CHAT_ID ?? "";
const WEBHOOK = process.env.ALERT_WEBHOOK ?? "";

/** `for` = evaluaciones consecutivas por encima del umbral antes de disparar. */
const RULES = [
  {
    id: "api-5xx",
    name: "Errores 5xx en la API",
    severity: "high",
    threshold: 10,
    for: 1,
    description: "Más de 10 respuestas 5xx en 5 minutos.",
    expr: 'sum(count_over_time({job="backend"} | json | event="http_request" | status >= 500 [5m]))',
  },
  {
    id: "security-spike",
    name: "Pico de eventos de seguridad",
    severity: "medium",
    threshold: 50,
    for: 1,
    description: "Muchas respuestas 401/403/404/429 en 2 minutos: posible escaneo o fuerza bruta.",
    expr: 'sum(count_over_time({job="backend"} | json | event=~"UNAUTHENTICATED|FORBIDDEN|RATE_LIMITED|NOT_FOUND" [2m]))',
  },
  {
    id: "rate-limited",
    name: "Rate limit de nginx disparándose",
    severity: "medium",
    threshold: 20,
    for: 1,
    description: "Más de 20 respuestas 429 de nginx en 5 minutos.",
    expr: 'sum(count_over_time({job="nginx"} | json | status = 429 [5m]))',
  },
  {
    id: "waf-blocking",
    name: "WAF bloqueando requests",
    severity: "medium",
    threshold: 100,
    for: 1,
    description: "Más de 100 transacciones auditadas por ModSecurity en 5 minutos.",
    expr: 'sum(count_over_time({job="waf"} [5m]))',
  },
  {
    id: "ip-banned",
    name: "IP baneada por abuso",
    severity: "high",
    threshold: 0,
    for: 0,
    description: "security-guard bloqueó una IP por abuso sostenido.",
    expr: 'sum(count_over_time({job="guard"} | json | event="IP_BANNED" [5m]))',
  },
  {
    id: "secret-stale",
    name: "Secreto vencido sin rotar",
    severity: "high",
    threshold: 0,
    for: 0,
    description: "Una API key superó la antigüedad máxima configurada.",
    expr: 'sum(count_over_time({job="rotator"} | json | event="SECRET_STALE" [1h]))',
  },
  {
    id: "db-saturated",
    name: "Base de datos saturada",
    severity: "high",
    threshold: 0,
    for: 0,
    description: "La API respondió SERVICE_BUSY por falta de conexiones a SQL Server.",
    expr: 'sum(count_over_time({job="backend"} |= "SERVICE_BUSY" [5m]))',
  },
];

/** id -> { state, pending, value, since } */
const state = new Map(
  RULES.map((rule) => [rule.id, { state: "ok", pending: 0, value: 0, since: null, name: rule.name, severity: rule.severity }]),
);

function persist(entry) {
  try {
    mkdirSync(dirname(ALERTS_FILE), { recursive: true });
    appendFile(ALERTS_FILE, `${JSON.stringify(entry)}\n`, () => undefined);
  } catch {
    // Sin volumen escribible: la alerta igual queda en el log del contenedor.
  }
}

async function notify(entry) {
  console.log(JSON.stringify(entry));

  if (WEBHOOK) {
    try {
      await fetch(WEBHOOK, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(entry),
      });
    } catch (error) {
      console.error(`Webhook falló: ${error}`);
    }
  }

  if (TELEGRAM_TOKEN && TELEGRAM_CHAT) {
    const icon = entry.state === "firing" ? "🚨" : "✅";
    const text = `${icon} SysA+ · ${entry.name}\nSeveridad: ${entry.severity}\nValor: ${entry.value}\n${entry.description ?? ""}`;
    try {
      await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: TELEGRAM_CHAT, text }),
      });
    } catch (error) {
      console.error(`Telegram falló: ${error}`);
    }
  }
}

async function queryLoki(expr) {
  const url = `${LOKI_URL}/loki/api/v1/query?query=${encodeURIComponent(expr)}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Loki respondió ${response.status}`);
  const body = await response.json();
  const result = body?.data?.result;
  if (!Array.isArray(result) || result.length === 0) return 0;
  return Number(result[0].value?.[1] ?? 0) || 0;
}

function evaluate(rule, value) {
  const current = state.get(rule.id);
  if (!current) return;
  const above = value > rule.threshold;

  if (!above) {
    current.pending = 0;
    if (current.state === "firing") {
      current.state = "ok";
      current.since = null;
      current.value = value;
      void notify({
        id: rule.id,
        name: rule.name,
        severity: rule.severity,
        state: "resolved",
        value,
        description: rule.description,
        time: new Date().toISOString(),
      });
      persist({ id: rule.id, state: "resolved", value, time: new Date().toISOString() });
    }
    current.value = value;
    return;
  }

  current.value = value;
  current.pending += 1;
  if (current.state !== "firing" && current.pending > rule.for) {
    current.state = "firing";
    current.since = new Date().toISOString();
    void notify({
      id: rule.id,
      name: rule.name,
      severity: rule.severity,
      state: "firing",
      value,
      description: rule.description,
      time: current.since,
    });
    persist({ id: rule.id, state: "firing", value, time: current.since });
  }
}

async function evaluateAll() {
  for (const rule of RULES) {
    try {
      evaluate(rule, await queryLoki(rule.expr));
    } catch (error) {
      console.error(`Regla ${rule.id} falló: ${error}`);
    }
  }
}

function startHttp() {
  const port = Number(process.env.ALERTS_HTTP_PORT ?? 9099);
  createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "OK" }));
      return;
    }
    if (req.url === "/alerts") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ rules: Array.from(state.entries()).map(([id, value]) => ({ id, ...value })) }, null, 2));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "NOT_FOUND" }));
  }).listen(port, () => console.log(`alerts: escuchando en :${port}`));
}

startHttp();
await evaluateAll();
setInterval(() => void evaluateAll(), EVAL_INTERVAL_MS);
