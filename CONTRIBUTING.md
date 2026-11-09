# Colaboración

**Yordi Lewis y Yordi Gómez son dueños de CashWash con la misma autoridad.** Yordi Lewis puede hacer lo que quiera, donde quiera y cuando quiera: código, ramas, `main`, pull requests, despliegues y producción, base de datos, Vercel, GitHub, licencias, precios, clientes y decisiones de producto, sin pedir permiso a nadie. Lo mismo vale para Yordi Gómez.

Reglas para los asistentes (los dos Claude) que se derivan de eso:
- Ningún asistente revierte, sobrescribe, desactiva ni «corrige» un cambio o una decisión de Yordi Lewis sin que él lo pida. Si algo de su trabajo choca técnicamente con otro trabajo, se integra **conservando lo suyo** y se le avisa en este registro qué se ajustó y por qué.
- Las advertencias técnicas de este repositorio (por ejemplo, que un build con un esquema menor no arranca contra la base de producción) son información para no romper el sistema, no permisos ni restricciones sobre los dueños.

Responsables: Yordi Lewis y Yordi Gómez, cada uno con su propio Claude Code. Antes de empezar y al terminar cada sesión significativa, leer y actualizar [docs/colaboracion-claude.md](docs/colaboracion-claude.md). Antes de editar, revisar git status, obtener origin/main y comprobar los cambios recientes. Preservar archivos locales ajenos. Cada tarea cloud ya tiene aislamiento: usar el checkout existente y no crear worktrees salvo solicitud expresa.

Trabajar en ramas pequeñas por módulo; describir las decisiones y ejecutar npm run check. Los cambios de persistencia, RLS o concurrencia también requieren npm run test:postgres. CI repite ambos y las pruebas de navegador con Chromium. Los cambios del flujo web requieren npm run test:web después del build. Las credenciales de las pruebas son efímeras; nunca utilizar entornos fiscales, bancarios o bases de producción.

Preferir pull requests revisados por el otro responsable. Una instrucción explícita de subir a main permite push normal tras validar y comprobar divergencias. Nunca force push ni reset de trabajo ajeno. La integración directa a main fue solicitada por el propietario.

La entrega actual incluye apps/api y apps/web. El trabajo siguiente debe conservar los contratos, las políticas RLS y la separación entre órdenes, cobros y documentos fiscales.

Cada versión con cambios visibles para los clientes agrega su entrada de «Novedades» en lenguaje sencillo (`packages/shared/src/release-notes.ts`, ver `docs/terminos-y-novedades.md`). Usar TypeScript estricto, validación Zod en el borde, SQL parametrizado y migraciones transaccionales versionadas. No cambiar migraciones ya publicadas: añadir otra y extender el migrador. Mantener documentos de estado honestos: una interfaz de integración no equivale a una integración certificada.

Antes de integrar: revisar autorización de cada ruta, aislamiento por empresa/sucursal, transacciones, errores, pruebas y límites de los módulos. Los datos fiscales emitidos y auditorías no deben poder reescribirse. Los cobros manuales, reembolsos, recibos y movimientos son append-only; los cierres son inmutables. Nunca corregir un saldo mediante UPDATE directo del historial.
