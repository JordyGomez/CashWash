# Licencias

Estados admitidos: TRIAL, ACTIVE, PAST_DUE, GRACE_PERIOD, SUSPENDED, CANCELLED y EXPIRED. El alta requiere una invitación privada emitida por un superadmin de LosYordis para un correo concreto. La invitación establece estado ACTIVE o TRIAL, vencimiento, módulos y límites; caduca en 48 horas, puede revocarse y solo se canjea una vez. No se concede una prueba automática ni una duración predeterminada. Los datos de licencia enviados por el dueño no se aceptan.

Toda escritura requiere approved_at, establecido por LosYordis. Con esa aprobación, TRIAL/ACTIVE/PAST_DUE permiten escritura mientras expires_at sea futura. PAST_DUE o GRACE_PERIOD permiten escritura durante grace_until. SUSPENDED/CANCELLED/EXPIRED nunca autorizan escritura. La consulta histórica y la gestión de credenciales permanecen accesibles; los módulos no contratados mantienen sus restricciones.

La API calcula la vigencia con fechas del servidor en cada petición, sin depender de una clave local. Límites de sucursales y empleados se aplican bajo bloqueo de la licencia para serializar altas concurrentes. Reducir un límite no borra datos existentes.

Solo superadmin autenticado con MFA modifica licencia por la ruta administrativa; exige razón y audita valores anteriores/posteriores y actor real. No equivale a una confirmación automática de pago de suscripción.

El cobro de suscripción a LosYordis, recordatorios, catálogo reutilizable de planes, descuentos y portal comercial están pendientes. Los pagos del cliente al negocio se registran como un dominio separado mediante caja/cobros manuales; no pagan la suscripción del negocio. El superadmin selecciona los módulos de cada prueba; operations es obligatorio. La migración 003 añade billing únicamente a licencias TRIAL, sin activarlo ni ampliar contratos pagados. Las actualizaciones comerciales deben incluir todos los módulos contratados. SSE sigue pendiente; una sesión actual recibe el cambio en la siguiente petición.

## Control de altas en 0.5

La migración 004 conserva datos e historial. Las antiguas pruebas automáticas quedan sin aprobación y permiten únicamente consulta hasta que LosYordis active su licencia. Conserva la aprobación de contratos anteriores y de pruebas con una modificación administrativa auditada. El runtime continúa sin propiedad de tablas ni bypass de RLS.

El panel `/superadmin` muestra empresas y sus licencias, permite actualizar sus condiciones con un motivo y ofrece emisión/revocación de invitaciones. La autorización es inmediata en la siguiente petición; el estado visual se actualiza mediante el polling existente. Aprobar una licencia es una decisión manual auditada de LosYordis, no una confirmación automática de pago.

## Condiciones comerciales en 0.6

Cada licencia e invitación puede indicar nombre de plan, período MONTHLY/ANNUAL/CUSTOM, precio acordado en centavos y moneda DOP/USD. El período describe el acuerdo comercial; el administrador establece explícitamente vencimiento y gracia al renovar. No se generan cargos, renovaciones ni confirmaciones bancarias automáticas. Un importe vacío es desconocido; cero es una gratuidad explícita.

La migración 005 añade estas condiciones sin cambiar vigencia, aprobación, límites, módulos ni auditoría existente. Los contratos anteriores quedan como Personalizado/CUSTOM, moneda DOP y precio NULL. Las invitaciones anteriores siguen siendo válidas. Omitir commercial en una actualización conserva las condiciones guardadas. Toda actualización exige la versión leída; un conflicto responde STALE_VERSION/409 sin cambiar ni auditar otra aprobación.

El superadmin consulta el historial de aprobación/cambios por empresa, con actor, fecha, motivo y valores anteriores/posteriores. El historial usa paginación por fecha/ID bajo el contexto RLS explícito de esa empresa. La sección Configuración → Mi licencia muestra al negocio las condiciones actuales, incluso cuando solo puede consultar.
