# Pruebas y alcance de validación

~~~sh
npm run check
npm run test:postgres
~~~

check ejecuta TypeScript estricto, pruebas con PGlite, compilación con copia de migraciones y test:startup. test:postgres crea un contenedor efímero oficial PostgreSQL 17 y repite los escenarios con el controlador pg, rol de runtime sin bypass y pool real. Aplica la migración y permisos dos veces para comprobar repetibilidad. Los datos son exclusivamente de prueba y no se cargan en el servidor de desarrollo.

Cobertura actual: registro, sesión, caducidad, logout, Argon2id, TOTP con vector RFC 6238 y anti-replay, cifrado autenticado, RLS sin contexto y acceso cruzado, falsificación de tenant, roles ajenos, escalada de permisos, alcance de sucursal, contraseña inicial, reset/revocación, límites concurrentes, versión de configuración, módulos desactivados, licencia vencida/gracia/suspensión/reactivación, auditoría y bloqueo de integraciones no configuradas.

Las pruebas API usan inyección HTTP de Fastify sin sockets. test:startup ejecuta el servidor compilado en un directorio temporal, hace registro/login/consulta por HTTP real, reinicia el proceso y comprueba que empresa y sesión persisten; elimina sus datos al finalizar. Esto no constituye una prueba de UI. No hay frontend ni end-to-end de navegador todavía.

No ejecutados porque sus funciones no existen: cobro concurrente, secuencias fiscales, pérdida de respuesta bancaria, DGII sin respuesta, Bridge desconectado, devolución, arqueo, entrega de vehículo, exportaciones, notificaciones y modo offline. Deben añadirse junto al dominio correspondiente; no están deshabilitados ni se reportan como aprobados.

CI está definido para push/pull_request; un push correcto no prueba que GitHub Actions haya finalizado. Revisar su ejecución por separado.

Validación local del 2026-10-22: 21 pruebas aprobadas con PGlite y las mismas 21 con PostgreSQL 17; ninguna fallida, omitida o pendiente en esas ejecuciones. Typecheck y build aprobados. Smoke HTTP de registro, login, lectura y persistencia tras reinicio aprobado. Arranque de npm run dev comprobado mediante /health y branding real. npm audit --omit=dev no reportó vulnerabilidades conocidas en ese momento; no sustituye revisión de seguridad.
