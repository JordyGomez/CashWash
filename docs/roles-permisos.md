# Roles y permisos

Permisos fuente: packages/shared/src/modules.ts. OWNER tiene todas las acciones empresariales actuales; PLATFORM_SUPERADMIN es una condición global con MFA, no un rol empresarial ni una vía de acceso implícito a clientes.

| Rol | Acceso inicial |
| --- | --- |
| OWNER | Configuración, sucursales, personal, roles, módulos y auditoría |
| BRANCH_ADMIN | Lectura de negocio/sucursal; personal con alcance de sucursal |
| MANAGER | Lectura de negocio, sucursal y personal |
| CASHIER / RECEPTIONIST | Lectura de negocio y sucursal |
| WASHER / DETAILER | Lectura de negocio y sucursal |
| SUPERVISOR | Lectura de negocio, sucursal y personal |

Se añadieron permisos de clientes, catálogo, lectura/creación/transición/asignación/cancelación/entrega de órdenes, consulta de importes y edición del flujo. El dueño conserva todos; administración de sucursal y encargados gestionan su alcance; recepción recibe/asigna/entrega; caja consulta importes y entrega; supervisión asigna y transiciona. Lavadores/detalladores únicamente consultan y transicionan sus órdenes asignadas, sin importes.

En 0.4 se añaden billing.read/collect/partial/discount/refund/reports y cash.manage/open/close/adjust. CASHIER consulta y cobra, y abre/cierra sus propios turnos; no autoriza descuentos, abonos, reembolsos ni ajustes de efectivo. OWNER y BRANCH_ADMIN tienen acciones financieras completas dentro de su alcance. MANAGER cobra, autoriza descuentos/abonos, consulta reportes y registra movimientos propios, sin reembolsos. cash.manage permite crear cajas y operar turnos del equipo. Los demás roles no reciben estas acciones. Los nuevos permisos se añaden a roles de sistema existentes mediante migración; roles personalizados se conservan sin concesiones automáticas.

El dueño crea roles personalizados con un subconjunto de sus permisos. Crear un empleado no admite rol OWNER ni permisos que el creador no posea. El reset aplica la misma restricción. El administrador de sucursal no puede asignar otra sucursal. Cambiar permisos persistidos se observa en la siguiente petición sin reiniciar sesiones; no hay aún notificaciones push de ese cambio.

La auditoría empresarial está reservada a cuentas sin restricción de sucursal. El modo soporte y permisos delegados temporales no están implementados.

En 0.8, workflow.write incluye gestionar el catálogo de áreas por sucursal. Consultarlo requiere orders.read y además workflow.write, orders.create u orders.assign; no amplía acceso de lavadores al catálogo completo. Los roles y permisos personalizados existentes se conservan. La reserva de áreas forma parte de operaciones y funciona sin empleados habilitados.
