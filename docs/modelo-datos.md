# Modelo de datos

Modelo ejecutable: migraciones 001_platform.sql, 002_wash_operations.sql y 003_cash_payments.sql en apps/api/migrations.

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

## Dominio financiero interno 0.4

cash_registers identifica cajas por sucursal. cash_sessions conserva apertura/fondo, actor, versión y cierre con esperado/contado/diferencia; un índice parcial admite un turno abierto por caja. Los cierres son inmutables y los movimientos incrementan versión.

internal_sales fija una cuenta por orden con precio original, descuento, autorización y snapshot de líneas/comercio/sucursal/vehículo/cliente. payment_receipts conserva cada cobro, medios y cambio, cajero e intención idempotente. payment_refunds registra una devolución completa por recibo. cash_movements es el libro append-only de cobros, reembolsos y entradas/salidas adicionales. El saldo se deriva de eventos; no se sobrescribe un cobro para anularlo.

Las seis tablas usan FORCE RLS y claves compuestas de empresa/sucursal. Recibos y ledger no aceptan inserciones en turnos cerrados. Dinero en enteros y acumulaciones SQL convertidas solo dentro del rango seguro de JavaScript. No son tablas de facturas fiscales ni autorizaciones bancarias.

## Ampliación prevista, aún no creada

Contactos autorizados adicionales, inspecciones, fotos, paquetes, promociones y fiscalidad de las líneas. Facturas y pagos seguirán separados de las órdenes. Sucursal en caja, terminal e inventario. Referencias empresariales compuestas con tenant_id. Dinero en unidades menores enteras o NUMERIC, nunca coma flotante.

Facturas: restricciones únicas por tenant/tipo/secuencia, inmutabilidad y notas de corrección. Pagos: intención idempotente, evidencia del proveedor, estados no ambiguos y libro de eventos. La implementación de estas garantías pertenece a las fases 3–7; los cobros manuales internos existen desde 0.4; la fiscalidad y los pagos integrados siguen pendientes.

## Áreas de lavado 0.8

wash_bays es un recurso por empresa/sucursal con nombre único sin distinguir mayúsculas, capacidad positiva, active y version. Usa FORCE RLS y referencias compuestas; runtime no puede eliminar áreas. wash_orders.bay_id referencia empresa/sucursal/área, mientras bay conserva el texto histórico. Las reservas se cuentan desde órdenes no terminales y se verifican bajo bloqueo transaccional. El catálogo y la asignación generan auditoría. La migración 006 conserva datos anteriores y agrupa ubicaciones antiguas sin modificar snapshots de órdenes.

## Cobros manuales de suscripción 007

`subscription_payments` guarda cada cobro que LosYordis registra a mano: empresa, quién lo registró, importe en centavos (bigint), moneda DOP o USD, medio, referencia y nota opcionales, plan y período de cobro al momento del pago, períodos pagados, inicio y fin del período cubierto, clave de idempotencia y huella de la solicitud. Es única por empresa y clave, con RLS forzado, `SELECT` e `INSERT` para el rol de ejecución y un trigger que impide `UPDATE` y `DELETE`. El índice `(tenant_id, recorded_at DESC, id DESC)` sirve la lista paginada. No guarda datos de tarjeta.

## 0.9 (migración 008)

Ver la guía completa en español en [base-de-datos.md](base-de-datos.md): estado `PENDING_APPROVAL`, ciclos trimestral/semestral, `next_payment_at`, `auto_renew`, `payment_reminders`, origen del alta en `tenants`, invitaciones `OWNER_ACCESS`, cola `payment_reminders`, `payment_reminder_settings`, `platform_job_runs`, `platform_beneficiaries`, `revenue_allocations`, `fiscal_profiles`, `fiscal_sequences`, `fiscal_documents`, `payment_terminals` y `terminal_payment_intents`, con índices nuevos y purga de sesiones vencidas.

## Vigencia de licencias (migración 013, 0.14)

`licenses` añade `activated_at` (inicio real de uso), `renewal_mode` (MANUAL o AUTOMATIC) y `paid_through` (hasta dónde cubren la activación y los pagos). Los ciclos admitidos en `licenses` y `subscription_payments` son MONTHLY, QUARTERLY, SEMIANNUAL, ANNUAL y CUSTOM. Las funciones `license_cycle_months`, `license_period_end` y `license_next_end_after` calculan los períodos en la zona horaria indicada.
