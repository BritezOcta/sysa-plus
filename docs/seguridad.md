# Seguridad, operación y accesibilidad

Este documento explica **qué hay implementado**, **cómo se ejecuta** y **cómo se verifica**
cada control. Todo corre en la máquina local: no hay servicios cloud ni costos.

## 1. Qué control cubre cada afirmación

| Afirmación | Implementación real en el repo |
| --- | --- |
| WAF que bloquea requests sospechosas | `owasp/modsecurity-crs` (ModSecurity + OWASP Core Rule Set, paranoia 1) delante de nginx |
| WAF que bloquea IPs | `security-guard` banea IPs con abuso sostenido y el backend responde 403 (`middlewares/ipBlocklist.ts`) |
| Límite de requests / fuerza bruta | `limit_req` por IP en nginx (20 r/s general, 10 r/m en login) + bloqueo de login por IP y por cuenta en la API |
| Rotación periódica de datos sensibles | `secrets-rotator`: keyring JWT con rotación en caliente; `scripts/rotate-db-password.mjs` para SQL Server; control de antigüedad de API keys |
| Logs con alarmas en tiempo real | logs JSON → Promtail → Loki → Grafana + `alerts` (reglas cada 60 s, webhook/Telegram opcional) |
| Pipelines de despliegue | `.github/workflows/ci.yml` y `deploy.yml` (aprobación manual + smoke test + rollback) |
| Revisión de ciberseguridad punta a punta | `.github/workflows/security.yml`: CodeQL, Gitleaks, Trivy, `pnpm audit`, OWASP ZAP y suite de ataques |
| IA que revisa las PRs | `scripts/ai-review.mjs` con Claude + `scripts/static-review.mjs` (sin IA) |
| Accesibilidad | panel global (`src/accessibility/`), temas claro/oscuro/alto contraste, tipografías, espaciado, resaltado y reducción de animaciones |

## 2. Arquitectura local

```
cliente
  │
  ▼
waf (:80, :5173)  ModSecurity + OWASP CRS
  │
  ▼
frontend nginx (limit_req, logs JSON)
  │            │
  ▼            ▼
backend     estáticos
  │
  ├── backend.log ──► promtail ──► loki ──► grafana
  ├── access.log  ──► promtail            └► alerts ──► webhook/Telegram
  ├── modsec_audit.log
  ├── guard.log
  └── rotator.log

security-guard lee backend.log y escribe blocklist.json
secrets-rotator escribe jwt-keys.json
```

## 3. Cómo levantarlo

```bash
# Stack normal (sin WAF) — igual que siempre
docker compose up -d

# Stack con seguridad completa
pnpm seguridad:up

# Bajar
pnpm seguridad:down
```

Con el perfil de seguridad:

- La app se abre en <http://localhost:5173> (la única puerta es el WAF).
- Grafana: <http://localhost:3001> (`admin` / `sysaplus` por defecto, ver `.env`).
- Estado de alarmas: <http://localhost:9099/alerts>.

### Cómo probar el dashboard

1. Abrir <http://localhost:3001> y entrar con el usuario/contraseña de `.env`
   (`GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD`).
2. Ir a **Dashboards → SysA+ → SysA+ · Seguridad y operación**.
3. Generar actividad mientras el panel está abierto (rango: últimas 6 h):
   - navegar la app en <http://localhost:5173>: alimenta "Requests por minuto";
   - fallar el login a propósito: alimenta "Eventos de seguridad por tipo";
   - probar un ataque: <http://localhost:5173/api/health?q=' OR 1=1--> devuelve
     403 y aparece en "Bloqueos del WAF" y en los logs del WAF.
4. Ver el estado de las reglas en <http://localhost:9099/alerts> (`ok` / `firing`).

Si todas las requests empiezan a devolver 403, el guard baneó tu IP (por ejemplo,
por muchas pruebas de fuerza bruta). Se limpia sin reiniciar:

```bash
docker exec sysaplus-guard sh -c 'printf "{}" > /blocklist/blocklist.json'
```

## 4. Cómo verificar que es real

```bash
# Suite de ataques: SQLi, XSS, traversal, scanner UA, fuerza bruta, bypass de auth
pnpm seguridad:ataques

# Smoke test de la app
pnpm seguridad:smoke

# Revisor estático (el mismo que corre en cada PR)
pnpm seguridad:review
```

La suite falla si el WAF no bloquea un ataque o si el rate limit no responde 429.
El pipeline `Seguridad` la ejecuta contra el stack real en cada PR.

## 5. Rotación de secretos

### Claves JWT (automática, sin downtime)

`secrets-rotator` crea `/secrets/jwt-keys.json` al arrancar y agrega una clave nueva
cada `JWT_KEY_MAX_AGE_DAYS` (30 por defecto). El backend:

- firma con la clave activa (`kid` en el token),
- acepta todas las claves del keyring (y `JWT_SECRET` como respaldo),
- así las sesiones abiertas siguen funcionando después de rotar.

### Contraseña de la base (comando programado)

Prisma toma la URL al arrancar, por lo que la rotación necesita un reinicio breve:

```bash
pnpm seguridad:rotate-db
```

El script hace `ALTER LOGIN`, actualiza `.env`, reinicia el backend, verifica
`/api/health/db` y **revierte** si algo falla. Se recomienda programarlo mensualmente
(Task Scheduler en Windows o `cron` en Linux).

### API keys de terceros

No se pueden rotar desde acá sin el proveedor. Guardá su fecha en
`/secrets/api-keys.json`:

```json
{ "keys": { "anthropic": { "updatedAt": "2026-12-01T00:00:00.000Z" } } }
```

El rotador emite `SECRET_STALE` cuando superan `API_KEY_MAX_AGE_DAYS` y la alarma
"Secreto vencido sin rotar" se dispara.

## 6. Alarmas

`alerts` consulta Loki cada 60 s con estas reglas:

| Regla | Condición |
| --- | --- |
| Errores 5xx en la API | > 10 en 5 min |
| Pico de eventos de seguridad | > 50 respuestas 401/403/404/429 en 2 min |
| Rate limit de nginx | > 20 respuestas 429 en 5 min |
| WAF bloqueando requests | > 100 transacciones auditadas en 5 min |
| IP baneada por abuso | cualquiera en 5 min |
| Secreto vencido sin rotar | cualquiera en 1 h |
| Base de datos saturada | cualquier `SERVICE_BUSY` en 5 min |

Las alertas se escriben en `alerts.jsonl`, y se reenvían si configurás
`ALERT_WEBHOOK` o `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`.

## 7. Pipelines

| Workflow | Qué hace |
| --- | --- |
| `ci.yml` | lint, tipos, tests unitarios y build de backend/frontend |
| `security.yml` | CodeQL, Gitleaks, Trivy, `pnpm audit`, ZAP y suite de ataques contra el stack |
| `ai-review.yml` | revisión estática siempre; revisión con Claude si existe `ANTHROPIC_API_KEY` |
| `deploy.yml` | deploy con aprobación manual en un runner self-hosted |

### Configurar la revisión con Claude

1. Crear el secret del repositorio `ANTHROPIC_API_KEY` (Settings → Secrets → Actions).
2. Opcional: variable `AI_MODEL` (por defecto `claude-sonnet-4-5`).
3. El workflow publica un review con los hallazgos en cada PR.

Sin la key, el revisor estático sigue bloqueando secretos hardcodeados, SQL crudo,
XSS y rutas de administración sin `requireAuth`.

### Configurar el deploy

1. Registrar la máquina como runner self-hosted con la etiqueta `sysaplus`.
2. Crear el environment `production` con revisores (Settings → Environments).
3. Ejecutar el workflow `Deploy` manualmente.

## 8. Límites conocidos (para no vender humo)

- No es AWS WAF: es ModSecurity + CRS. Cubre las mismas familias de ataques, sin SLA cloud.
- El baneo de IPs se aplica en la API (403), no en el firewall del host.
- La rotación de la contraseña de SQL Server requiere un reinicio breve; la de JWT no.
- ZAP corre en modo reporte (artefacto). El bloqueo duro lo hace la suite de ataques.
- CRS puede dar falsos positivos con textos largos. Si aparece un 403 legítimo, mirá
  `modsec_audit.log`, identificá el `id` de la regla y agregá la exclusión en
  `infra/security/waf/` (documentá siempre el motivo).

## 9. Accesibilidad

El panel se abre con el botón flotante de accesibilidad (disponible incluso en el
login y en la verificación pública de certificados). Incluye:

- tamaño de texto (90–130 %), tipografía legible y para dislexia;
- altura de línea y espaciado entre letras;
- alto contraste (claro y oscuro), resaltado de enlaces/botones y reducción de animaciones;
- preferencia guardada en el navegador.

El tema oscuro sigue la preferencia del sistema operativo hasta que el usuario elige uno.
