# Seguridad

Implementado: Argon2id (19 MiB, dos iteraciones, paralelismo uno), contraseñas de 8 a 1024 caracteres sin reglas de composición (15 como mínimo en cuentas de superadmin), definidas en `packages/shared/src/passwords.ts` y aplicadas igual en la web y la API, sesiones de ocho horas con 256 bits aleatorios y solo digest en base, revocación, validación estricta, SQL parametrizado, límites de petición y Helmet. Errores de login genéricos; no se registran cuerpos con contraseñas ni cabeceras de autorización.

Las cuentas de empleados reciben contraseñas aleatorias individuales, se muestran una sola vez en respuesta no cacheable y deben cambiarse. El reset requiere permisos, alcance de sucursal y dominio del rol objetivo; revoca todas las sesiones.

Superadmins: aprovisionamiento explícito de los correos fundadores, contraseña inicial configurada privadamente, cambio inicial obligatorio y TOTP obligatorio en el login (reactivado en 0.15, ver abajo). Se rechaza reutilizar el mismo paso TOTP. El secreto se cifra mediante AES-256-GCM con MFA_ENCRYPTION_KEY. No hay cuentas automáticas, contraseñas iniciales incorporadas al código ni rutas secretas. La activación web de los fundadores requiere una invitación privada emitida por el operador, una contraseña propia y la confirmación de TOTP; no concede privilegios por conocer un correo fundador.

La API recibe tokens por Authorization y no expone CORS permisivo. El navegador accede mediante el BFF de Next.js: cookie HttpOnly, SameSite=Lax, ocho horas y Secure cuando WEB_ORIGIN usa HTTPS. No se devuelven tokens al JavaScript ni se guardan en localStorage. Las escrituras exigen Origin exacto, contenido JSON y hasta 32 KiB; se rechaza Sec-Fetch-Site=cross-site. Las rutas del proxy tienen una lista cerrada y el Authorization del navegador se ignora. Respuestas privadas no cacheables y revocación al cerrar/cambiar contraseña. El despliegue público debe usar HTTPS y un origen explícito.

La web configura nosniff, DENY/frame-ancestors, referrer-policy, restricciones de dispositivos y CSP de base/formularios/objetos. React escapa contenido y no se usa HTML arbitrario. Antes de exposición pública falta endurecer CSP de scripts con nonces, revisar dependencias y configurar el proxy de confianza para límites de acceso. El límite general distingue usuarios con sesión válida detrás del BFF; tokens falsos comparten el límite de su IP. Login limita por cuenta existente; direcciones desconocidas comparten la cuota anónima. Las invitaciones válidas tienen una cuota propia verificada en la base; códigos inventados comparten la cuota anónima. Estos límites se ejecutan después de analizar el JSON con tamaño acotado. Sigue pendiente una defensa distribuida entre procesos.

## Activación web del fundador

El operador emite una invitación mediante `npm run admin:invite -- correo-fundador` en una terminal privada y con DATABASE_URL de runtime configurada. Solo admite los dos correos fundadores autorizados; rechaza cuentas ya existentes, revoca invitaciones anteriores sin consumir y registra la emisión. No se crea una cuenta ni una sesión hasta completar la activación.

Abrir `/superadmin/activar`, introducir el correo y código privado, añadir manualmente la clave TOTP a un autenticador y elegir una contraseña de al menos 15 caracteres. Confirmar con un código TOTP válido dentro de 10 minutos. La invitación caduca en 48 horas y se consume transaccionalmente una sola vez. El servidor cifra la clave TOTP, guarda únicamente hashes de invitación/challenge y sesión, y nunca devuelve la sesión al JavaScript del navegador. La contraseña elegida durante la activación sustituye la entrega de una contraseña temporal. El login posterior de un superadmin requiere la contraseña y un código nuevo del autenticador.

## Cuentas fundadoras del despliegue actual

Las cuentas `jordygtbusiness@gmail.com` y `yordilewis@gmail.com` están aprovisionadas expresamente en producción. Su contraseña inicial se configuró a petición del propietario mediante un proceso privado; no se almacena en Git ni en la configuración pública. Ambas tienen cambio de contraseña obligatorio. Desde 0.15 su login vuelve a exigir TOTP. El cambio debe tener entre 15 y 1024 caracteres y revoca las sesiones existentes.

Los fundadores entran en `/superadmin` con su correo, su contraseña y el código de seis dígitos del autenticador.

- **Cuenta que ya confirmó un código** (`mfa_last_step >= 0`): usa el autenticador que ya tenía; la clave correspondiente está en las variables privadas de Vercel (`CASHWASH_FOUNDER_TOTP_JORDY` o `CASHWASH_FOUNDER_TOTP_YORDI`).
- **Cuenta que nunca confirmó un código** (`mfa_last_step = -1`): al entrar con la contraseña correcta, la pantalla muestra una clave nueva para añadirla al autenticador (Google Authenticator, Microsoft Authenticator, 1Password…) y pide el primer código. La clave pendiente va cifrada, caduca a los 10 minutos y solo pasa a ser la definitiva al confirmar un código válido (`mfa.enrolled` en la auditoría de plataforma). Desde entonces el código es obligatorio y no se vuelve a ofrecer otra alta.
- Riesgo de la alta en el login: quien tenga la contraseña antes que la persona dueña podría registrar su propio autenticador. Por eso conviene entrar en cuanto se publique 0.15 y, si la contraseña pudo haberse filtrado, cambiarla antes. Si una cuenta queda en manos equivocadas, el operador de la base la recupera poniendo `mfa_last_step=-1` y una contraseña nueva por el proceso privado.
- Sin `MFA_ENCRYPTION_KEY` el login de superadmin devuelve 503 `MFA_NOT_CONFIGURED`: nunca entra sin segundo factor.

Las invitaciones iniciales anteriores se revocaron y sus variables `CASHWASH_FOUNDER_INVITE_*` se retiraron. Estas cuentas ya existentes usan el login normal, no `/superadmin/activar`. La herramienta de invitación continúa disponible para aprovisionamientos futuros y nunca restablece una cuenta existente.

Las claves TOTP y contraseñas se mantienen fuera de mensajes, logs, enlaces y variables NEXT_PUBLIC. El superadmin inicia sesión con contraseña y segundo factor. Las sesiones con cambio de contraseña pendiente no pueden emitir invitaciones ni administrar licencias.

## Aprovisionamiento por terminal del fundador

En una terminal privada e interactiva, con el servicio detenido para PGlite, definir MFA_ENCRYPTION_KEY mediante el gestor de secretos y ejecutar:

~~~sh
npm run admin:provision -- jordygtbusiness@gmail.com
npm run admin:provision -- yordilewis@gmail.com
~~~

La utilidad se niega a ejecutarse con salida redirigida a logs. Copiar la contraseña individual al gestor seguro y registrar el secreto TOTP en un autenticador. Conservar la clave de cifrado en el gestor; perderla impide descifrar MFA. No enviarla por chat ni añadirla a Git. La herramienta no restablece una cuenta existente.

## Requisitos antes de producción

Auditoría independiente; recuperación de MFA completa (hoy la hace el operador de la base); verificación de correo e invitaciones; control de contraseñas comprometidas; recuperación del dueño sin soporte inseguro; rotación de claves; TLS; CSP de scripts y límites de acceso del BFF; gestión de secretos; roles SQL mínimos; alertas; retención y minimización de datos conforme a asesoría legal sobre Ley 172-13. El límite de intentos de login es compartido (en la base); el resto del rate limit sigue siendo por proceso.

Backups cifrados y restauración probada, alta disponibilidad, monitoreo y soporte temporal con autorización aún no están implementados. No registrar PAN, PIN o CVV. No hay almacenamiento de credenciales de adquirentes o certificados fiscales.

El dominio financiero aplica permisos separados para cobro, parcialidad, descuento, devolución, movimientos y reportes. Cada turno se limita al operador que lo abrió salvo cash.manage, sin ampliar sucursal. Las consultas financieras son no-store; recibos/snapshots/ledger y reembolsos no admiten UPDATE/DELETE del runtime. Un trigger impide asientos en turnos cerrados. El formulario de referencias no solicita PAN/PIN/CVV; no hay integración ni almacenamiento de credenciales bancarias.

Las invitaciones comerciales reservan los correos fundadores, vinculan el correo del dueño y la licencia, y se entregan una sola vez en el panel autenticado. Los registros sin invitación se rechazan en la API aunque se llame directamente. Los eventos globales de emisión, revocación y activación tienen un registro append-only separado de la auditoría empresarial. Los endpoints `__test` existen únicamente en un proceso de pruebas aislado que escucha en loopback; no se registran en la aplicación ni en producción.

## Revisión 0.9 (2026-11-08)

Cambios de seguridad incluidos:
- `GET /v1/tenant` dejaba ver el precio de la suscripción a cualquier rol con `tenant.read` (lavadores, cajeros). Ahora `price_minor` y `next_payment_at` solo llegan a quien tiene `tenant.write`. El aviso de pago y `/v1/subscription` siguen la misma regla.
- Altas públicas (`/v1/auth/signup`, `/v1/auth/owner-access`): validación Zod estricta, contraseñas de 15–128 caracteres con Argon2id, correos fundadores reservados, límite por IP y un tope global de 30 autorregistros por hora (el BFF comparte IP). Una empresa autorregistrada nace sin aprobación y no puede escribir.
- Códigos de acceso del propietario: 256 bits aleatorios, solo hash en base, 48 horas, un solo uso, revocación al reemitir y nunca para una cuenta ya activa (no sirven como recuperación de cuenta sin verificar identidad).
- Todas las rutas de plataforma nuevas validan superadmin en el servidor y auditan en `platform_audit_events`; los cambios de licencia van además al historial de la empresa.
- Ruta de tareas programadas: oculta (404) sin `CRON_SECRET`; comparación en tiempo constante; no está en la lista del BFF.
- Correos: contenido escapado, sin enlaces de pago ni tokens; el enlace abre CashWash y exige iniciar sesión.
- Pagos y fiscal: la base impide guardar un número de tarjeta completo (`card_last4`), números de cuenta bancaria completos (`account_last4`) y comprobantes fiscales «aceptados» sin respuesta de la DGII.
- Purga diaria de sesiones vencidas.
- Revisión con la skill `security-review` sobre toda la rama: sin hallazgos de severidad alta o media.

Hasta 0.14 el login de superadmin no pedía segundo factor (decisión de los propietarios del 2026-11-08). En 0.15 se reactivó TOTP, a petición de Yordi Lewis, después de que el repositorio pasara a ser público y los correos de superadmin quedaran visibles.

Pendiente: verificación de propiedad del correo en el autorregistro (requiere el proveedor de correo), CAPTCHA o similar si aparecen registros automatizados y límites distribuidos para el resto de rutas.

## Eliminación de empresas (0.10)

Solo superadmin, con motivo, nombre exacto y confirmación en dos pasos. Ningún borrado físico: un trigger rechaza `DELETE` en `tenants` y el runtime perdió ese permiso. Una empresa eliminada queda congelada por triggers (empresa y licencia) y no puede recibir un código de acceso nuevo ni activar uno pendiente. El archivo de datos es append-only, excluye contraseñas, secretos TOTP y hashes de invitaciones, y su huella SHA-256 se calcula en la base.

## Modo soporte (0.11)

Decisión de los propietarios: un superadmin puede entrar al panel de cualquier empresa **sin pedir permiso**, pero nunca a escondidas.
- Motivo obligatorio y duración fija (15, 30, 60 o 120 minutos); una nueva entrada reemplaza la anterior.
- El negocio ve un ojito en la barra superior mientras dura (quién y hasta cuándo) y conserva el historial de accesos en Configuración. Cada acción queda firmada por «Soporte LosYordis (nombre)» en su auditoría; inicio y fin también quedan en la auditoría de plataforma.
- Desde 0.13 la cuenta de soporte tiene **todos los permisos del dueño** (equipo, roles, módulos, datos de la empresa, auditoría, suscripción), por decisión de los propietarios. Sigue sin poder cambiar su contraseña, aceptar términos en nombre del dueño, asignarse el rol de propietario ni restablecer la contraseña del dueño. No aparece en el equipo ni cuenta en el límite de personas, y su rol no se puede reutilizar.
- El token de soporte solo viaja en cookie HttpOnly; la ruta que lo emite no está en la lista cerrada del BFF. Cerrar sesión en modo soporte revoca también la sesión guardada del superadmin.
- No se puede entrar a empresas eliminadas.

## Licencia automática (0.13)

- La API decide con la hora del servidor: al pasar `expires_at` (o el fin de la gracia) toda escritura responde 403 `LICENSE_READ_ONLY`, aunque el estado guardado aún diga ACTIVE. Nadie tiene que marcarla como vencida.
- El estado guardado se actualiza solo al entrar el cliente (`/v1/session/context`) o en el mantenimiento programado. El cambio queda en `audit_events` con actor del sistema («Sistema CashWash», `automatic: true`) y en la auditoría de plataforma (`license.auto_expired` / `license.auto_grace`).
- Los correos de «vencida» y «activada» usan la misma cola segura de los recordatorios (sin duplicados, reintentos, idempotencia del proveedor) y se revalidan antes de enviarse. No contienen enlaces de pago ni tokens.
- La pantalla de bloqueo es solo de interfaz: la protección real es la del servidor. En modo soporte no se muestra, pero las escrituras siguen bloqueadas igual.

## Longitud de contraseñas

La longitud la elige cada persona: mínimo 8 caracteres y máximo técnico de 1024, sin exigir mayúsculas, números ni símbolos, y admitiendo espacios y cualquier carácter Unicode. El máximo solo evita el abuso de recursos durante el hash; está muy por encima de cualquier frase legítima y la web lo aplica con el mismo valor que la API, así que ningún formulario recorta lo escrito. Argon2id procesa la contraseña completa, sin truncarla: una prueba comprueba que una frase de 1024 caracteres con el último carácter cambiado se rechaza. Las cuentas de superadmin mantienen 15 caracteres como mínimo, porque desde que se retiró el segundo factor su contraseña es el único factor de acceso a todas las licencias. Los hashes existentes no cambian: las contraseñas actuales siguen funcionando y la política nueva se aplica al registrarse o al cambiar la contraseña.

## Límite de intentos de inicio de sesión (0.15, migración 014)

- **Compartido entre instancias:** cada fallo (contraseña equivocada, cuenta inexistente o código TOTP inválido) se guarda en `login_failures`, no en la memoria del proceso. En Vercel cada invocación puede caer en una instancia distinta y el límite sigue valiendo.
- **Topes, en una ventana de 15 minutos:** 5 fallos para una misma cuenta desde la misma IP y 20 fallos desde una IP para cualquier cuenta, incluidas las inexistentes. Al superarlos se responde 429 `TOO_MANY_ATTEMPTS`, aunque la contraseña sea correcta.
- **Sin bloqueo de la cuenta ajena:** el contador por cuenta va ligado a la IP, así que un atacante no deja fuera a la persona dueña, que entra desde otra dirección. Un acceso correcto borra los fallos de esa cuenta desde esa IP.
- **Primera barrera en memoria:** 30 peticiones por minuto e IP, antes de tocar la base.
- **IP real del cliente:**
  - En Vercel el BFF la toma de `x-real-ip`/`x-forwarded-for`, cabeceras que fija la red de Vercel, y la pasa a la API en el mismo proceso como dirección de origen.
  - Con una API separada la envía en `x-forwarded-for`, y la API solo confía en esa cabecera si la conexión llega desde loopback (`trustProxy` limitado a `127.0.0.1` y `::1`).
  - Fuera de Vercel el BFF no reenvía ninguna cabecera de IP del navegador.
- **Retención:** el mantenimiento diario borra los fallos de más de un día. El rol de ejecución puede insertar, leer y borrar, pero no editar.

## Auditoría integral (0.16)

Ver [docs/security/](security/SECURITY_AUDIT.md): auditoría con 20 hallazgos clasificados, lista de controles de la misión, pruebas con evidencias, cambios y despliegue seguro. Resumen:
- **Login:** el límite compartido de 0.15 (`login_failures`) ahora cuenta por el correo escrito, exista o no la cuenta, para no revelar cuáles existen.
- **Sesiones:** cierre tras 30 min (superadmin) o 2 h sin uso.
- **Contraseñas:** las comunes se rechazan.
- **Navegador:** CSP, HSTS, COOP y CORP.
- **Base de datos:**
  - RLS en las 5 tablas globales que faltaban;
  - el runtime ya no puede borrar datos de negocio;
  - TLS exigido.
- **Monitoreo:** `security_events` append-only, visible en `/superadmin`.
- **Cadena de suministro:** Next.js 16.4.6 (7 avisos de seguridad en 16.4.2) y job de seguridad en CI.

El segundo factor de superadmin lo reactivó Yordi Lewis en 0.15; esta auditoría lo conserva tal cual.
