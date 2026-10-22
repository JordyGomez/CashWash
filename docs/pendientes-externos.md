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
