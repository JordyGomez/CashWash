# Colaboración

Responsables: Yordi Lewis y Yordi Gómez. Antes de editar, revisar git status, obtener origin/main y comprobar los cambios recientes. Preservar archivos locales ajenos. Cada tarea cloud ya tiene aislamiento: usar el checkout existente y no crear worktrees salvo solicitud expresa.

Trabajar en ramas pequeñas por módulo; describir las decisiones y ejecutar npm run check. Los cambios de persistencia, RLS o concurrencia también requieren npm run test:postgres. CI repite ambos. Las credenciales de las pruebas son efímeras; nunca utilizar entornos fiscales, bancarios o bases de producción.

Preferir pull requests revisados por el otro responsable. Una instrucción explícita de subir a main permite push normal tras validar y comprobar divergencias. Nunca force push ni reset de trabajo ajeno. Esta entrega se desarrolla en feat/platform-foundation; la integración directa a main fue solicitada por el propietario.

La entrega actual afecta apps/api, packages/config, packages/shared, scripts, tests y docs. El siguiente trabajo de interfaz y operación debe partir de estas APIs, conservar las políticas RLS y acordar los contratos para evitar implementaciones duplicadas.

Usar TypeScript estricto, validación Zod en el borde, SQL parametrizado y migraciones transaccionales versionadas. No cambiar migraciones ya publicadas: añadir otra y extender el migrador. Mantener documentos de estado honestos: una interfaz de integración no equivale a una integración certificada.

Antes de integrar: revisar autorización de cada ruta, aislamiento por empresa/sucursal, transacciones, errores, pruebas y límites de los módulos. Los datos fiscales emitidos y auditorías no deben poder reescribirse.
