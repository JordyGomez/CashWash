# Plan de implementación y estado

## Entrega 0.1.0

Fase 1: repositorio inspeccionado, arquitectura, modelo inicial, roles, RLS, decisiones, CI y documentación creados. Investigación operativa preliminar; comparación de mercado y normativa oficial pendiente por política de red. Fase 1 no se declara cerrada.

Fase 2: base de API ejecutable para autenticación, empresas, sucursales, roles, empleados, módulos, licencias y configuración. Superadmin con TOTP y aprovisionamiento explícito; ruta limitada de licencia auditada. Sin interfaz web, enrollment/recovery de MFA completo, panel global de empresas, soporte temporal o sincronización visual en vivo. Fase 2 no se declara completa ni comercializable.

## Entrega 0.2.0

Implementada la base API de fase 3: clientes rápidos, vehículos con placa opcional, catálogo/tarifas por sucursal/categoría, cotización del servidor, recepción idempotente, órdenes con precios históricos, asignación, flujo de etapas, transiciones versionadas e historial. Tablero HTTP con datos reales, no una interfaz Kanban. Un lavador solo accede a sus asignaciones sin importes. Se verifican concurrencia, empresas y sucursales aisladas y migración de 0.1.

Investigación ampliada con páginas oficiales accesibles de Washify/Patheon (DRB), EverWash y AZUL. CardNET entrega un desafío de seguridad en lugar de la guía; DGII mantiene acceso denegado. No se considera cerrada la investigación normativa ni la certificación.

37 verificaciones aprobadas en las ejecuciones con PGlite y PostgreSQL; build y smoke HTTP con recepción/persistencia aprobados. No se completó fase 3: faltan frontend, sincronización push, equipos/bahías configurables, paquetes, descuentos, campos y estados arbitrarios e inspecciones.

## Entrega 0.3.0

Aplicación Next.js/React en español y diseño blanco/turquesa autorizado. Interfaz responsiva para registro/login, cambio de contraseña, clientes/vehículos, servicios/tarifas, recepción, tablero, detalle/historial, asignación, transiciones, equipo y configuración. Tema oscuro opcional, permisos/módulos visibles y licencia de solo lectura. El panel de fundador actualiza una licencia por ID con auditoría; todavía no lista empresas ni habilita soporte.

El BFF conserva el token en cookie HttpOnly, valida Origin en escrituras, limita cuerpos/rutas y no acepta Authorization del navegador. GET /v1/session/context devuelve únicamente el contexto propio y permite construir la navegación sin conceder permisos empresariales adicionales. Rate limit por usuario autenticado, con fallback por IP para tokens inválidos. El tablero usa polling de 15 segundos y el contexto de 30; no se declara sincronización push.

No hay datos comerciales de muestra ni indicadores ficticios. Las pruebas de navegador usan cuentas temporales y recorren recepción → asignación → trabajo → listo → entrega, incluido acceso móvil de lavador y aislamiento de otra empresa. Caja, pagos, fiscal, recuperación completa de acceso y demás pendientes permanecen abiertos.

## Entrega 0.4.0

Base funcional de fase 4: cajas/turnos por sucursal, fondo inicial, registro manual de efectivo/transferencia/tarjeta independiente, pagos mixtos, cambio, descuentos y abonos por permiso, recibos internos con snapshot inmutable, reembolso completo por evento separado, movimientos adicionales, arqueo/cierre versionado y reportes del libro por persona/medio/tipo. Interfaz conectada e impresión desde navegador.

Una transacción conserva cuenta, recibo, ledger y auditoría; intención idempotente, bloqueo de saldo/turno, aislamiento y permisos mínimos evitan duplicados, sobrepagos y movimientos después del cierre. Cancelar una orden con pagos exige registrar primero su reembolso. Migración 003 preserva órdenes, roles personalizados y contratación pagada. billing es opcional y conserva las consultas históricas al desactivarse.

Fase 4 no se declara completa: faltan productos, impuestos/fiscal, políticas de descuentos configurables, reembolsos parciales, notas de crédito, crédito comercial, propinas, conciliación externa, exportaciones y reportes contables. Tarjeta/transferencia se registran como operaciones manuales realizadas fuera del sistema; no hay autorización ni consulta bancaria.

## Próximos incrementos

1. Obtener documentación oficial legible de DGII/CardNET y completar investigación con evidencia; revisar arquitectura y modelo con ambos responsables. AZUL ya ofrece información comercial accesible, pero no se obtuvo contrato de integración.
2. Completar invitaciones, recuperación segura, MFA enrollment/recovery, revisión de identidad global y protección distribuida del acceso. Ampliar la interfaz sobre los contratos existentes y validar accesibilidad con usuarios.
3. Fase 3 restante: equipos configurables, precios/paquetes avanzados y outbox/eventos por tenant. Los contratos base de clientes, catálogo, órdenes y consulta web del histórico completo ya están implementados.
4. Fase 4 restante: productos y precios avanzados, políticas de descuento configurables, reembolsos parciales, crédito comercial, propinas y exportaciones/reportes contables. Caja, cobros manuales, recibos y arqueo ya están implementados.
5. Fase 5: inventario operativo/comercial, bebidas, membresías, reservas, inspecciones y comisiones, cada uno con dependencias, datos y pruebas reales.
6. Fase 6: motor fiscal tras validar documentación oficial, secuencias, XML, firma, proveedores, certificación y contingencias.
7. Fase 7: intenciones de pago, adaptadores autorizados CardNET/AZUL, Bridge, reversos y conciliación.
8. Fase 8: planes comerciales, soporte, backups/restauración, observabilidad, revisión de seguridad y despliegue autorizado.

## Revisión para el otro colaborador

Revisar el almacén global de autenticación frente a recursos con RLS, scopes de sucursal, mínimos de permisos, bloqueo de licencia y límites iniciales de prueba. Para 0.2, revisar migrador ordenado, backfill de roles de sistema, líneas históricas inmutables, idempotencia y tabla de transiciones. El estado entregado es operativo: no equivale a pagado. Los roles personalizados no reciben permisos nuevos automáticamente. No hay implementaciones previas sustituidas: main contenía únicamente README.

No construir adaptadores bancarios basados en supuestos ni presentar resultados de pruebas como autorización externa.

## Entrega 0.5.0

Altas comerciales solo con invitación vinculada a correo y condiciones de licencia aprobadas por LosYordis, sin prueba automática. Migración 004 conserva datos y contratos y deja las pruebas automáticas anteriores pendientes de aprobación. Panel /superadmin con empresas, licencias, emisión y revocación de invitaciones; activación privada de fundadores con contraseña propia y confirmación TOTP. Se valida consumo concurrente, caducidad, revocación, límites, autorización, auditoría inmutable y acceso posterior. El cobro de suscripciones y soporte delegado permanecen pendientes.

## Entrega 0.6.0

Condiciones comerciales por contrato: nombre de plan, período mensual/anual/personalizado, precio opcional DOP/USD y conservación de condiciones en invitaciones. Historial de licencias en superadmin, paginado y aislado por empresa, con actor, motivo y valores anteriores/posteriores. Configuración → Mi licencia permite consultar las condiciones vigentes. Las modificaciones exigen versión para impedir sobrescrituras concurrentes. Migración 005 conserva contratos y aprobaciones sin inventar precios.

El catálogo reutilizable de planes, cobro/renovación automática, recordatorios y soporte delegado permanecen pendientes. Supabase queda a cargo de Yordi Lewis por indicación del usuario; este incremento continúa en la base PostgreSQL actual.

## Entrega 0.7.0

Historial de órdenes en la web por sucursal: visitas activas, entregadas y canceladas; placa completa/parcial, estado y días de recepción según la zona horaria del negocio. Paginación de más reciente a más antigua con desempate por ID y precisión de PostgreSQL; el contrato anterior por ID se mantiene. El detalle muestra referencia, servicios/precios históricos según permiso, fecha completa y autor de cada evento.

El historial conserva los permisos por empresa, sucursal y asignación; los lavadores no reciben importes y una licencia suspendida mantiene consulta. Este incremento usa el esquema 5 existente y no requiere migración de base de datos. Bahías/equipos configurables, paquetes y sincronización push continúan pendientes.

## Entrega 0.8.0

Catálogo de áreas por sucursal con nombre, capacidad, activación y versión; ocupación calculada de órdenes reales. Recepción y asignación seleccionan áreas registradas, con reserva atómica y capacidad ante concurrencia. El área queda libre al entregar, cancelar o reasignar. Se bloquean desactivaciones ocupadas y reducciones por debajo de la ocupación. Auditoría de cambios y nombres históricos conservados. Funciona sin el módulo de empleados.

Migración 006 conserva ubicaciones antiguas e idempotencia; la capacidad inicial admite órdenes activas heredadas. No se cambian contratos, precios, estados ni sesiones. Equipos/grupos de trabajo, paquetes y sincronización push continúan pendientes. Supabase permanece a cargo de Yordi Lewis.

## Cobro manual de suscripciones (migración 007)

LosYordis registra en `/superadmin` los cobros de suscripción recibidos fuera del sistema y la licencia se renueva con un cálculo del servidor: pago con revisión previa, claves de idempotencia, versión de licencia, auditoría en el historial y un registro append-only aislado por empresa. El listado de empresas muestra los días para el vencimiento, filtra por vencimiento y ofrece un recordatorio listo para copiar. Esquema 7.

Pendientes: cobro automático con un proveedor, recordatorios enviados desde el sistema (no hay correo ni WhatsApp), anulación de pagos, historial de pagos visible para el propietario, recibos imprimibles, catálogo reutilizable de planes y facturación fiscal.

## 0.9: comercial, superadmin y preparación de integraciones (migración 008)

Hecho: autorregistro con licencia pendiente, creación asistida con código de acceso, rechazo de registros, pruebas gratis (otorgar/extender/finalizar/convertir), ciclos trimestral y semestral, próxima fecha de pago separada del vencimiento, Mi licencia ampliada y aviso discreto, recordatorios por correo con cola, reintentos y cron, reparto 50/50 con anotación de transferencias, métricas y auditoría de plataforma, preparación e-CF (validadores, servicios, estructuras) y terminales (registro e interfaz, sin cobros). Pulido visual con CSS.

Pendiente: credenciales de correo y `CRON_SECRET`, verificación de correo en el autorregistro, cobro recurrente con AZUL o CardNET, emisión e-CF real, adaptadores de terminal y CashWash Bridge, recibos de suscripción y asesoría fiscal/legal del reparto.

## Contraseñas flexibles, navegación y vigencia de licencias (migración 013, 0.14)

Contraseñas de 8 a 1024 caracteres sin reglas de composición, con la misma política en la web y la API y 15 como mínimo para superadmin. Los paneles de `/superadmin` se abren desde su inicio y cada cambio de sección vuelve arriba tras renderizar la vista nueva, también al crear una orden desde Recepción. Las licencias registran su activación real y calculan el vencimiento en la zona horaria del negocio, con ciclos mensual, trimestral, semestral y anual, renovación manual o automática sin duplicados, días adicionales concedidos por el superadmin, zona horaria editable e historial por tipo de evento. Esquema 13 (originalmente 008 en `main`, renumerada al integrarse).

Pendientes: avisos enviados desde el sistema antes del vencimiento, historial de pagos visible para el propietario, recibos imprimibles y facturación fiscal.

## 0.15 — segundo factor del superadmin y límite de intentos

Hecho: TOTP obligatorio de nuevo en el login de superadmin, con alta guiada para cuentas sin autenticador confirmado; límite de intentos de login guardado en la base (por cuenta e IP y por IP) con la IP real del cliente; migración 014.

Pendiente: recuperación de MFA sin el operador de la base, códigos de respaldo y límites compartidos para el resto de rutas.
