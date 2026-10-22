# Licencias

Estados admitidos: TRIAL, ACTIVE, PAST_DUE, GRACE_PERIOD, SUSPENDED, CANCELLED y EXPIRED. Un negocio nuevo obtiene una prueba de 14 días con una sucursal y cinco identidades activas, incluyendo al dueño; son reglas iniciales del producto sujetas a revisión comercial.

TRIAL/ACTIVE/PAST_DUE permiten escritura mientras expires_at sea futura. PAST_DUE o GRACE_PERIOD permiten escritura durante grace_until. SUSPENDED/CANCELLED/EXPIRED nunca autorizan escritura. La consulta histórica y la gestión de credenciales permanecen accesibles; los módulos no contratados mantienen sus restricciones.

La API calcula la vigencia con fechas del servidor en cada petición, sin depender de una clave local. Límites de sucursales y empleados se aplican bajo bloqueo de la licencia para serializar altas concurrentes. Reducir un límite no borra datos existentes.

Solo superadmin autenticado con MFA modifica licencia por la ruta administrativa; exige razón y audita valores anteriores/posteriores y actor real. No equivale a una confirmación automática de pago de suscripción.

Planes mensuales/anuales, cobro de suscripción a LosYordis, recordatorios, tarifas, descuentos y portal comercial están pendientes. Los pagos del cliente al negocio serán un dominio separado. La UI en vivo y SSE siguen pendientes; una sesión actual recibe el cambio en la siguiente petición.
