# AZUL

Fuente solicitada: https://www.azul.com.do/Pages/es/Caja-Integrada-Azul.aspx

Primera consulta 2026-10-22: CONNECT 403. En la revisión 0.2 se obtuvo HTTP 200 y se leyó la página oficial. No se obtuvo SDK, contrato técnico ni autorización para integrar Caja Integrada. No hay cobros ni adaptador implementado.

La página describe conexión entre sistema de cobro y terminal, autoservicio del tarjetahabiente, almacenamiento de vouchers y cierre diario automático; presenta escenarios retail/restaurantes/hoteles/rent a car y enlaces de instructivos para Verifone MX-915 e Ingenico Lane 7000. Esto acredita la descripción comercial pública, no disponibilidad actual de cada modelo, compatibilidad con CashWash, versión de protocolo o certificación de un comercio.

Solicitar a AZUL documentación oficial de la modalidad presencial autorizada para cada comercio: afiliación, modelos/firmware, transporte, SDK/protocolo, credenciales, homologación, reversos, devolución, consultas, cierres y conciliación.

No reutilizar tramas de CardNET ni confundir API de comercio electrónico con integración presencial de Verifone. PaymentProvider será una interfaz común de intenciones y resultados; cada adquirente tendrá su adaptador independiente y pruebas oficiales.

La ruta actual devuelve INTEGRATION_NOT_CONFIGURED y no crea transacciones. No se han proporcionado endpoints, credenciales ni resultados ficticios.

## Revisión 0.9 (2026-11-08)

Se leyó el documento oficial **«E-Commerce Webservices AZUL», versión 3.2 (2023)**, descargado de azul.com.do. Hechos relevantes:
- Ambientes: pruebas `https://pruebas.azul.com.do/WebServices/{SOAP|JSON|HTTP}/Default...`, producción `https://pagos.azul.com.do/...` con respaldo `https://contpagos.azul.com.do/...`.
- Autenticación: certificados digitales emitidos por AZUL por ambiente (autenticación mutua) y cabeceras `Auth1`/`Auth2`; los factores de producción se entregan tras certificar en pruebas.
- Transacciones: `Sale`, `Hold` (preautorización) + `ProcessPost`, `ProcessVoid`, `Refund`, `VerifyPayment`, `SearchPayments`. Aprobación: `ResponseCode=ISO8583` con `IsoCode=00`.
- Bóveda de datos (DataVault): token de tarjeta (`DataVaultToken`, vencimiento AAAAMM) para ventas posteriores sin repetir la tarjeta; solo si el servicio está contratado.
- Suscripciones: «Recurrencia de Pagos vía Webservices» (`recurringsubscriptioncreate`) crea recurrencias con frecuencia y máximo de repeticiones; requiere datos de tarjeta, por lo que la captura debe hacerse en la Página de Pago o con DataVault, nunca en servidores de CashWash.
- La «Captura múltiple (Split Shipment)» permite varias capturas de una preautorización; **no** es un reparto de fondos entre beneficiarios.
- El tarifario lista «Pagos recurrentes» y «Bóveda de datos» como productos con costo.

Caja Integrada (presencial) sigue sin contrato técnico ni SDK. Preparado en 0.9: el mismo modelo de terminales e intenciones descrito para CardNET. Para avanzar: afiliación, documentación de Caja Integrada, equipos Verifone/Ingenico certificados y laboratorio.
