# Arquitectura y decisiones

## ADR 001: monolito modular

Un repositorio TypeScript con API Fastify y PostgreSQL. Fastify es la alternativa modular a NestJS elegida para reducir dependencias del núcleo inicial; Zod valida contratos y cada operación compone autenticación, permisos, licencia y transacción. Separar rutas y servicios por dominio cuando se incorporen órdenes y caja; app.ts contiene únicamente la plataforma inicial.

La interfaz web vive en apps/web con Next.js/React y BFF en el mismo origen. El navegador usa una cookie HttpOnly y el BFF intercambia el token con la API interna. Los workspaces comparten branding y contratos sin duplicarlos. apps/bridge se reservará para el agente real cuando exista documentación homologada. No se crean aplicaciones vacías ni botones de módulos inexistentes. packages/config concentra branding; packages/shared contiene permisos, módulos y reglas de estados. operations.ts separa las rutas operativas de la plataforma y reutiliza contratos de contexto/autorización tipados.

## ADR 002: SQL explícito y PostgreSQL

SQL parametrizado permite revisar políticas, bloqueos y restricciones sin comportamiento implícito del ORM. Las migraciones se aplican en orden bajo transacción; PostgreSQL serializa migradores con advisory lock. Se comprueba que el esquema coincida con la versión de la API. No hay ORM instalado; revaluar su utilidad cuando crezca el modelo, manteniendo políticas y transacciones de contexto.

El runtime PostgreSQL usa un rol sin SUPERUSER ni BYPASSRLS. Un usuario distinto aplica migraciones. PGlite ejecuta PostgreSQL en desarrollo y pruebas, con SET LOCAL ROLE no privilegiado; está prohibido como sustituto de la base en producción.

## ADR 003: seguridad antes de operaciones

Identidad global para login y sesiones; recursos empresariales bajo RLS. El tenant nace del usuario autenticado en el servidor. Un superadmin no hereda acceso a recursos de todos los negocios: puede modificar licencias mediante una ruta limitada, con MFA, tenant explícito y auditoría. La impersonación de soporte sigue sin implementarse.

## ADR 004: procesamiento futuro

Antes de pagos/fiscal: outbox transaccional, intenciones con idempotencia, workers con reintentos y almacenamiento privado por tenant. Redis no es requisito actual. Eventos SSE/WebSocket y propagación visual en vivo están pendientes; los permisos/licencias se vuelven a consultar en cada petición actual.

## Modalidades

Cloud e Integrated POS compartirán datos y API. El cambio de modalidad será una habilitación comercial y técnica, no una migración a otro sistema. Ninguna modalidad está terminada.

| Función | Cloud previsto | Integrated POS previsto | Entrega actual |
| --- | --- | --- | --- |
| Empresas, usuarios, sucursales y módulos | Sí | Sí | API e interfaz funcionales |
| Clientes, catálogo, recepción y órdenes | Sí | Sí | API e interfaz operativas |
| Caja y pagos manuales | Sí | Sí | Web/API 0.4 con recibos internos |
| DGII autorizado | Opcional | Opcional | No configurado |
| Terminales y conciliación | No obligatorias | Sí | Fase 7, bloqueada por requisitos externos |
| Bridge | No obligatorio | Requerido según proveedor | Diseño preliminar |

## ADR 005: libro financiero interno

La cuenta de una orden se fija con el primer recibo usando sus líneas históricas. Cobros y devoluciones son eventos append-only, cada uno vinculado a un turno de su sucursal. Los medios externos son anotaciones manuales, sin adaptadores bancarios. El cierre conserva un snapshot del efectivo esperado y contado; las referencias compuestas, índices únicos, bloqueos transaccionales y claves idempotentes protegen las invariantes. No se denomina factura fiscal a la cuenta ni a su recibo. Ver docs/caja-cobros.md.
