/**
 * Revisión de PR con IA (Claude por defecto), sin acoplarse a un proveedor.
 *
 * Variables:
 *   ANTHROPIC_API_KEY  usa la API de Claude (recomendado)
 *   AI_MODEL           modelo (default: claude-sonnet-4-5)
 *   AI_BASE_URL        alternativa compatible con OpenAI (ej. Ollama: http://localhost:11434/v1)
 *   AI_API_KEY         key para el endpoint alternativo
 *   GITHUB_TOKEN + PR_NUMBER + GITHUB_REPOSITORY  para publicar el review en el PR
 *
 * Uso local:
 *   node scripts/ai-review.mjs --base origin/develop
 *   ANTHROPIC_API_KEY=... node scripts/ai-review.mjs --base origin/develop --post
 */
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const baseIndex = args.indexOf("--base");
const BASE = baseIndex >= 0 ? args[baseIndex + 1] : "origin/develop";
const POST = args.includes("--post");
const FAIL_ON = args.includes("--fail-on-high");

const MAX_CHUNK = 14_000;
const SEVERITY_ORDER = { high: 3, medium: 2, low: 1 };

const SYSTEM = `Sos un revisor de código senior especializado en seguridad y calidad.
Revisás diffs de un sistema académico (React + TypeScript + Express + Prisma + SQL Server).

Reglas del proyecto:
- Los cambios deben ser quirúrgicos: no refactorizar lo que no se pidió.
- No agregar dependencias sin necesidad.
- Los errores de la API siguen el formato { status, code, message }.
- Los endpoints protegidos usan requireAuth / requireRole.
- No hardcodear secretos; todo va por variables de entorno.
- Cuidar XSS, inyección SQL, control de acceso y fugas de datos personales.

Respondé SOLO con un array JSON válido. Cada elemento:
{"file": "ruta/relativa", "line": 12, "severity": "high|medium|low", "title": "...", "detail": "...", "suggestion": "..."}
Si no hay hallazgos, respondé [].`;

function gitDiff() {
  try {
    return execFileSync("git", ["diff", "--unified=2", `${BASE}...HEAD`], { encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
  } catch (error) {
    console.error(`No se pudo obtener el diff contra ${BASE}: ${error}`);
    process.exit(1);
  }
}

function sourceFiles(diff) {
  const blocks = diff.split(/^diff --git /m).slice(1);
  return blocks
    .filter((block) => !/\.(lock|png|jpg|jpeg|svg|ico|pdf|woff2?)$/m.test(block.split("\n")[0] ?? ""))
    .map((block) => `diff --git ${block}`)
    .filter((block) => block.trim().length > 0);
}

function chunk(blocks, max) {
  const chunks = [];
  let current = "";
  for (const block of blocks) {
    if (current.length + block.length > max && current.length > 0) {
      chunks.push(current);
      current = "";
    }
    // Un archivo más grande que el límite se manda igual (truncado) para no perderlo.
    current += block.length > max ? block.slice(0, max) : block;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

async function askClaude(prompt) {
  const model = process.env.AI_MODEL || "claude-sonnet-4-5";
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 3000,
      system: SYSTEM,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!response.ok) throw new Error(`Claude respondió ${response.status}: ${await response.text()}`);
  const data = await response.json();
  return (data.content ?? []).map((part) => part.text ?? "").join("");
}

async function askOpenAiCompatible(prompt) {
  const base = (process.env.AI_BASE_URL ?? "http://localhost:11434/v1").replace(/\/+$/, "");
  const model = process.env.AI_MODEL || "qwen2.5-coder:7b";
  const headers = { "content-type": "application/json" };
  if (process.env.AI_API_KEY) headers.authorization = `Bearer ${process.env.AI_API_KEY}`;

  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.1,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: prompt },
      ],
    }),
  });
  if (!response.ok) throw new Error(`El modelo respondió ${response.status}: ${await response.text()}`);
  const data = await response.json();
  return data.choices?.[0]?.message?.content ?? "";
}

function parseFindings(text) {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function hasProvider() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.AI_BASE_URL || process.env.AI_API_KEY);
}

function renderBody(findings) {
  if (findings.length === 0) {
    return "## Revisión automática con IA\n\nSin hallazgos relevantes en este diff. ✅";
  }
  const rows = findings
    .sort((a, b) => (SEVERITY_ORDER[b.severity] ?? 0) - (SEVERITY_ORDER[a.severity] ?? 0))
    .map((f) => {
      const location = f.file ? `\`${f.file}${f.line ? `:${f.line}` : ""}\`` : "—";
      const suggestion = f.suggestion ? `\n  - **Sugerencia:** ${f.suggestion}` : "";
      return `- **[${(f.severity ?? "low").toUpperCase()}]** ${location} — ${f.title ?? "Hallazgo"}\n  - ${f.detail ?? ""}${suggestion}`;
    })
    .join("\n");
  return `## Revisión automática con IA\n\n${rows}\n\n> Generado automáticamente. Verificá cada hallazgo antes de aplicar cambios.`;
}

async function publish(body) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const pr = process.env.PR_NUMBER;
  if (!token || !repo || !pr) return false;

  const response = await fetch(`https://api.github.com/repos/${repo}/pulls/${pr}/reviews`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
    },
    body: JSON.stringify({ event: "COMMENT", body }),
  });
  if (!response.ok) {
    console.error(`No se pudo publicar el review: ${response.status} ${await response.text()}`);
    return false;
  }
  return true;
}

const diff = gitDiff();
const blocks = sourceFiles(diff);
if (blocks.length === 0) {
  console.log("Sin cambios de código para revisar.");
  process.exit(0);
}

if (!hasProvider()) {
  console.log("Revisión con IA omitida: falta ANTHROPIC_API_KEY (o AI_BASE_URL).");
  console.log("El revisor estático sigue funcionando: node scripts/static-review.mjs");
  process.exit(0);
}

const provider = process.env.ANTHROPIC_API_KEY ? "Anthropic Claude" : `OpenAI-compatible (${process.env.AI_BASE_URL ?? "localhost"})`;
console.log(`Revisando ${blocks.length} archivo(s) con ${provider}…`);

const findings = [];
for (const part of chunk(blocks, MAX_CHUNK)) {
  const prompt = `Revisá este diff y devolvé solo el array JSON.\n\n${part}`;
  try {
    const text = process.env.ANTHROPIC_API_KEY ? await askClaude(prompt) : await askOpenAiCompatible(prompt);
    findings.push(...parseFindings(text));
  } catch (error) {
    console.error(`Falló la revisión de un bloque: ${error}`);
  }
}

console.log(renderBody(findings));

if (POST) {
  const published = await publish(renderBody(findings));
  console.log(published ? "Review publicado en el PR." : "Review no publicado (faltan GITHUB_TOKEN/PR_NUMBER).");
}

const high = findings.filter((f) => f.severity === "high");
if (FAIL_ON && high.length > 0) {
  console.error(`${high.length} hallazgo(s) de severidad alta.`);
  process.exit(1);
}
