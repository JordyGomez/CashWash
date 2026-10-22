# Investigación preliminar de operaciones

Fecha de revisión: 2026-10-22. Estado: **análisis operativo y revisión documental parcial de fuentes oficiales de proveedores**. La red del entorno ahora permite consultar varias fuentes; DGII y la guía CardNET siguen inaccesibles por sus respuestas de seguridad. No se realizaron entrevistas ni observaciones en negocios. Las necesidades de segmentos siguientes son hipótesis de diseño, no hallazgos de campo confirmados.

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

Esenciales: aislamiento, identidad, permisos, sucursales, clientes mínimos, vehículos, catálogo, precios, órdenes, cola, caja y trazabilidad. La entrega 0.2 implementa la plataforma y la API de operación/cola; 0.3 añade la interfaz. Caja y pagos siguen pendientes.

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

La tabla anterior registra el primer intento. En la revisión 0.2 la red ya figura habilitada y se obtuvieron los siguientes resultados:

| Fuente consultada | Evidencia y límite |
| --- | --- |
| https://drb.com/tunnel_solutions/point-of-sale/washify?from=washifycom | Página oficial de Washify, destino de washify.com: describe POS cloud para sitios pequeños, CRM, membresías, inventario, personal, flotillas y agenda de detailing |
| https://drb.com/tunnel_solutions/point-of-sale/patheon | Página oficial: plataforma hybrid-cloud, portal/POS, gestión de cola, planes, configuraciones por sitio e integración con controladores; incluye hardware local en el paquete descrito |
| https://drb.com/starting_a_successful_car_wash_business/choosing_car_wash_pos_software | Guía del proveedor: evaluar operación, personal, datos, múltiples sitios, compatibilidad, exportación y limitaciones cloud frente a fallas de internet |
| https://www.everwash.com/members | Página oficial: membresía gestionada desde app, varios vehículos y acceso mediante escaneo. Es una experiencia de membresías, no evidencia de un ERP/POS equivalente |
| https://sonnysdirect.com/controls | Página CarWash Controls recuperada, pero contenido descriptivo insuficiente para comparar capacidades; la ruta inicial devolvía 404 |
| https://www.washconnect.com/ | CONNECT 403; no se atribuyen funciones verificadas |
| https://www.azul.com.do/Pages/es/Caja-Integrada-Azul.aspx | Página comercial oficial accesible: terminal integrada con sistema de cobro; menciona instructivos Verifone MX-915 y Lane 7000. No constituye autorización o contrato de integración |
| https://developers.cardnet.com.do/guias/integracion-caja/ | HTTP 200 contiene un desafío Incapsula vacío de documentación; no se verificó protocolo/puerto/SDK |
| Páginas DGII citadas | HTTP 403 con página de acceso denegado del sitio; no se verificó normativa ni esquemas |

## Comparación documental y decisiones

Estas son descripciones comerciales de sus proveedores, no una prueba independiente de rendimiento, seguridad o satisfacción.

| Sistema | Fortalezas descritas por el proveedor | Límites de la evidencia y decisión para CashWash |
| --- | --- | --- |
| Washify | Operación de negocio pequeño, CRM, planes recurrentes, detailing, inventario y personal | No acredita cumplimiento dominicano ni un precio local. Priorizar recepción simple; módulos adicionales opcionales |
| Patheon | Operación multisitio, cola, control de equipos y continuidad hybrid-cloud | Paquete descrito incluye appliance/dispositivo local; no transferir esa promesa a CashWash Cloud. Diseñar Bridge separado y no prometer offline actual |
| EverWash | Membresía desde app, varios vehículos y redención por escaneo | Alcance consultado de cara al miembro; no se verifican caja/contabilidad/fiscalidad. Separar membresía, vehículo y operación |

La guía de DRB y sus dos productos pertenecen al mismo proveedor: no constituyen tres opiniones independientes. No hay evidencia suficiente para calificar debilidades de uso reales de los competidores.

Decisiones aplicadas en 0.2: placa/contacto opcionales para recepción rápida; catálogo por sucursal y categoría; copia histórica de precios; orden separada del futuro pago/factura; asignación y etapas opcionales; tablero con datos auténticos; idempotencia y control de versión en el servidor.

Pendiente para cerrar investigación: ampliar la muestra independiente, validar manual/ecológico/domicilio con operadores, contrastar tiempos y reglas de flotas/membresías y obtener documentación fiscal/ECR legible. No se declara completa la investigación exhaustiva solicitada.
