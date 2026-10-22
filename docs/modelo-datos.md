# Modelo de datos

Modelo ejecutable: apps/api/migrations/001_platform.sql.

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

## Ampliación prevista, aún no creada

Clientes → contactos autorizados → vehículos → órdenes → líneas con snapshot de precio. Las órdenes tendrán historial de transición y versión; facturas y pagos estarán separados. Sucursal en órdenes, caja, terminal e inventario. Referencias empresariales serán compuestas con tenant_id. Dinero en unidades menores enteras o NUMERIC, nunca coma flotante.

Facturas: restricciones únicas por tenant/tipo/secuencia, inmutabilidad y notas de corrección. Pagos: intención idempotente, evidencia del proveedor, estados no ambiguos y libro de eventos. La implementación de estas garantías pertenece a las fases 3–7; no existen cobros en este esquema inicial.
