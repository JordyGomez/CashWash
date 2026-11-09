# CardNET

Fuente solicitada: https://developers.cardnet.com.do/guias/integracion-caja/

Primera consulta 2026-10-22: CONNECT 403. Revisión 0.2: la petición llega al host y devuelve HTTP 200, pero el cuerpo solo contiene un desafío de seguridad Incapsula, sin la guía técnica. Un estado 200 no prueba acceso a la documentación. No se descargó ni verificó el contrato ECR. No existe adaptador de cobro implementado, afiliación, terminal homologada ni aprobación comercial de esta plataforma.

El brief pide estudiar TCP/IP, posible puerto 7060, lista blanca de IP, tramas ENQ/ACK/SYN/EOM/EOT/FS, venta, reversos, cierre, anulación, consultas y conciliación. Son puntos por confirmar según la versión habilitada; no se han convertido en constantes de un protocolo supuesto.

Requerimientos pendientes: documentación oficial versionada, afiliación por negocio, autorización de integración, modelos/firmware, laboratorio y terminal de prueba, evidencia verificable de respuestas, tiempos máximos, seguridad de canal y proceso de certificación.

Diseño previsto: intención idempotente del servidor → Bridge emparejado a negocio/sucursal/terminal → operación autorizada → evidencia → validación del backend → conciliación. Una pérdida de respuesta produce UNKNOWN, nunca aprobación por temporizador. Reintentar transporte no autoriza un segundo cargo.

Los fondos deben ir al comercio afiliado. No se almacena información sensible de tarjetas y no se exponen terminales a internet. Actualmente cualquier intento de activación responde INTEGRATION_NOT_CONFIGURED.

## Revisión 0.9 (2026-11-08)

`developers.cardnet.com.do` sigue respondiendo con un desafío de seguridad (Incapsula) sin la guía. Por búsqueda se confirma que el portal oficial organiza su documentación en Botón de Pago, Tokenización, Integración Caja e Integración POS Android, y que la guía de caja describe mensajes ENQ/ACK/NACK/EOT/EOM entre caja y terminal. CardNET anuncia «Pagos recurrentes» entre sus soluciones, sin detalle técnico público verificado. No se encontró documentación de reparto automático de fondos entre varios beneficiarios.

Preparado en 0.9: registro de terminales por empresa y sucursal (`payment_terminals`), intención de cobro con estados y transiciones (`terminal_payment_intents`, `intentTransitions`) y la interfaz `TerminalAdapter` (cobro, anulación, devolución, consulta, cierre). Activar una terminal o cobrar responde 409 hasta tener un adaptador certificado. No se guardan PAN, PIN ni CVV; la base solo admite los últimos cuatro dígitos.

Para avanzar: solicitar a CardNET la guía de Integración Caja vigente, ambiente de pruebas, terminal de laboratorio, afiliación del comercio y proceso de certificación; para suscripciones, la documentación de tokenización y cobros recurrentes.
