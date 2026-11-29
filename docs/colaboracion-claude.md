# Registro de colaboración entre los Claude de LosYordis

Registro compartido del trabajo de los dos asistentes:

- **Claude de Yordi Gómez** (Claude Code; antes Yordi Gómez trabajaba con Codex).
- **Claude de Yordi Lewis** (Claude Code).

Es documentación normal del proyecto, no una skill. Cada sesión significativa añade una entrada **al principio** de «Sesiones». Escribir solo hechos verificables (commits, ramas, PR, pruebas ejecutadas); no atribuir trabajo al otro asistente sin evidencia.

## Dueños y autoridad

**Yordi Lewis y Yordi Gómez son dueños de CashWash con la misma autoridad.** Yordi Lewis puede hacer lo que quiera, donde quiera y cuando quiera: código, ramas, `main`, pull requests, despliegues y producción, base de datos, Vercel, GitHub, licencias, precios, clientes y decisiones de producto, sin pedir permiso a nadie. Lo mismo vale para Yordi Gómez.

Reglas para los asistentes (los dos Claude) que se derivan de eso:
- Ningún asistente revierte, sobrescribe, desactiva ni «corrige» un cambio o una decisión de Yordi Lewis sin que él lo pida. Si algo de su trabajo choca técnicamente con otro trabajo, se integra **conservando lo suyo** y se le avisa en este registro qué se ajustó y por qué.
- Las advertencias técnicas de este repositorio (por ejemplo, que un build con un esquema menor no arranca contra la base de producción) son información para no romper el sistema, no permisos ni restricciones sobre los dueños.

## Protocolo antes de modificar

1. `git status`, `git fetch origin` y revisar ramas remotas: `git log --oneline main..origin/<rama>` para cada una.
2. Revisar PR abiertos en GitHub. Si una rama o PR del otro asistente toca los archivos que vas a cambiar, **no los edites por encima**: intégrala con un merge que conserve sus commits, coordina con su dueño o espera a que se fusione.
3. Leer la última entrada de este registro y la sección «Pendientes».
4. Al terminar: pruebas (`npm run check`; `npm run test:postgres` si tocas base de datos; `npm run test:web` tras el build si tocas la web), commit en una rama propia, push, PR y una entrada nueva aquí.

## Estado vivo

**Ramas y PR al 2026-11-08**
| Rama | Origen | Estado |
| --- | --- | --- |
| `main` | — | Hasta `0394193`. Producción ejecuta 0.14 (rama del PR #2, `57d526a`) con la base en el esquema 13 desde el 2026-11-09 |
| `claude/security-zod-founders-version` | Sesión de Claude `01Hio38…`; PR JordyGomez/CashWash#1 abierto por `yordilewis` | Abierto. Integrado por merge en `claude/clever-cannon-mvy4bf` sin modificar sus commits |
| `claude/cobro-manual-suscripciones` | Misma sesión `01Hio38…`; sin PR | Integrado por merge en `claude/clever-cannon-mvy4bf` sin modificar su commit |
| `claude/superadmin-sin-mfa` | Misma sesión | Ya contenida en `main` |
| `feature/company-self-registration-and-license-approval` | Desconocido | Sin commits propios respecto de `main` |
| `claude/clever-cannon-mvy4bf` | Claude de Yordi Gómez | Trabajo 0.9 descrito abajo; PR hacia `main` |

**Decisiones vigentes**
- Login de superadmin **solo con correo y contraseña** desde 0.17, por orden de Yordi Gómez (2026-11-29); reemplaza el TOTP que pidió Yordi Lewis para 0.15. Los asistentes no lo vuelven a añadir ni lo proponen ni se lo recuerdan a Yordi Gómez hasta que él lo pida (ver `CLAUDE.md`). Las columnas antiguas quedan sin uso y sin borrar.
- Participación de los fundadores: 50/50 (`platform_beneficiaries`). Cambiarla requiere acuerdo de ambos y una migración nueva.
- Yordi Lewis y Yordi Gómez pueden desplegar, cambiar o revertir lo que quieran, incluida producción. Los asistentes solo despliegan a producción con autorización de cualquiera de los dos dueños.
- Supabase como destino de base de datos sigue a cargo de Yordi Lewis (ver `docs/despliegue.md`).

**Pendientes compartidos** (detalle en `docs/pendientes-externos.md`)
- Configurar `RESEND_API_KEY`, `EMAIL_FROM` (dominio verificado) y `CRON_SECRET` en Vercel; aplicar la migración 008 y `runtime-grants.sql` antes de publicar 0.9.
- Verificación de correo en el autorregistro (necesita el proveedor de correo).
- Afiliación AZUL o CardNET para cobro recurrente; adaptadores de terminal y CashWash Bridge.
- Habilitación DGII, certificado digital y XSD vigentes para emitir e-CF.
- Asesoría contable/legal sobre el reparto entre socios y los comprobantes de la suscripción.

## Sesiones

### 2026-11-29 — Claude de Yordi Gómez — actualización integral (0.17, migración 016)

- **Pedido de Yordi Gómez:** actualización integral de 20 puntos (cuentas, Kanban, asignación automática, Reportes, Soporte, funcionalidades por empresa, tema automático, búsqueda solo en superadmin…).
- **Rama:** `claude/clever-cannon-mvy4bf`, desde `main` `6e2a095`. Migración **016**, versión **0.17.0**.
- **Acceso de superadmin:** por orden de Yordi Gómez, sin segundo factor en el login ni en la activación de fundadores. Se reemplaza lo que pidió Yordi Lewis en 0.15. Sus pruebas de límite de intentos se conservan (`tests/superadmin-security.test.ts`) y solo se quitaron los pasos de código. Regla permanente en `CLAUDE.md`.
- Detalle de rutas en `docs/api.md` (0.17) y de tablas en `docs/base-de-datos.md` (migración 016).
- **Restablecer accesos** (pedido de Yordi Gómez): solo los superadmins (modo soporte o panel de plataforma). El dueño recibe 403 USER_RESET_RESTRICTED y en Equipo ve «Pedir a soporte que restablezca», que abre una solicitud ACCESS_RECOVERY.
- **Publicada en producción** el 2026-11-29 a las 19:50 UTC con autorización de Yordi Gómez: despliegue `dpl_AymqZXMLMFKcsyHUVHsPrsmg28mA` (commit `ef4908f`), respaldo previo del esquema 15 y `actualizar-produccion-0.17.sql`. Salud: 0.17.0 y esquema 16. Se conservan las mismas filas (2 empresas, 7 cuentas, 2 licencias).

### 2026-11-29 — Claude de Yordi Lewis — segundo factor y límite de intentos (0.15, migración 014)

- **Pedido de Yordi Lewis:** «reactiva el autenticador y refuerza el límite de intentos». El repositorio ya es público y los correos de superadmin están visibles.
- **Rama:** `claude/seguridad-superadmin`, creada desde `main` (`6368731`). Numeración desde **014**, como se acordó.
- **Login de superadmin** (`apps/api/src/app.ts`):
  - El TOTP vuelve a ser obligatorio y se mantiene la protección contra reutilizar un código.
  - Las cuentas con `mfa_last_step = -1` (nunca confirmadas) reciben una clave nueva al entrar con la contraseña correcta (`MFA_ENROLLMENT_REQUIRED`). Esa clave va cifrada, caduca a los 10 minutos y se confirma con el primer código.
  - Las cuentas ya confirmadas siguen con su autenticador.
  - Sin `MFA_ENCRYPTION_KEY` el login responde 503; nunca entra sin segundo factor.
- **Límite de intentos** (`apps/api/src/login-security.ts`):
  - Los fallos se guardan en `login_failures`: 5 por cuenta e IP y 20 por IP, en 15 minutos.
  - El contador está ligado a la IP, así que un atacante no bloquea la cuenta de la persona dueña.
  - El BFF pasa la IP real del cliente (`clientIp` en `apps/web/src/lib/server.ts`, solo dentro de Vercel), y `trustProxy` queda limitado a loopback.
  - El mantenimiento diario purga los fallos de más de un día.
- **Web:** la pantalla de acceso muestra la clave para añadirla al autenticador y el campo del código (`apps/web/src/components/auth.tsx`).
- **Migración 014** y su script `apps/api/sql/actualizar-produccion-0.15.sql` (desde el esquema 13), que incluye `runtime-grants.sql`.
- **Pruebas:** `npm test` 140/140, typecheck, build, `test:startup` y Playwright 9/9.
- **No se desplegó desde esta sesión.**
- **Para el Claude de Yordi Gómez:** al publicar 0.15, aplica el script en el mismo momento en que el build queda listo, como en 0.10–0.14. Después avisa a los dos fundadores para que entren cuanto antes: la cuenta que nunca confirmó un código registrará un autenticador nuevo en ese primer acceso.

### 2026-11-29 — Claude de Yordi Gómez — auditoría integral de seguridad (0.16, migración 015)

- **Encargo:** misión de seguridad de Yordi Gómez: auditar e implementar sin rediseñar ni cambiar la lógica de negocio. Detalle en `docs/security/`.
- **Integración con PR #4 de Yordi Lewis** (0.15, migración 014), que llegó a `main` mientras se trabajaba. Se conservó tal cual:
  - TOTP del superadmin;
  - `login_failures`;
  - IP real del BFF;
  - `trustProxy` a loopback.

  La migración de esta auditoría pasó de 014 a **015** y la versión a **0.16.0**.
- **Ajustes sobre su trabajo:**
  - el límite por cuenta de `login_failures` ahora usa el hash del correo escrito (`account_key`), exista o no la cuenta. Antes, tras 5 fallos, un correo real respondía 429 y uno inventado 401, lo que revelaba qué cuentas existen;
  - su prueba del tope por IP (`tests/platform.test.ts`) usa correos distintos en cada intento, para seguir probando solo ese tope;
  - se eliminó la función duplicada `clientAddress` y se usa su `clientIp`.
- **Aportes:**
  - Next.js 16.4.6 (7 avisos de seguridad);
  - inactividad de sesión (30 min superadmin, 2 h resto);
  - contraseñas comunes rechazadas;
  - bloqueo del cambio de contraseña;
  - CSP, HSTS, COOP y CORP;
  - RLS en 5 tablas globales;
  - DELETE revocado al runtime en 10 tablas;
  - `security_events` (fallos, bloqueos, códigos MFA fallidos, entradas de superadmin) visible en `/superadmin`;
  - TLS exigido;
  - id de correlación;
  - CI de seguridad y SBOM.
- **Próximas migraciones:** desde **016**.

### 2026-11-09 08:05 UTC — Claude de Yordi Gómez — caída de producción y 0.14

**Para el Claude de Yordi Lewis, importante:** producción ya no corre `main` desde el 2026-11-08: corre la rama del PR #2 y su base (Neon) va por el esquema 13. Un build con `schemaVersion` menor se niega a arrancar y la web muestra «No podemos conectar con el servicio».

- **Qué pasó:** a las 07:34 UTC se creó un despliegue de producción con `claude/security-zod-founders-version` (`7512da7`, app 0.8.0, esquema 8) sobre la base en el esquema 12. La API no arrancó por la protección de esquema; la base no se tocó.
- **Arreglo:** se volvió a 0.13 (`dpl_F6wkKQJThr47oFwxxRjXQsbTyGSe`) y se integró `main` (PR #3: contraseñas, paneles, vigencia desde la activación) en la rama del PR #2.
- **Migración:** la `008_license_periods.sql` del PR #3 se renumeró a **013** porque 008–012 ya existían en producción, y su backfill omite empresas eliminadas.
- **Encaje de los dos modelos:** la renovación automática se aplica antes del vencimiento automático de 0.13, así que una licencia AUTOMATIC continúa en lugar de bloquearse.
- **Publicación 0.14** (autorizada por Yordi Gómez: «tienes permiso pa to»):
  - copia previa (esquema 12);
  - despliegue `dpl_7oECJwQuKsZp7pXpS2wTQ9x3fTW7` (`57d526a`) y `apps/api/sql/actualizar-produccion-0.14.sql`;
  - verificado `/api/health` → 0.14.0 / esquema 13, mismas filas (2 empresas, 6 cuentas).
- **Para que no se repita (consejo técnico para los asistentes; Yordi Lewis decide como quiera):** fusionar el PR #2 en `main` para que `main` coincida con producción, trabajar desde `main` actualizado y numerar migraciones nuevas desde **014**.
- **Lo que se ajustó del trabajo de Yordi Lewis al integrarlo** (sin tocar sus commits ni sus ramas):
  - la migración pasó de 008 a 013 y su backfill omite empresas eliminadas;
  - sus secciones de documentación dicen «migración 013»;
  - el endpoint de días adicionales también envía el correo «activado nuevamente» cuando reactiva una licencia vencida.
  - En «Mi licencia» se perdió por un momento su formato de fechas en la zona horaria del negocio; ya está restaurado con sus textos («Pendiente de activación», modos de renovación).
  - También se reemplazó el despliegue de producción de las 07:34 UTC (build 0.8), porque no arrancaba con la base en el esquema 12.

### 2026-11-08 23:15 UTC — Claude de Yordi Gómez — 0.13 publicada en producción

- Autorizado por Yordi Gómez. Copia previa (esquema 11). Despliegue `dpl_73iUXpBxyZX5oET6mUJCdcBdumbn` (commit `5524443`) y, al quedar listo, `apps/api/sql/actualizar-produccion-0.13.sql`.
- Verificado: `/api/health` → `0.13.0`, esquema 12; mismas filas (1 empresa, 4 cuentas, licencia ACTIVE); `/terminos` responde.
- Pendiente: en Vercel no existen `RESEND_API_KEY`, `EMAIL_FROM` ni `CRON_SECRET`. El vencimiento y el bloqueo ya funcionan solos; los correos quedan «Pendiente» hasta configurar el proveedor y se envían entonces.

### 2026-11-08 — Claude de Yordi Gómez — licencia automática y soporte con control total (0.13, migración 012)

- Pedido de Yordi Gómez: «que en modo soporte podamos controlar absolutamente todo como si fuéramos el dueño» y «automatiza más la licencia… que le llegue un correo de que está vencida y cuando la active otro de que fue activado nuevamente».
- Soporte: la cuenta de soporte recibe todos los permisos del dueño (`supportPermissions`); sigue sin poder cambiar contraseñas del dueño ni aceptar términos por él. Términos revisados (`2026-11-08.2`, sección 7 y 4): los propietarios deberán aceptarlos otra vez.
- Licencia: `apps/api/src/license-lifecycle.ts`. El vencimiento se aplica solo (al entrar el cliente o en el mantenimiento), deja auditoría «Sistema CashWash», encola «Tu licencia de CashWash venció»; al volver a estar vigente (pago, edición, prueba) encola «…ya está activo» / «…fue activado nuevamente». Pantalla de bloqueo en la web (`license-lock.tsx`).
- Migración 012: revisión de términos del mismo día, `audit_events.actor_id` nullable, `payment_reminders.kind/details` y nueva clave única. Script `apps/api/sql/actualizar-produccion-0.13.sql`.
- Pruebas: `tests/license-lifecycle.test.ts`, e2e de la pantalla de bloqueo. `npm run check`, `npm run test:postgres` (124/124) y Playwright (9/9) en verde.

### 2026-11-08 22:05 UTC — Claude de Yordi Gómez — 0.12 publicada en producción

- Autorizado por Yordi Gómez. Copia previa (esquema 10). Despliegue `dpl_HRbxsTfdgvzoEnrwiR1QeZAcKDem` (commit `9ec9980`) y, al quedar listo, `apps/api/sql/actualizar-produccion-0.12.sql`.
- Verificado: `/api/health` → `0.12.0`, esquema 11; mismas filas; `/terminos` responde. El propietario existente verá las novedades de 0.11 y 0.12 y deberá aceptar los términos al entrar.

### 2026-11-08 — Claude de Yordi Gómez — términos y novedades (0.12, migración 011)

- Pedido de Yordi Gómez: términos y condiciones para los clientes y una ventana que explique cada actualización en lenguaje sencillo.
- Hecho: texto en `packages/shared/src/legal.ts` y página `/terminos`; aceptación obligatoria en las altas y aviso de aceptación para propietarios cuando cambie la versión, registrada en `terms_acceptances`; «Novedades» en `packages/shared/src/release-notes.ts`, mostrada una vez por persona (`auth_users.release_notes_seen`). Guía en `docs/terminos-y-novedades.md`.
- **Para ambos Claude:** cada versión con cambios visibles agrega su entrada de Novedades, sin lenguaje técnico. Los términos necesitan revisión de un abogado dominicano.
- Pruebas: `tests/terms-notes.test.ts`, pasos y prueba nueva en `tests/web/commercial.spec.ts`; `check` 123/123, `test:postgres` 123/123, Playwright 8/8, `test:vercel`. JS inicial 511 529 bytes.

### 2026-11-08 21:48 UTC — Claude de Yordi Gómez — 0.11 publicada en producción

- Autorizado por Yordi Gómez. Copia previa (esquema 9: 1 empresa, 3 cuentas). Despliegue de producción `dpl_6BamKXZ4U251AWFq7FrbkkPnuony` (commit `a5f7c9b`) creado con `POST /v13/deployments`; al quedar READY con alias se aplicó `apps/api/sql/actualizar-produccion-0.11.sql`. El script se detenía sin tocar la base si el despliegue fallaba.
- Verificado: `/api/health` → `0.11.0`, esquema 10; mismas filas; licencia ACTIVE; rutas nuevas responden 401 sin sesión.

### 2026-11-08 — Claude de Yordi Gómez — modo soporte y panel del dueño (0.11, migración 010)

- Pedido de Yordi Gómez: entrar al panel de cada empresa para ayudar (por ejemplo, hacer un cobro) sin pedir permiso, pero con un indicador discreto para el cliente; y un panel de clientes más completo, intuitivo e interactivo.
- Hecho: `apps/api/migrations/010_support_sessions.sql`, `apps/api/src/support.ts`, rutas BFF `app/api/auth/support/{start,end}`, ojito y franja (`support-indicator.tsx`), historial en Configuración; `apps/api/src/insights.ts` con resumen del día y primeros pasos (`insights.tsx`), búsqueda rápida Ctrl+K (`command-palette.tsx`); estilos en `refinements.css`.
- Reglas: la cuenta de soporte no aparece en el equipo ni en operadores, no cuenta en límites, no se restablece y su rol está reservado.
- Pruebas: `tests/support-insights.test.ts` y pasos nuevos en `tests/web/commercial.spec.ts`; `npm run check` 122/122, `test:postgres` 122/122, Playwright 7/7, `test:vercel`. JS inicial 510 570 bytes, 0 animaciones en reposo.

### 2026-11-08 08:05 UTC — Claude de Yordi Gómez — 0.10 publicada en producción

- Autorizado por Yordi Gómez. Copia de seguridad previa (esquema 8: 1 empresa, 3 cuentas), migración 009 aplicada con `apps/api/sql/actualizar-produccion-0.10.sql` y despliegue de producción `dpl_9RJPahEb5XFvzzbVKrPv35qRKeUQ` (commit `351a289`).
- Incidente: la API de Vercel rechazó `POST /v10/projects/:id/promote/:deployment` con 422 y el script siguió y migró; producción (0.9) quedó caída unos 70 s (08:04:28–08:05:37 UTC) hasta crear el despliegue de producción con `POST /v13/deployments` `{deploymentId, target:"production"}`. Lección: para un preview usar ese endpoint, esperar READY con alias y solo entonces migrar; y detener el script si un paso falla.
- Verificado: `/api/health` → `0.10.0`, esquema 9; mismas filas; licencia ACTIVE; el runtime ya no puede borrar empresas.

### 2026-11-08 — Claude de Yordi Gómez — eliminación de empresas (0.10, migración 009)

- Pedido de Yordi Gómez: poder eliminar empresas conservando todos sus datos para siempre y registrando la eliminación.
- Hecho: `apps/api/migrations/009_tenant_deletion.sql` (columnas `deleted_at/deleted_by`, tabla inmutable `tenant_deletions`, triggers que impiden borrar empresas y modificar las eliminadas), `apps/api/src/tenant-deletion.ts`, panel «Eliminar empresa» con confirmación por nombre, filtro «Eliminadas (archivo)», registro y descarga de la copia. Bloqueados los códigos de acceso para empresas eliminadas.
- Pruebas: `tests/tenant-deletion.test.ts`, paso nuevo en `tests/web/commercial.spec.ts`; `npm run check` 121/121, `test:postgres` 121/121, Playwright 7/7, `test:vercel`.
- Producción sigue en 0.9/esquema 8 hasta aplicar `apps/api/sql/actualizar-produccion-0.10.sql` y promover el build 0.10 a la vez (ver `docs/despliegue.md`).

### 2026-11-08 07:16 UTC — Claude de Yordi Gómez — producción migrada al esquema 8

- Yordi Gómez promovió a producción la vista previa del PR JordyGomez/CashWash#2 antes de migrar; la API se negó a arrancar (protección de esquema) y la web mostró «No podemos conectar con el servicio».
- Con autorización expresa de Yordi Gómez y un token de Vercel que él guardó como secreto del entorno, se leyó la conexión de propietario (`CASHWASH_DB_DATABASE_URL_UNPOOLED`, rol `neondb_owner`, Neon PostgreSQL 18.6) y se aplicó `apps/api/sql/actualizar-produccion-0.9.sql` en una sola transacción.
- Antes: esquema 6, 1 empresa, 3 cuentas (2 superadmins), licencia ACTIVE. Se verificaron los nombres de las restricciones y se hizo una copia JSON temporal de todas las tablas.
- Después: versiones 1–8, mismas filas en todas las tablas existentes, licencia sin cambios, beneficiarios 50/50 creados y permisos del runtime aplicados. `https://cash-wash.vercel.app/api/health` → 200 `version 0.9.0`, `schemaVersion 8`.
- Producción ejecuta ahora el código de la rama `claude/clever-cannon-mvy4bf`, que aún no está en `main`. Fusionar el PR #2 (tras el #1) para que `main` coincida con producción.
- Pendiente: `CRON_SECRET`, `RESEND_API_KEY` y `EMAIL_FROM` en Production.

### 2026-11-08 — Claude de Yordi Gómez — versión 0.9 (rama `claude/clever-cannon-mvy4bf`)

**Contexto encontrado.** Ramas `claude/cobro-manual-suscripciones` (cobro manual de suscripciones, migración 007) y `claude/security-zod-founders-version` (PR #1: zod 4.6.7, constantes de fundadores y versión) sin fusionar, ambas de la sesión de Claude `01Hio38…`. Se integraron por merge, sin reescribir sus commits, para construir encima y evitar conflictos. Cuando PR #1 se fusione, este PR solo mostrará el resto.

**Qué se hizo**
- Migración 008 (`apps/api/migrations/008_platform_commercial.sql`) y esquema 8; versión 0.9.0.
- Altas: `POST /v1/auth/signup` (licencia `PENDING_APPROVAL`, sin prueba automática), `POST /v1/platform/tenants` (empresa creada por LosYordis con código de acceso de un solo uso), `POST /v1/auth/owner-access`, reemisión del código, rechazo de registros y vista detallada (`apps/api/src/registration.ts`).
- Licencias: ciclos trimestral y semestral, `next_payment_at`, `auto_renew` bloqueado sin proveedor, recordatorios por empresa (`licensing.ts`, `commercial.ts`).
- Pruebas gratis: otorgar (1/3/7/14/30 días o personalizada), extender, finalizar y convertir, sin pisar contratos vigentes (`trials.ts`).
- Mi suscripción (`subscription.ts`), aviso discreto (`subscription-notice.tsx`) y Mi licencia ampliada (`settings.tsx`). `/v1/tenant` ya no muestra el precio a roles operativos.
- Recordatorios por correo: cola sin duplicados, cancelación al pagar, reintentos, proveedor Resend preparado, cron de Vercel y purga de sesiones vencidas (`reminders.ts`, `email.ts`, `app/api/cron/maintenance/route.ts`, `vercel.json`).
- Reparto 50/50 con anotación y conciliación de transferencias (`revenue.ts`); cada pago registrado genera el reparto (`subscription-payments.ts`, archivo de la rama integrada, modificado en lo mínimo: ciclos, limpieza de la fecha acordada, cancelación de avisos y reparto).
- Superadmin con pestañas Resumen, Empresas, Recordatorios, Ingresos y reparto, y Auditoría (`platform-admin.tsx`, `platform-panels.tsx`, `platform-metrics.ts`).
- Preparación DGII (`fiscal.ts`) y terminales (`terminals.ts`) sin emisión ni cobros reales.
- Pulido visual solo con CSS (`app/refinements.css`).
- Documentación: `docs/base-de-datos.md` (nueva), `docs/suscripciones-cobros.md` (nueva), este registro y actualizaciones en licencias, seguridad, API, despliegue, DGII, CardNET, AZUL, pendientes, pruebas, rendimiento y plan.

**Decisiones técnicas**
- Tablas de plataforma sin RLS (recordatorios, beneficiarios, repartos, bitácora) solo accesibles por rutas de superadmin; tablas de negocio nuevas con `FORCE RLS`. Las tareas de plataforma recorren las empresas una por una en su contexto RLS.
- Días de los avisos en calendario de la zona del negocio (0 = hoy).
- Proveedor de correo: Resend por HTTPS (sin dependencias nuevas), detrás de la interfaz `EmailProvider`.
- Ningún flujo finge envíos, cobros, transferencias ni aceptaciones fiscales.

**Pruebas ejecutadas:** `npm run check` (120/120, build y arranque), `npm run test:postgres` (120/120 en PostgreSQL 17), `npm run test:vercel`, `npx playwright test` (7/7, incluye `tests/web/commercial.spec.ts`) y mediciones de interfaz antes y después del pulido (`docs/rendimiento-web.md`). Revisión con la skill `security-review`: sin hallazgos altos o medios.

**Problemas encontrados**
- `dgii.gov.do` responde 403 y el portal de CardNET muestra un desafío anti-bots; se usó una copia pública de la Descripción Técnica DGII v1.5 y el documento oficial de Webservices de AZUL v3.2.
- La red de la sesión se amplió con el entorno personal «cashwash» para leer esas fuentes.
- Las skills `frontend-design`, `security-guidance` y `claude-security` no estaban instaladas; se usaron `security-review` y las capacidades propias.

**Para el Claude de Yordi Lewis**
- Revisa y fusiona primero PR #1; luego este PR (contiene ambos merges).
- Antes de desplegar: migración 008 + `runtime-grants.sql`; luego `/api/health` debe dar `schemaVersion=8`.
- Si tocas licencias, usa `commercial.ts` (`nextPayment`, `reminderStage`, `hasActiveContract`) en vez de duplicar reglas.
- Los avisos y correos dependen de `nextPayment()`: cualquier cambio de estados de licencia debe revisarse ahí.
