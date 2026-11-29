# Pruebas y alcance de validación

~~~sh
npm run check
npm run test:postgres
npm run test:web
~~~

check ejecuta TypeScript estricto, pruebas con PGlite, compilación de API/Next.js con copia de migraciones y test:startup. test:postgres crea un contenedor efímero oficial PostgreSQL 17 y repite los escenarios con el controlador pg, rol de runtime sin bypass y pool real. Aplica la migración y permisos dos veces para comprobar repetibilidad. Los datos son exclusivamente de prueba y no se cargan en el servidor de desarrollo.

Cobertura actual: registro, sesión, caducidad, logout, Argon2id, TOTP con vector RFC 6238 y anti-replay, cifrado autenticado, RLS sin contexto y acceso cruzado, falsificación de tenant, roles ajenos, escalada de permisos, alcance de sucursal, contraseña inicial, reset/revocación, límites concurrentes, versión de configuración, módulos desactivados, licencia vencida/gracia/suspensión/reactivación, auditoría y bloqueo de integraciones no configuradas.

Las pruebas API usan inyección HTTP de Fastify sin sockets. test:startup ejecuta el servidor compilado en un directorio temporal, hace registro/login/consulta por HTTP real, reinicia el proceso y comprueba que empresa y sesión persisten; elimina sus datos al finalizar. Esto comprueba HTTP y persistencia; el navegador se valida por separado mediante test:web.

Las suites operativas verifican recepción anónima, placa normalizada, búsqueda/paginación, categorías y sucursales, rechazo de importes falsificados, idempotencia concurrente, duplicados activos, precios inmutables, contacto histórico del vehículo, asignación, permisos del lavador sin importes, transiciones simultáneas, estados esenciales, cancelación con motivo, entrega y alcance de sucursal. La prueba de migración abre una base 0.1 con datos/rol personalizado y la actualiza dos veces sin pérdida de registros o concesiones automáticas al rol personalizado.

No ejecutados porque sus funciones no existen: secuencias fiscales, pérdida de respuesta bancaria, DGII sin respuesta, Bridge desconectado, devoluciones bancarias integradas, exportaciones, notificaciones y modo offline. Deben añadirse junto al dominio correspondiente; no están deshabilitados ni se reportan como aprobados.

CI está definido para push/pull_request; un push correcto no prueba que GitHub Actions haya finalizado. Revisar su ejecución por separado.

Validación 0.3 del 2026-10-22: 39 verificaciones aprobadas tanto en npm test como en test:postgres; ninguna fallida, omitida o pendiente en esas ejecuciones. Las suites API usan PGlite en la primera ejecución y PostgreSQL 17 con pg en la segunda; la prueba de upgrade usa una base PGlite persistente temporal en ambas. Typecheck, build y smoke HTTP de registro, login, recepción con precios y persistencia de la orden tras reinicio aprobados. npm audit --omit=dev no reportó vulnerabilidades en las dependencias actuales de API y web. Esto no sustituye revisión de seguridad.

## Navegador

npm run test:web necesita el build de Next.js y Chromium. Usa el navegador del sistema si existe /usr/bin/chromium, un PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH explícito o el navegador instalado con npx playwright install chromium. CI instala Chromium con sus dependencias. Las tres pruebas end-to-end levantan Next.js en 3100 y una API PGlite temporal en 3101; se niegan a reutilizar servidores y eliminan la base al terminar.

El recorrido real registra una empresa, crea tarifas y un empleado, recibe y asigna un vehículo, cambia estados desde el móvil del lavador tras su cambio de contraseña, entrega como propietario y comprueba persistencia de sesión, aislamiento, ausencia de importes del lavador y de tokens accesibles a JavaScript. También verifica activación de módulos, persistencia del tema, feedback ante fallo de red y cierre de sesión. La segunda prueba rechaza orígenes ajenos/ausentes, tipo de contenido incorrecto, cuerpos grandes, rutas no permitidas y consultas sin sesión. La tercera prueba habilita cobros, abre una caja, registra un pago mixto con descuento y cambio, reembolsa sin modificar el recibo original, registra un gasto menor, cierra con diferencia y consulta reportes; también comprueba la adaptación móvil. Las capturas muestran datos de prueba y se guardan en test-results, ignorado por Git.

No equivalen a auditoría completa de accesibilidad, compatibilidad en todos los navegadores o carga. Los contratos fiscales/bancarios siguen sin implementarse ni probarse como si existieran.

Resultado de navegador 0.3 del 2026-10-22: 2 pruebas aprobadas, ninguna fallida, omitida ni pendiente en la ejecución final. El arranque de desarrollo de ambos procesos también se verificó con página HTTP 200 y contexto sin sesión HTTP 401.


## Validación 0.4

55 verificaciones aprobadas con PGlite y 55 con PostgreSQL 17, sin fallidas/omitidas/pendientes en las ejecuciones finales del 2026-10-22. Incluyen concurrencia de aperturas, mismo pago repetido, sobrepagos con claves distintas, cierre frente a cobro, descuentos/abonos por rol, cero/cortesía sin dinero ficticio, referencias inválidas, reembolsos duplicados, bloqueo de cancelación con pagos, caja ajena/cerrada, RLS, inmutabilidad, módulo desactivado, suspensión y reportes derivados del libro real.

El upgrade 0.1→0.4 y 0.3→0.4 se aplica dos veces sobre bases temporales persistentes. Conserva órdenes, precios históricos, permisos personalizados y contratación pagada; solo amplía billing en pruebas TRIAL y no lo activa. El smoke HTTP compilado guarda pago/cambio/caja, reinicia el proceso y repite la intención financiera sin generar otro recibo. Typecheck y build de ambas aplicaciones aprobados; npm audit --omit=dev reportó cero vulnerabilidades conocidas. Esto no equivale a auditoría independiente ni certificación fiscal/bancaria.

Navegador 0.4: 3 pruebas aprobadas en la ejecución final, sin fallidas, omitidas o pendientes. Arranque de desarrollo comprobado con API 0.4.0/esquema 3, web HTTP 200 y rutas privadas HTTP 401.

## Verificación 0.5

69 verificaciones aprobadas con PGlite y 69 con PostgreSQL 17: incluyen invitaciones con correo vinculado, caducidad, revocación y consumo concurrente; licencias aprobadas explícitamente; bloqueo de pruebas automáticas heredadas conservando datos y contratos; activación privada de fundadores con MFA y auditoría inmutable; cuotas independientes para cuentas e invitaciones válidas detrás del BFF.

Cuatro pruebas de navegador aprobadas, incluido el flujo fundador → MFA → invitación con licencia → activación empresarial → suspensión → bloqueo efectivo en la API. Typecheck, build, smoke de persistencia/reintento y prueba del runtime integrado de Vercel con PostgreSQL efímero aprobados. Las pruebas no usan la base de producción ni crean cuentas comerciales allí.

## Verificación 0.6

77 verificaciones aprobadas con PGlite y 77 con PostgreSQL 17. Se añaden condiciones comerciales de invitación/licencia, importes y monedas inválidos, compatibilidad de invitaciones anteriores, preservación al omitir commercial, actualización concurrente con una sola aprobación, auditoría before/after, paginación con desempate por ID y rechazo de cursores de otra empresa. Upgrade 0.5→0.6 y reapertura conservan vigencia, aprobación, módulos y auditoría sin asignar precios ficticios.

Typecheck, build, persistencia/reintento del servidor compilado y runtime integrado Vercel con PostgreSQL aprobados. Los cuatro recorridos de navegador quedan verificados; el flujo de fundador se amplía para registrar plan/precio, consultar Mi licencia y abrir condiciones anteriores del historial. Pruebas exclusivamente con datos efímeros.

## Verificación 0.7

85 verificaciones aprobadas con PGlite y 85 con PostgreSQL 17. Se añaden historial activo/entregado/cancelado, compatibilidad de paginación por ID, orden reciente sin pérdida de microsegundos/empates, fechas inclusivas en la zona del negocio, normalización y búsqueda parcial de placa, rechazo de entradas inválidas y cursores ajenos, permisos de sucursal/asignación y consulta con licencia suspendida. La API no devuelve importes al lavador y los eventos identifican a su actor.

Los cuatro recorridos de navegador están verificados: el flujo operativo consulta dos visitas del mismo vehículo con estados distintos, filtra placa/estado/fecha, abre el detalle histórico, limpia filtros y comprueba vista vacía y acceso móvil del lavador sin importes. Typecheck, build, persistencia/reintento compilado y runtime de Vercel con PostgreSQL efímero aprobados. No se usan datos de producción para pruebas.

## Verificación 0.8

94 verificaciones aprobadas con PGlite y 94 con PostgreSQL 17. Se comprueban áreas por empresa/sucursal, nombres únicos, paginación, reserva concurrente en recepción y reasignación, idempotencia sin doble ocupación, restricciones de capacidad y desactivación, snapshots al renombrar, permisos, auditoría, archivo y licencia suspendida. El upgrade persistente desde 0.7 conserva ubicaciones, precios, estados, versiones, historial y hash de idempotencia, y admite repetir una recepción anterior tras actualizar y reabrir.

Los cuatro recorridos de navegador están verificados; el operativo crea un área, la selecciona al recibir, mantiene la asignación de personal, entrega y comprueba liberación/desactivación. Typecheck, build, persistencia/reintento compilado y runtime integrado Vercel con PostgreSQL efímero aprobados. Datos de pruebas efímeros, separados de producción.

## Verificación del cobro manual (migración 007)

105 verificaciones aprobadas con PGlite, sin fallidas ni omitidas. Las 11 nuevas cubren vista previa sin escritura, renovación mensual, anual y personalizada con los meses sumados en la zona horaria del negocio, renovación desde hoy de una licencia vencida con escrituras restablecidas, repetición idempotente y conflicto de clave, versión obsoleta, licencia cancelada, validación de importes, medios, referencias y períodos, acceso exclusivo de superadmin, paginación por cursor, aislamiento por empresa e inmutabilidad frente a `UPDATE` y `DELETE`. La prueba de actualización exige ahora las versiones 1 a 7.

Los seis recorridos de navegador están verificados. El del fundador registra un pago desde `/superadmin`: revisa el período, confirma, comprueba que el dueño ve la licencia renovada, consulta la lista de pagos y el evento en el historial. `test:postgres` y `test:vercel` se ejecutan en CI con PostgreSQL 17. Datos exclusivamente efímeros.

## Verificación 0.9 (2026-11-08)

- `npm test`: 120 de 120 pruebas unitarias e integradas con PGlite, incluidas `tests/platform-commercial.test.ts` (altas, pruebas gratis, ciclos, próxima fecha de pago, permisos del precio, recordatorios sin duplicados con proveedor simulado en memoria, cancelación al pagar, reintentos, cron protegido, purga de sesiones, reparto exacto e inmutable, métricas y auditoría) y `tests/fiscal-terminals.test.ts` (e-NCF, RNC/cédula, timbre, servicios DGII, correo escapado, terminales sin cobro ni PAN, documentos fiscales sin aceptación falsa).
- `npm run test:web`: siete recorridos de navegador, incluido `tests/web/commercial.spec.ts` (crear mi empresa, prueba gratis, contrato trimestral con próxima fecha de pago, aviso discreto que no reaparece, empresa creada para cliente y activación de su acceso, pestañas del superadmin y ausencia de desplazamiento horizontal a 390 px).
- `npm run test:postgres`: 120 de 120 con PostgreSQL 17 efímero y rol sin bypass. `npm run check` (typecheck, pruebas, build y arranque compilado) y `npm run test:vercel` (runtime integrado con PostgreSQL efímero) aprobados.
- Ningún correo real se envió durante las pruebas: se usa un proveedor en memoria.

## Verificación de contraseñas y vigencia (migración 013, 0.14)

10 verificaciones nuevas en `tests/license-periods.test.ts`: suma de meses en hora local con meses cortos, bisiestos y cambio de día por zona horaria; invitación mensual que no guarda fecha y vence un mes después de la activación; trimestral y personalizada; días adicionales con versión, auditoría, licencia vencida y cancelada; renovación automática única ante cinco peticiones simultáneas y pago que cubre primero lo renovado; primera aprobación de una licencia nunca activada; contraseñas de 8 a 1024 caracteres sin truncado y mínimo de 15 para superadmin. La prueba de actualización exige las versiones 1 a 13. El recorrido de navegador del fundador comprueba la invitación sin fecha, la activación visible para el dueño, los días adicionales, los títulos del historial y que «Gestionar licencia» aparezca en pantalla en un teléfono tras desplazarse al final de la página.

## Verificación de segundo factor y límite de intentos (migración 014, 0.15)

Cinco verificaciones nuevas en `tests/superadmin-security.test.ts`:

- Un superadmin confirmado necesita su código y no puede reutilizarlo.
- Alta de un autenticador nuevo con clave cifrada y caducidad; la clave antigua no sirve y la auditoría registra `mfa.enrolled`.
- Cinco fallos bloquean la cuenta solo desde esa IP; desde otra IP la persona dueña entra.
- Veinte fallos bloquean la IP para cualquier cuenta.
- El rol de ejecución no puede editar `login_failures`.

Las pruebas de plataforma y del fundador ahora entran con código TOTP. La prueba de actualización exige las versiones 1 a 14. Resultado: `npm test` 140/140, `npm run typecheck`, `npm run build`, `npm run test:startup` y `npx playwright test` 9/9 aprobados.
