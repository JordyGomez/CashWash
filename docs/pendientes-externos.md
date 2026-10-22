# Dependencias externas y bloqueos

Revisión 2026-10-22.

| Dependencia | Uso | Estado |
| --- | --- | --- |
| GitHub Git HTTPS | Obtener y publicar código | Lectura verificada; publicación se verifica al integrar |
| GitHub API | Consulta de PR y Actions | Consulta GraphQL denegada; no se infiere falta de acceso Git |
| npm | Paquetes con lockfile/integridad | Instalación disponible |
| PostgreSQL / PGlite | Persistencia y RLS | Adaptadores implementados; PostgreSQL en Docker para integración |
| Docker Hub | Imagen oficial de prueba PostgreSQL 17 | Solo desarrollo/CI, no despliegue |
| DGII | Requisitos, esquemas, autorización y pruebas | Documentación bloqueada por red; integración futura |
| CardNET | Contrato presencial, homologación y afiliación | Documentación bloqueada; credenciales y aprobación no solicitadas aún |
| AZUL | Caja Integrada y afiliación por negocio | Documentación bloqueada; contrato no recibido |
| Proveedores de car wash | Investigación comparativa | Fuentes intentadas bloqueadas |
| SMTP / WhatsApp oficial | Invitaciones/notificaciones | No implementado; no se envían mensajes |
| Object storage / KMS | Fotos/certificados/secretos | No implementado; no se solicitan valores prematuramente |

Se guardaron en el borrador los dominios dgii.gov.do, developers.cardnet.com.do, www.azul.com.do, www.sonnysdirect.com, washify.com, www.postgresql.org, cheatsheetseries.owasp.org y api.github.com. Hace falta guardar la configuración y publicar para activar la versión del entorno; luego repetir las consultas afectadas.

No se solicitan secretos en chat. Antes de pedir una integración, comprobar metadatos de configuración y presencia de variables, luego la operación específica. La autenticación Git usa el proxy existente; no requiere inventar un token nuevo.
