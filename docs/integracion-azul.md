# AZUL

Fuente solicitada: https://www.azul.com.do/Pages/es/Caja-Integrada-Azul.aspx

Consulta 2026-10-22: CONNECT 403 por política de red. No se obtuvo SDK, contrato de terminales, listado de modelos ni autorización para integrar Caja Integrada. No hay cobros ni adaptador implementado.

Solicitar a AZUL documentación oficial de la modalidad presencial autorizada para cada comercio: afiliación, modelos/firmware, transporte, SDK/protocolo, credenciales, homologación, reversos, devolución, consultas, cierres y conciliación.

No reutilizar tramas de CardNET ni confundir API de comercio electrónico con integración presencial de Verifone. PaymentProvider será una interfaz común de intenciones y resultados; cada adquirente tendrá su adaptador independiente y pruebas oficiales.

La ruta actual devuelve INTEGRATION_NOT_CONFIGURED y no crea transacciones. No se han proporcionado endpoints, credenciales ni resultados ficticios.
