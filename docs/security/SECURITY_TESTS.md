# Pruebas de seguridad — 0.15.0 (2026-11-29)

Todas se ejecutaron con datos ficticios y bases efímeras (PGlite, PostgreSQL 17 en Docker). No se atacó producción ni servicios externos.

## Ejecuciones completas

| Comando | Resultado |
| --- | --- |
| `npm run check` (tipos, 145 pruebas, build de API y web, arranque compilado) | 145/145, build correcto, smoke aprobado |
| `npm run test:postgres` (PostgreSQL 17, rol `cashwash_runtime` sin BYPASSRLS) | 145/145 |
| `npm run test:vercel` (runtime integrado de Vercel con PostgreSQL) | Aprobado |
| `npx playwright test` (Chromium real) | 11/11 |
| `npm run security` (secretos en archivos e historial + `npm audit`) | Sin hallazgos; 0 vulnerabilidades |
| Actualización 13→14 sobre una base con datos (script de producción 0.15) | Mismas filas; segunda ejecución rechazada; sesión previa válida; `/health` 0.15.0/14 |

## Pruebas adversariales (`tests/security-hardening.test.ts`)

| Prueba | Ataque simulado | Esperado | Obtenido |
| --- | --- | --- | --- |
| IDOR/BOLA | La empresa B pide orden, historial, sucursal y cobro de A por su id | 403/404 sin datos de A | 403/404; ningún nombre, placa ni servicio de A en la respuesta |
| IDOR en escritura | B modifica vehículo, servicio y estado de orden de A, y crea una orden con vehículo de A | Rechazo | 400/403/404 en todos los casos |
| Listados | B lista clientes, vehículos, servicios, empleados y auditoría | Sin datos de A | Sin coincidencias |
| Control positivo | A consulta su propia orden | 200 | 200 |
| Asignación masiva | `tenantId`, `tenant_id`, `system_role`, `totalMinor` en el cuerpo | 400 | 400 |
| Permiso inexistente | Rol con `platform.admin` | 400 | 400 |
| Inyección SQL | `' OR 1=1 --`, `DROP TABLE`, `UNION SELECT password_hash` en búsquedas | Texto inofensivo, sin 500 ni hashes | 200/400; la tabla sigue existiendo; sin hashes |
| BFLA | Dueño llama a 6 rutas de superadmin y cambia su propia licencia | 403 | 403 |
| Cron | Secreto adivinado | 404 | 404 |
| RLS global | En contexto de A se consultan o actualizan usuarios de B directamente en SQL | 0 filas | 0 filas; la actualización no afecta nada |
| Mínimo privilegio | DELETE en 8 tablas de negocio con el rol de runtime | `permission denied` | `permission denied` (PGlite y PostgreSQL 17) |
| Registro inalterable | UPDATE en `security_events` | Rechazo | Rechazado |
| Enumeración | 5 fallos con cuenta real y con correo inexistente | Mismas respuestas | Cuerpos idénticos en las 5 respuestas; ambos 429 en el 6.º intento |
| Fuerza bruta | 6.º intento, incluso con la contraseña correcta | 429 con `Retry-After` | 429; otra cuenta sigue entrando (200) |
| Persistencia | Estado del bloqueo | En la base, no en memoria | `auth_throttle.locked_until > now()` |
| IP falsificada | `X-Forwarded-For: 1.2.3.4` desde 10.202.2.2 | Se ignora | El evento guarda el hash de 10.202.2.2 |
| IP desde el BFF | `X-Forwarded-For` desde loopback | Se respeta | El evento guarda el hash de la IP indicada |
| Fugas en registros | Contraseñas o tokens en `security_events` | Ninguno | Ninguno |
| Inactividad | Sesión sin uso durante 3 h (dueño) y 31 min (superadmin) | 401 | 401 |
| Contraseña débil | `password123` al cambiar la contraseña | 400 WEAK_PASSWORD | 400 WEAK_PASSWORD |
| Sesión robada | 5 contraseñas actuales erróneas y luego la correcta | 401 ×5, después 429 | 401 ×5, 429 |
| Token inventado | 43 caracteres con formato válido | 401 | 401 |
| Errores | Id no válido | 400 sin pila ni SQL y con `x-request-id` | Correcto |
| Política de contraseñas | Comunes, repetitivas, iguales al correo o al negocio; frase propia | Rechazo / aceptación | Correcto |

Pruebas que ya existían y siguen pasando:
- aislamiento por empresa y sucursal;
- concurrencia de órdenes y cobros;
- idempotencia y repetición;
- precios inventados rechazados;
- límites de licencia;
- escalada de roles;
- CSRF y rutas arbitrarias en el BFF;
- tamaños de cuerpo;
- inmutabilidad de recibos, cierres y auditorías;
- modo soporte;
- eliminación de empresas.

Una prueba anterior se actualizó: `tests/onboarding.test.ts` comprobaba la cuota compartida que causaba la enumeración (V-03). Ahora comprueba que cada correo tiene su propia cuota y que el bloqueo responde 429 con `Retry-After`.

## Pruebas de navegador (`tests/web/security.spec.ts`)

| Prueba | Esperado | Obtenido |
| --- | --- | --- |
| Cabeceras | CSP con `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`; `X-Frame-Options: DENY`; `nosniff`; `Referrer-Policy`; COOP; Permissions-Policy; sin `X-Powered-By` | Correcto |
| CSP en uso real | Alta, login y recorrido por Servicios, Equipo, Caja, Configuración, `/superadmin` y `/terminos` sin mensajes «Refused to…» | 0 violaciones |
| Cookie de sesión | HttpOnly, SameSite=Lax, invisible para `document.cookie` | Correcto |
| API | `Cache-Control: no-store` | Correcto |
| CSRF | POST con `Origin` ajeno | 403 |
| Contraseña común | `password123` al registrarse | 400 WEAK_PASSWORD |
| Login | Correo inexistente | Mismo cuerpo que una contraseña errónea |

## Controles de control (que las pruebas sí detectan fallos)

- Escáner de secretos: un archivo temporal con una clave falsa de Resend hizo fallar el escaneo (código 1). El archivo se borró.
- Build con Next 16.4.2: el propio Next.js se negó a construir (`SecurityFatalError`). Esto confirmó la gravedad de V-01 antes de actualizar.

## No ejecutado (con motivo)

- **Pruebas sobre producción:** prohibidas por la misión. Solo se leyeron cabeceras y la configuración (sin valores secretos).
- **Subida de archivos, EXIF y SSRF:** no existen esas funciones (ver auditoría).
- **Webhooks de pago:** no hay webhooks entrantes.
- **IA:** CashWash no usa inteligencia artificial.
- **`npm audit signatures`:** este entorno no puede descargar las claves del registro. Se ejecuta en CI (GitHub Actions).
