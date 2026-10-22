# Módulos

Cada módulo distingue: contratación en licencia, disponibilidad del código, preferencia enabled y activación efectiva effectiveEnabled. Definiciones centrales en packages/shared/src/modules.ts.

operations es el núcleo obligatorio y no se puede desactivar; ya incluye clientes, vehículos, catálogo, recepción y órdenes mediante API. employees ofrece las APIs actuales y puede ocultarse/deshabilitarse conservando identidades e históricos. Desactivar empleados bloquea nuevas asignaciones, pero no revoca identidades ni borra órdenes asignadas: la revocación de identidad es una operación distinta.

Los demás módulos son metadatos de planificación y están marcados available=false. La API devuelve MODULE_NOT_IMPLEMENTED si se intenta habilitarlos aun estando contratados. No se venden como funciones existentes. Dependencias propuestas: bebidas requiere inventario/facturación; comisiones requiere empleados; membresías requiere operaciones/facturación; terminales y e-CF requieren facturación.

La desactivación no elimina registros. Las rutas implementadas de empleados comprueban licencia y habilitación en cada operación. En futuras fases, el menú web se derivará del mismo contrato y cada servicio del backend repetirá la comprobación. El control de permisos, auditoría y RLS no son módulos desactivables.
