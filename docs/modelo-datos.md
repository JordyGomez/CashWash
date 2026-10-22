# Modelo de datos

Modelo ejecutable: migraciones 001_platform.sql y 002_wash_operations.sql en apps/api/migrations.

| Tabla | Alcance | Invariantes |
| --- | --- | --- |
| tenants | Empresa, RLS por id | UUID inmutable, versión para actualizaciones, moneda DOP inicial |
| branches | Empresa, RLS | Clave compuesta tenant/id para referencias seguras |
| roles | Empresa, RLS | Permisos JSON validados; nombre único por tenant |
| auth_users | Identidad global de autenticación | Email único, hash Argon2id, FK compuesta a rol/sucursal de su tenant |
| auth_sessions | Identidad global | Digest SHA256 del token, usuario, expiración |
| licenses | Empresa, RLS | Estados cerrados, fechas y límites positivos |
| tenant_modules | Empresa, RLS | Una configuración por tenant/módulo |
| audit_events | Empresa, RLS | Solo append para runtime; actor, recurso y cambios sin secretos |
| schema_migrations | Infraestructura | Versión aplicada por migrador |

auth_users y auth_sessions son un almacén global necesario para resolver login antes del contexto empresarial. No tienen una API CRUD genérica y no contienen CRM, ventas o credenciales bancarias. Listar y restablecer empleados exige tenant y sucursal en SQL. El rol SQL no debe distribuirse a clientes; evaluar un servicio de identidad/rol de autenticación separado antes de producción.

## Dominio operativo implementado

customers y vehicles guardan contactos y vehículos por tenant, con placa normalizada opcional y referencia compuesta al cliente. Cambiar contacto del vehículo se audita; cada orden conserva el contacto de su recepción.

services y service_prices definen servicio por sucursal y tarifa por categoría. wash_orders separa la operación del futuro dominio financiero; mantiene UUID idempotente por tenant, hash de solicitud, vehículo, contacto histórico, asignación, bahía, estado y versión. Un índice parcial prohíbe dos órdenes activas para el mismo vehículo.

wash_order_lines guarda copias inmutables de nombre, duración e importe en centavos. wash_order_history registra creación, asignación y transiciones con actor, sucursal, tiempos y versión única por orden. wash_workflows almacena las etapas habilitadas y su versión. Las ocho tablas tienen FORCE RLS; líneas e historial son append-only para runtime.

## Ampliación prevista, aún no creada

Contactos autorizados adicionales, inspecciones, fotos, paquetes, promociones y fiscalidad de las líneas. Facturas y pagos seguirán separados de las órdenes. Sucursal en caja, terminal e inventario. Referencias empresariales compuestas con tenant_id. Dinero en unidades menores enteras o NUMERIC, nunca coma flotante.

Facturas: restricciones únicas por tenant/tipo/secuencia, inmutabilidad y notas de corrección. Pagos: intención idempotente, evidencia del proveedor, estados no ambiguos y libro de eventos. La implementación de estas garantías pertenece a las fases 3–7; no existen cobros en este esquema inicial.
