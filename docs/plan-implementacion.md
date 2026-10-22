# Plan de implementación y estado

## Entrega 0.1.0

Fase 1: repositorio inspeccionado, arquitectura, modelo inicial, roles, RLS, decisiones, CI y documentación creados. Investigación operativa preliminar; comparación de mercado y normativa oficial pendiente por política de red. Fase 1 no se declara cerrada.

Fase 2: base de API ejecutable para autenticación, empresas, sucursales, roles, empleados, módulos, licencias y configuración. Superadmin con TOTP y aprovisionamiento explícito; ruta limitada de licencia auditada. Sin interfaz web, enrollment/recovery de MFA completo, panel global de empresas, soporte temporal o sincronización visual en vivo. Fase 2 no se declara completa ni comercializable.

## Entrega 0.2.0

Implementada la base API de fase 3: clientes rápidos, vehículos con placa opcional, catálogo/tarifas por sucursal/categoría, cotización del servidor, recepción idempotente, órdenes con precios históricos, asignación, flujo de etapas, transiciones versionadas e historial. Tablero HTTP con datos reales, no una interfaz Kanban. Un lavador solo accede a sus asignaciones sin importes. Se verifican concurrencia, empresas y sucursales aisladas y migración de 0.1.

Investigación ampliada con páginas oficiales accesibles de Washify/Patheon (DRB), EverWash y AZUL. CardNET entrega un desafío de seguridad en lugar de la guía; DGII mantiene acceso denegado. No se considera cerrada la investigación normativa ni la certificación.

37 verificaciones aprobadas en las ejecuciones con PGlite y PostgreSQL; build y smoke HTTP con recepción/persistencia aprobados. No se completó fase 3: faltan frontend, sincronización push, equipos/bahías configurables, paquetes, descuentos, campos y estados arbitrarios e inspecciones.

## Próximos incrementos

1. Obtener documentación oficial legible de DGII/CardNET y completar investigación con evidencia; revisar arquitectura y modelo con ambos responsables. AZUL ya ofrece información comercial accesible, pero no se obtuvo contrato de integración.
2. Diseñar la interfaz española accesible y responsiva; acordar referencia visual y construir apps/web sobre los contratos actuales. Añadir invitaciones, recuperación segura, MFA enrollment/recovery y revisión de identidad global.
3. Fase 3 restante: frontend de recepción/tablero, bahías y equipos configurables, precios/paquetes avanzados y outbox/eventos por tenant. Los contratos base de clientes, catálogo y órdenes ya están implementados.
4. Fase 4: caja, líneas históricas, pagos manuales, idempotencia financiera, recibos internos, descuentos autorizados, arqueo y reportes.
5. Fase 5: inventario operativo/comercial, bebidas, membresías, reservas, inspecciones y comisiones, cada uno con dependencias, datos y pruebas reales.
6. Fase 6: motor fiscal tras validar documentación oficial, secuencias, XML, firma, proveedores, certificación y contingencias.
7. Fase 7: intenciones de pago, adaptadores autorizados CardNET/AZUL, Bridge, reversos y conciliación.
8. Fase 8: planes comerciales, soporte, backups/restauración, observabilidad, revisión de seguridad y despliegue autorizado.

## Revisión para el otro colaborador

Revisar el almacén global de autenticación frente a recursos con RLS, scopes de sucursal, mínimos de permisos, bloqueo de licencia y límites iniciales de prueba. Para 0.2, revisar migrador ordenado, backfill de roles de sistema, líneas históricas inmutables, idempotencia y tabla de transiciones. El estado entregado es operativo: no equivale a pagado. Los roles personalizados no reciben permisos nuevos automáticamente. No hay implementaciones previas sustituidas: main contenía únicamente README.

No construir adaptadores bancarios basados en supuestos ni presentar resultados de pruebas como autorización externa.
