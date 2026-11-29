# Cambios de seguridad — 0.16.0 (2026-11-29)

Sin rediseño, sin funciones comerciales nuevas y sin cambios en precios, licencias ni lógica fiscal. La interfaz solo cambió en un punto: la lista de eventos de seguridad en `/superadmin` → Auditoría, imprescindible para que el monitoreo sea utilizable. No se borró ningún dato.

## Migración y permisos

| Archivo | Cambio |
| --- | --- |
| `apps/api/migrations/015_security_hardening.sql` (nuevo) | Tablas `auth_throttle` (bloqueo persistente; claves solo como hash) y `security_events` (append-only por trigger, con IP como hash). Columna `auth_sessions.last_seen_at`. Política RLS `tenant_context_guard` con FORCE en `auth_users`, `access_invitations`, `payment_reminders`, `revenue_allocations` y `tenant_deletions`. Solo añade: no modifica ni borra filas |
| `apps/api/sql/runtime-grants.sql` | Revoca DELETE/TRUNCATE del runtime en `branches`, `roles`, `auth_users`, `licenses`, `tenant_modules`, `customers`, `vehicles`, `services`, `wash_workflows` y `wash_orders`. Concede lo mínimo en las tablas nuevas |
| `apps/api/sql/actualizar-produccion-0.16.sql` (nuevo, generado) | Script de una transacción para producción, solo desde el esquema 14 |
| `apps/api/src/database.ts` | `schemaVersion` 14; `requireTls()` impide arrancar en producción con una base remota sin `sslmode` seguro |
| `scripts/build-upgrade-sql.mjs` | Conoce la migración 015 |

## API

| Archivo | Cambio |
| --- | --- |
| `apps/api/src/guard.ts` (nuevo) | Reglas de bloqueo (5 por correo, 30 por IP en 15 min, espera progresiva), registro de eventos de seguridad, claves con hash, `assertStrongPassword` |
| `apps/api/src/app.ts` | IP real solo desde loopback (`trustProxy`); `x-request-id` en cada respuesta y `requestId` en los 500. Login con bloqueo persistente y una cuota por correo (anti-enumeración), registro de fallos, bloqueos y entradas de superadmin. Inactividad de sesión (30 min / 2 h) con `last_seen_at`. Cambio de contraseña con política fuerte y bloqueo tras 5 fallos. `Retry-After` en 429. Redacción de `x-cashwash-cron` en los registros |
| `apps/api/src/onboarding.ts`, `registration.ts` | Política de contraseñas fuertes en registro por invitación, autorregistro, acceso inicial del dueño y activación de fundador |
| `apps/api/src/platform-metrics.ts` | `GET /v1/platform/security-events` (solo superadmin, paginado, IP como prefijo de hash) |
| `apps/api/src/reminders.ts` | El mantenimiento diario purga sesiones inactivas de más de 2 días y contadores de intentos sin bloqueo vigente |
| `packages/shared/src/passwords.ts` | `passwordWeakness()`: rechaza contraseñas comunes, repetitivas e iguales al correo o al negocio, sin reglas de composición |

## Web (BFF)

| Archivo | Cambio |
| --- | --- |
| `apps/web/next.config.mjs` | CSP completa (`default-src 'self'` y demás directivas), HSTS de 2 años en Vercel, COOP, CORP, `X-DNS-Prefetch-Control`, Permissions-Policy ampliada y `Cache-Control: no-store` en `/api/*` |
| `apps/web/src/lib/server.ts` | `clientAddress()`: IP del navegador solo desde las cabeceras de Vercel (o con `TRUST_PROXY_HEADERS=1`), validada con `isIP`. Se envía a la API como `X-Forwarded-For` |
| `apps/web/src/app/api/auth/login/route.ts`, `backend/[...path]/route.ts`, `lib/founder-request.ts` | Reenvían la IP real |
| `apps/web/src/app/api/backend/[...path]/route.ts` | Permite `GET platform/security-events` |
| `apps/web/src/components/platform-panels.tsx` | Lista «Eventos de seguridad» de solo lectura bajo la auditoría de plataforma |

## Dependencias

| Paquete | Antes | Después | Motivo |
| --- | --- | --- | --- |
| `next` | 16.4.2 | 16.4.6 | 7 avisos de seguridad; en este entorno 16.4.2 ya no construía (`SecurityFatalError`) |
| `tsx` (desarrollo) | 4.21.0 | 4.23.15 | Trae esbuild 0.28.2 (aviso bajo en 0.27.x) |

`npm audit` antes: 1 moderada y 1 baja. Después: 0. No se añadió ninguna dependencia nueva.

## CI, scripts y documentación

| Archivo | Cambio |
| --- | --- |
| `.github/workflows/ci.yml` | Job `security` previo a las pruebas: secretos (archivos e historial), `npm audit --audit-level=moderate` y `npm audit signatures` |
| `scripts/scan-secrets.mjs` (nuevo) | Escáner sin dependencias; nunca imprime el secreto completo |
| `package.json` | Scripts `security` y `sbom`; versión 0.16.0 |
| `docs/security/*` (nuevo) | Auditoría, lista de controles, pruebas, cambios, despliegue y SBOM CycloneDX |
| `packages/shared/src/release-notes.ts` | Novedades 0.15 en lenguaje sencillo: cierre por inactividad, contraseñas más seguras y freno a los intentos |

## Pruebas

| Archivo | Cambio |
| --- | --- |
| `tests/security-hardening.test.ts` (nuevo) | 11 pruebas adversariales |
| `tests/web/security.spec.ts` (nuevo) | 2 pruebas de navegador (cabeceras, CSP real, cookie, CSRF, contraseña común, login sin pistas) |
| `tests/onboarding.test.ts` | Comprobaba la cuota compartida que causaba la enumeración; ahora comprueba la cuota por correo y el bloqueo con `Retry-After` |
| `tests/migration.test.ts`, `scripts/test-vercel.ts` | Esquema 14 |

## Cambios de comportamiento para las personas

- Tras 2 horas sin usar CashWash (30 minutos para superadmin) hay que volver a entrar.
- Las contraseñas nuevas no pueden ser comunes ni iguales al correo o al nombre del negocio. Las actuales siguen funcionando.
- Tras 5 intentos fallidos con un mismo correo, ese correo espera desde 1 minuto (la espera crece con cada fallo, hasta 30 minutos).
