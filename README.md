# CashWash

Plataforma SaaS para car wash desarrollada por **LosYordis** (Yordi Lewis y Yordi Gómez).

Yordi Lewis y Yordi Gómez son dueños con la misma autoridad: cualquiera de los dos puede cambiar, desplegar o decidir lo que quiera, donde quiera, sin pedir permiso. Ver [CONTRIBUTING.md](CONTRIBUTING.md).

**Estado 0.17.0:** actualización integral. Contraseñas flexibles, «¿Olvidaste tu contraseña?» con enlace de un solo uso y cuentas creadas solo por CashWash desde Soporte. El Kanban va primero y la asignación de lavador y área es automática, con cola de espera. Nuevas secciones Reportes y Soporte (solicitudes con seguimiento), plantilla inicial de servicios y áreas, y menú ordenado por uso. El tema sigue al del sistema. El selector de sucursal solo aparece con más de una. El superadmin activa o apaga funcionalidades por empresa y tiene búsqueda global; entra con correo y contraseña. Detalle en [docs/api.md](docs/api.md) y [docs/base-de-datos.md](docs/base-de-datos.md).

**Estado 0.16.0:** auditoría integral de seguridad, integrada con la 0.15 de Yordi Lewis (segundo factor del superadmin y límite de intentos compartido). Bloqueo persistente de intentos sin revelar qué cuentas existen, IP real del navegador, cierre de sesión por inactividad, contraseñas comunes rechazadas, CSP y HSTS, RLS en todas las tablas con datos de empresas, mínimo privilegio en la base, registro de eventos de seguridad, Next.js parcheado y CI con escaneo de secretos y dependencias. Detalle en [docs/security/](docs/security/SECURITY_AUDIT.md).

**Estado 0.14.0:** integra el trabajo de Yordi Lewis (PR #3): contraseñas desde 8 caracteres, paneles que se abren desde su inicio, licencias que cuentan desde la activación real con renovación manual o automática sin cargos, días adicionales y zona horaria editable. Una licencia con renovación automática continúa al terminar su período en lugar de bloquearse.

**Estado 0.13.0:** la licencia se cuida sola: al llegar la fecha de vencimiento el cliente ve su licencia vencida y una pantalla de bloqueo (solo consulta), recibe un correo «Tu licencia de CashWash venció» y, al registrarse el pago o reactivarla, otro «Tu sistema CashWash fue activado nuevamente». El modo soporte controla la empresa como su dueño (salvo cambiar la contraseña del dueño y aceptar términos por él).

**Estado 0.12.0:** términos y condiciones públicos en `/terminos` con aceptación obligatoria y registrada, y ventana de «Novedades» que explica cada actualización en lenguaje sencillo una sola vez.

**Estado 0.11.0:** modo soporte de LosYordis (entrar al panel de una empresa con ojito visible para el cliente, motivo, tiempo límite e historial), resumen del día con indicadores y llegadas por hora, guía de primeros pasos y búsqueda rápida Ctrl+K.

**Estado 0.10.0:** eliminación de empresas por superadmin con archivo permanente e inmutable de todos sus datos y registro auditado de la eliminación.

**Estado 0.9.0:** altas propias pendientes de aprobación y altas asistidas por LosYordis; pruebas gratis autorizadas (otorgar, extender, finalizar, convertir); ciclos trimestral y semestral; próxima fecha de pago separada del vencimiento con aviso discreto al propietario; recordatorios por correo programados en el servidor (proveedor pendiente de credenciales); reparto 50/50 de los cobros de suscripción; superadmin con métricas, recordatorios, ingresos y auditoría. Preparación DGII e-CF y terminales sin emisión ni cobros reales.

**Estado 0.8.0:** web en español, blanca y turquesa, con operación del car wash y caja/cobros manuales. Incluye áreas de lavado por sucursal con capacidad y ocupación reales; historial completo de órdenes con filtros por placa, fechas y estado; recibos internos, pagos mixtos, descuentos y abonos autorizados, reembolsos, arqueo y reportes del libro de caja. El superadmin controla invitaciones y licencias con plan, período, precio acordado e historial. La emisión fiscal, las terminales integradas y el cobro automático de suscripciones siguen pendientes; LosYordis registra los cobros de suscripción a mano.

## Desarrollo

Requiere Node.js 24 y npm 11. Desde la raíz del repositorio:

~~~sh
npm ci
npm run dev
# En otra terminal, desde la misma raíz:
npm run dev:web
~~~

La API escucha en loopback, puerto 3001, y Next.js en el 3000. La web usa un BFF con cookie HttpOnly; el navegador no recibe el token en JSON ni lo guarda en localStorage. GET /health consulta la base; GET / informa branding y estado de las integraciones. Desarrollo usa PGlite (PostgreSQL embebido) persistente en .local/database. No se crean negocios, ventas ni cuentas de ejemplo al arrancar. Detener con Ctrl+C.

~~~sh
npm run check
npm run test:postgres
npm run test:web
npm run test:vercel
~~~

El segundo comando requiere Docker: crea PostgreSQL 17 efímero, credenciales aleatorias, ejecuta las pruebas con un rol sin privilegios de bypass y elimina el contenedor. No usar una base con datos reales para pruebas. Las pruebas web requieren el build y Chromium: usan el ejecutable del sistema si existe; en otro caso instalarlo con npx playwright install chromium. Inician sus propios servidores y una base temporal, separados del desarrollo.

## Qué funciona

- Activación de empresa, sucursal principal y propietario mediante invitación privada con licencia aprobada por LosYordis; pruebas solo por concesión expresa.
- Login con Argon2id, tokens opacos con digest persistido, caducidad, logout y cambio de contraseña con revocación de sesiones.
- Empleados, contraseña inicial aleatoria mostrada una vez, cambio obligatorio y restablecimiento autorizado.
- Ocho roles iniciales, roles personalizados y controles de empresa, sucursal y permisos.
- Configuración empresarial con versión, aislamiento RLS, auditoría inmutable para el rol de ejecución.
- Licencias con plan, período mensual/anual/personalizado, precio DOP/USD opcional, restricciones por vencimiento e historial administrativo; cambios concurrentes protegidos por versión.
- Cobro manual de suscripciones: LosYordis registra pagos recibidos fuera del sistema, con revisión previa, idempotencia, auditoría y renovación calculada en el servidor; vencimientos filtrables y recordatorio para copiar.
- Registro de módulos con dependencias y diferencias entre contratación, implementación y activación.
- Superadmins fundadores con aprovisionamiento privado, TOTP obligatorio, secreto cifrado y cambio inicial de contraseña; panel `/superadmin` para empresas, licencias e invitaciones.
- Clientes rápidos, vehículos con placa opcional y búsqueda por placa normalizada.
- Servicios por sucursal, precios por categoría y cotización calculada en el servidor.
- Recepción idempotente, prevención de órdenes activas duplicadas y precios históricos.
- Asignación por sucursal, estados configurables, historial y control de cambios simultáneos.
- Catálogo de áreas por sucursal, capacidad concurrente y ocupación; selección al recibir o reasignar, desactivación protegida e historial conservado.
- Tablero responsivo con conteos auténticos, detalle e historial; los lavadores solo ven sus órdenes y no sus importes.
- Historial paginado de todas las visitas por sucursal, incluidas entregadas/canceladas; búsqueda por placa, filtros por estado/días de recepción y detalle con fecha y autor de cada evento.
- Interfaz para clientes/vehículos, catálogo por categoría, recepción y asignación, equipo y contraseñas iniciales, identidad del negocio, módulos, etapas y roles.
- Tema claro/oscuro, navegación según permisos y licencia, cambio obligatorio de contraseña y control administrativo limitado de licencias.
- Diseño profesional con relieves y animaciones 3D discretas en toda la interfaz; monograma CW propio, tema claro/oscuro, movimiento reducido y control global de animaciones. Módulos secundarios cargados a demanda, sin escenas virtuales ni animación decorativa continua.
- Cajas por sucursal, turnos, fondo inicial, pagos mixtos y cambio en efectivo; idempotencia y control de saldo.
- Recibos internos inmutables, descuentos/abonos según permisos, reembolsos trazables y entradas/salidas de efectivo.
- Cierre de caja con diferencias documentadas, historial y reportes por persona/medio/movimiento.

Los módulos todavía no implementados no pueden activarse. Una orden y su importe operativo no constituyen factura, pago o comprobante fiscal. El tablero consulta la API cada 15 segundos mientras la pestaña está visible e indica la hora del snapshot; el contexto de permisos/módulos se refresca cada 30 segundos. Los permisos del servidor se verifican en cada petición; todavía no hay push en tiempo real. DGII, CardNET y AZUL devuelven un bloqueo explícito de configuración.

## Documentación

- [Plan y estado](docs/plan-implementacion.md)
- [Investigación preliminar y fuentes pendientes](docs/investigacion-carwash.md)
- [Arquitectura](docs/arquitectura.md), [modelo de datos](docs/modelo-datos.md), [aislamiento](docs/multi-tenant.md)
- [API y ejemplos](docs/api.md), [roles](docs/roles-permisos.md), [seguridad](docs/seguridad.md)
- [Uso de la web y configuración](docs/web.md)
- [Operación de lavado y límites actuales](docs/operaciones.md)
- [Caja, cobros y recibos internos](docs/caja-cobros.md)
- [Módulos](docs/modulos.md), [licencias](docs/licencias.md)
- [DGII](docs/facturacion-dgii.md), [CardNET](docs/integracion-cardnet.md), [AZUL](docs/integracion-azul.md), [Bridge](docs/agente-local.md)
- [Despliegue](docs/despliegue.md), [pruebas](docs/pruebas.md), [dependencias externas](docs/pendientes-externos.md)
- [Términos y novedades](docs/terminos-y-novedades.md), [base de datos explicada](docs/base-de-datos.md), [suscripciones y reparto](docs/suscripciones-cobros.md)
- [Colaboración](CONTRIBUTING.md) y [registro compartido entre los Claude](docs/colaboracion-claude.md)

La marca del producto está centralizada en packages/config/src/branding.ts. No se despliega a producción mediante estos comandos.

El despliegue en Vercel usa `apps/web` como raíz y PostgreSQL persistente; ver [configuración de producción](docs/despliegue.md#vercel). La salud de la web y su API se comprueba en `/api/health`.
