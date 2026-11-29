# Auditoría de seguridad de CashWash — 0.16.0 (2026-11-29)

Alcance: repositorio completo (`apps/api`, `apps/web`, `packages/*`, migraciones 001–015, scripts, CI, historial de Git) y la configuración de producción observable (Vercel, Neon) sin modificarla. Base: `main` en `913b6d4` (0.15.0 de Yordi Lewis, esquema 14), integrada con esta auditoría. Resultado: 0.16.0, esquema 15.

Este documento no afirma que CashWash sea invulnerable. Describe lo que se revisó, lo que se encontró, lo que se corrigió con evidencia y lo que queda pendiente.

## 1. Arquitectura y superficie de ataque

| Componente | Tecnología | Exposición |
| --- | --- | --- |
| Web + BFF | Next.js 16 (App Router) en Vercel | Pública. El navegador solo habla con `/api/*` del mismo origen. |
| API | Fastify 5, ejecutada dentro del proceso de Next (`app.inject`) en Vercel, o como servidor propio | No expuesta en Vercel; el BFF la llama con una lista cerrada de rutas. |
| Base de datos | PostgreSQL (Neon) con RLS forzada; PGlite en desarrollo y pruebas | Privada; el runtime usa un rol sin SUPERUSER ni BYPASSRLS y sin ser dueño de tablas. |
| Correo | Resend vía HTTPS (no configurado en producción) | Solo salida, a una URL fija. |
| Tareas | Vercel Cron → `/api/cron/maintenance` con `CRON_SECRET` | Responde 404 sin el secreto. |

Recursos sensibles inventariados: contraseñas (Argon2id), tokens de sesión (solo su SHA-256 en base), secretos TOTP cifrados (AES-256-GCM), códigos de invitación y de acceso (solo hash), datos de clientes y vehículos, órdenes, cobros, recibos, cierres de caja, licencias, precios de suscripción, pagos, repartos 50/50, perfiles fiscales, auditorías, archivos de empresas eliminadas.

No existen en CashWash:
- subida de archivos ni fotografías (por tanto no aplican EXIF, MIME ni antimalware);
- webhooks entrantes (solo el cron con secreto);
- peticiones del servidor a URLs controladas por el usuario (no hay superficie SSRF);
- XML;
- deserialización de objetos;
- plantillas del lado del servidor con datos del usuario;
- inteligencia artificial en el producto.

## 2. Modelo de amenazas (resumen)

| Actor | Objetivo | Vector principal | Control |
| --- | --- | --- | --- |
| Atacante anónimo | Entrar en una cuenta | Fuerza bruta, credential stuffing, enumeración | Bloqueo persistente por correo e IP, respuestas idénticas, Argon2id, contraseñas comunes rechazadas |
| Empresa cliente | Ver o cambiar datos de otra | IDOR/BOLA cambiando identificadores | RLS forzada en todas las tablas con `tenant_id`, consultas filtradas por la sesión |
| Empleado | Escalar privilegios | Asignarse roles, permisos o licencia | Permisos leídos de la base en cada petición, `ROLE_ESCALATION`, rutas de plataforma solo superadmin |
| Quien roba una sesión | Persistir o tomar la cuenta | Reutilizar el token, adivinar la contraseña actual | Cookie HttpOnly, expiración por inactividad, revocación al cambiar contraseña, bloqueo del cambio de contraseña |
| Sitio malicioso | Acciones con la cookie de la víctima | CSRF, clickjacking | Validación estricta de `Origin`, `SameSite=Lax`, `frame-ancestors 'none'` |
| Cadena de suministro | Código malicioso o vulnerable | Dependencias, secretos en Git | `npm audit`, firmas del registro, SBOM, escaneo de secretos en CI |

## 3. Hallazgos

Gravedad: CRÍTICA, ALTA, MEDIA, BAJA, INFORMATIVA. Estado: CORREGIDO (con prueba), RIESGO ACEPTADO (decisión de los propietarios) o PENDIENTE (depende de configuración externa).

| ID | Gravedad | Hallazgo | Ubicación | Impacto | Solución | Estado |
| --- | --- | --- | --- | --- | --- | --- |
| V-01 | ALTA | Next.js 16.4.2 con 7 avisos de seguridad (moderados); en este entorno su build ya se negaba a terminar (`SecurityFatalError`), aunque en Vercel el build de 0.15 sí terminó | `apps/web/package.json` | Exposición a fugas de caché/cookies y riesgo de que el build quede bloqueado | Actualizado a 16.4.6 (mismo menor, sin cambios incompatibles) | CORREGIDO |
| V-02 | ALTA | El BFF no reenviaba la IP del navegador (corregido también en 0.15 por Yordi Lewis; se integró su versión): en Vercel todas las peticiones llegaban a la API como 127.0.0.1 | `apps/web/src/lib/server.ts`, `app.ts` | Los límites por IP eran una sola cuota global; un atacante podía agotarla y bloquear las altas de todos | La IP real (cabeceras de Vercel) viaja en `X-Forwarded-For`; la API solo la acepta desde loopback | CORREGIDO |
| V-03 | ALTA | Enumeración de cuentas por el limitador del login. Antes, los correos inexistentes compartían una cuota que respondía 429. En 0.15 el límite por cuenta solo contaba las cuentas reales: tras 5 fallos, un correo real daba 429 y uno inventado seguía dando 401 | `app.ts`, `login-security.ts` | Saber qué correos tienen cuenta en CashWash | Límite por cuenta según el hash del correo escrito (`login_failures.account_key`), exista o no la cuenta, con respuestas idénticas | CORREGIDO |
| V-04 | ALTA | Límite de intentos solo en memoria, por instancia serverless | `app.ts` | Fuerza bruta y credential stuffing repartidos entre instancias | En el login: `login_failures` de Yordi Lewis (0.15, 5 por cuenta e IP y 20 por IP en 15 min). En el cambio de contraseña: `auth_throttle` (5 fallos, espera progresiva de 5 min a 1 h) | CORREGIDO |
| V-05 | ALTA | Superadmin sin segundo factor | `app.ts` (login) | Una contraseña filtrada da acceso a todas las empresas | **Corregido por Yordi Lewis en 0.15 (PR #4)**: TOTP obligatorio con protección contra reutilización y alta guiada del autenticador. Esta auditoría añade: inactividad de 30 min, registro de cada entrada y de cada código fallido | CORREGIDO |
| V-06 | MEDIA | Sesiones válidas 8 h aunque se abandonen | `app.ts` (`currentUser`) | Uso de una sesión olvidada en un equipo compartido | Expira tras 30 min de inactividad (superadmin) o 2 h (resto), además del máximo de 8 h | CORREGIDO |
| V-07 | MEDIA | Sin CSP completa ni HSTS; sin COOP/CORP | `apps/web/next.config.mjs` | Mayor impacto de un XSS futuro; primer acceso por HTTP | CSP `default-src 'self'` y demás directivas, HSTS de 2 años, COOP/CORP, Permissions-Policy ampliada, `no-store` en `/api/*` | CORREGIDO |
| V-08 | MEDIA | Cinco tablas globales con datos de empresas sin RLS (`auth_users`, `access_invitations`, `payment_reminders`, `revenue_allocations`, `tenant_deletions`) | migraciones 004–009 | Un error en una consulta de empresa podía devolver usuarios de otra | Política `tenant_context_guard` con FORCE (migración 015) | CORREGIDO |
| V-09 | MEDIA | El rol de runtime podía borrar (DELETE) 10 tablas de negocio que la aplicación nunca borra | `runtime-grants.sql` | Borrado masivo ante una inyección o un error | DELETE/TRUNCATE revocados; solo se borran sesiones, precios reemplazados y contadores de intentos | CORREGIDO |
| V-10 | MEDIA | Se aceptaban contraseñas como `12345678` o `password123` | `packages/shared/src/passwords.ts` | Cuentas fáciles de adivinar | Lista de contraseñas comunes, repetitivas e iguales al correo o al negocio, en las 5 rutas que crean o cambian contraseñas | CORREGIDO |
| V-11 | MEDIA | Sin registro de intentos fallidos, bloqueos ni entradas de superadmin | — | Ataques invisibles | Tabla append-only `security_events` (IP solo como hash) + vista en `/superadmin` → Auditoría | CORREGIDO |
| V-12 | MEDIA | Credenciales de propietario de la base (`CASHWASH_DB_*`) y semillas TOTP de los fundadores disponibles en el entorno de ejecución de producción | Vercel (configuración) | Una fuga de variables del proceso daría control total de la base | Ver `SECURITY_DEPLOYMENT.md`. No se modificó la configuración externa | PENDIENTE |
| V-13 | BAJA | Cambio de contraseña sin límite: una sesión robada podía adivinar la contraseña actual | `app.ts` | Toma de la cuenta | 5 fallos bloquean el cambio de 5 min a 1 h; se registra el evento | CORREGIDO |
| V-14 | BAJA | Errores 500 sin identificador de correlación | `app.ts` | Investigación difícil | `x-request-id` en cada respuesta y `requestId` en los 500, sin detalles internos | CORREGIDO |
| V-15 | BAJA | La conexión a la base no exigía TLS desde el código (producción ya usaba `verify-full`) | `database.ts` | Una configuración errónea podría conectar sin cifrar | En producción, una base remota sin `sslmode` seguro impide arrancar | CORREGIDO |
| V-16 | BAJA | esbuild 0.27.7 (solo desarrollo, vía tsx) con aviso de lectura de archivos del servidor de desarrollo | `package.json` | Solo en desarrollo | tsx 4.23.15 → esbuild 0.28.2 | CORREGIDO |
| V-17 | BAJA | CI sin escaneo de secretos ni auditoría de dependencias | `.github/workflows/ci.yml` | Regresiones sin detectar | Job `security`: secretos (archivos e historial), `npm audit`, `npm audit signatures`, previo a las pruebas | CORREGIDO |
| V-18 | INFORMATIVA | No existe «Olvidé mi contraseña» de autoservicio | — | Sin vector, pero un dueño sin contraseña depende de LosYordis | Requisitos documentados en `SECURITY_DEPLOYMENT.md`; requiere el proveedor de correo | PENDIENTE |
| V-19 | INFORMATIVA | La CSP permite scripts `'unsafe-inline'` (Next.js sin nonce) | `next.config.mjs` | Si apareciera un XSS, la CSP no lo frenaría por sí sola | React escapa todo y no hay HTML del usuario; mejora futura: CSP con nonce | RIESGO RESIDUAL |
| V-20 | INFORMATIVA | El límite general de 100 peticiones/minuto sigue en memoria por instancia | `app.ts` | Abuso de API repartido entre instancias | Los accesos sensibles ya usan el bloqueo persistente; para el resto, considerar el firewall de Vercel | RIESGO RESIDUAL |

No se encontraron vulnerabilidades críticas. Se revisaron y no presentan fallos (sección 4): inyección SQL, XSS, CSRF, IDOR/BOLA/BFLA, asignación masiva, manipulación de precios y descuentos, condiciones de carrera, repetición de pagos, prototype pollution, open redirect, path traversal, exposición de secretos en código e historial.

## 4. Controles existentes verificados (sin cambios necesarios)

- **SQL:** todas las consultas son parametrizadas. Las dos interpolaciones (`tenant-deletion.ts`) usan listas fijas del código.
- **Validación:** Zod `.strict()` en todos los cuerpos y consultas, con rechazo de campos extra (asignación masiva).
  - Límite de 32 KiB en el BFF y la API.
  - Fastify rechaza `__proto__` en JSON.
- **XSS:** sin `innerHTML` ni `eval`; los correos escapan el HTML. El único `dangerouslySetInnerHTML` (0.17, `layout.tsx`) inserta un texto constante que aplica el tema del sistema antes de pintar; no lleva datos de usuario.
- **Aislamiento:**
  - RLS forzada en 33 tablas;
  - el runtime nunca es dueño de tablas ni puede saltarse RLS (`connectDatabase` lo comprueba al arrancar);
  - las consultas además filtran por la empresa y la sucursal de la sesión.
- **Autorización:**
  - permisos leídos de la base en cada petición, de modo que una revocación es inmediata;
  - nadie puede conceder permisos que no tiene ni asignar el rol OWNER;
  - rutas `/v1/platform/*` solo superadmin;
  - el BFF tiene una lista cerrada de rutas.
- **Dinero:**
  - totales y precios calculados en el servidor;
  - un descuento exige `billing.discount` y motivo;
  - claves de idempotencia en cobros, reembolsos y pagos de suscripción;
  - versión optimista en cambios de licencia;
  - recibos, movimientos y auditorías append-only por trigger;
  - sin datos de tarjeta (solo los últimos 4 dígitos).
- **Sesiones:**
  - token de 256 bits, solo su hash en base;
  - cookie HttpOnly, SameSite=Lax y Secure en HTTPS;
  - logout real (borra la sesión);
  - cambiar la contraseña revoca todas las sesiones;
  - una cuenta desactivada deja de autenticar.
- **Cron:** comparación en tiempo constante; 404 sin secreto.
- **Redirecciones:** solo a rutas fijas (`/`, `/superadmin`).

## 5. Segunda revisión

Tras implementar, se repasó cada cambio buscando regresiones:
- **Desarrollo local:** el bloqueo por IP se omite cuando la API no conoce la IP real, para no bloquear a todos con una IP compartida.
- **Usuarios ya activos:** los usuarios con sesión abierta no pierden la sesión al migrar (`last_seen_at` arranca en `now()`).
- **Rutas reales:** las políticas RLS nuevas aceptan las transacciones de plataforma sin contexto. Esto se verificó con las 145 pruebas en PGlite y en PostgreSQL 17 con el rol real.
- **Uso de la CSP:** se comprobó en un navegador real que la CSP no bloquea nada durante el uso normal (`tests/web/security.spec.ts`).
- **Actualización de producción:** el script 14→15 se probó sobre una base con datos.
