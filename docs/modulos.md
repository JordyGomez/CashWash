# Módulos

Cada módulo distingue: contratación en licencia, disponibilidad del código, preferencia enabled y activación efectiva effectiveEnabled. Definiciones centrales en packages/shared/src/modules.ts.

operations es el núcleo obligatorio y no se puede desactivar; ya incluye clientes, vehículos, catálogo, recepción y órdenes mediante API. employees ofrece las APIs actuales y puede ocultarse/deshabilitarse conservando identidades e históricos. Desactivar empleados bloquea nuevas asignaciones, pero no revoca identidades ni borra órdenes asignadas: la revocación de identidad es una operación distinta.

billing ofrece caja y cobros manuales, recibos internos, reembolsos y arqueo. Requiere operations y contratación/habilitación para escribir. Las lecturas históricas con permiso permanecen accesibles. No se puede desactivar con turnos abiertos. La prueba gratuita lo incluye, inicialmente desactivado.

Los demás módulos son metadatos de planificación y están marcados available=false. La API devuelve MODULE_NOT_IMPLEMENTED si se intenta habilitarlos aun estando contratados. No se venden como funciones existentes. Dependencias propuestas: bebidas requiere inventario/facturación; comisiones requiere empleados; membresías requiere operaciones/facturación; terminales y e-CF requieren facturación.

La desactivación no elimina registros. Las rutas implementadas de empleados comprueban licencia y habilitación en cada operación. La navegación web usa el mismo contrato y cada servicio comprueba los permisos en el servidor. Caja mantiene el acceso de consulta al desactivarse. El control de permisos, auditoría y RLS no son módulos desactivables.
