# Pruebas y alcance de validación

~~~sh
npm run check
npm run test:postgres
~~~

check ejecuta TypeScript estricto, pruebas con PGlite, compilación con copia de migraciones y test:startup. test:postgres crea un contenedor efímero oficial PostgreSQL 17 y repite los escenarios con el controlador pg, rol de runtime sin bypass y pool real. Aplica la migración y permisos dos veces para comprobar repetibilidad. Los datos son exclusivamente de prueba y no se cargan en el servidor de desarrollo.

Cobertura actual: registro, sesión, caducidad, logout, Argon2id, TOTP con vector RFC 6238 y anti-replay, cifrado autenticado, RLS sin contexto y acceso cruzado, falsificación de tenant, roles ajenos, escalada de permisos, alcance de sucursal, contraseña inicial, reset/revocación, límites concurrentes, versión de configuración, módulos desactivados, licencia vencida/gracia/suspensión/reactivación, auditoría y bloqueo de integraciones no configuradas.

Las pruebas API usan inyección HTTP de Fastify sin sockets. test:startup ejecuta el servidor compilado en un directorio temporal, hace registro/login/consulta por HTTP real, reinicia el proceso y comprueba que empresa y sesión persisten; elimina sus datos al finalizar. Esto no constituye una prueba de UI. No hay frontend ni end-to-end de navegador todavía.

Las suites operativas verifican recepción anónima, placa normalizada, búsqueda/paginación, categorías y sucursales, rechazo de importes falsificados, idempotencia concurrente, duplicados activos, precios inmutables, contacto histórico del vehículo, asignación, permisos del lavador sin importes, transiciones simultáneas, estados esenciales, cancelación con motivo, entrega y alcance de sucursal. La prueba de migración abre una base 0.1 con datos/rol personalizado y la actualiza dos veces sin pérdida de registros o concesiones automáticas al rol personalizado.

No ejecutados porque sus funciones no existen: cobro concurrente, secuencias fiscales, pérdida de respuesta bancaria, DGII sin respuesta, Bridge desconectado, devolución, arqueo, exportaciones, notificaciones y modo offline. Deben añadirse junto al dominio correspondiente; no están deshabilitados ni se reportan como aprobados.

CI está definido para push/pull_request; un push correcto no prueba que GitHub Actions haya finalizado. Revisar su ejecución por separado.

Validación 0.2 del 2026-10-22: 37 verificaciones aprobadas tanto en npm test como en test:postgres; ninguna fallida, omitida o pendiente en esas ejecuciones. Las suites API usan PGlite en la primera ejecución y PostgreSQL 17 con pg en la segunda; la prueba de upgrade usa una base PGlite persistente temporal en ambas. Typecheck, build y smoke HTTP de registro, login, recepción con precios y persistencia de la orden tras reinicio aprobados. La auditoría de dependencias de ejecución de 0.1 no reportó vulnerabilidades; 0.2 conserva las mismas dependencias. Esto no sustituye revisión de seguridad.
