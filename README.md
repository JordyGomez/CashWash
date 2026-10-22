# CashWash

Plataforma SaaS para car wash desarrollada por **LosYordis** (Yordi Lewis y Yordi Gómez).

**Estado 0.2.0:** plataforma y API operativa de car wash. Incluye recepción, catálogo, cotización, órdenes y trazabilidad. No es un producto terminado ni está autorizado para facturar o cobrar mediante adquirentes. Todavía no hay frontend, POS ni emisión fiscal.

## Desarrollo

Requiere Node.js 24 y npm 11. Desde la raíz del repositorio:

~~~sh
npm ci
npm run dev
~~~

El servidor escucha en loopback, puerto 3001. GET /health consulta la base; GET / informa branding y estado de las integraciones. Desarrollo usa PGlite (PostgreSQL embebido) persistente en .local/database. No se crean negocios, ventas ni cuentas de ejemplo al arrancar. Detener con Ctrl+C.

~~~sh
npm run check
npm run test:postgres
~~~

El segundo comando requiere Docker: crea PostgreSQL 17 efímero, credenciales aleatorias, ejecuta las pruebas con un rol sin privilegios de bypass y elimina el contenedor. No usar una base con datos reales para pruebas.

## Qué funciona

- Registro de empresa, sucursal principal, propietario y licencia de prueba de 14 días.
- Login con Argon2id, tokens opacos con digest persistido, caducidad, logout y cambio de contraseña con revocación de sesiones.
- Empleados, contraseña inicial aleatoria mostrada una vez, cambio obligatorio y restablecimiento autorizado.
- Ocho roles iniciales, roles personalizados y controles de empresa, sucursal y permisos.
- Configuración empresarial con versión, aislamiento RLS, auditoría inmutable para el rol de ejecución.
- Consulta de licencias, restricciones por vencimiento, suspensión y reactivación administrativa auditada.
- Registro de módulos con dependencias y diferencias entre contratación, implementación y activación.
- Aprovisionamiento explícito de fundadores con TOTP obligatorio, secreto cifrado y sin cuentas predeterminadas.
- Clientes rápidos, vehículos con placa opcional y búsqueda por placa normalizada.
- Servicios por sucursal, precios por categoría y cotización calculada en el servidor.
- Recepción idempotente, prevención de órdenes activas duplicadas y precios históricos.
- Asignación por sucursal, estados configurables, historial y control de cambios simultáneos.
- API de tablero con conteos auténticos; los lavadores solo ven sus órdenes y no sus importes.

Los módulos todavía no implementados no pueden activarse. Una orden y su importe operativo no constituyen factura, pago o comprobante fiscal. El tablero se consulta por HTTP; todavía no hay push en tiempo real. DGII, CardNET y AZUL devuelven un bloqueo explícito de configuración.

## Documentación

- [Plan y estado](docs/plan-implementacion.md)
- [Investigación preliminar y fuentes pendientes](docs/investigacion-carwash.md)
- [Arquitectura](docs/arquitectura.md), [modelo de datos](docs/modelo-datos.md), [aislamiento](docs/multi-tenant.md)
- [API y ejemplos](docs/api.md), [roles](docs/roles-permisos.md), [seguridad](docs/seguridad.md)
- [Operación de lavado y límites actuales](docs/operaciones.md)
- [Módulos](docs/modulos.md), [licencias](docs/licencias.md)
- [DGII](docs/facturacion-dgii.md), [CardNET](docs/integracion-cardnet.md), [AZUL](docs/integracion-azul.md), [Bridge](docs/agente-local.md)
- [Despliegue](docs/despliegue.md), [pruebas](docs/pruebas.md), [dependencias externas](docs/pendientes-externos.md)
- [Colaboración](CONTRIBUTING.md)

La marca del producto está centralizada en packages/config/src/branding.ts. No se despliega a producción mediante estos comandos.
