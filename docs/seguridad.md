# Seguridad

Implementado: Argon2id (19 MiB, dos iteraciones, paralelismo uno), contraseñas de 15 a 128 caracteres, sesiones de ocho horas con 256 bits aleatorios y solo digest en base, revocación, validación estricta, SQL parametrizado, límites de petición y Helmet. Errores de login genéricos; no se registran cuerpos con contraseñas ni cabeceras de autorización.

Las cuentas de empleados reciben contraseñas aleatorias individuales, se muestran una sola vez en respuesta no cacheable y deben cambiarse. El reset requiere permisos, alcance de sucursal y dominio del rol objetivo; revoca todas las sesiones.

Superadmins: aprovisionamiento explícito de los correos fundadores, contraseña aleatoria, cambio inicial obligatorio y TOTP. Se rechaza reutilizar el mismo paso TOTP. El secreto se cifra mediante AES-256-GCM con MFA_ENCRYPTION_KEY. No hay cuentas automáticas, contraseñas predeterminadas ni rutas secretas. No se han aprovisionado los fundadores en esta entrega.

Tokens en Authorization, no cookies: esta API no depende de cookies ambientales ni expone CORS permisivo. El futuro frontend debe definir su BFF/cookies HttpOnly, CSRF, CSP y protección XSS; no guardar tokens en localStorage por conveniencia.

## Aprovisionamiento del fundador

En una terminal privada e interactiva, con el servicio detenido para PGlite, definir MFA_ENCRYPTION_KEY mediante el gestor de secretos y ejecutar:

~~~sh
npm run admin:provision -- jordygtbusiness@gmail.com
npm run admin:provision -- yordilewis@gmail.com
~~~

La utilidad se niega a ejecutarse con salida redirigida a logs. Copiar la contraseña individual al gestor seguro y registrar el secreto TOTP en un autenticador. Conservar la clave de cifrado en el gestor; perderla impide descifrar MFA. No enviarla por chat ni añadirla a Git. La herramienta no restablece una cuenta existente.

## Requisitos antes de producción

Auditoría independiente; MFA enrollment/recovery completo; verificación de correo e invitaciones; bloqueo distribuido de intentos y control de contraseñas comprometidas; recuperación del dueño sin soporte inseguro; rotación de claves; TLS; cookies/BFF; gestión de secretos; roles SQL mínimos; alertas; retención y minimización de datos conforme a asesoría legal sobre Ley 172-13. El rate limit actual es por proceso, no una defensa distribuida.

Backups cifrados y restauración probada, alta disponibilidad, monitoreo y soporte temporal con autorización aún no están implementados. No registrar PAN, PIN o CVV. No hay almacenamiento de credenciales de adquirentes o certificados fiscales.
