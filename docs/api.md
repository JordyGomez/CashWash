# API de plataforma v1

JSON; errores con error y message. Validación estricta rechaza campos desconocidos. Operaciones privadas requieren Authorization: Bearer TOKEN. Las fechas de licencia son ISO-8601. No hay selección libre de tenant en las rutas empresariales.

| Método y ruta | Contrato principal |
| --- | --- |
| GET /health | Estado de conexión/esquema |
| GET / | Branding y estado no configurado de integraciones |
| POST /v1/auth/register | invitationCode, email, password (8–1024), businessName, ownerName → tenantId, userId, branchId |
| POST /v1/auth/login | email, password → token, expiresIn, mustChangePassword. Igual para superadmin (desde 0.17). Un campo `code` antiguo se acepta y se ignora. Errores: 401 INVALID_CREDENTIALS; 429 TOO_MANY_ATTEMPTS (5 fallos por cuenta e IP o 20 por IP en 15 minutos) |
| GET /v1/me | Identidad y alcance autenticados |
| GET /v1/session/context | Usuario propio, empresa mínima, permisos, licencia y módulos efectivos; no-store |
| POST /v1/auth/logout | Revoca el token actual |
| POST /v1/auth/password | currentPassword, newPassword; revoca todas las sesiones |
| GET /v1/tenant | Empresa y licencia con readOnly calculado |
| PATCH /v1/tenant | name, primaryColor, version; legalName/rnc opcionales; 409 si versión obsoleta |
| GET /v1/branches | Sucursales autorizadas |
| GET /v1/branches/:id | 404 para recurso ajeno |
| POST /v1/branches | name, address opcional; exige permiso y límite disponible |
| GET /v1/roles | Roles del negocio |
| POST /v1/roles | name, permissions; no escalar privilegios |
| GET /v1/employees | Personal autorizado, sin hashes ni contraseñas |
| POST /v1/employees | name, branchId, roleId → login interno y initialPassword una sola vez |
| POST /v1/employees/:id/reset-password | Solo en modo soporte de CashWash (desde 0.17; el dueño recibe 403 USER_RESET_RESTRICTED y lo pide desde Soporte). Nueva contraseña inicial; revoca sesiones |
| GET /v1/modules | Catálogo, disponibilidad, contratación, preferencia y activación efectiva |
| PATCH /v1/modules/:key | enabled; comprueba integridad y dependencias |
| GET /v1/audit?limit=50 | Últimos eventos autorizados, máximo 100 |
| PATCH /v1/platform/tenants/:id/license | Superadmin: status, expiresAt, graceUntil opcional, maxBranches, maxEmployees, modules, reason |
| POST /v1/integrations/:provider/activate | dgii/cardnet/azul: devuelve 409 sin efectos externos |

## Ejemplo de registro local

Obtener primero una invitación emitida por LosYordis para el correo del propietario. Enviar POST /v1/auth/register con invitationCode, el correo autorizado, una contraseña o frase de paso de 8 a 1024 caracteres, businessName y ownerName. Sin invitación válida se devuelve 403 INVITATION_REQUIRED. Luego POST /v1/auth/login y utilizar el token devuelto en Authorization para consultar /v1/tenant y /v1/branches.

No publicar contraseñas o tokens en capturas, comandos de shell compartidos o documentación. Los tests contienen ejemplos completos con datos efímeros. Los errores 401 requieren autenticación, 403 permisos/licencia, 404 recurso no disponible y 409 conflicto/configuración.

## Operación de car wash

Paginación en clientes, vehículos, servicios y órdenes: limit (1–100) y after (UUID de nextCursor). El tablero devuelve un snapshot, no un stream.

| Método y ruta | Contrato principal |
| --- | --- |
| GET /v1/customers | search opcional; página de contactos del tenant |
| POST /v1/customers | name, phone, email, rnc opcionales; al menos un dato |
| GET /v1/vehicles | plate o customerId opcionales |
| POST /v1/vehicles | category obligatoria; customerId, plate, make, model, color y year opcionales |
| PATCH /v1/vehicles/:id/contact | customerId nullable, version; no cambia contacto histórico de órdenes |
| GET /v1/services | branchId e includeInactive=true opcionales |
| POST /v1/services | branchId, name, durationMinutes, prices; description opcional |
| PATCH /v1/services/:id | name, durationMinutes, prices, active, version; description opcional |
| POST /v1/orders/quote | branchId, vehicleId, serviceIds → totalMinor calculado, líneas y currency |
| GET /v1/operators | branchId obligatorio; devuelve id/nombre/sucursal de personal habilitado |
| POST /v1/orders | branchId, vehicleId, serviceIds; assignedUserId, bayId, notes, priority opcionales; bay conserva compatibilidad por nombre registrado |
| GET /v1/orders | branchId, state, plate, fromDate, throughDate y sort=id/recent opcionales; historial paginado autorizado |
| GET /v1/orders/:id | Orden y líneas; importes sujetos a permiso |
| GET /v1/orders/:id/history | Eventos y tiempos, con control de alcance sobre la orden |
| PATCH /v1/orders/:id/state | state, version, note opcional; motivo requerido para cancelar |
| PATCH /v1/orders/:id/assignment | assignedUserId nullable, version, bayId nullable opcional; omitir ubicación la conserva |
| GET /v1/board | branchId/state/limit opcionales; snapshot de activas, prioridad y conteos |
| GET /v1/workflow | Etapas habilitadas y versión |
| PATCH /v1/workflow | states, version; conserva etapas esenciales y estados utilizados |

Cada precio es { category, amountMinor }; categorías: MOTORCYCLE, SEDAN, SUV, PICKUP, VAN, TRUCK, BUS, OTHER. Un entero 35000 representa RD$350.00. La API usa nombres snake_case en recursos persistidos y camelCase en comandos; no convertir importes con coma flotante.

POST /v1/orders requiere cabecera Idempotency-Key con UUID. Primera ejecución: 201 e Idempotent-Replayed=false; repetición de la misma intención: 200 y true; distinta solicitud con la misma clave: 409. No duplicar servicios. El total operativo no constituye factura ni confirmación de pago.

Las transiciones solo avanzan en etapas habilitadas, permiten omitir etapas opcionales y exigen trabajo antes de listo y listo antes de entregado. La cancelación es terminal y necesita motivo. Un lavador solo opera sus órdenes asignadas, sin importes; las entregas y cancelaciones exigen permisos separados.

En 0.7, sort=recent ordena por created_at DESC,id DESC, con after=nextCursor para continuar. El cursor debe pertenecer al alcance autorizado y a la sucursal solicitada; se rechazan cursores ajenos. Sin sort se conserva el orden ascendente por ID. plate acepta un fragmento de 2–16 letras/números normalizado (sin espacios/guiones). fromDate/throughDate son fechas YYYY-MM-DD inclusivas en la zona horaria del negocio, con fecha final igual o posterior a la inicial. Los filtros no alteran permisos ni exponen importes al lavador. El detalle de eventos añade actor_name junto a actor_id. El tablero rechaza los nuevos filtros históricos y mantiene sus conteos operativos.

No existen aún contratos para facturas fiscales, pagos integrados, soporte o push en tiempo real. Los contratos de caja y pagos manuales se detallan a continuación.

La web utiliza rutas del mismo origen: POST /api/auth/login crea la cookie HttpOnly sin devolver token, POST /api/auth/logout revoca la sesión, y /api/backend/* media una lista cerrada de contratos. No exponer CASHWASH_API_ORIGIN al navegador. El contexto propio no exige tenant.read; las rutas de negocio conservan sus permisos y RLS.


## Áreas de lavado 0.8

- GET /v1/bays: branchId obligatorio; includeInactive=true, limit 1–500 (100 predeterminado), after UUID opcionales. Devuelve página con nombre, capacidad, active, version y occupied de órdenes no terminales. Requiere orders.read y además workflow.write/orders.create/orders.assign. Respeta sucursal y RLS.
- POST /v1/bays: workflow.write; branchId, name, capacity opcional (1–1000, predeterminado 1). Máximo 500 activas por sucursal. Respuesta 201 y auditoría.
- PATCH /v1/bays/:id: workflow.write; name, capacity, active, version. STALE_VERSION si hubo edición concurrente; BAY_IN_USE si se intenta desactivar ocupada o reducir demasiado su capacidad. Conserva órdenes e historial.
- POST /v1/orders y PATCH /v1/orders/:id/assignment aceptan bayId nullable, con control atómico de capacidad. BAY_FULL/BAY_INACTIVE responden 409. El nombre registrado por bay sigue admitido; no combinar ambos identificadores. Omitir ubicación en assignment conserva la actual. Un empleado existente puede conservarse al mover de área aunque el módulo empleados esté desactivado; una asignación nueva sigue exigiendo el módulo.

## Caja y cobros manuales

Importes en centavos DOP. Escrituras financieras requieren módulo billing activo, licencia vigente y permiso específico. Lectura histórica con billing.read independiente de la preferencia del módulo. El superadmin no hereda acceso financiero. Salvo crear la definición de caja, cada POST de esta tabla requiere Idempotency-Key UUID, devuelve 201 inicialmente y 200 en repetición; Idempotent-Replayed indica el resultado. Un contenido/ruta/actor distinto con la misma clave devuelve 409. Respuestas no-store.

| Método y ruta | Contrato principal |
| --- | --- |
| GET /v1/cash/registers | branchId opcional; cajas y turno abierto |
| POST /v1/cash/registers | branchId, name; cash.manage |
| GET /v1/cash/sessions | branchId, limit, after; historial paginado |
| POST /v1/cash/sessions | registerId, openingMinor; cash.open |
| GET /v1/cash/sessions/:id | Arqueo actual o snapshot cerrado, operadores y totales por medio |
| GET /v1/cash/sessions/:id/movements | limit, after; movimientos y responsable |
| POST /v1/cash/sessions/:id/movements | kind CASH_IN/CASH_OUT, amountMinor, reason; cash.adjust |
| POST /v1/cash/sessions/:id/close | version, countedMinor, note; cash.close; motivo si hay diferencia |
| GET /v1/billing/orders | branchId, search placa/UUID, scope PENDING/ALL, limit, after |
| GET /v1/billing/orders/:id | Cuenta, líneas, total/descuento/cobrado/saldo, estado interno y recibos |
| POST /v1/billing/payments | orderId, sessionId, tenders; allowPartial, discountMinor/discountReason opcionales |
| GET /v1/billing/payments | branchId, limit, after; recibos paginados |
| GET /v1/billing/payments/:id | Recibo interno, snapshot histórico y datos del reembolso si existe |
| POST /v1/billing/payments/:id/refund | sessionId, reason, reference para medios externos; devolución completa |
| GET /v1/billing/reports | branchId opcional, from/until ISO-8601; desde inclusive/hasta exclusivo, máximo 31 días |

Cada tender contiene method CASH/TRANSFER/INDEPENDENT_CARD, amountMinor positivo, reference nullable y tenderedMinor nullable. No repetir medios. Los externos requieren referencia y prohíben tenderedMinor; CASH permite declarar efectivo recibido para calcular cambio. El array vacío sirve solo para la primera cuenta de importe cero/cortesía completa. Una suma menor al saldo requiere allowPartial y billing.partial. El descuento exige billing.discount y razón; queda fijado al primer recibo. El servidor rechaza sobrepagos, caja cerrada, sucursal distinta e intentos sobre órdenes canceladas.

El reembolso no modifica el recibo y necesita turno abierto de la misma sucursal, efectivo suficiente y billing.refund. El cajero usa turnos propios; cash.manage habilita administración dentro del alcance de sucursal. Los reportes describen movimientos registrados manualmente, sin confirmar bancos ni emitir documentos fiscales. Ver caja-cobros.md para límites y garantías.

## Altas y administración 0.5

- `POST /v1/platform/invitations`: superadmin; email, license {status: ACTIVE/TRIAL, expiresAt, maxBranches, maxEmployees, modules}, reason. Devuelve invitationCode una sola vez, con no-store.
- `GET /v1/platform/invitations`: superadmin; hasta 100 invitaciones comerciales recientes, sin códigos/hashes.
- `POST /v1/platform/invitations/:id/revoke`: superadmin, cuerpo vacío JSON; revoca una invitación sin consumir.
- `GET /v1/platform/tenants?cursor=uuid&limit=25`: superadmin, paginación hasta 50 empresas con licencia. Lecturas bajo contexto explícito por tenant, sin bypass SQL ni acceso operativo delegado.
- `POST /v1/auth/founder/start`: email, invitationCode privado; entrega un challenge válido 10 minutos.
- `POST /v1/auth/founder/complete`: email, invitationCode, challenge, password. Consume la invitación y crea la cuenta y sesión transaccionalmente. En la web, el BFF devuelve solo authenticated y guarda la sesión en cookie HttpOnly.

Las invitaciones de fundador se emiten por una herramienta privada del operador; no existe una API pública para emitirlas.

## Licencias comerciales 0.6

`POST /v1/platform/invitations` acepta además `license.commercial`: `{planName, billingCycle: MONTHLY|ANNUAL|CUSTOM, priceMinor: entero|null, currency: DOP|USD}`. Precio en centavos, de 0 a 999999999; NULL significa precio no registrado. Las invitaciones existentes sin commercial conservan validez.

`PATCH /v1/platform/tenants/:id/license` exige `version` positiva además de estado, expiresAt, límites, modules y reason. graceUntil es nullable. commercial es opcional: omitirlo conserva el contrato. La versión se obtiene del listado administrativo; se incrementa tras guardar. Un conflicto responde 409 STALE_VERSION y requiere volver a consultar. La aprobación y la auditoría de before/after se guardan en la misma transacción.

`GET /v1/platform/tenants/:id/license/history?limit=20&cursor=uuid` es exclusivo de superadmin. Devuelve `{items,hasMore,nextCursor}` con id, action, actor_id, actor_name, created_at y details de aprobación/cambio. Máximo 50 por página, orden descendente por fecha e ID; un cursor ajeno a esa empresa se rechaza. No concede acceso a órdenes, pagos ni identidad de otros negocios.

## Cobro manual de suscripciones

Rutas exclusivas de superadmin, bajo el contexto explícito de la empresa. Todas son no-store.

- `POST /v1/platform/tenants/:id/license/payments/preview`: `{version, periods?, periodEnd?}`. No escribe. Devuelve `{previousExpiresAt, periodStart, periodEnd, periods, statusAfter}`. Licencias MONTHLY o ANNUAL usan `periods` (1 a 24, por defecto 1) y rechazan `periodEnd`; las CUSTOM exigen `periodEnd` y rechazan `periods`.
- `POST /v1/platform/tenants/:id/license/payments`: exige la cabecera `Idempotency-Key` (UUID) y `{version, amountMinor, currency: DOP|USD, method: TRANSFER|CASH|EXTERNAL_CARD|OTHER, reference?, note?, periods?|periodEnd?}`. Importe en centavos, de 1 a 99999999999; referencia hasta 120 caracteres y nota hasta 500. Responde 201 con `{payment, license}` y `Idempotent-Replayed: false`; repetir la misma solicitud responde 200 con `Idempotent-Replayed: true` sin cambiar la licencia; reutilizar la clave con otros datos responde 409 IDEMPOTENCY_CONFLICT.
- `GET /v1/platform/tenants/:id/license/payments?limit=20&cursor=uuid`: `{items,hasMore,nextCursor}` del más reciente al más antiguo, con `recorded_by_name`.

Errores específicos: 409 STALE_VERSION si la versión de la licencia cambió, 409 LICENSE_CANCELLED, 400 PERIOD_END_REQUIRED, PERIOD_END_NOT_ALLOWED, PERIOD_END_INVALID (no posterior al inicio) y PERIOD_TOO_LONG (más de 10 años). Un pago registrado agrega un evento `license.updated` al historial con `details.payment`.

## 0.9 — Altas, pruebas, suscripción y plataforma

Públicas (sin sesión, permitidas por el BFF):
- `POST /v1/auth/signup` `{businessName, ownerName, email, password, phone?, rnc?}` → 201 `{tenantId, licenseStatus:'PENDING_APPROVAL'}`. 409 `SIGNUP_UNAVAILABLE` (correo en uso o reservado), 429 `SIGNUP_BUSY`.
- `POST /v1/auth/owner-access` `{email, invitationCode, password}` → 201 `{tenantId}`. 403 `INVITATION_REQUIRED` si el código no es válido, ya se usó o fue revocado.

Empresa (sesión):
- `GET /v1/subscription` (tenant.write): plan, ciclo, precio, `expiresAt`, `nextPaymentAt`, `nextPaymentSource` (SCHEDULED|EXPIRY), `daysUntilPayment` (días de calendario en la zona del negocio), `autoRenew`, `notice` y últimos 6 pagos.
- `GET /v1/session/context` añade `subscriptionNotice` (`{kind: payment|trial, stage: none|upcoming|soon|due|overdue, dueAt, days}`) solo para tenant.write.
- `GET /v1/fiscal/readiness` (tenant.write): lista de requisitos e-CF; `canIssue` siempre false hoy.
- `GET /v1/terminals` (billing.read), `POST /v1/terminals` y `PATCH /v1/terminals/:id` (modules.write). Activar responde 409 `TERMINAL_NOT_CERTIFIED`. `POST /v1/terminals/:id/charge` responde siempre 409 `TERMINAL_ADAPTER_NOT_AVAILABLE` sin crear transacciones.

Superadmin (todas no-store y auditadas):
- `POST /v1/platform/tenants` crea empresa para cliente → `{tenantId, ownerEmail, accessCode, expiresAt}` (código mostrado una vez). `POST /v1/platform/tenants/:id/owner-access {reason}` reemite el código (409 `OWNER_ALREADY_ACTIVE`). `POST /v1/platform/tenants/:id/reject {version, reason}` (409 `NOT_PENDING`). `GET /v1/platform/tenants/:id/overview`.
- `POST /v1/platform/tenants/:id/trial {version, days 1–90, modules, maxBranches, maxEmployees, reason}`; `/trial/extend {version, days, reason}`; `/trial/end {version, reason}`; `/trial/convert {version, commercial, expiresAt, nextPaymentAt?, modules, maxBranches, maxEmployees, reason}`. Errores: `ACTIVE_CONTRACT`, `TRIAL_ACTIVE`, `NOT_A_TRIAL`, `TRIAL_TOO_LONG`, `STALE_VERSION`.
- `PATCH /v1/platform/tenants/:id/license` acepta además `nextPaymentAt` (null = coincide con el vencimiento; omitir conserva), `paymentReminders` y `autoRenew` (true → 409 `AUTO_RENEW_UNAVAILABLE`). `billingCycle` admite QUARTERLY y SEMIANNUAL.
- `GET /v1/platform/metrics`, `GET /v1/platform/audit?cursor&limit`.
- `GET|PATCH /v1/platform/reminders/settings` `{version, enabled, offsetsDays (0–30, máx. 5, sin repetir), reason}`; `GET /v1/platform/reminders?status&tenantId&cursor&limit`; `POST /v1/platform/reminders/run`.
- `GET /v1/platform/beneficiaries`, `PATCH /v1/platform/beneficiaries/:id {version, bankName, accountHolder, accountLast4, reason}`; `GET /v1/platform/allocations?status&cursor`; `POST /v1/platform/allocations/:id/transfer {version, reference, transferredAt}`; `POST /v1/platform/allocations/:id/reconcile {version}`.

Interna: `POST /v1/internal/jobs/maintenance` con cabecera `x-cashwash-cron` igual a `CRON_SECRET` (404 en cualquier otro caso). La web la llama desde `GET /api/cron/maintenance` con `Authorization: Bearer CRON_SECRET`.

## 0.10 — Eliminación de empresas con archivo permanente

Superadmin, no-store y auditadas:
- `POST /v1/platform/tenants/:id/delete` `{confirmName, reason}`: `confirmName` debe ser el nombre exacto de la empresa (400 `CONFIRMATION_MISMATCH`). Responde `{deletionId, tenantId, tenantName, snapshotSha256, rowCounts, accountsDeactivated}`. Una segunda llamada responde 409 `TENANT_DELETED`.
- `GET /v1/platform/tenants/:id/deletion[?include=snapshot]`: registro de la eliminación; con `include=snapshot` incluye la copia completa.
- `GET /v1/platform/deletions`: últimas 100 eliminaciones, sin copias.
- `GET /v1/platform/tenants` y `/overview` incluyen `deleted_at`. Cualquier cambio de licencia, prueba, pago o código de acceso sobre una empresa eliminada responde 409 `TENANT_DELETED`.

## 0.11 — Modo soporte y panel del dueño

- `POST /v1/platform/tenants/:id/support` `{reason, minutes: 15|30|60|120}` (superadmin): devuelve `{sessionId, expiresAt, tenantName, token}`. **No está en la lista del BFF**: solo la llama `POST /api/auth/support/start`, que guarda la sesión del superadmin en la cookie `cashwash_support_return` y deja la de soporte en la cookie de sesión; el token nunca llega a JavaScript. 409 `TENANT_DELETED` si la empresa fue eliminada.
- `POST /v1/support/end` (cuenta de soporte): cierra el acceso. La web usa `POST /api/auth/support/end`, que además restaura la sesión del superadmin. `/v1/auth/logout` con una cuenta de soporte también cierra el acceso.
- `GET /v1/support/sessions` (tenant.read): últimos 20 accesos con `admin_name`, `reason`, fechas y `active`.
- `GET /v1/session/context` añade `support`: `{mode: 'self'|'observed', by, until}` o null.
- `GET /v1/dashboard/today?branchId` (orders.read): `{totals, hourly, services, money}`; `money` solo con `billing.reports`; los lavadores solo ven sus órdenes.
- `GET /v1/onboarding/progress` (tenant.write): siete pasos de configuración con `done` y la sección a la que llevan.

## 0.12 — Términos y novedades

- `POST /v1/auth/signup`, `/v1/auth/register` y `/v1/auth/owner-access` aceptan `acceptTerms: true` (la web lo envía siempre con la casilla obligatoria) y registran la aceptación.
- `GET /v1/session/context` añade `termsPending` (`{version}` si el propietario debe aceptar la versión vigente, o null) y `releaseNotes` (novedades no vistas, filtradas por rol).
- `POST /v1/terms/accept` `{version}`: 409 `TERMS_OUTDATED` si no es la vigente; 403 para la cuenta de soporte.
- `POST /v1/release-notes/seen` `{version}`: marca las novedades como vistas; nunca retrocede; 400 si la versión no existe.

## 0.13 — Licencia automática y soporte con control total

- `GET /v1/session/context`: antes de responder actualiza el estado guardado de la licencia si ya venció. `license` añade `locked` (true si la licencia ya no permite operar) y `reason` (EXPIRED, SUSPENDED o CANCELLED); `status` es el estado efectivo en ese instante.
- `GET /v1/platform/reminders` acepta `kind` (PAYMENT_DUE, LICENSE_EXPIRED, LICENSE_ACTIVATED, LICENSE_REACTIVATED); cada fila incluye `kind` y `details`.
- `GET /v1/platform/tenants/:id/license/history`: los cambios automáticos llegan con `actor_name: 'Sistema CashWash'` y `details.automatic: true`.
- `POST /v1/platform/reminders/run` y el cron también vencen las licencias de empresas que no entraron (`summary.licensesUpdated`).
- La cuenta de soporte recibe todos los permisos del propietario; `POST /v1/auth/password` y `POST /v1/terms/accept` siguen respondiendo 403 para ella.

## Vigencia de licencias (migración 013, 0.14)

- `POST /v1/platform/invitations`: `license.expiresAt` solo es obligatorio con `commercial.billingCycle` CUSTOM; los ciclos MONTHLY, QUARTERLY, SEMIANNUAL y ANNUAL calculan el vencimiento al activarse la empresa y no guardan fecha. `license.renewalMode` acepta MANUAL (predeterminado) o AUTOMATIC.
- `PATCH /v1/platform/tenants/:id/license`: `expiresAt` es opcional; omitirlo conserva el vencimiento, salvo en la primera activación de un ciclo periódico, donde se calcula desde ese momento. Una licencia CUSTOM nunca activada responde 400 EXPIRES_AT_REQUIRED si falta la fecha. Acepta `renewalMode`. La respuesta incluye `activated_at`, `renewal_mode` y `paid_through`.
- `POST /v1/platform/tenants/:id/license/extensions`: superadmin; `{version, days: 1–365, reason}`. Suma los días al vencimiento vigente o a hoy. 409 STALE_VERSION o LICENSE_CANCELLED.
- `PATCH /v1/tenant` acepta `timezone` opcional; debe existir en PostgreSQL (`pg_timezone_names`), si no responde 400 INVALID_TIMEZONE.
- `POST /v1/auth/password`: la nueva contraseña acepta de 8 a 1024 caracteres; en cuentas de superadmin, menos de 15 responde 400 PASSWORD_TOO_SHORT.

## 0.17 — Actualización integral

**Acceso y cuentas**
- `POST /v1/auth/password-reset/request` `{email}` → siempre 202 con el mismo mensaje, exista o no la cuenta. Envía un enlace `/?restablecer=<token>` válido 30 minutos. No aplica a superadmins ni a identificadores internos de empleados. Requiere el proveedor de correo.
- `POST /v1/auth/password-reset/complete` `{token, newPassword}` → 200; revoca las sesiones. 400 RESET_LINK_INVALID si el enlace caducó o ya se usó.
- `POST /v1/employees` responde 403 USER_CREATION_RESTRICTED y `POST /v1/employees/:id/reset-password` 403 USER_RESET_RESTRICTED fuera del modo soporte: las cuentas las crea y restablece CashWash. En Equipo, el dueño ve «Pedir a soporte que restablezca», que abre una solicitud ACCESS_RECOVERY.

**Superadmin**
- `GET /v1/platform/search?q` busca empresas y personas.
- `GET|POST /v1/platform/tenants/:id/users` lista o crea usuarios. Al crear, devuelve una contraseña temporal de cambio obligatorio. Acepta `email`, `replaceUserId` (desactiva a quien reemplaza) y `requestId` (completa esa solicitud).
- `PATCH /v1/platform/tenants/:id/users/:userId` cambia `active`, `role` o `branchId` y revoca sus sesiones. 409 LAST_OWNER si se quedaría sin dueño activo. `POST …/:userId/reset` da una contraseña temporal nueva.
- `GET|PATCH /v1/platform/tenants/:id/features` `{version, changes, reason}` enciende o apaga funcionalidades. 409 FEATURE_DEPENDENCY si una depende de otra apagada; 409 ESSENTIAL_MODULE para Soporte. Cada cambio queda auditado.
- `GET /v1/platform/support-requests?status&open`, `GET|PATCH /v1/platform/support-requests/:id` atienden la cola de soporte. Los cambios de estado siguen transiciones válidas; rechazar o pedir información exige nota (400 NOTE_REQUIRED).

**Empresa**
- `POST|GET /v1/support/requests` crea o lista solicitudes (`tenant.write`). 409 DUPLICATE_REQUEST si ya hay una igual abierta; como máximo 20 abiertas. `POST /v1/support/requests/:id/reply` responde a una que pide información (409 NOT_WAITING_INFO en otro estado).
- `GET /v1/reports/summary?branchId&from&through` (`billing.reports`, hasta 366 días) devuelve órdenes, dinero, ingresos diarios, métodos de pago, servicios, lavadores, horas, clientes frecuentes y sucursales.
- `POST /v1/orders` sin lavador ni área los asigna solos cuando `auto_assign` está encendida. Elige al lavador libre con menos órdenes hoy (desempate al azar) y un área con capacidad. Si no hay, la orden queda en espera y se asigna al liberarse un recurso.
- Una funcionalidad apagada responde 403 FEATURE_DISABLED en sus rutas. `GET /v1/session/context` incluye `features` y `branchCount`. Crear una segunda sucursal exige `multi_branch`.
