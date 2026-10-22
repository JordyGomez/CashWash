# API de plataforma v1

JSON; errores con error y message. Validación estricta rechaza campos desconocidos. Operaciones privadas requieren Authorization: Bearer TOKEN. Las fechas de licencia son ISO-8601. No hay selección libre de tenant en las rutas empresariales.

| Método y ruta | Contrato principal |
| --- | --- |
| GET /health | Estado de conexión/esquema |
| GET / | Branding y estado no configurado de integraciones |
| POST /v1/auth/register | email, password (15–128), businessName, ownerName → tenantId, userId, branchId |
| POST /v1/auth/login | email, password, code TOTP cuando aplica → token, expiresIn, mustChangePassword |
| GET /v1/me | Identidad y alcance autenticados |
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

No existen aún contratos para órdenes, facturas, caja, pagos, soporte o eventos en tiempo real.
