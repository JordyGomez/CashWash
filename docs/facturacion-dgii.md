# Facturación electrónica DGII

Estado: **no implementada, no certificada y no configurada**. No se emiten NCF/e-NCF ni se firman o transmiten documentos. La ruta de activación devuelve 409.

Consulta intentada el 2026-10-22: la política de salida devolvió CONNECT 403 para:

- https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/default.aspx
- https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx
- https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscales/Paginas/tiposComprobantes.aspx

Ley 32-23, Reglamento 587-24, avisos vigentes, Ley 172-13, exenciones/reportes y requisitos por contribuyente deben verificarse con fuentes oficiales y asesoría especializada. No se fijan plazos legales, tasas ni exenciones como hechos confirmados.

Tipos solicitados en el brief para investigar: E31 crédito fiscal, E32 consumo, E33 débito, E34 crédito, E41 compras, E43 gastos menores, E44 regímenes especiales, E45 gubernamental, E46 exportación y E47 pagos al exterior; también NCF tradicionales B01–B04 y especiales. Esta lista describe el alcance solicitado, no una validación normativa actual.

El futuro motor considerará intención fiscal, perfil del emisor/receptor, régimen y secuencias autorizadas. Tener RNC no basta para elegir crédito fiscal. Pedir datos faltantes con lenguaje sencillo antes de emitir; una orden nunca se presenta como comprobante fiscal.

Previo a fase 6: identificar modalidad propia/proveedor autorizado, XML/XSD y versiones oficiales, certificado y custodia de clave, autorización, pruebas/certificación, secuencias, QR/representación impresa, consultas, acuses, notas de corrección, contingencias y reportes 606–609 aplicables. Envío técnico, recepción y aceptación fiscal serán estados diferentes.

No hay endpoints DGII, certificados, credenciales o secuencias inventados. La integración real permanece bloqueada hasta completar investigación y habilitación por negocio.

Revisión 0.2, 2026-10-22: el entorno ahora indica red habilitada. Las tres páginas se reintentaron y devolvieron HTTP 403 con una página de acceso denegado del sitio. Ya no se diagnostica automáticamente como falta de allowlist. Es necesario obtener documentación oficial legible por un canal permitido antes de fijar reglas, XSD o plazos.
