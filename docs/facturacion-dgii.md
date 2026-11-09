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

## Revisión 0.9 (2026-11-08): investigación y preparación

**Acceso a fuentes.** `dgii.gov.do` volvió a responder HTTP 403 (acceso denegado del sitio) desde este entorno, aun con el dominio permitido en la red de la sesión. Se leyó una copia pública de la **«Descripción Técnica de Facturación Electrónica», DGII, versión 1.5 (mayo 2023)**, alojada por un proveedor de facturación (felwiki.thefactoryhka.com.do). Antes de emitir hay que contrastarla con la versión vigente, los XSD actuales (la búsqueda indica XSD de los tipos 31–47 actualizados en 2025–2026) y el instructivo oficial de firma.

**Hechos tomados de la Descripción Técnica v1.5:**
- Formatos XML y etiqueta raíz: e-CF `ECF`, aprobación comercial `ACECF`, acuse de recibo `ARECF`, anulación de secuencias `ANECF`, resumen de factura de consumo `RFCE`.
- Ambientes: pre-certificación `testecf`, certificación `certecf` y producción `ecf`, bajo `https://ecf.dgii.gov.do/{ambiente}/...` y `https://fc.dgii.gov.do/{ambiente}/...` (facturas de consumo).
- Autenticación: `GET .../autenticacion/api/autenticacion/semilla` devuelve una semilla XML; se firma con el certificado y se envía a `.../validarsemilla`, que devuelve un token Bearer con fecha de expiración.
- Recepción: `POST .../recepcion/api/facturaselectronicas` devuelve un `trackId`. Las facturas de consumo (32) **menores a RD$250,000.00** se envían como resumen RFCE a `https://fc.dgii.gov.do/{ambiente}/recepcionfc/api/recepcion/ecf`; las iguales o mayores, completas.
- Consulta por trackId (`.../consultaresultado/api/consultas/estado`): 0 no encontrado, 1 aceptado, 2 rechazado, 3 en proceso, 4 aceptado condicional.
- Otros servicios: consulta de estado, consulta de trackIds, aprobación comercial, anulación de rangos, directorio y consulta de timbre (QR versión 8) `.../consultatimbre` y `.../consultatimbrefc`.
- Código de seguridad: los primeros seis caracteres del `SignatureValue` de la firma.
- Firma: SHA-256; el campo SN del certificado corresponde al RNC, cédula o pasaporte del titular; sin preservar espacios; el XML firmado no puede alterarse. No se admiten etiquetas vacías. Nombre de archivo: `RNCEmisor + e-NCF + .xml`.
- Secuencias de pre-certificación: 1 a 10.000.000 por tipo (consumo 32: hasta 50.000.000).

**Implementado en `apps/api/src/fiscal.ts` (sin emitir nada):** tipos e-CF 31–47, formato y validación de e-NCF (`E` + tipo + 10 dígitos), dígito verificador de RNC (comprobado con los RNC de ejemplo de la propia DGII) y de cédula, regla RFCE por monto, código de seguridad, nombre de archivo, rutas de servicios por ambiente, construcción de la URL del timbre, mapa de estados y la interfaz `DgiiClient` (con `notConfiguredDgii`). En la base: `fiscal_profiles`, `fiscal_sequences` y `fiscal_documents`, que impiden marcar un documento como aceptado sin trackId ni código de la DGII. En la web: Configuración → «Facturación electrónica (e-CF)» con la lista de requisitos.

**Lo que falta y quién lo provee:**
1. Postulación y habilitación de cada negocio (o de LosYordis como proveedor de software) ante la DGII y aprobación del set de pruebas de certificación.
2. Certificado digital de una entidad autorizada por empresa, con custodia en un gestor de secretos (no en la base).
3. XSD y documentación vigentes descargados por un canal que la DGII permita.
4. Desarrollo: generador XML por tipo según XSD, firma XMLDSig, cliente HTTP con token, consulta de estados, representación impresa con QR, notas de crédito/débito, contingencia y reportes. Sin esto, `canIssue` permanece en false.
5. Asesoría fiscal para elegir tipo de comprobante por cliente y las reglas de ITBIS del negocio.
