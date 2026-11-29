# Desarrollo y despliegue

Yordi Lewis y Yordi Gómez pueden desplegar, migrar o revertir producción cuando quieran; esta guía describe cómo hacerlo sin cortes, no quién tiene permiso.

## Vercel

El proyecto `los-yordis/cash-wash` usa Next.js, Node 24 y Root Directory `apps/web`, con acceso a archivos fuera de esa carpeta. `apps/web/vercel.json` instala desde la raíz del monorepo con `npm ci --include=dev`: TypeScript, los tipos de Node y las dependencias de la API son necesarios durante el build. El comando de build se ejecuta en `apps/web`.

En Vercel, sin `CASHWASH_API_ORIGIN`, el BFF ejecuta Fastify dentro de la función Node mediante `inject`, sin abrir otro puerto. Reutiliza una instancia y un pool PostgreSQL por proceso caliente. No se usa PGlite en producción. Si existe una API externa, puede configurarse su origen HTTPS mediante `CASHWASH_API_ORIGIN`.

Variables privadas obligatorias en Production:

- `DATABASE_URL`: conexión PostgreSQL del rol `cashwash_runtime`, sin propiedad de tablas, SUPERUSER ni BYPASSRLS. Usar la conexión con pool del proveedor para funciones concurrentes.
- `MFA_ENCRYPTION_KEY`: 32 bytes aleatorios en hexadecimal, estable entre despliegues. Conservarla en el gestor de secretos; cambiarla sin migrar los secretos MFA impide descifrarlos.
- `WEB_ORIGIN`: opcional si se usa el dominio principal de Vercel; obligatorio para un dominio personalizado distinto. Debe ser el origen HTTPS exacto. En Preview se toma `VERCEL_URL`; en Production, `VERCEL_PROJECT_PRODUCTION_URL`. Nunca se confía en Host para autorizar escrituras.

El despliegue actual conserva temporalmente Neon Free en `iad1`. El destino elegido es el Supabase de Yordi Lewis; falta identificar y configurar su proyecto antes de migrar datos y cambiar DATABASE_URL. Sus variables con prefijo `CASHWASH_DB_` corresponden al aprovisionamiento del proveedor; `DATABASE_URL` usa credenciales separadas de runtime. La conexión propietaria se usa únicamente para aplicar las migraciones y `runtime-grants.sql`, nunca como conexión de la API. No ejecutar migraciones durante el build ni cada invocación. Las variables de producción no se comparten con Preview: antes de desplegar un preview funcional, conectar una base independiente y configurar su propia clave MFA.

Después de publicar, `GET /api/health` debe responder 200 con `status=ok` y `schemaVersion=8`; consulta PostgreSQL y devuelve 503 si falta configuración o el esquema no está preparado. Una página HTML que carga no basta para verificar la API.

`npm run test:vercel`, después del build y con Docker, inicia Next.js con la API integrada y PostgreSQL efímero. Verifica salud real, registro, origen HTTPS de Preview, cookie Secure/HttpOnly, sesión y revocación sin publicar datos de prueba.

## Local

Node 24, npm ci y dos terminales desde la raíz: npm run dev para la API, npm run dev:web para Next.js. PGlite se guarda en .local/database (ignorado por Git), no permite varios procesos concurrentes y no requiere Docker. No iniciar simultáneamente dev y start sobre el mismo directorio.

~~~sh
npm run build
npm start
# En otra terminal:
npm run start --workspace=@cashwash/web
~~~

El build copia las migraciones junto al JavaScript compilado. Reutiliza la misma base de desarrollo. La prueba de salud lee la versión del esquema. El API solo escucha en 127.0.0.1 por defecto.

## PostgreSQL externo

El operador crea base y usuario de migraciones; usa MIGRATION_DATABASE_URL en un canal seguro y ejecuta npm run db:migrate. El comando es transaccional, se serializa con un advisory lock y aplica las migraciones pendientes en orden; puede repetirse sin duplicar datos.

Aplicar apps/api/sql/runtime-grants.sql con el propietario de migraciones, también después de actualizar el esquema, configurar la autenticación del rol cashwash_runtime en el gestor de secretos y suministrar su conexión mediante DATABASE_URL. No usar el propietario de migraciones como runtime. No se desactiva verificación TLS; la cadena de confianza debe configurarse según el proveedor. PGlite aplica la actualización local conservando la base; se verifica upgrade desde 0.1, 0.3 y 0.5, conservando datos, roles personalizados y contratos pagados. En 0.6 /health debe indicar schemaVersion=5. Reiniciar un único proceso de API tras migrar y reaplicar grants.

En producción se requieren NODE_ENV=production, DATABASE_URL y MFA_ENCRYPTION_KEY (32 bytes aleatorios en hex). El arranque rechaza PGlite y roles SQL SUPERUSER/BYPASSRLS. El aprovisionamiento de fundadores se realiza expresamente en una terminal privada, con TOTP y cambio inicial obligatorio.

Con procesos separados, la web necesita WEB_ORIGIN con el origen HTTPS público exacto y CASHWASH_API_ORIGIN con el origen interno de la API (solo servidor). Exportar variables en los procesos correspondientes; ver docs/web.md. El proxy HTTPS debe conservar Origin, no cachear rutas privadas y mantener la API fuera del acceso público directo. En Vercel se utiliza la configuración de la primera sección. Next.js y la API tienen políticas NODE_ENV independientes: next start usa su build de producción; la API de desarrollo local sigue con PGlite sin NODE_ENV=production.

Antes de exposición pública: revisar los pendientes de seguridad y autenticación; configurar HTTPS/reverse proxy y límites distribuidos; definir backups cifrados, restauración, monitoreo, retención y rotación. Esta versión de plataforma no satisface todavía esos requisitos comerciales.

## Entorno cloud reutilizable

Usar el checkout existente: cada tarea ya está aislada; no crear un worktree sin instrucción explícita. El install_script guardado debe ejecutar npm ci, typecheck y build desde /workspace/CashWash. start_skill debe indicar ambos procesos de desarrollo, comprobar /health de la API y la página/rutas de autenticación de la web, además de las pruebas aisladas de navegador cuando proceda.

Las dependencias y archivos se conservan en snapshot; los procesos deben arrancarse en cada tarea. Guardar el borrador no aplica red ni publica. Revisar/guardar configuración y publicar desde los controles del entorno.

## Actualizar a 0.5

Aplicar la migración 004 y reaplicar runtime-grants.sql con la conexión de migraciones antes de publicar el build 0.5. Emite invitaciones privadas de fundador si no existen sus cuentas; entregar sus códigos por el gestor de secretos. No ejecutar el aprovisionamiento que imprime contraseñas/TOTP dentro de logs de despliegue. Después, verificar `/api/health`, el rechazo de `/api/backend/auth/register` sin invitación, `/superadmin` y `/superadmin/activar`.

## Actualizar a 0.6

Aplicar la migración 005 con el migrador y reaplicar permisos antes de activar el build 0.6. Mantener la conexión actual y la clave MFA existente. Este cambio no migra a Supabase ni modifica accesos de fundadores. Verificar salud con esquema 5, licencias e historial. Los clientes antiguos de la ruta PATCH deben enviar la versión actual; no se admiten sobrescrituras sin versión.

## Actualizar a 0.7

Publicar el build 0.7 con el esquema 5 existente; no hay migraciones nuevas ni variables adicionales. `/api/health` debe indicar version=0.7.0 y schemaVersion=5. El nuevo Historial usa la conexión actual, los permisos existentes y las cookies de sesión del BFF.

## Actualizar a 0.8

Preparar el build 0.8, aplicar la migración 006 y reaplicar runtime-grants.sql con el propietario del esquema antes de activar el despliegue. Conservar DATABASE_URL y la clave MFA existentes. Verificar version=0.8.0/schemaVersion=6, aislamiento y acceso a áreas. El backfill conserva el texto histórico y ajusta capacidad para ocupación heredada. No migra a Supabase ni modifica cuentas de fundadores.

## Actualizar con la migración 007 (cobros manuales)

La API se niega a arrancar si el esquema no coincide con su versión, así que el orden importa: aplicar la migración 007 con el migrador y reaplicar `runtime-grants.sql` con el propietario del esquema antes de activar el despliegue. Mantener `DATABASE_URL` y `MFA_ENCRYPTION_KEY`. Después, `/api/health` debe indicar `schemaVersion=7`. La migración solo añade la tabla `subscription_payments`; no modifica licencias ni contratos existentes. No migra a Supabase.

## Actualizar a 0.9 (migración 008)

1. Aplicar la migración 008 con `MIGRATION_DATABASE_URL` y reaplicar `apps/api/sql/runtime-grants.sql` con el propietario del esquema **antes** de publicar el build: la API no arranca si el esquema no es el 8.
2. La migración no modifica licencias, contratos, pagos ni auditoría. Añade columnas con valores neutros (`next_payment_at` NULL, `auto_renew` false, `payment_reminders` true, `registration_source` INVITATION) y tablas nuevas. Crea los dos beneficiarios con 50 % cada uno y sin datos bancarios.
3. Variables nuevas, todas opcionales y privadas (nunca `NEXT_PUBLIC`):
   - `RESEND_API_KEY` y `EMAIL_FROM`: proveedor de correo de los recordatorios. `EMAIL_FROM` debe usar un dominio verificado en Resend. Sin ellas los avisos quedan pendientes con `EMAIL_PROVIDER_NOT_CONFIGURED`.
   - `CRON_SECRET`: 32 o más caracteres aleatorios. Vercel Cron llama a `/api/cron/maintenance` una vez al día (`apps/web/vercel.json`, 12:17 UTC = 8:17 en Santo Domingo). Sin la variable la ruta responde 404.
   - `JOBS_INTERVAL_MINUTES` (solo servidor propio con `npm start`): ejecuta el mismo mantenimiento dentro del proceso.
4. Después de publicar, `/api/health` debe indicar `version=0.9.0` y `schemaVersion=8`. En `/superadmin` → Recordatorios se ve si el proveedor y el cron están configurados; «Ejecutar revisión ahora» prueba el trabajo sin esperar al cron.

Alternativa sin terminal: ejecutar una sola vez `apps/api/sql/actualizar-produccion-0.9.sql` en el SQL Editor del proveedor (Neon) con el rol propietario de las tablas. Contiene 007, 008 y `runtime-grants.sql` en una única transacción y se niega a ejecutarse si la base no está exactamente en el esquema 6. Se genera con `node scripts/build-upgrade-sql.mjs`.

## Actualizar a 0.10 (migración 009)

La versión 0.10 exige el esquema 9: aplicar `apps/api/sql/actualizar-produccion-0.10.sql` (solo funciona desde el esquema 8; generado con `node scripts/build-upgrade-sql.mjs 8 9 apps/api/sql/actualizar-produccion-0.10.sql`) o `npm run db:migrate` + `runtime-grants.sql`, y **en el mismo momento** promover el build 0.10. El build 0.9 no arranca con el esquema 9 y el 0.10 no arranca con el 8: entre los dos pasos hay un corte de segundos. Orden recomendado: crear el despliegue de producción (en la API de Vercel, `POST /v13/deployments` con `deploymentId` del preview y `target: "production"`; el endpoint `promote` rechaza previews con 422), esperar a que esté READY con alias y aplicar la migración en ese momento. Aplicado en producción el 2026-11-08 (corte de unos 70 s). La migración añade dos columnas a `tenants`, la tabla `tenant_deletions` y triggers; no modifica datos.

## Actualizar a 0.11 (migración 010)

Mismo procedimiento que 0.10: `apps/api/sql/actualizar-produccion-0.11.sql` (solo desde el esquema 9) y, en el mismo momento, el despliegue de producción del build 0.11. La migración añade `auth_users.support_admin_id` y la tabla `support_sessions`; no modifica datos.

## Actualizar a 0.12 (migración 011)

Mismo procedimiento: `apps/api/sql/actualizar-produccion-0.12.sql` (solo desde el esquema 10) junto con el despliegue de producción del build 0.12. Crea `terms_acceptances` y `auth_users.release_notes_seen`; las cuentas existentes quedan en `0.10.0` para ver las novedades de 0.11 y 0.12. Los propietarios existentes deberán aceptar los términos la próxima vez que entren.

## Actualizar a 0.13 (migración 012)

Mismo procedimiento: `apps/api/sql/actualizar-produccion-0.13.sql` (solo desde el esquema 11) junto con el despliegue de producción del build 0.13. Permite revisiones de términos del mismo día (`AAAA-MM-DD.N`), actor del sistema en `audit_events` y las columnas `kind`/`details` de `payment_reminders` con su nueva clave única. No modifica datos. Los propietarios deberán aceptar la revisión `2026-11-08.2` de los términos al entrar. Los correos de licencia requieren `RESEND_API_KEY` y `EMAIL_FROM`; sin ellos quedan pendientes, nunca se fingen.

No se desplegó a producción desde esta sesión. El 2026-11-08 se promovió la vista previa del PR #2 a producción antes de migrar: la API se negó a arrancar (protección de esquema) y la web mostró «No podemos conectar con el servicio». Se corrige aplicando la actualización anterior o volviendo al despliegue de `main`.

## Actualizar a 0.14 (migración 013, vigencia de licencias)

En producción: `apps/api/sql/actualizar-produccion-0.14.sql` (solo desde el esquema 12) junto con el despliegue de producción del build 0.14, con el mismo procedimiento que 0.10–0.13. Esta migración llegó a `main` como `008_license_periods.sql` (PR #3) y se renumeró a 013 porque producción ya tenía 008–012. Advertencia técnica (no una restricción: los dueños pueden publicar lo que quieran): un build anterior a esta integración no arranca contra la base de producción. El 2026-11-09 se promovió un build 0.8 (esquema 8) y producción mostró «No podemos conectar con el servicio» hasta volver a 0.13. Con el migrador: aplicar las migraciones pendientes y reaplicar `runtime-grants.sql` con el propietario del esquema antes de activar el despliegue; la API se niega a arrancar si el esquema no coincide. Después, `/api/health` debe indicar `schemaVersion=13`. La migración solo añade columnas y funciones y amplía los ciclos admitidos: no cambia vencimientos, estados, aprobaciones ni pagos. Asigna `activated_at` y `paid_through` a las licencias ya aprobadas a partir de la fecha de registro de cada empresa y de su vencimiento actual.

## Actualizar a 0.15 (migración 014, segundo factor y límite de intentos)

Mismo procedimiento que 0.10–0.14: `apps/api/sql/actualizar-produccion-0.15.sql` (solo desde el esquema 13; generado con `node scripts/build-upgrade-sql.mjs 13 14 apps/api/sql/actualizar-produccion-0.15.sql`) junto con el despliegue de producción del build 0.15. El script incluye `runtime-grants.sql`. Después, `/api/health` debe indicar `0.15.0` y `schemaVersion=14`.

- **Qué hace la migración:** añade `auth_users.mfa_pending_secret`/`mfa_pending_expires_at` y la tabla `login_failures`. No modifica cuentas, contraseñas ni secretos.
- **Requisito:** `MFA_ENCRYPTION_KEY` debe ser la misma de siempre. Sin ella el login de superadmin responde 503.
- **Tras publicar:** cada fundador debe entrar cuanto antes.
  - La cuenta que ya confirmó un código usa su autenticador de siempre.
  - La que nunca lo confirmó verá una clave nueva para añadir al autenticador.
- **No volver a un build anterior a 0.15:** no arranca contra el esquema 14.

## Actualizar a 0.16 (migración 015)

Mismo procedimiento que las versiones anteriores: `apps/api/sql/actualizar-produccion-0.16.sql` (solo desde el esquema 14), junto con el despliegue de producción del build 0.16. Solo añade tablas, una columna, políticas y ajustes de permisos; no modifica datos. Detalle, variables y recomendaciones externas en [security/SECURITY_DEPLOYMENT.md](security/SECURITY_DEPLOYMENT.md). 

## Actualizar a 0.17 (migración 016)

Mismo procedimiento: `apps/api/sql/actualizar-produccion-0.17.sql` (solo desde el esquema 15), junto con el despliegue de producción del build 0.17. Añade tablas, una columna e índices y sustituye una restricción de `auth_users`. No borra ni modifica datos, salvo `auto_assign=false` para las empresas existentes (conservan la asignación manual). Para que «¿Olvidaste tu contraseña?» envíe correos hacen falta `RESEND_API_KEY` y `EMAIL_FROM`.
