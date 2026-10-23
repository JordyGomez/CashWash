# Caja y cobros manuales — 0.4

Registro financiero interno para las órdenes del car wash. La operación del vehículo, el saldo y la futura factura fiscal son dominios separados. Esta versión permite registrar dinero que el operador confirma haber recibido fuera del sistema; no conecta terminales ni verifica transferencias con el banco.

## Flujo de trabajo

1. El propietario habilita **Caja y cobros** en Configuración, si está contratado. La prueba gratuita incluye la contratación; la preferencia permanece desactivada hasta habilitarla.
2. Un usuario con cash.manage crea una caja por sucursal. Cada caja admite un único turno abierto.
3. El cajero abre su turno con el fondo inicial contado, selecciona una orden pendiente y registra los medios de pago. Se pueden combinar efectivo, transferencia y tarjeta independiente, una línea por medio.
4. El primer recibo fija una cuenta interna con las líneas históricas de la orden, comercio, sucursal, vehículo, cliente identificado y descuento autorizado. Los pagos siguientes conservan esos valores.
5. El arqueo compara efectivo esperado con contado. Si existen diferencias se exige una explicación; el cierre conserva ambos importes, la diferencia y las identidades de apertura/cierre. Un movimiento posterior cambia la versión y obliga a consultar otra vez antes de cerrar.

La web ofrece búsqueda de órdenes por placa/UUID, consulta de saldadas/canceladas, recibos, historial paginado de turnos/movimientos, impresión desde el navegador y reporte por persona, medio y clase de movimiento. Los importes del reporte proceden del libro de caja y no representan una declaración de ingresos fiscales.

## Importes y saldos

Todo comando utiliza enteros en centavos DOP; los campos desconocidos, decimales y medios de pago no admitidos se rechazan. Las órdenes ya contienen precios históricos, por lo que editar el catálogo no altera una cuenta anterior. El cliente nunca proporciona el total de la orden.

El efectivo recibido puede superar el importe aplicado: el recibo muestra el cambio y la caja aumenta únicamente por el importe aplicado. Transferencia y tarjeta independiente requieren referencia; no admiten cambio. Nunca introducir PAN, PIN o CVV en referencias o notas. La API no acepta campos dedicados de tarjeta ni un medio integrado.

El pago normal cubre todo el saldo. Un abono exige allowPartial y billing.partial; conserva el saldo pendiente para futuros cobros. No hay límites de crédito, vencimientos, financiación ni cuentas de crédito comercial. Un descuento exige billing.discount y motivo, se fija con el primer recibo y conserva quién lo autorizó. No se cambia después de emitirlo. Una cortesía del total admite un recibo cero con tenders vacío y no inventa movimientos de dinero.

El saldo es total interno menos cobros registrados y no reembolsados. Se distingue PENDING, PARTIAL, PAID y REFUNDED. Estos estados son internos; PAID no equivale a autorización bancaria. Una orden con pagos netos no puede cancelarse antes de registrar su reembolso. La entrega no genera un cobro automático.

## Reembolsos y efectivo

billing.refund permite registrar la devolución completa de un recibo por sus medios originales, con motivo y turno abierto de la misma sucursal. Los medios externos requieren referencia de la devolución efectuada fuera de CashWash. Se conserva el recibo original y se agrega un evento con actor, fecha y razón. Cada recibo se reembolsa una sola vez; no hay reembolsos parciales, notas de crédito ni reversos enviados a adquirentes.

Si el turno original cerró, se puede usar otro turno abierto de la misma sucursal. La caja debe disponer del efectivo esperado para devolver su parte en efectivo. Entradas y salidas adicionales exigen cash.adjust, importe positivo y motivo; no permiten efectivo esperado negativo. Una salida puede documentar un gasto menor, pero no implementa el módulo de gastos, categorías contables o aprobación escalonada.

Un cajero opera y cierra sus propios turnos. cash.manage permite administrar cajas y operar turnos del equipo dentro del alcance de sucursal. El propietario y el administrador de sucursal disponen de las acciones financieras; el encargado dispone de descuentos/abonos/reportes y movimientos propios, sin reembolso inicial. CASHIER cobra y abre/cierra turnos propios; recepción, lavadores y supervisión no reciben permisos financieros automáticamente.

## Integridad, concurrencia y persistencia

Los comandos monetarios y apertura/cierre requieren Idempotency-Key UUID. La misma clave, ruta, actor y contenido normalizado recuperan el registro; contenido distinto produce 409. Un reintento de cobro recupera el recibo incluso después del cierre del turno. No reutilizar claves para otra intención. Ante respuesta perdida, repetir la misma intención sin generar otra clave; la web la conserva mientras se mantiene el formulario y su contenido.

Una transacción aplica cuenta, recibo, líneas de caja, versión y auditoría conjuntamente. Se bloquean licencia, orden y turno según la operación; el bloqueo de licencia actual serializa escrituras de una empresa. Un índice único evita aperturas dobles y otro fija una cuenta por orden. Los pagos simultáneos no pueden superar el saldo y un cierre no incorpora cobros posteriores. Mejorar granularidad del bloqueo requiere conservar estas garantías.

Las seis tablas nuevas usan FORCE RLS y referencias compuestas a empresa/sucursal. Recibos, cuentas internas, reembolsos y movimientos son append-only para el rol SQL. Los triggers impiden insertar recibos/asientos en turnos cerrados y modificar sus arqueos. El runtime no es propietario ni puede eludir RLS. Las lecturas financieras son no-store y comprueban permisos y sucursal.

Las consultas históricas siguen disponibles con permiso al desactivar el módulo o vencer/suspender la licencia; las escrituras quedan bloqueadas. Hay que cerrar los turnos antes de desactivar cobros. No se borran registros. La migración 003 amplía permisos de roles de sistema y la contratación TRIAL; no concede permisos a roles personalizados ni cambia contratos ACTIVE u otras licencias pagadas.

## Límites de esta entrega

No hay factura fiscal, NCF/e-CF, impuestos calculados, productos/inventario, propinas, políticas configurables de descuento, conciliación con extractos bancarios, exportaciones, reportes contables, cajas offline, apertura de gaveta ni impresora integrada. La impresión usa el navegador y un recibo interno identificado por UUID. La implementación y autorización de DGII/CardNET/AZUL siguen pendientes.
