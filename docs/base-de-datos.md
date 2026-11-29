# Base de datos de CashWash

Guía en español claro para entender cómo guarda CashWash su información. Está pensada para alguien con conocimientos técnicos básicos y para el Claude de cada fundador. Describe el esquema 15 (migraciones `001` a `015` en `apps/api/migrations/`).

## Ideas clave antes de empezar

- **Motor.** PostgreSQL 17 en producción y PGlite (PostgreSQL embebido) en desarrollo y pruebas. El mismo SQL funciona en ambos.
- **Multiempresa.** Casi todas las tablas tienen `tenant_id`, que identifica la empresa (el car wash cliente). La seguridad a nivel de fila (RLS) hace que cada consulta vea **solo** las filas de la empresa indicada en la variable de transacción `app.tenant_id`. Si la variable falta, la consulta devuelve cero filas. `FORCE ROW LEVEL SECURITY` obliga a cumplirlo incluso al dueño de la tabla.
- **Dos roles de base de datos.** El rol propietario aplica migraciones. La API usa `cashwash_runtime`, sin `SUPERUSER` ni `BYPASSRLS`, con permisos mínimos definidos en `apps/api/sql/runtime-grants.sql`. Por ejemplo, el runtime no puede borrar auditorías, pagos ni recibos.
- **Dinero en centavos.** Todo importe termina en `_minor` y es un entero en centavos: `129900` equivale a RD$1,299.00. Nunca se usan decimales de coma flotante para dinero.
- **Historial que no se reescribe.** Auditorías, historial de órdenes, recibos, pagos, movimientos de caja y pagos de suscripción son *append-only*: un trigger (`deny_audit_mutation`) rechaza `UPDATE` y `DELETE`. Un error se corrige con un registro nuevo, nunca editando el anterior.
- **Concurrencia.** Muchas tablas tienen `version`. Quien modifica envía la versión que leyó; si otra persona cambió la fila antes, la API responde `409 STALE_VERSION` y no pisa el cambio.
- **Idempotencia.** Las operaciones que no deben repetirse (recibir un vehículo, cobrar, abrir caja, registrar un pago de suscripción) guardan `idempotency_key` y `request_hash`. Repetir la misma petición devuelve el resultado original; reutilizar la clave con otros datos responde `409`.
- **Claves compuestas.** Las referencias entre tablas de negocio usan `(tenant_id, id)` o `(tenant_id, id, branch_id)`. Así es imposible, incluso por SQL directo, enlazar una orden con el vehículo de otra empresa o con otra sucursal.

## Mapa general

```mermaid
erDiagram
  tenants ||--o{ branches : tiene
  tenants ||--|| licenses : "tiene una"
  tenants ||--o{ roles : define
  tenants ||--o{ auth_users : "emplea"
  tenants ||--o{ tenant_modules : activa
  tenants ||--o{ audit_events : audita
  roles ||--o{ auth_users : asigna
  branches ||--o{ auth_users : "ubica"
  auth_users ||--o{ auth_sessions : abre
  tenants ||--o{ subscription_payments : "paga a LosYordis"
  subscription_payments ||--o{ revenue_allocations : "se reparte en"
  platform_beneficiaries ||--o{ revenue_allocations : recibe
  tenants ||--o{ payment_reminders : "recibe avisos"
  access_invitations }o--|| auth_users : "emitida por"
```

```mermaid
erDiagram
  customers ||--o{ vehicles : posee
  vehicles ||--o{ wash_orders : "se lava en"
  branches ||--o{ wash_orders : recibe
  wash_bays ||--o{ wash_orders : ocupa
  wash_orders ||--o{ wash_order_lines : contiene
  wash_orders ||--o{ wash_order_history : registra
  services ||--o{ service_prices : "precio por categoría"
  services ||--o{ wash_order_lines : "se copia en"
  wash_orders ||--o| internal_sales : "se cobra con"
  internal_sales ||--o{ payment_receipts : "recibe pagos"
  payment_receipts ||--o| payment_refunds : "puede reembolsarse"
  cash_registers ||--o{ cash_sessions : "abre turnos"
  cash_sessions ||--o{ cash_movements : acumula
  payment_terminals ||--o{ terminal_payment_intents : "procesaría"
  fiscal_sequences ||--o{ fiscal_documents : numera
```

## 1. Plataforma, empresas y acceso

### `tenants` — empresas
Un car wash cliente de CashWash.
- `id`; `name` (nombre comercial, 1–120); `legal_name` (razón social); `rnc` (RNC o cédula, 9 u 11 dígitos); `currency` (siempre DOP para operación); `timezone` (por defecto `America/Santo_Domingo`); `primary_color` (color de marca en la web); `version`; `created_at`.
- `deleted_at` y `deleted_by` (0.10): fecha y superadmin que eliminó la empresa. Ambos vacíos o ambos llenos.
- `registration_source` (0.9): `INVITATION` (invitación con licencia), `SELF_SERVICE` (el cliente se registró) o `PLATFORM` (LosYordis la creó). `contact_phone` (opcional).
- **Protección:** RLS por `id`. Desde 0.10 un trigger impide **borrar** cualquier empresa y **modificar** una empresa eliminada; otro impide cambiar la licencia de una empresa eliminada (la API responde `409 TENANT_DELETED`). **Lo modifican:** el alta (`/v1/auth/register`, `/v1/auth/signup`, `/v1/platform/tenants`) y el propietario en Configuración (`PATCH /v1/tenant`, con versión).

### `branches` — sucursales
- `id`, `tenant_id`, `name`, `address`, `created_at`. Única por `(tenant_id, id)`.
- **Reglas:** el número máximo lo fija `licenses.max_branches`; la creación bloquea la fila de licencia para que dos peticiones simultáneas no superen el límite.

### `roles` — roles y permisos
- `id`, `tenant_id`, `name` (único por empresa), `permissions` (lista JSON de permisos como `orders.create`), `system_role` (los ocho roles iniciales: OWNER, BRANCH_ADMIN, MANAGER, CASHIER, RECEPTIONIST, WASHER, DETAILER, SUPERVISOR).
- **Reglas:** nadie puede conceder permisos que no tiene; el rol OWNER no se asigna a empleados.

### `auth_users` — cuentas de acceso
Tabla global (sin RLS), nunca expuesta directamente por la API.
- `id`, `email` (único; para empleados es un identificador interno `empleado.xxxx@<empresa>.cashwash.local`), `password_hash` (Argon2id), `tenant_id`, `role_id`, `branch_id` (NULL = todas las sucursales), `display_name`, `platform_admin` (superadmin de LosYordis), `mfa_secret`/`mfa_last_step`/`mfa_pending_*` (sin uso desde 0.17; se conservan), `must_change_password`, `active`.
- **Reglas:** un superadmin no pertenece a ninguna empresa (desde 0.17 no necesita secreto TOTP, restricción `auth_users_account_kind`); un usuario normal siempre tiene empresa y rol. Una cuenta inactiva no puede entrar. Los propietarios creados por LosYordis nacen inactivos hasta que activan su acceso.
- **Lo modifican:** altas, gestión de equipo, cambio de contraseña, rechazo de registros (desactiva y libera el correo).

### `auth_sessions` — sesiones
- `token_hash` (SHA-256 del token; el token real solo lo tiene la cookie HttpOnly), `user_id`, `expires_at` (8 horas), `created_at`.
- **Mantenimiento (0.9):** el trabajo programado borra sesiones vencidas hace más de un día. Cambiar la contraseña borra todas las sesiones del usuario.

### `licenses` — licencia de cada empresa
Una fila por empresa (`tenant_id` es la clave). Decide qué puede hacer el negocio.
- Estado: `status` ∈ `PENDING_APPROVAL` (0.9, registro sin aprobar), `TRIAL`, `ACTIVE`, `PAST_DUE`, `GRACE_PERIOD`, `SUSPENDED`, `CANCELLED`, `EXPIRED`.
- Vigencia: `expires_at` (vencimiento), `grace_until` (fin de gracia), `approved_at` / `approved_by` (aprobación del superadmin; sin aprobación no hay escrituras).
- Límites y módulos: `max_branches`, `max_employees`, `entitled_modules` (módulos contratados).
- Condiciones comerciales: `plan_name`, `billing_cycle` ∈ `MONTHLY`, `QUARTERLY`, `SEMIANNUAL`, `ANNUAL`, `CUSTOM` (trimestral y semestral desde 0.9), `price_minor` (NULL = precio sin registrar), `currency` (DOP/USD), `version`.
- Cobro (0.9): `next_payment_at` (fecha acordada del próximo pago; NULL = coincide con el vencimiento si hay precio), `auto_renew` (siempre `false` mientras no exista un cobro recurrente real), `payment_reminders` (recibir o no recordatorios por correo).
- **Regla clave:** la API permite escribir solo si la licencia está aprobada y vigente (`licenseAllowsWrites`). Por eso una prueba vence sola: al pasar `expires_at`, la siguiente petición ya no puede escribir, sin depender de ningún proceso.
- **Lo modifican:** `PATCH /v1/platform/tenants/:id/license`, pruebas gratis (`/trial`, `/trial/extend`, `/trial/end`, `/trial/convert`), pagos de suscripción y rechazo de registros. Cada cambio deja un evento `license.updated` con valores antes/después en `audit_events`.

### `tenant_modules` — módulos encendidos
- `(tenant_id, module_key)`, `enabled`. Un módulo funciona solo si está contratado en la licencia, implementado y encendido por el propietario.

### `audit_events` — auditoría de cada empresa
- `id`, `tenant_id`, `actor_id`, `action` (por ejemplo `license.updated`, `employee.created`), `resource_id`, `details` (JSON), `created_at`.
- **Protección:** RLS por empresa; append-only. El historial de licencia de `/superadmin` se lee de aquí.
- **Actor del sistema (0.13):** `actor_id` admite NULL solo para acciones automáticas (por ejemplo, el vencimiento de una licencia, con `details.automatic = true`); el historial lo muestra como «Sistema CashWash».

### `access_invitations` — invitaciones y códigos de acceso
Global (sin RLS). Guarda solo el hash del código.
- `purpose`: `BUSINESS` (invitación con licencia para crear una empresa), `FOUNDER` (activar un superadmin fundador) u `OWNER_ACCESS` (0.9: el propietario de una empresa creada por LosYordis elige su contraseña).
- `email`, `token_hash`, `license_terms` (solo BUSINESS), `issued_by`, `created_at`, `expires_at` (48 horas), `consumed_at` (un solo uso), `revoked_at`, `mfa_secret`/`challenge_*` (solo activación de fundador), `tenant_id` y `user_id` (solo OWNER_ACCESS).
- **Regla:** emitir un nuevo código OWNER_ACCESS revoca el anterior; nunca se emite para un propietario que ya activó su cuenta.

### `platform_audit_events` — auditoría de LosYordis
Global y append-only: invitaciones, activaciones, altas por autorregistro o asistidas, rechazos, cambios de recordatorios, beneficiarios y transferencias. Índice por fecha desde 0.9.

### `schema_migrations`
Versiones aplicadas. La API se niega a arrancar si la versión no coincide con la que espera (8).

## 2. Operación del car wash

| Tabla | Para qué sirve | Columnas principales | Reglas |
| --- | --- | --- | --- |
| `customers` | Clientes del car wash | `name`, `phone`, `email`, `rnc` | Al menos un dato de contacto |
| `vehicles` | Vehículos | `customer_id`, `plate` (mayúsculas, única por empresa), `category`, `make`, `model`, `color`, `year`, `version` | Placa opcional |
| `services` | Servicios por sucursal | `branch_id`, `name`, `description`, `duration_minutes`, `active`, `version` | |
| `service_prices` | Precio por categoría de vehículo | `(service_id, category)`, `amount_minor` | |
| `wash_workflows` | Etapas activas del negocio | `states` (JSON), `version` | |
| `wash_bays` | Áreas de lavado | `branch_id`, `name` (único sin mayúsculas), `capacity`, `active`, `version` | El runtime no puede borrarlas |
| `wash_orders` | Visita de un vehículo | `vehicle_id`, `customer_id`, `assigned_user_id`, `state`, `bay_id`, `bay` (texto histórico), `notes`, `priority`, `total_minor`, `version`, `idempotency_key` | Una sola orden activa por vehículo |
| `wash_order_lines` | Servicios de la orden con precio congelado | `service_id`, `name`, `duration_minutes`, `amount_minor` | Inmutable |
| `wash_order_history` | Cada cambio de etapa o asignación | `event_type`, `previous_state`, `new_state`, `order_version`, `elapsed_seconds`, `actor_id` | Inmutable |

Las modifican los módulos de recepción, tablero, catálogo y áreas (`apps/api/src/operations.ts`, `bays.ts`). Una orden y su importe operativo **no** son una factura ni un comprobante fiscal.

## 3. Caja y cobros al cliente final

| Tabla | Para qué sirve | Columnas principales | Reglas |
| --- | --- | --- | --- |
| `cash_registers` | Cajas por sucursal | `branch_id`, `name` | Inmutable |
| `cash_sessions` | Turnos de caja | `register_id`, `opened_by`, `opening_minor`, `state`, `expected_minor`, `counted_minor`, `difference_minor`, `closing_note` | Un turno abierto por caja; un turno cerrado no cambia |
| `internal_sales` | Venta interna de una orden | `order_id` (única), `subtotal_minor`, `discount_minor`, `total_minor`, `discount_reason`, `snapshot` | Inmutable |
| `payment_receipts` | Recibo interno de un pago | `sale_id`, `session_id`, `amount_minor`, `tenders` (medios), `actor_name` | Inmutable; requiere turno abierto |
| `payment_refunds` | Reembolso de un recibo | `payment_id` (único), `reason`, `reference` | Inmutable |
| `cash_movements` | Libro de caja | `kind` (PAYMENT, REFUND, CASH_IN, CASH_OUT), `method`, `amount_minor`, `note` | Inmutable; signos verificados |

Las modifica `apps/api/src/billing.ts`. Un recibo interno **no** es un comprobante fiscal.

## 4. Suscripción de las empresas a LosYordis

### `subscription_payments` (migración 007)
Cada pago que LosYordis recibe fuera del sistema (transferencia, efectivo, tarjeta cobrada por otro canal) y registra a mano: `recorded_by`, `amount_minor` (bigint), `currency`, `method`, `reference`, `note`, `plan_name` y `billing_cycle` del momento, `periods`, `period_start`, `period_end`, `idempotency_key`, `request_hash`. RLS por empresa; append-only. Registrar un pago renueva la licencia, limpia `next_payment_at`, cancela recordatorios pendientes y crea el reparto.

### `payment_reminder_settings` (0.9)
Una única fila: `enabled`, `offsets_days` (por defecto `[7,2,0]`: siete días antes, dos días antes y el día del pago), `version`, `updated_by`, `updated_at`.

### `payment_reminders` (0.9)
Cola e historial de correos de recordatorio y, desde 0.13, de avisos de licencia: `tenant_id`, `kind` (PAYMENT_DUE = recordatorio de pago; LICENSE_EXPIRED = licencia vencida; LICENSE_ACTIVATED = primera activación; LICENSE_REACTIVATED = activada de nuevo), `details` (JSON: si era prueba y el plan), `channel` (EMAIL), `due_at` (fecha de pago a la que se refiere), `offset_days`, `recipient` (correo del propietario), `amount_minor`, `currency`, `status` (PENDING, SENDING, SENT, FAILED, CANCELLED, SKIPPED), `attempts`, `next_attempt_at`, `locked_until`, `last_error`, `provider`, `provider_message_id`, `sent_at`, `status_reason`.
- **Sin duplicados:** clave única `(tenant_id, kind, due_at, offset_days, channel)` (`payment_reminders_unique_notice`). En los avisos de licencia `due_at` es el vencimiento: un solo correo de «vencida» por vencimiento.
- **Avisos de licencia:** antes de enviarse se comprueba que sigan siendo ciertos; si la licencia se reactivó antes de enviar el de «vencida», ese aviso pasa a CANCELLED.
- **Cancelación:** si la empresa paga o cambia la fecha, los avisos pendientes pasan a CANCELLED.
- **Reintentos:** 15 min, 30 min, 1 h y 2 h; al quinto intento pasa a FAILED. Sin proveedor configurado queda PENDING con `EMAIL_PROVIDER_NOT_CONFIGURED`, nunca SENT.
- Tabla de plataforma (sin RLS), accesible solo desde rutas de superadmin y el trabajo programado.

### `platform_job_runs` (0.9)
Bitácora de cada ejecución del mantenimiento: `trigger` (SCHEDULE o MANUAL), `triggered_by`, `started_at`, `finished_at`, `summary` (cifras), `error`.

### `platform_beneficiaries` y `revenue_allocations` (0.9)
- `platform_beneficiaries`: Yordi Gómez y Yordi Lewis con `share_bps` 5000 cada uno (5000 = 50 %). Datos bancarios opcionales: `bank_name`, `account_holder` y **solo** `account_last4`. La participación no se edita por la API.
- `revenue_allocations`: una fila por pago y beneficiario: `gross_minor`, `fee_minor` (comisión), `share_bps`, `amount_minor` (su parte; la suma de las partes es exactamente el neto), `status` (PENDING_TRANSFER, TRANSFERRED, RECONCILED), `transfer_reference`, `transferred_at`. Los importes son inmutables (trigger); solo avanza el estado. No ejecuta transferencias: registra las que una persona hace en su banco.

### `tenant_deletions` (0.10) — archivo permanente de empresas eliminadas
Una fila por empresa eliminada: `tenant_id` (único), `tenant_name`, `deleted_by`, `deleted_at`, `reason` (10–500 caracteres), `row_counts` (cuántas filas había en cada tabla), `snapshot` (copia JSON completa de todas sus tablas: empresa, sucursales, roles, licencia, módulos, auditoría, clientes, vehículos, servicios, órdenes e historial, caja, recibos, pagos de suscripción, datos fiscales, terminales, cuentas sin contraseñas ni secretos, invitaciones sin hashes, recordatorios y repartos) y `snapshot_sha256`, calculado por la base sobre el JSON guardado. Se verifica con `SELECT encode(sha256(snapshot::text::bytea),'hex') = snapshot_sha256 FROM tenant_deletions`. Append-only: el runtime solo puede leer e insertar y un trigger rechaza `UPDATE` y `DELETE`. Tabla de plataforma, accesible solo por superadmin.

**Eliminar no borra nada.** Además del archivo, los datos originales siguen en sus tablas. Lo que cambia: las cuentas se desactivan (su correo pasa a `eliminado.<id>@cashwash.invalid` para que el original pueda volver a registrarse; el correo real queda en el archivo), se cierran sesiones e invitaciones, se cancelan recordatorios, la licencia pasa a CANCELLED y la empresa queda congelada.

### `terms_acceptances` (0.12) — aceptación de términos y condiciones
Una fila por persona, empresa y versión aceptada: `user_id`, `version` (`AAAA-MM-DD`), `accepted_at` y `context` (SIGNUP, INVITATION, OWNER_ACCESS o IN_APP). RLS por empresa; append-only (no se edita ni se borra). Relacionada con `auth_users` por `(tenant_id, user_id)`.

`auth_users.release_notes_seen` (0.12): última versión de «Novedades» que vio la persona. Las cuentas que existían al aplicar la migración quedaron en `0.10.0` para ver lo nuevo; las cuentas nuevas empiezan vacías y se marcan al día en su primera entrada.

### `support_sessions` (0.11) — accesos de soporte de LosYordis
Cada vez que un superadmin entra al panel de una empresa: `admin_id`, `admin_name`, `support_user_id` (la cuenta de soporte de esa empresa), `reason`, `started_at`, `expires_at` (máximo 2 horas), `ended_at` y `ended_reason` (ENDED o REPLACED). RLS por empresa: el dueño la consulta en Configuración. Solo puede cerrarse una vez; nada más cambia y no se borra.

La cuenta de soporte es una fila de `auth_users` con `support_admin_id` (el superadmin al que pertenece), rol de sistema `LOSYORDIS_SUPPORT` y contraseña aleatoria que nadie conoce. Las acciones que hace llevan su nombre («Soporte LosYordis (…)») en la auditoría. No aparece en el equipo, no cuenta en el límite de personas, no se puede asignar a órdenes ni restablecer, y su rol no se ofrece al dueño.

## 5. Preparación fiscal e-CF (0.9, sin emisión)

- `fiscal_profiles`: estado de habilitación de la empresa ante la DGII (`environment` TESTECF/CERTECF/ECF, `status`, `certificate_ref` — referencia al gestor de secretos, nunca el certificado —, `certificate_subject_sn`, `certificate_expires_at`, `authorized_at`). No puede figurar AUTHORIZED sin RNC, certificado y fecha de autorización.
- `fiscal_sequences`: rangos e-NCF autorizados por la DGII (`ecf_type` 31–47, `range_from`, `range_to`, `next_number`, `expires_on`).
- `fiscal_documents`: futuros comprobantes electrónicos (`encf` con formato `E` + tipo + 10 dígitos, `status`, `xml_sha256`, `security_code`, `track_id`, `dgii_status_code`). Un documento no puede estar ACCEPTED/REJECTED sin `track_id` y código de la DGII; firmado, su contenido no cambia; no se borra.

Todas con RLS por empresa. Hoy no hay ninguna ruta que las escriba: la emisión está bloqueada (ver `docs/facturacion-dgii.md`).

## 6. Terminales de pago (0.9, sin cobros)

- `payment_terminals`: terminal física por empresa y sucursal (`provider` CARDNET/AZUL, `device_family` VERIFONE/INGENICO/PAX/OTHER, `model`, `serial_number` único por proveedor, `label`, `merchant_ref`, `status`). No puede pasar a ACTIVE hasta que exista un adaptador certificado.
- `terminal_payment_intents`: intención de cobro (`kind` SALE/VOID/REFUND, `amount_minor`, `status`, `authorization_code`, `rrn`, `card_last4`, `card_brand`). La base solo admite los cuatro últimos dígitos de la tarjeta; APPROVED exige código de autorización. Hoy ninguna ruta la escribe.

## Mejoras de la migración 008 y problemas conocidos

Aplicadas en 008 (compatibles, sin reescribir datos):
- Índice `auth_sessions_user` para borrar sesiones por usuario al cambiar contraseña.
- Índice `platform_audit_events_recent` para el listado paginado de auditoría.
- Restricción `licenses_pending_unapproved`: una licencia pendiente no puede tener aprobación.
- Purga programada de sesiones vencidas.

Detectados y documentados, sin cambio por ahora:
- **Tipos de importe mixtos.** Las tablas de caja usan `integer` (hasta ~RD$21 millones por fila, suficiente para un car wash); los pagos de suscripción y repartos usan `bigint`. Migrar caja a `bigint` exigiría reescribir tablas inmutables; no está justificado hoy.
- **`wash_orders.bay` duplicado con `bay_id`.** Se conserva a propósito como texto histórico del área en el momento de la orden.
- **`actor_name` en recibos y reembolsos.** Copia intencional del nombre del cajero para que el recibo no cambie si la persona se renombra.
- **Auditoría por empresa con actor del sistema.** Desde 0.13 `audit_events.actor_id` puede ser NULL solo en acciones automáticas (vencimiento de licencia); recordatorios y purgas siguen en `platform_job_runs`.
- **Recorrido de plataforma por empresa.** Métricas y recordatorios recorren las empresas una por una para no saltarse RLS. Es correcto y seguro, pero con miles de empresas convendrá paginar o precalcular.
- **Licencias de prueba antiguas sin aprobación.** La migración 004 dejó algunas pruebas automáticas previas sin `approved_at`; siguen en modo consulta hasta que un superadmin las revise.

## Cómo agregar cambios sin romper nada

1. No edites migraciones publicadas: crea `009_...sql`, súmala en `apps/api/src/database.ts` y sube `schemaVersion`.
2. Si creas una tabla de negocio, añade `tenant_id`, RLS con `FORCE` y claves compuestas `(tenant_id, …)`.
3. Concede en `runtime-grants.sql` solo lo necesario y revoca `DELETE/TRUNCATE` cuando la información sea histórica.
4. Actualiza `tests/migration.test.ts` (lista de versiones), este documento y `docs/modelo-datos.md`.
5. Ejecuta `npm run check` y `npm run test:postgres`.

## Seguridad (0.16, migración 015)

- **`login_failures.account_key`:** hash del correo escrito; el límite por cuenta del login lo usa, exista o no la cuenta.
- **`auth_throttle`:** contadores de intentos fallidos de acciones distintas del login (cambio de contraseña). Su clave es el hash de un correo, una IP o un usuario, nunca el valor en claro. `locked_until` es el fin del bloqueo. El mantenimiento diario purga los contadores inactivos.
- **`security_events`:** registro append-only de seguridad (inicios fallidos, bloqueos, entradas de superadmin). Guarda la IP solo como hash y nunca contraseñas ni tokens. Lo lee solo el superadmin.
- **`auth_sessions.last_seen_at`:** la API rechaza sesiones sin uso en 30 minutos (superadmin) o 2 horas (resto).
- **RLS `tenant_context_guard`** en `auth_users`, `access_invitations`, `payment_reminders`, `revenue_allocations` y `tenant_deletions`:
  - dentro de una transacción de empresa solo se ven sus filas y las globales;
  - sin contexto (login, plataforma, trabajos) el acceso no cambia.
- **Permisos:** el runtime ya no tiene DELETE en las tablas de negocio. Solo borra sesiones, precios de servicio reemplazados y contadores de intentos.

## Actualización integral (0.17, migración 016)

- **`tenant_features`:** funcionalidades encendidas o apagadas por empresa (`kanban`, `auto_assign`, `order_history`, `wash_areas`, `discounts`, `refunds`, `reports`, `multi_branch`, `support_requests`). Las define `packages/shared/src/features.ts`. Una fila ausente significa encendida. RLS estricta por empresa. Las empresas que ya existían reciben `auto_assign=false`, así conservan la asignación manual que usaban.
- **`support_requests`** y **`support_request_events`:** solicitudes de la empresa a CashWash (usuarios nuevos, recuperar accesos, permisos…) y su historial inmutable. Un índice único sobre la huella de las solicitudes abiertas evita duplicados. RLS `tenant_context_guard`.
- **`password_resets`:** enlaces de «olvidé mi contraseña». Guarda solo el hash del token; caduca a los 30 minutos y sirve una sola vez.
- **`wash_orders.assignment_queued_at`:** marca la orden en espera de lavador o área libre para la asignación automática.
- **`auth_users`:** la restricción `auth_users_check` se sustituye por `auth_users_account_kind`, que ya no exige `mfa_secret` a las cuentas de superadmin. Las columnas `mfa_*` se conservan sin uso.
- **Permisos:** el runtime puede leer, insertar y actualizar las tablas nuevas; no puede borrar.
- **Actualizar producción:** `apps/api/sql/actualizar-produccion-0.17.sql`, solo desde el esquema 15.
