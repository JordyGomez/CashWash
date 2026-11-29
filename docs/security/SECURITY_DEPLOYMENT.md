# Despliegue seguro y configuración pendiente — 0.15.0

Este documento no contiene credenciales. Yordi Lewis y Yordi Gómez pueden desplegar, migrar o revertir cuando quieran: aquí se describe cómo hacerlo sin cortes, no quién tiene permiso.

## 1. Publicar 0.15 (esquema 13 → 14)

1. **Copia previa:** exportar todas las tablas con la conexión de propietario y guardarla fuera del repositorio.
2. **Despliegue:** crear el despliegue de producción del commit 0.15 y esperar a que esté listo (ver `docs/despliegue.md`).
3. **Migración:** en ese momento, aplicar `apps/api/sql/actualizar-produccion-0.15.sql` con el rol propietario.
   - Es una sola transacción.
   - Solo se ejecuta si la base está en el esquema 13.
   - No modifica ni borra datos.
4. **Verificación:**
   - `/api/health` debe responder `{"version":"0.15.0","schemaVersion":14}`;
   - mismas filas en `tenants`, `auth_users` y `licenses`;
   - las cabeceras de `/` deben incluir `Content-Security-Policy` y `Strict-Transport-Security`.
5. **Sesiones abiertas:** siguen siendo válidas (su `last_seen_at` arranca en el momento de la migración).

**Rollback:** volver al despliegue anterior no basta, porque el build 0.14 exige el esquema 13 y no arranca con el 14. Opciones:
- Volver a publicar 0.15 (recomendado: la migración solo añade).
- Revertir la base con la copia previa, o con la restauración puntual de Neon a un momento anterior a la migración, y luego publicar 0.14.

## 2. Variables de entorno

| Variable | Dónde | Estado | Nota |
| --- | --- | --- | --- |
| `DATABASE_URL` | Vercel (Production) | Configurada | Rol `cashwash_runtime`, `sslmode=verify-full`, `channel_binding=require`. El código exige TLS |
| `MFA_ENCRYPTION_KEY` | Vercel | Configurada | 32 bytes hex. Cifra los secretos TOTP; no rotar sin volver a cifrarlos |
| `WEB_ORIGIN` | Vercel | Configurada | Origen HTTPS exacto; base de la validación CSRF |
| `CRON_SECRET` | Vercel | **Falta** | 32+ caracteres aleatorios. Sin ella no corre el mantenimiento diario: vencimientos sin visitas, purga de sesiones y contadores |
| `RESEND_API_KEY`, `EMAIL_FROM` | Vercel | **Faltan** | Necesarias para los correos y para un futuro «olvidé mi contraseña» |
| `TRUST_PROXY_HEADERS` | Solo fuera de Vercel | No aplica en Vercel | Poner `1` únicamente detrás de un proxy propio que fije `X-Real-IP` o `X-Forwarded-For` |

## 3. Configuración externa recomendada (no se cambió sin autorización)

1. **Credenciales de propietario fuera del entorno de ejecución (V-12).**
   - Hoy Production expone `CASHWASH_DB_*` (rol `neondb_owner`, inyectadas por la integración de Neon) y `CASHWASH_FOUNDER_TOTP_*`.
   - La aplicación no las usa, pero quien lograra leer las variables del proceso tendría control total de la base.
   - Recomendación: guardarlas en un gestor de secretos o en Neon, y quitarlas del entorno de ejecución de Vercel. Si la integración de Neon las vuelve a crear, configurarla para no exponerlas en Production.
   - Ojo: los scripts de actualización usan hoy esa conexión de propietario. Si se quitan, aplicar las migraciones desde el SQL Editor de Neon.
2. **Rotar el token de Vercel** que se creó para las publicaciones asistidas, o borrarlo si ya no se usa.
3. **Proteger `main` en GitHub:**
   - exigir PR con el job `security` y `platform` en verde;
   - prohibir force-push y borrado.

   Esto no limita a los dueños si se les da bypass.
4. **Revisar el despliegue de producción antes de promover.** El 2026-11-09 se promovió un build antiguo y la base lo rechazó (`/api/health` 503). Recomendación: promover solo builds de `main`, y comprobar `/api/health` justo después.
5. **Firewall de Vercel:** activar la protección contra bots/DDoS y una regla de límite por IP en `/api/auth/*`. Complementa el bloqueo de la aplicación, que es por instancia para las rutas que no son de acceso.
6. **CodeQL** (GitHub → Security → Code scanning): análisis estático gratuito para repositorios públicos o con Advanced Security.
7. **Copias:** confirmar el período de restauración puntual del plan de Neon y probar una restauración en una rama de Neon cada trimestre.

## 4. Correo (SPF, DKIM y DMARC) — cuando se configure Resend

En el DNS del dominio de `EMAIL_FROM`:
- SPF y DKIM: los registros TXT que muestre Resend al verificar el dominio (`resend._domainkey`, `send` con `include:amazonses.com`).
- DMARC: TXT en `_dmarc` con `v=DMARC1; p=quarantine; rua=mailto:<buzón de los dueños>; adkim=s; aspf=s`. Subir a `p=reject` tras dos semanas sin fallos.
- El remitente debe usar el mismo dominio verificado (alineación).

## 5. Si se reactiva el segundo factor de superadmin

Los secretos TOTP siguen cifrados en `auth_users.mfa_secret`. Para reactivarlo:
1. Pedir el código en `/v1/auth/login` cuando `platform_admin` sea verdadero, con `validTotpStep` y `mfa_last_step` contra la reutilización. La activación de fundadores ya lo hace.
2. Antes, comprobar que cada fundador conserva su autenticador.
3. Añadir códigos de recuperación de un solo uso (solo su hash en base).

## 6. Requisitos para un futuro «olvidé mi contraseña»

- Token de 256 bits, guardado solo como hash, de un solo uso y válido 30 minutos, con bloqueo de intentos por correo e IP.
- Respuesta idéntica exista o no la cuenta.
- Al restablecer, revocar todas las sesiones. Enlace solo al `WEB_ORIGIN` fijo, nunca a un dominio tomado de la petición.
- Nunca enviar contraseñas por correo. Requiere `RESEND_API_KEY` y `EMAIL_FROM`.

## 7. Respuesta a incidentes

- **Ver ataques:** `/superadmin` → Auditoría → «Eventos de seguridad».
- **Investigar un error:** buscar el `requestId` en los registros de Vercel.
- **Cuenta comprometida:** cambiar la contraseña revoca todas sus sesiones. Para un empleado, el dueño la restablece desde Equipo.
- **Fuga de credenciales:**
  1. rotar en Neon, Vercel o Resend;
  2. actualizar la variable en Vercel;
  3. volver a desplegar;
  4. ejecutar `node scripts/scan-secrets.mjs --history`.

  Borrar una clave del código no basta si ya estuvo en el historial.
