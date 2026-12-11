/**
 * Revisor estático: corre siempre, sin IA ni API key. Busca los patrones que no
 * queremos que lleguen a develop (secretos, SQL crudo, XSS, rutas sin auth).
 *
 * Uso: node scripts/static-review.mjs [--fail-on high|medium]
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
// Se revisa el código de la aplicación; las herramientas (scripts/, security/)
// contienen patrones de ejemplo y credenciales de prueba a propósito.
const SRC_DIRS = ["apps/backend/src", "apps/frontend/src"];
const EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs"]);
const SKIP = /node_modules|[\\/]dist[\\/]|[\\/]generated[\\/]|[\\/]\.git[\\/]|\.test\.|\.spec\./;

const failOnArg = process.argv.indexOf("--fail-on");
const FAIL_ON = failOnArg >= 0 ? (process.argv[failOnArg + 1] ?? "high") : "high";
const SEVERITY_ORDER = { high: 3, medium: 2, low: 1 };

const findings = [];

function add(file, line, severity, title, detail) {
  findings.push({ file, line, severity, title, detail });
}

function walk(directory) {
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry);
    if (SKIP.test(full)) continue;
    const stats = statSync(full);
    if (stats.isDirectory()) walk(full);
    else if (EXTENSIONS.has(full.slice(full.lastIndexOf(".")))) inspect(full);
  }
}

const RULES = [
  {
    id: "raw-sql",
    severity: "high",
    title: "SQL sin parametrizar",
    pattern: /\$(?:query|execute)RawUnsafe\s*\(/,
  },
  {
    id: "xss",
    severity: "high",
    title: "HTML sin sanitizar",
    pattern: /dangerouslySetInnerHTML/,
  },
  {
    id: "eval",
    severity: "high",
    title: "Ejecución dinámica de código",
    pattern: /\beval\s*\(|new\s+Function\s*\(/,
  },
  {
    id: "hardcoded-secret",
    severity: "high",
    title: "Posible secreto hardcodeado",
    pattern: /\b(password|passwd|secret|api[_-]?key|token)\b\s*[:=]\s*["'`]([^"'`]{12,})["'`]/i,
    ignore: (line) => /process\.env|import |type |interface |\.env|placeholder|aria-label|name=|ejemplo|example/i.test(line),
  },
  {
    id: "sensitive-log",
    severity: "medium",
    title: "Log de dato sensible",
    pattern: /console\.(?:log|info|debug)\(\s*(?:[a-zA-Z_$][\w$]*\.)?(?:password|token|secret|cookie)\b/i,
  },
  {
    id: "insecure-url",
    severity: "medium",
    title: "URL sin TLS",
    pattern: /http:\/\/(?!localhost|127\.0\.0\.1|backend|frontend|waf|loki|grafana)/,
    ignore: (line) => /^\s*\/\//.test(line) || /test|compose|\.md/.test(line),
  },
  {
    id: "blank-target",
    severity: "medium",
    title: "target=_blank sin rel=noopener",
    pattern: /target\s*=\s*["']_blank["']/,
    ignore: (line) => /noopener|noreferrer/.test(line),
  },
];

function inspect(file) {
  const relativePath = relative(ROOT, file).replaceAll("\\", "/");
  const lines = readFileSync(file, "utf8").split("\n");

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const rule of RULES) {
      if (!rule.pattern.test(line)) continue;
      if (rule.ignore?.(line)) continue;
      add(relativePath, i + 1, rule.severity, rule.title, line.trim().slice(0, 160));
    }
  }

  // Rutas administrativas sin requireAuth: un solo endpoint expuesto es suficiente.
  if (/\/routes\/admin.*\.routes\.ts$/.test(relativePath) && !lines.join("\n").includes("requireAuth")) {
    add(relativePath, 1, "high", "Ruta de administración sin requireAuth", "Importá requireAuth y aplicalo con .use()");
  }
}

for (const directory of SRC_DIRS) {
  try {
    walk(join(ROOT, directory));
  } catch {
    // El directorio puede no existir en un checkout parcial.
  }
}

if (findings.length === 0) {
  console.log("Revisión estática: sin hallazgos.");
  process.exit(0);
}

const sorted = findings.sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);
for (const finding of sorted) {
  console.log(`\n[${finding.severity.toUpperCase()}] ${finding.file}:${finding.line} — ${finding.title}`);
  console.log(`   ${finding.detail}`);
}

const blocking = sorted.filter((finding) => SEVERITY_ORDER[finding.severity] >= SEVERITY_ORDER[FAIL_ON]);
console.log(`\n${sorted.length} hallazgo(s); ${blocking.length} bloqueante(s) (>= ${FAIL_ON}).`);
process.exit(blocking.length > 0 ? 1 : 0);
