# Investigación preliminar de operaciones

Fecha de revisión: 2026-10-22. Estado: **análisis inicial del brief; investigación externa de mercado y fiscal pendiente por bloqueo de red**. No se realizaron entrevistas ni observaciones en negocios. Las siguientes son hipótesis de diseño, no hallazgos de campo confirmados.

## Segmentos y necesidades a validar

| Modalidad | Cuello de botella probable | Función propuesta |
| --- | --- | --- |
| Un empleado / manual / presión | Recibir, lavar y cobrar interrumpe el trabajo | Recepción con mínimos datos, cola simple y cobro separado |
| Automatizado / túnel / gran volumen | Capacidad y seguridad de acceso | Cola de alta rotación y adaptador de equipos en una fase posterior |
| Ecológico / sin agua | Consumo y procedimientos distintos | Recetas de consumibles y catálogo configurable |
| A domicilio | Traslado y disponibilidad | Reservas por zona y capacidad real de equipos |
| Motocicletas / vehículos pesados | Precio y duración distintos | Categorías de vehículo y precios versionados |
| Detailing / interiores | Servicios largos y varias etapas | Citas, inspección, fotos consentidas y asignación de especialistas |
| Flotillas | Varios conductores y crédito comercial | Cuenta empresarial, contactos autorizados y cuentas por cobrar |
| Membresías | Vigencia y abuso de uso | Reglas por vehículo, período y tipo de servicio |
| Varias sucursales | Supervisión sin mezclar cajas o permisos | Sucursal obligatoria en operaciones y permisos limitados |
| Servicios complementarios | Extras duplicados o cobros olvidados | Paquetes y exclusiones de adicionales ya incluidos |

## Flujo propuesto

Recepción → identificación opcional del vehículo → cliente rápido → servicio y extras → cotización del servidor → orden → asignación → etapas de lavado → inspección → listo → cobro y entrega según política. Orden, factura y pago son entidades distintas.

La placa puede estar ausente; se necesita un identificador de orden único. El historial del vehículo debe sobrevivir cambios de contacto. Guardar precio e impuestos aplicados en cada línea de orden; cambiar el catálogo nunca altera el pasado.

Cada transición requiere actor, sucursal, instante, estado anterior, estado nuevo y versión esperada. Una orden lista no implica pagada. Una referencia manual de una tarjeta no confirma aprobación bancaria. Evitar duplicados con claves de idempotencia y restricciones de unicidad, no con botones deshabilitados.

## Prioridades

Esenciales: aislamiento, identidad, permisos, sucursales, clientes mínimos, vehículos, catálogo, precios, órdenes, cola, caja y trazabilidad. Esta entrega implementa la plataforma; las operaciones comienzan en fase 3.

Opcionales: productos, bebidas, fotos, comisiones, propinas, reservas, domicilio y notificaciones. Ocultar o desactivar sin borrar históricos; evaluar dependencias y permisos en backend.

Avanzadas: membresías, fidelización, flotillas, conciliación, terminales, motor fiscal, automatización de túneles, reportes y sincronización offline. Necesitan controles de concurrencia y validación específica.

Sin internet: primera versión requiere conectividad. No confirmar pagos o aprobación fiscal offline. Diseñar posteriormente una bandeja local de intenciones con UUID, sincronización idempotente y resolución explícita de conflictos.

## Fuentes y evidencia

| Fuente | Resultado de consulta 2026-10-22 |
| --- | --- |
| Brief maestro suministrado por el propietario | Leído: alcance, modalidades, fases y restricciones |
| Conversación «Integrar facturación electrónica» | Mensajes del usuario disponibles; respuestas técnicas referenciadas sin contenido recuperable |
| https://washify.com/ | CONNECT 403; no se atribuyen funciones ni comparaciones confirmadas |
| https://www.sonnysdirect.com/sonnys-controls | CONNECT 403; ruta/producto por verificar |
| https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/default.aspx | CONNECT 403 |
| https://dgii.gov.do/cicloContribuyente/facturacion/comprobantesFiscalesElectronicosE-CF/Paginas/documentacionSobreE-CF.aspx | CONNECT 403 |
| https://developers.cardnet.com.do/guias/integracion-caja/ | CONNECT 403 |
| https://www.azul.com.do/Pages/es/Caja-Integrada-Azul.aspx | CONNECT 403 |
| https://raw.githubusercontent.com/postgres/postgres/master/doc/src/sgml/ddl.sgml | Consultada: políticas por fila, default-deny, FORCE RLS y bypass de superusuarios |
| https://raw.githubusercontent.com/OWASP/CheatSheetSeries/master/cheatsheets/Authentication_Cheat_Sheet.md | Consultada: MFA, errores genéricos, límites de intentos, longitud de contraseña y reautenticación |

No se pudo realizar la comparación internacional exhaustiva pedida. Próxima investigación: obtener acceso a fuentes oficiales; comparar recepción, cola, membresías, multitienda, conciliación y trabajo offline con referencias verificables; validar procesos mediante entrevistas a negocios de cada segmento.
