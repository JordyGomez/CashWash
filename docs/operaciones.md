# Operación de lavado — web y API 0.7

Flujo verificado: cliente opcional → vehículo → servicios de su sucursal/categoría → cotización del servidor → recepción → asignación opcional → trabajo → listo → entrega. La web implementa este flujo sobre la API real. Los cobros manuales se registran separadamente en Caja y cobros; la emisión fiscal está pendiente. Entregar una orden no confirma que haya sido pagada.

## Recepción y precios

Un vehículo no necesita placa ni cliente identificado. Si existe placa, se normaliza eliminando espacios/guiones y convirtiéndola a mayúsculas; es única dentro de su empresa. No se deduplican vehículos sin placa por marca/color. Los contactos del cliente son opcionales; crear un cliente requiere al menos un dato.

El catálogo pertenece a una sucursal. Cada servicio tiene duración y una o varias tarifas por categoría de vehículo. Importes expresados en centavos DOP mediante enteros; no hay tasas fiscales, descuentos, promociones, paquetes o membresías aplicados todavía.

Cotizar o recibir rechaza servicios inactivos, ajenos o sin tarifa para la categoría. El cliente HTTP no proporciona el total. Cada servicio puede aparecer una vez por orden. Nombre, duración y precio se copian a líneas inmutables; editar el catálogo no cambia órdenes anteriores.

POST /v1/orders requiere Idempotency-Key con UUID generado por el cliente para la intención de recepción. Repetir clave y solicitud devuelve la orden existente; cambiar datos con la misma clave produce 409. Dos solicitudes distintas no pueden abrir dos órdenes activas del mismo vehículo. La clave no se reutiliza después de entregar/cancelar.

## Empleados y estados

El empleado asignado debe estar activo, pertenecer al negocio y tener alcance sobre la sucursal y permiso de transición. El módulo empleados debe estar habilitado para asignar. Se admite trabajar sin asignación en negocios pequeños; el dueño conserva las acciones necesarias.

Los lavadores y detalladores solo consultan/transicionan sus órdenes asignadas. No pueden crear, reasignar, cancelar o entregar, ni consultar importes. Otros roles reciben permisos operativos explícitos. La API no acepta precios o permisos enviados por el empleado.

Los estados predeterminados son recibido, espera, asignado, exterior, interior, detailing, secado, inspección, listo, entregado y cancelado. Se pueden omitir etapas opcionales manteniendo el orden. Antes de listo debe haber una etapa de trabajo; entrega exige listo; cancelación exige motivo y que los pagos netos hayan sido reembolsados. Estados terminales no se reabren. Estado asignado requiere un empleado.

El dueño puede reducir el flujo visible, conservando recepción, trabajo, listo y estados terminales. No puede retirar estados utilizados por órdenes actuales. Los códigos y su orden siguen cerrados en esta versión: crear etiquetas/estados arbitrarios está pendiente.

Cada cambio exige version; una escritura simultánea obsoleta recibe 409. El historial conserva actor, sucursal, instante, antes/después, versión y segundos desde el último cambio de estado. Asignar o cambiar bahía no reinicia ese reloj. El historial y líneas no se pueden actualizar/eliminar con el rol runtime.

## Tablero

GET /v1/board devuelve un snapshot de órdenes activas autorizadas y conteos completos del alcance de empresa/sucursal/asignación. Prioriza las marcadas como urgentes y después el orden de recepción. Máximo 100 tarjetas; hasMore indica que hay más. La lista /v1/orders ofrece paginación por UUID para consultar todo el historial; board no admite cursor ni los filtros históricos nuevos.

La web agrupa tarjetas en espera, en proceso y listas; actualiza cada 15 segundos con pestaña visible y permite actualización manual. Muestra la hora del snapshot y avisa si hay más de 100 órdenes. No hay SSE/WebSocket ni arrastrar tarjetas. No mostrar un snapshot como información permanentemente actualizada. El historial de eventos permitirá ampliar la sincronización sin inferir hechos de un temporizador.

## Historial de visitas

La opción Historial consulta todas las órdenes autorizadas de la sucursal de trabajo, incluidas entregadas y canceladas. Ofrece placa completa/parcial normalizada, estado y fechas de recepción; buscar o cambiar de sucursal reinicia la paginación. Veinticinco visitas por página, ordenadas de más reciente a más antigua. Cada visita conserva su referencia y detalle, aunque el mismo vehículo regrese varias veces. El detalle incluye fechas completas y nombre del actor de cada evento. El importe operativo no representa un cobro.

GET /v1/orders añade sort=recent, plate, fromDate y throughDate (YYYY-MM-DD). Ambos días son inclusivos, en la zona horaria del negocio; la consulta usa medianoche local inicial y excluye medianoche del día posterior al final. El cursor after sigue siendo un UUID: para recent se valida su acceso y se compara (created_at,id) dentro de PostgreSQL, sin convertir a Date y perder microsegundos. Sin sort se conserva el contrato anterior por ID.

Un empleado con alcance de sucursal no consulta otra; un lavador solo ve visitas que tiene asignadas y nunca recibe importes, incluso en páginas o filtros. Los cursores recientes ajenos se rechazan. La licencia suspendida conserva la lectura histórica y bloquea nuevas operaciones. El historial no tiene límite global de 100 visitas: se recorre mediante páginas y dispone de actualización manual.

## Persistencia y actualización

La migración 002 añade el dominio operativo con RLS, referencias compuestas y restricciones. La migración 001 publicada no se modifica. Los roles de sistema existentes reciben los nuevos permisos correspondientes; los roles personalizados se conservan y no reciben accesos automáticamente.

PGlite aplica migraciones y permisos pendientes al arrancar, sin borrar datos. PostgreSQL requiere npm run db:migrate con el rol separado y reaplicar runtime-grants.sql. /health comprueba la versión esperada del esquema. La prueba de upgrade parte del esquema 0.1 y verifica conservación tras dos aperturas.
