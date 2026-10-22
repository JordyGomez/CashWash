# API de plataforma v1

JSON; errores con error y message. Validación estricta rechaza campos desconocidos. Operaciones privadas requieren Authorization: Bearer TOKEN. Las fechas de licencia son ISO-8601. No hay selección libre de tenant en las rutas empresariales.

| Método y ruta | Contrato principal |
| --- | --- |
| GET /health | Estado de conexión/esquema |
| GET / | Branding y estado no configurado de integraciones |
| POST /v1/auth/register | email, password (15–128), businessName, ownerName → tenantId, userId, branchId |
| POST /v1/auth/login | email, password, code TOTP cuando aplica → token, expiresIn, mustChangePassword |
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
| POST /v1/employees/:id/reset-password | Nueva contraseña inicial; revoca sesiones |
| GET /v1/modules | Catálogo, disponibilidad, contratación, preferencia y activación efectiva |
| PATCH /v1/modules/:key | enabled; comprueba integridad y dependencias |
| GET /v1/audit?limit=50 | Últimos eventos autorizados, máximo 100 |
| PATCH /v1/platform/tenants/:id/license | Superadmin: status, expiresAt, graceUntil opcional, maxBranches, maxEmployees, modules, reason |
| POST /v1/integrations/:provider/activate | dgii/cardnet/azul: devuelve 409 sin efectos externos |

## Ejemplo de registro local

Enviar por un cliente HTTP local POST /v1/auth/register con un correo propio de desarrollo, una frase de paso de al menos 15 caracteres, businessName y ownerName. Luego POST /v1/auth/login y utilizar el token devuelto en Authorization para consultar /v1/tenant y /v1/branches.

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
| POST /v1/orders | branchId, vehicleId, serviceIds; assignedUserId, bay, notes, priority opcionales |
| GET /v1/orders | branchId y state opcionales; historial paginado autorizado |
| GET /v1/orders/:id | Orden y líneas; importes sujetos a permiso |
| GET /v1/orders/:id/history | Eventos y tiempos, con control de alcance sobre la orden |
| PATCH /v1/orders/:id/state | state, version, note opcional; motivo requerido para cancelar |
| PATCH /v1/orders/:id/assignment | assignedUserId nullable, version, bay opcional |
| GET /v1/board | branchId/state/limit opcionales; snapshot de activas, prioridad y conteos |
| GET /v1/workflow | Etapas habilitadas y versión |
| PATCH /v1/workflow | states, version; conserva etapas esenciales y estados utilizados |

Cada precio es { category, amountMinor }; categorías: MOTORCYCLE, SEDAN, SUV, PICKUP, VAN, TRUCK, BUS, OTHER. Un entero 35000 representa RD$350.00. La API usa nombres snake_case en recursos persistidos y camelCase en comandos; no convertir importes con coma flotante.

POST /v1/orders requiere cabecera Idempotency-Key con UUID. Primera ejecución: 201 e Idempotent-Replayed=false; repetición de la misma intención: 200 y true; distinta solicitud con la misma clave: 409. No duplicar servicios. El total operativo no constituye factura ni confirmación de pago.

Las transiciones solo avanzan en etapas habilitadas, permiten omitir etapas opcionales y exigen trabajo antes de listo y listo antes de entregado. La cancelación es terminal y necesita motivo. Un lavador solo opera sus órdenes asignadas, sin importes; las entregas y cancelaciones exigen permisos separados.

No existen aún contratos para facturas, caja, pagos, soporte o push en tiempo real.

La web utiliza rutas del mismo origen: POST /api/auth/login crea la cookie HttpOnly sin devolver token, POST /api/auth/logout revoca la sesión, y /api/backend/* media una lista cerrada de contratos. No exponer CASHWASH_API_ORIGIN al navegador. El contexto propio no exige tenant.read; las rutas de negocio conservan sus permisos y RLS.
