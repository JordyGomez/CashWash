# Arquitectura y decisiones

## ADR 001: monolito modular

Un repositorio TypeScript con API Fastify y PostgreSQL. Fastify es la alternativa modular a NestJS elegida para reducir dependencias del núcleo inicial; Zod valida contratos y cada operación compone autenticación, permisos, licencia y transacción. Separar rutas y servicios por dominio cuando se incorporen órdenes y caja; app.ts contiene únicamente la plataforma inicial.

La interfaz web se construirá en apps/web (Next.js propuesto, todavía no creado). apps/bridge se reservará para el agente real cuando exista documentación homologada. No se crean aplicaciones vacías ni botones de módulos inexistentes. packages/config concentra branding y packages/shared los permisos y metadatos de módulos.

## ADR 002: SQL explícito y PostgreSQL

SQL parametrizado permite revisar políticas, bloqueos y restricciones sin comportamiento implícito del ORM. Esta fase usa una migración SQL transaccional y un registro de versiones. No hay ORM instalado; revaluar su utilidad cuando crezca el modelo, manteniendo las políticas y las transacciones de contexto.

El runtime PostgreSQL usa un rol sin SUPERUSER ni BYPASSRLS. Un usuario distinto aplica migraciones. PGlite ejecuta PostgreSQL en desarrollo y pruebas, con SET LOCAL ROLE no privilegiado; está prohibido como sustituto de la base en producción.

## ADR 003: seguridad antes de operaciones

Identidad global para login y sesiones; recursos empresariales bajo RLS. El tenant nace del usuario autenticado en el servidor. Un superadmin no hereda acceso a recursos de todos los negocios: puede modificar licencias mediante una ruta limitada, con MFA, tenant explícito y auditoría. La impersonación de soporte sigue sin implementarse.

## ADR 004: procesamiento futuro

Antes de pagos/fiscal: outbox transaccional, intenciones con idempotencia, workers con reintentos y almacenamiento privado por tenant. Redis no es requisito actual. Eventos SSE/WebSocket y propagación visual en vivo están pendientes; los permisos/licencias se vuelven a consultar en cada petición actual.

## Modalidades

Cloud e Integrated POS compartirán datos y API. El cambio de modalidad será una habilitación comercial y técnica, no una migración a otro sistema. Ninguna modalidad está terminada.

| Función | Cloud previsto | Integrated POS previsto | Entrega actual |
| --- | --- | --- | --- |
| Empresas, usuarios, sucursales y módulos | Sí | Sí | API funcional |
| Operación y caja manual | Sí | Sí | Fases 3–4 |
| DGII autorizado | Opcional | Opcional | No configurado |
| Terminales y conciliación | No obligatorias | Sí | Fase 7, bloqueada por requisitos externos |
| Bridge | No obligatorio | Requerido según proveedor | Diseño preliminar |
