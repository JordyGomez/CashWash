# Licencias

Estados admitidos: TRIAL, ACTIVE, PAST_DUE, GRACE_PERIOD, SUSPENDED, CANCELLED y EXPIRED. El alta requiere una invitación privada emitida por un superadmin de LosYordis para un correo concreto. La invitación establece estado ACTIVE o TRIAL, vencimiento, módulos y límites; caduca en 48 horas, puede revocarse y solo se canjea una vez. No se concede una prueba automática ni una duración predeterminada. Los datos de licencia enviados por el dueño no se aceptan.

Toda escritura requiere approved_at, establecido por LosYordis. Con esa aprobación, TRIAL/ACTIVE/PAST_DUE permiten escritura mientras expires_at sea futura. PAST_DUE o GRACE_PERIOD permiten escritura durante grace_until. SUSPENDED/CANCELLED/EXPIRED nunca autorizan escritura. La consulta histórica y la gestión de credenciales permanecen accesibles; los módulos no contratados mantienen sus restricciones.

La API calcula la vigencia con fechas del servidor en cada petición, sin depender de una clave local. Límites de sucursales y empleados se aplican bajo bloqueo de la licencia para serializar altas concurrentes. Reducir un límite no borra datos existentes.

Solo superadmin autenticado con MFA modifica licencia por la ruta administrativa; exige razón y audita valores anteriores/posteriores y actor real. No equivale a una confirmación automática de pago de suscripción.

El cobro automático de suscripciones, los recordatorios enviados desde el sistema, el catálogo reutilizable de planes, los descuentos y el portal comercial están pendientes; el cobro manual se describe en «Cobro y renovación manual». Los pagos del cliente al negocio se registran como un dominio separado mediante caja/cobros manuales; no pagan la suscripción del negocio. El superadmin selecciona los módulos de cada prueba; operations es obligatorio. La migración 003 añade billing únicamente a licencias TRIAL, sin activarlo ni ampliar contratos pagados. Las actualizaciones comerciales deben incluir todos los módulos contratados. SSE sigue pendiente; una sesión actual recibe el cambio en la siguiente petición.

## Control de altas en 0.5

La migración 004 conserva datos e historial. Las antiguas pruebas automáticas quedan sin aprobación y permiten únicamente consulta hasta que LosYordis active su licencia. Conserva la aprobación de contratos anteriores y de pruebas con una modificación administrativa auditada. El runtime continúa sin propiedad de tablas ni bypass de RLS.

El panel `/superadmin` muestra empresas y sus licencias, permite actualizar sus condiciones con un motivo y ofrece emisión/revocación de invitaciones. La autorización es inmediata en la siguiente petición; el estado visual se actualiza mediante el polling existente. Aprobar una licencia es una decisión manual auditada de LosYordis, no una confirmación automática de pago.

## Condiciones comerciales en 0.6

Cada licencia e invitación puede indicar nombre de plan, período MONTHLY/ANNUAL/CUSTOM, precio acordado en centavos y moneda DOP/USD. El período describe el acuerdo comercial; el administrador establece explícitamente vencimiento y gracia al renovar. No se generan cargos, renovaciones ni confirmaciones bancarias automáticas. Un importe vacío es desconocido; cero es una gratuidad explícita.

La migración 005 añade estas condiciones sin cambiar vigencia, aprobación, límites, módulos ni auditoría existente. Los contratos anteriores quedan como Personalizado/CUSTOM, moneda DOP y precio NULL. Las invitaciones anteriores siguen siendo válidas. Omitir commercial en una actualización conserva las condiciones guardadas. Toda actualización exige la versión leída; un conflicto responde STALE_VERSION/409 sin cambiar ni auditar otra aprobación.

El superadmin consulta el historial de aprobación/cambios por empresa, con actor, fecha, motivo y valores anteriores/posteriores. El historial usa paginación por fecha/ID bajo el contexto RLS explícito de esa empresa. La sección Configuración → Mi licencia muestra al negocio las condiciones actuales, incluso cuando solo puede consultar.

## Cobro y renovación manual

LosYordis cobra las suscripciones fuera del sistema (transferencia, efectivo o tarjeta por otro canal) y las registra en `/superadmin`. No hay proveedor de pagos, webhooks, cobros automáticos ni datos de tarjeta; el registro es interno y no es un comprobante fiscal.

**Registrar un pago.** Desde la empresa se abre «Registrar pago»: importe, moneda, medio (transferencia, efectivo, tarjeta cobrada por otro canal u otro), referencia opcional, nota opcional y el período pagado. Una pantalla de revisión muestra el período que cubre y el vencimiento resultante antes de confirmar; ese cálculo lo hace el servidor.

**Cómo se renueva.** El nuevo período empieza en el vencimiento actual si aún no pasó, o en el momento del pago si la licencia ya venció, de modo que nunca se pierden días pagados ni se regalan los vencidos. Mensual suma meses y anual suma años de 12 meses por período pagado (1 a 24), calculados en la zona horaria del negocio. Una licencia personalizada no se renueva por períodos: se indica la nueva fecha de vencimiento. El vencimiento no puede pasar de 10 años.

**Qué cambia en la licencia.** El estado pasa a ACTIVE, se limpia el período de gracia, se registra la aprobación del superadmin y la versión avanza. Los límites, módulos y condiciones comerciales no cambian. Una licencia CANCELLED no se renueva con un pago: primero se reactiva desde «Gestionar licencia». Una licencia vencida vuelve a permitir escrituras en la siguiente petición.

**Garantías.** El registro es append-only: ni el rol de ejecución ni un trigger permiten editar o borrar un pago, y está aislado por empresa con RLS. Cada pago exige una clave de idempotencia: repetir la misma solicitud devuelve el pago original sin extender dos veces, y reutilizar la clave con otros datos responde 409. Como el resto de cambios de licencia, exige la versión leída y queda en el historial con el pago, el actor y los valores anteriores y posteriores.

**Cobranza.** La lista de empresas muestra cuántos días faltan o cuántos lleva vencida cada licencia y permite filtrar por las que vencen en 30 días, las vencidas o en gracia y las pendientes de activación; el filtro aplica a la página cargada. «Copiar recordatorio» deja en el portapapeles un mensaje con el plan, el precio y la fecha, para enviarlo por el canal que use LosYordis. El sistema no envía correos ni mensajes.

**Límites actuales.** No existe anular un pago: un error se corrige con un nuevo ajuste de la licencia y queda documentado en el historial. El propietario de la empresa aún no ve el historial de pagos, solo el vencimiento en Configuración → Mi licencia. No hay recibos de suscripción imprimibles ni facturación fiscal; qué comprobante corresponde debe confirmarlo un asesor fiscal.

## Vigencia desde la activación (migración 008)

**Activación real.** `activated_at` registra la fecha y hora en que la licencia empieza a usarse: cuando el dueño activa su empresa con la invitación, o cuando LosYordis aprueba por primera vez una licencia que nunca se había activado. Una invitación con ciclo periódico no guarda fecha de vencimiento ni consume días mientras espera. Las licencias ya aprobadas reciben como activación la fecha de registro de su empresa; sus vencimientos y estados no cambian.

**Cálculo del vencimiento.** Los ciclos mensual, trimestral (3 meses), semestral (6 meses) y anual vencen un período después de la activación, sumando meses en la zona horaria del negocio (America/Santo_Domingo por defecto, editable en Configuración → Identidad del negocio). Por ejemplo, una licencia mensual activada el 15 de noviembre de 2026 vence el 15 de diciembre de 2026 a la misma hora. Si el día no existe en el mes de destino se usa el último día del mes (31 de enero → 28 o 29 de febrero), y varios períodos se cuentan desde el inicio para no perder el día original (31 de enero + 2 meses = 31 de marzo). El cálculo vive en la función SQL `license_period_end`, que usan la activación, los cobros y la renovación automática. Las licencias personalizadas usan una fecha explícita.

**Renovación manual o automática.** Cada licencia tiene un modo. Manual (predeterminado) se renueva al registrar un pago. Automática se extiende sola hasta el siguiente fin de período cuando el anterior termina, siempre que la licencia esté activa y aprobada; la renovación se aplica en la siguiente petición de la empresa o al consultarla desde `/superadmin`, queda en el historial como «Renovación automática» y es segura ante peticiones simultáneas: la fila se bloquea y la condición se vuelve a evaluar, así que solo una petición renueva. `paid_through` guarda hasta dónde está cubierta la licencia: un pago de una licencia automática cubre primero los períodos ya renovados sin pagar, en lugar de añadir otro, de modo que el mismo período no se extiende dos veces.

**Días adicionales.** Desde `/superadmin`, «Conceder días» suma de 1 a 365 días al vencimiento vigente, o a hoy si ya venció, con un motivo obligatorio. No cuentan como pagados ni cambian el estado: una licencia suspendida o vencida se reactiva desde «Gestionar licencia». Exige la versión leída, así que un doble clic no concede los días dos veces.

**Modificación manual.** «Gestionar licencia» permite cambiar el vencimiento; solo se envía si se modificó, de modo que guardar otros datos no lo altera. Cada cambio queda auditado.

**Historial.** El historial distingue activaciones, pagos, días adicionales, renovaciones automáticas, suspensiones, cancelaciones, reactivaciones y cambios de condiciones, con actor, fecha, motivo y valores anteriores y posteriores.
