# CashWash Bridge — diseño previo

No hay agente instalable en esta entrega. Construirlo antes de obtener contratos de terminal podría crear una falsa compatibilidad.

Contrato propuesto: dispositivo vinculado a tenant/sucursal, código de emparejamiento de un solo uso y corta duración, clave individual revocable, conexión saliente autenticada, heartbeat y cola duradera de instrucciones idempotentes. Nunca abrir puertos públicos hacia la terminal ni ofrecer ejecución remota arbitraria de comandos.

Registrar versión, dispositivo, última conexión, terminal autorizada y fallos sin PAN/PIN/CVV. Cada mensaje debe verificar tenant, sucursal, dispositivo, terminal, intención e importe del servidor. Credenciales en almacén seguro del sistema operativo; actualizaciones firmadas, verificación de integridad y revocación.

Instalador, servicio del sistema operativo, certificados, detección, vinculación, reconexión y actualización son entregables de fase 7. Compatibilidad concreta y pruebas de operaciones requieren autorización de CardNET/AZUL y equipos compatibles.
