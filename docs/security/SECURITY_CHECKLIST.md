# Lista de controles de seguridad — 0.16.0 (2026-11-29)

Estados:
- **IMPLEMENTADO Y VERIFICADO:** hay una prueba que lo demuestra (ver `SECURITY_TESTS.md`).
- **IMPLEMENTADO, PENDIENTE DE VERIFICACIÓN.**
- **PENDIENTE.**
- **BLOQUEADO:** depende de algo externo.
- **NO APLICA.**

En la columna «Estado», «VERIFICADO» abrevia «IMPLEMENTADO Y VERIFICADO».

## 4. Vulnerabilidades web

| Control | Estado | Evidencia o justificación |
| --- | --- | --- |
| SQL Injection | VERIFICADO | Consultas parametrizadas; `security-hardening.test.ts` (inyección SQL) |
| NoSQL Injection | NO APLICA | No hay bases NoSQL |
| XSS | VERIFICADO | React escapa todo, sin `innerHTML`, correos escapados; CSP `default-src 'self'` (`security.spec.ts`) |
| CSRF | VERIFICADO | `Origin` exacto y `Sec-Fetch-Site` en el BFF; SameSite=Lax (`security.spec.ts`, `workflow.spec.ts`) |
| SSRF | NO APLICA | El servidor no pide URLs del usuario; única salida a `api.resend.com` fija, `redirect: 'error'`, tiempo límite 10 s |
| RCE / Command Injection | VERIFICADO (revisión) | Sin `exec`, `eval`, `child_process` ni plantillas en el código de la aplicación |
| Broken Access Control / IDOR / BOLA | VERIFICADO | RLS forzada en 38 tablas; `security-hardening.test.ts` (IDOR lectura/escritura, listados) |
| BFLA | VERIFICADO | Rutas de plataforma 403 para dueños (`security-hardening.test.ts`) |
| Broken Authentication | VERIFICADO | Argon2id, bloqueo persistente, sesiones con inactividad (`security-hardening.test.ts`) |
| Mass Assignment | VERIFICADO | Zod `.strict()` en todos los esquemas; campos extra 400 |
| Path / Directory Traversal, LFI, RFI | NO APLICA | No se leen archivos por nombre del usuario; el BFF acepta solo segmentos `[a-z0-9_-]` |
| XXE | NO APLICA | No se procesa XML |
| Open Redirect | VERIFICADO (revisión) | Redirecciones solo a `/` y `/superadmin` fijos |
| Clickjacking | VERIFICADO | `X-Frame-Options: DENY` y `frame-ancestors 'none'` |
| Prototype Pollution | VERIFICADO (revisión) | Fastify rechaza `__proto__`; Zod estricto crea objetos nuevos |
| Insecure Deserialization | NO APLICA | Solo JSON a datos planos |
| Session Hijacking / Fixation | VERIFICADO | Token aleatorio emitido por el servidor en cada login, cookie HttpOnly, inactividad |
| Credential Stuffing / Fuerza bruta | VERIFICADO | `login_failures` (5 por cuenta e IP, 20 por IP) y `auth_throttle` en el cambio de contraseña |
| Enumeración de usuarios | VERIFICADO | Respuestas y bloqueos idénticos (`security-hardening.test.ts`, `security.spec.ts`) |
| Manipulación de parámetros, precios y totales | VERIFICADO | Precios del catálogo del servidor; `totalMinor` rechazado; pruebas de cotización existentes |
| Condiciones de carrera | VERIFICADO | `FOR UPDATE` y versión optimista; pruebas de concurrencia existentes |
| Ataques de repetición | VERIFICADO | Idempotency-Key en cobros, reembolsos y pagos de suscripción (pruebas existentes) |
| Abuso de API / DoS de aplicación | IMPLEMENTADO, PENDIENTE DE VERIFICACIÓN | Límite de cuerpo 32 KiB, paginación máxima 100, 100 peticiones/min (en memoria). Recomendación: firewall de Vercel |
| Exposición de información | VERIFICADO | Errores genéricos con `requestId`; sin pila ni SQL |
| Lógica de negocio | VERIFICADO | Licencias, descuentos y cierres validados en servidor (pruebas existentes) |
| Manipulación de cookies, tokens y cabeceras | VERIFICADO | `X-Forwarded-For` solo desde loopback; tokens inventados 401 |

## 5. API

| Control | Estado | Evidencia |
| --- | --- | --- |
| Autenticación en recursos privados | VERIFICADO | BFF exige cookie; API 401 sin token |
| Autorización por operación | VERIFICADO | `tenantAction(permission)` en cada ruta |
| Validación por esquemas | VERIFICADO | Zod en cuerpos, consultas y parámetros |
| Rate limiting | VERIFICADO | Persistente en accesos; en memoria en el resto |
| Límites de tamaño | VERIFICADO | 32 KiB en BFF y API (`workflow.spec.ts`) |
| Anti-enumeración de recursos | VERIFICADO | UUID aleatorios; 404 uniforme fuera del alcance |
| CORS restrictivo | VERIFICADO | Sin cabeceras CORS: solo mismo origen; la API no se expone en Vercel |
| Validación y expiración de tokens | VERIFICADO | Hash de sesión, `expires_at`, inactividad |
| Propiedad de recursos | VERIFICADO | RLS + filtros por sucursal |
| Idempotencia en operaciones críticas | VERIFICADO | Pruebas de cobro y pago de suscripción |
| No confiar en roles, precios ni licencias del cliente | VERIFICADO | El servidor los lee de la base |

## 6. Aislamiento entre empresas

| Control | Estado | Evidencia |
| --- | --- | --- |
| RLS en todas las tablas con `tenant_id` | VERIFICADO | Migración 015 completa las 5 que faltaban; prueba RLS global |
| `tenant_id` nunca tomado del cliente | VERIFICADO | Se usa el de la sesión; `tenantId` en el cuerpo → 400 |
| Búsquedas, exportaciones y trabajos en segundo plano | VERIFICADO | Trabajos recorren empresa por empresa con su contexto RLS; el archivo de eliminación es solo superadmin |
| Caché | VERIFICADO | `Cache-Control: no-store` en `/api/*`; sin caché compartida |
| Funciones RPC, tiempo real, almacenamiento | NO APLICA | No existen |
| Cambiar un id en el navegador no da acceso | VERIFICADO | IDOR en `security-hardening.test.ts` y `workflow.spec.ts` |

## 7. Autenticación y contraseñas

| Control | Estado | Evidencia o justificación |
| --- | --- | --- |
| Argon2id con sal | VERIFICADO | `@node-rs/argon2`, 19 MiB, t=2 |
| Fuerza bruta y stuffing, retrasos progresivos | VERIFICADO | `auth_throttle` |
| Detección de anomalías | IMPLEMENTADO, PENDIENTE DE VERIFICACIÓN | Eventos en `security_events` visibles en `/superadmin`; sin alertas automáticas (no hay canal configurado) |
| Contraseñas comunes o comprometidas | VERIFICADO (comunes) / PENDIENTE (comprometidas) | Lista local; la consulta a bases de filtraciones (HIBP) enviaría datos a un tercero y no se activó sin autorización |
| Compatibilidad con gestores, sin truncado | VERIFICADO | Hasta 1024 caracteres, sin reglas de composición; prueba de no truncado existente |
| MFA obligatorio para superadmin | VERIFICADO | Reactivado por Yordi Lewis en 0.15 (PR #4): TOTP obligatorio, protección contra reutilizar un código, alta guiada (`superadmin-security.test.ts`) |
| MFA para roles sensibles y recuperación de MFA | PENDIENTE | Dueños de empresa sin MFA. Sin códigos de recuperación: si un fundador pierde su autenticador, el otro fundador o el aprovisionamiento lo restablecen |
| Configuración que no puede bajar los mínimos | VERIFICADO | Mínimos en código compartido (8 / 15 superadmin), no configurables |
| Contraseñas nunca en claro ni en registros | VERIFICADO | Logger con redacción; eventos sin contraseñas (prueba) |

## 8. Recuperación de contraseñas

| Control | Estado | Justificación |
| --- | --- | --- |
| «Olvidé mi contraseña» con token seguro | NO APLICA hoy / PENDIENTE | La función no existe. Los empleados los restablece su dueño (contraseña temporal + cambio obligatorio + revocación de sesiones). Los códigos de acceso de dueño tienen 256 bits, un solo uso, 48 h y solo hash en base. Crear el autoservicio requiere el proveedor de correo; requisitos en `SECURITY_DEPLOYMENT.md` |

## 9. Sesiones

| Control | Estado | Evidencia |
| --- | --- | --- |
| Expiración absoluta (8 h) y por inactividad (30 min / 2 h) | VERIFICADO | `security-hardening.test.ts` |
| Nuevo token en cada login | VERIFICADO | `newToken()` en cada login |
| Cierre de sesión real | VERIFICADO | Borra la fila (pruebas existentes) |
| Revocar al cambiar contraseña, suspender o restablecer | VERIFICADO | Pruebas existentes; cuenta inactiva → 401 |
| Revocar al retirar permisos | VERIFICADO | Los permisos se leen en cada petición: efecto inmediato |
| Cookies HttpOnly, Secure, SameSite=Lax, Path=/ | VERIFICADO | `security.spec.ts`. Domain no se fija (solo el host exacto) |
| Tokens de renovación | NO APLICA | No se usan refresh tokens |

## 10. Roles y superadministradores

| Control | Estado | Evidencia o justificación |
| --- | --- | --- |
| Nadie se otorga permisos ni el rol OWNER | VERIFICADO | `ROLE_ESCALATION` (pruebas existentes) |
| Dueño no puede volverse superadmin ni cambiar su licencia | VERIFICADO | BFLA en `security-hardening.test.ts` |
| Usuario suspendido sin acceso | VERIFICADO | `u.active` en cada petición |
| Cambios de roles auditados | VERIFICADO | `role.created`, `employee.*` en `audit_events` |
| Reautenticación en acciones críticas | IMPLEMENTADO, PENDIENTE DE VERIFICACIÓN | Cambio de contraseña exige la actual. Eliminar una empresa exige el nombre exacto y doble confirmación. Sin reautenticación con contraseña en acciones de plataforma |
| Ninguna clave privilegiada en el navegador | VERIFICADO | Sin `NEXT_PUBLIC_*`; tokens solo en cookies HttpOnly |

## 11. Base de datos

| Control | Estado | Evidencia o justificación |
| --- | --- | --- |
| Parametrización, integridad, transacciones | VERIFICADO | Revisión y pruebas |
| Permisos mínimos | VERIFICADO | DELETE revocado (prueba en PostgreSQL 17 real) |
| Cifrado en tránsito | VERIFICADO | Producción `verify-full` + channel binding; el código lo exige |
| Cifrado en reposo | NO APLICA (proveedor) | Neon cifra el almacenamiento; no hay control propio adicional |
| Auditoría de operaciones sensibles | VERIFICADO | `audit_events`, `platform_audit_events`, `security_events` append-only |
| Protección contra borrado | VERIFICADO | Triggers de inmutabilidad, empresas que no se borran, DELETE revocado |
| Copias de seguridad verificables | IMPLEMENTADO, PENDIENTE DE VERIFICACIÓN | Copia JSON antes de cada actualización. Neon ofrece restauración puntual (comprobar el plan) |
| Migraciones sin pérdida de datos | VERIFICADO | 014 solo añade; probada sobre una base con datos |

## 12–14. Archivos, EXIF y SSRF

**NO APLICA:** CashWash no acepta archivos, fotos ni URLs. Si se añaden en el futuro, aplicar los requisitos de las secciones 12–14 de la misión: almacenamiento privado, URLs firmadas, firma MIME, eliminación de EXIF, lista de destinos y bloqueo de redes internas.

## 15. Secretos

| Control | Estado | Evidencia |
| --- | --- | --- |
| Sin secretos en código, frontend ni historial | VERIFICADO | `scan-secrets.mjs --history` y control positivo |
| Variables privadas | VERIFICADO | Sin `NEXT_PUBLIC_*`; source maps de navegador desactivados (predeterminado de Next) |
| Rotación de credenciales expuestas | NO APLICA | No se encontró ninguna expuesta |
| Credenciales de propietario fuera del runtime | PENDIENTE | V-12, configuración externa |

## 16. Cabeceras y HTTPS

| Control | Estado | Evidencia |
| --- | --- | --- |
| CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, COOP, CORP | VERIFICADO | `security.spec.ts` |
| HSTS y HTTPS forzado | IMPLEMENTADO, PENDIENTE DE VERIFICACIÓN | HSTS solo en Vercel (no en pruebas locales HTTP); verificar tras publicar |
| CORS sin comodines | VERIFICADO | Sin CORS |
| CSP sin `'unsafe-inline'` en scripts | PENDIENTE | Requiere nonce por petición en Next.js (renderizado dinámico); riesgo residual V-19 |

## 17. Correo

| Control | Estado | Justificación |
| --- | --- | --- |
| SPF, DKIM, DMARC, alineación | BLOQUEADO | No hay proveedor ni dominio configurados; registros exactos en `SECURITY_DEPLOYMENT.md` |
| Inyección de encabezados | VERIFICADO (revisión) | API JSON de Resend; asuntos fijos; destinatario de la base |
| Enlaces seguros | VERIFICADO | Solo enlace al origen propio; sin tokens ni enlaces de pago |
| Abuso de envío | VERIFICADO | Solo eventos del sistema, deduplicados por restricción única |

## 18. Finanzas, DGII, terminales

| Control | Estado | Evidencia o justificación |
| --- | --- | --- |
| Cálculos en servidor, idempotencia, transiciones, trazabilidad | VERIFICADO | Pruebas de caja, cobros y suscripción existentes |
| Webhooks y firmas de proveedores | NO APLICA | No hay integraciones activas (DGII, AZUL, CardNET, Verifone en preparación, sin emisión) |
| Sin CVV ni PAN | VERIFICADO | Restricciones de base (`card_last4`) |

## 19–20. Privacidad y errores

| Control | Estado | Evidencia o justificación |
| --- | --- | --- |
| Minimización y redacción en registros | VERIFICADO | IP solo como hash; logger con redacción |
| Retención controlada | VERIFICADO | Sesiones y contadores purgados por el mantenimiento diario; registros fiscales y de auditoría se conservan por obligación |
| Fuentes de terceros | VERIFICADO | No se cargan fuentes externas |
| Datos de menores | NO APLICA | No se recopilan |
| Errores genéricos con correlación; sin depuración | VERIFICADO | `security-hardening.test.ts`; `NODE_ENV=production` en Vercel |

## 21. Monitoreo

| Control | Estado | Evidencia o justificación |
| --- | --- | --- |
| Intentos fallidos, bloqueos, entradas de superadmin | VERIFICADO | `security_events` |
| Cambios de contraseña, roles, licencias, accesos de soporte, finanzas, eliminaciones | VERIFICADO | Auditorías existentes |
| Registro protegido contra alteración | VERIFICADO | Trigger y permisos (prueba) |
| Alertas automáticas | PENDIENTE | Sin canal de notificación configurado |

## 22. Cadena de suministro

| Control | Estado | Evidencia o justificación |
| --- | --- | --- |
| Análisis de vulnerabilidades | VERIFICADO | `npm audit`: 0 |
| Procedencia y firmas | IMPLEMENTADO, PENDIENTE DE VERIFICACIÓN | `npm audit signatures` en CI (no ejecutable en este entorno) |
| Versiones fijas, lockfile, integridad | VERIFICADO | Versiones exactas; `npm ci` verifica los hashes del lockfile |
| SBOM | VERIFICADO | `docs/security/sbom.cdx.json` (CycloneDX 1.5); regenerar con `npm run sbom` |
| Escaneo de secretos y en CI | VERIFICADO | Job `security` |
| Análisis estático | IMPLEMENTADO, PENDIENTE DE VERIFICACIÓN | TypeScript estricto. Sin SAST adicional (CodeQL requiere activarlo en GitHub) |
| Typosquatting y dependency confusion | VERIFICADO (revisión) | Sin dependencias nuevas; paquetes con alcance verificado (`@fastify`, `@node-rs`, `@electric-sql`) |

## 23. Inteligencia artificial

**NO APLICA** a los diez controles (23.1–23.10): CashWash no integra IA, LLM, agentes, MCP ni RAG. Usar Claude para programarlo no lo convierte en una aplicación con IA. Se conservan como requisitos para una integración futura.

## 24. Despliegue e infraestructura

| Control | Estado | Evidencia o justificación |
| --- | --- | --- |
| Separación de entornos y credenciales | IMPLEMENTADO, PENDIENTE DE VERIFICACIÓN | Las variables de producción no se comparten con Preview; pruebas con bases efímeras |
| Protección de ramas | BLOQUEADO | Configuración de GitHub (dueños del repositorio) |
| Secretos y dependencias en CI antes de desplegar | VERIFICADO | Job `security` previo |
| Copias, restauración y rollback | IMPLEMENTADO, PENDIENTE DE VERIFICACIÓN | Procedimiento en `SECURITY_DEPLOYMENT.md` |
