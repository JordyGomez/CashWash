# Dependencias externas y bloqueos

Revisión 2026-10-22.

| Dependencia | Uso | Estado |
| --- | --- | --- |
| GitHub Git HTTPS | Obtener y publicar código | Lectura verificada; publicación se verifica al integrar |
| GitHub API | Consulta de PR y Actions | Tras habilitar red, consulta de PR correcta y sin PR abiertos; se reutiliza autenticación existente |
| npm | Paquetes con lockfile/integridad | Instalación disponible |
| PostgreSQL / PGlite | Persistencia y RLS | Adaptadores implementados; PostgreSQL en Docker para integración |
| Docker Hub | Imagen oficial de prueba PostgreSQL 17 | Solo desarrollo/CI, no despliegue |
| DGII | Requisitos, esquemas, autorización y pruebas | HTTP 403 de acceso denegado del sitio, aun con red habilitada; integración futura |
| CardNET | Contrato presencial, homologación y afiliación | HTTP 200 con desafío de seguridad sin guía; credenciales y aprobación no solicitadas aún |
| AZUL | Caja Integrada y afiliación por negocio | Página comercial oficial consultada; SDK/contrato/autorización no recibidos |
| Proveedores de car wash | Investigación comparativa | Consultadas páginas oficiales DRB/Washify/Patheon/EverWash; muestra parcial sin validación de campo |
| SMTP / WhatsApp oficial | Invitaciones/notificaciones | No implementado; no se envían mensajes |
| Object storage / KMS | Fotos/certificados/secretos | No implementado; no se solicitan valores prematuramente |

La configuración publicada ahora informa red unrestricted; se conservó sin modificarla. Los dominios que se propusieron en 0.1 ya no se consideran la causa de todos los fallos. Se repitieron consultas a DGII, CardNET y AZUL: sus resultados concretos están documentados arriba. No añadir duplicados de secretos ni pedir otra autorización por una respuesta de seguridad del sitio.

No se solicitan secretos en chat. Antes de pedir una integración, comprobar metadatos de configuración y presencia de variables, luego la operación específica. La autenticación Git usa el proxy existente; no requiere inventar un token nuevo.

## Revisión 0.9 (2026-11-08)

| Dependencia | Uso | Estado |
| --- | --- | --- |
| Resend (u otro proveedor) | Recordatorios por correo | Código listo; faltan `RESEND_API_KEY`, `EMAIL_FROM` y dominio verificado |
| Vercel Cron | Mantenimiento diario | `vercel.json` configurado; falta `CRON_SECRET` en Production |
| DGII | e-CF | Sitio 403 desde el entorno; se usó copia pública de la Descripción Técnica v1.5. Faltan habilitación, certificado y XSD vigentes |
| CardNET | Caja integrada y cobro recurrente | Portal con desafío anti-bots; faltan guía, afiliación y certificación |
| AZUL | Webservices, DataVault, recurrencia, Caja Integrada | Webservices v3.2 leído; faltan afiliación, certificados, `Auth1/Auth2`, contrato de recurrencia y de Caja Integrada |
| Bancos de los fundadores | Reparto 50/50 | Sin API bancaria; las transferencias se hacen en el banco y se anotan en CashWash |
| Asesoría legal/fiscal | Reparto entre socios, comprobantes de suscripción, ITBIS | Pendiente |

Red de la sesión: se creó el entorno personal «cashwash» con acceso a dgii.gov.do, felwiki.thefactoryhka.com.do, developers.cardnet.com.do, www.azul.com.do y dev.azul.com.do para leer documentación.
