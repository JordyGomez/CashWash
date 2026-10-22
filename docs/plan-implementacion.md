# Plan de implementación y estado

## Entrega 0.1.0

Fase 1: repositorio inspeccionado, arquitectura, modelo inicial, roles, RLS, decisiones, CI y documentación creados. Investigación operativa preliminar; comparación de mercado y normativa oficial pendiente por política de red. Fase 1 no se declara cerrada.

Fase 2: base de API ejecutable para autenticación, empresas, sucursales, roles, empleados, módulos, licencias y configuración. Superadmin con TOTP y aprovisionamiento explícito; ruta limitada de licencia auditada. Sin interfaz web, enrollment/recovery de MFA completo, panel global de empresas, soporte temporal o sincronización visual en vivo. Fase 2 no se declara completa ni comercializable.

## Próximos incrementos

1. Habilitar consultas a fuentes y completar investigación con evidencia; revisar arquitectura y modelo con ambos responsables.
2. Diseñar la interfaz española accesible y responsiva; acordar referencia visual y construir apps/web sobre los contratos actuales. Añadir invitaciones, recuperación segura, MFA enrollment/recovery y revisión de identidad global.
3. Fase 3: clientes, vehículos, catálogo/precios por categoría/sucursal, órdenes y transiciones versionadas, asignación, tablero operativo y outbox/eventos por tenant.
4. Fase 4: caja, líneas históricas, pagos manuales, idempotencia financiera, recibos internos, descuentos autorizados, arqueo y reportes.
5. Fase 5: inventario operativo/comercial, bebidas, membresías, reservas, inspecciones y comisiones, cada uno con dependencias, datos y pruebas reales.
6. Fase 6: motor fiscal tras validar documentación oficial, secuencias, XML, firma, proveedores, certificación y contingencias.
7. Fase 7: intenciones de pago, adaptadores autorizados CardNET/AZUL, Bridge, reversos y conciliación.
8. Fase 8: planes comerciales, soporte, backups/restauración, observabilidad, revisión de seguridad y despliegue autorizado.

## Revisión para el otro colaborador

Revisar el almacén global de autenticación frente a recursos con RLS, scopes de sucursal, mínimos de permisos, bloqueo de licencia, estrategia de cambios de esquema y límites iniciales de prueba. Confirmar si Fastify/SQL explícito se conserva antes de sumar el frontend. No hay implementaciones previas sustituidas: main contenía únicamente README.

No construir adaptadores bancarios basados en supuestos ni presentar resultados de pruebas como autorización externa.
