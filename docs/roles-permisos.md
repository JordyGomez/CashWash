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

Los permisos operativos, financieros, de descuentos y reportes se añadirán cuando existan sus dominios; un rol llamado CASHIER todavía no puede cobrar.

El dueño crea roles personalizados con un subconjunto de sus permisos. Crear un empleado no admite rol OWNER ni permisos que el creador no posea. El reset aplica la misma restricción. El administrador de sucursal no puede asignar otra sucursal. Cambiar permisos persistidos se observa en la siguiente petición sin reiniciar sesiones; no hay aún notificaciones push de ese cambio.

La auditoría empresarial está reservada a cuentas sin restricción de sucursal. El modo soporte y permisos delegados temporales no están implementados.
