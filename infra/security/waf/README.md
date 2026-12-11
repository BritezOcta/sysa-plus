# Ajustes del WAF

El WAF corre con OWASP CRS en modo bloqueo (paranoia 1). Si un request **legítimo**
recibe 403:

1. Buscar el ID de la regla en `modsec_audit.log` del contenedor `sysaplus-waf`.
2. Agregar la exclusión más específica posible en `custom-rules.conf`.
3. Anotar en el comentario **por qué** se excluye (qué falso positivo y con qué request).

```apache
# Ejemplo: un campo de texto libre dispara la regla de SQLi con nombres de materias.
SecRuleUpdateTargetById 942100 "!ARGS:observaciones"
```

Para aplicarlo, montar el archivo dentro de las reglas de CRS agregando este volumen
al servicio `waf` de `infra/security/compose.security.yml`:

```yaml
    volumes:
      - security-logs:/var/log/sysaplus
      - ./infra/security/waf/custom-rules.conf:/etc/modsecurity.d/owasp-crs/rules/REQUEST-999-SYSA-CUSTOM.conf:ro
```

Después: `pnpm seguridad:up` (recrea el contenedor).

Verificación después de cada ajuste:

```bash
pnpm seguridad:ataques   # los ataques deben seguir bloqueados
pnpm seguridad:smoke     # los flujos normales deben seguir pasando
```
