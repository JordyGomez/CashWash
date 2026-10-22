# AZUL

Fuente solicitada: https://www.azul.com.do/Pages/es/Caja-Integrada-Azul.aspx

Primera consulta 2026-10-22: CONNECT 403. En la revisión 0.2 se obtuvo HTTP 200 y se leyó la página oficial. No se obtuvo SDK, contrato técnico ni autorización para integrar Caja Integrada. No hay cobros ni adaptador implementado.

La página describe conexión entre sistema de cobro y terminal, autoservicio del tarjetahabiente, almacenamiento de vouchers y cierre diario automático; presenta escenarios retail/restaurantes/hoteles/rent a car y enlaces de instructivos para Verifone MX-915 e Ingenico Lane 7000. Esto acredita la descripción comercial pública, no disponibilidad actual de cada modelo, compatibilidad con CashWash, versión de protocolo o certificación de un comercio.

Solicitar a AZUL documentación oficial de la modalidad presencial autorizada para cada comercio: afiliación, modelos/firmware, transporte, SDK/protocolo, credenciales, homologación, reversos, devolución, consultas, cierres y conciliación.

No reutilizar tramas de CardNET ni confundir API de comercio electrónico con integración presencial de Verifone. PaymentProvider será una interfaz común de intenciones y resultados; cada adquirente tendrá su adaptador independiente y pruebas oficiales.

La ruta actual devuelve INTEGRATION_NOT_CONFIGURED y no crea transacciones. No se han proporcionado endpoints, credenciales ni resultados ficticios.
