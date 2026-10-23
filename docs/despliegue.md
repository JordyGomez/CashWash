# Desarrollo y preparación del despliegue

No se ha realizado ningún despliegue de producción. Publicar código en main no publica un SaaS.

## Local

Node 24, npm ci y dos terminales desde la raíz: npm run dev para la API, npm run dev:web para Next.js. PGlite se guarda en .local/database (ignorado por Git), no permite varios procesos concurrentes y no requiere Docker. No iniciar simultáneamente dev y start sobre el mismo directorio.

~~~sh
npm run build
npm start
# En otra terminal:
npm run start --workspace=@cashwash/web
~~~

El build copia las migraciones junto al JavaScript compilado. Reutiliza la misma base de desarrollo. La prueba de salud lee la versión del esquema. El API solo escucha en 127.0.0.1 por defecto.

## PostgreSQL externo

El operador crea base y usuario de migraciones; usa MIGRATION_DATABASE_URL en un canal seguro y ejecuta npm run db:migrate. El comando es transaccional, se serializa con un advisory lock y aplica las migraciones pendientes en orden; puede repetirse sin duplicar datos.

Aplicar apps/api/sql/runtime-grants.sql con el propietario de migraciones, también después de actualizar el esquema, configurar la autenticación del rol cashwash_runtime en el gestor de secretos y suministrar su conexión mediante DATABASE_URL. No usar el propietario de migraciones como runtime. No se desactiva verificación TLS; la cadena de confianza debe configurarse según el proveedor. PGlite aplica la actualización local conservando la base; se verifica upgrade desde 0.1 y desde 0.3, conservando datos, roles personalizados y contratos pagados. En 0.4 /health debe indicar schemaVersion=3. Reiniciar un único proceso de API tras migrar y reaplicar grants.

En producción se requieren NODE_ENV=production, DATABASE_URL y MFA_ENCRYPTION_KEY (32 bytes aleatorios en hex). El arranque rechaza PGlite y roles SQL SUPERUSER/BYPASSRLS. El aprovisionamiento de fundadores se realiza expresamente en una terminal privada, con TOTP y cambio inicial obligatorio.

La web necesita WEB_ORIGIN con el origen HTTPS público exacto y CASHWASH_API_ORIGIN con el origen interno de la API (solo servidor). Exportar variables en los procesos correspondientes; ver docs/web.md. El proxy HTTPS debe conservar Origin, no cachear rutas privadas y mantener la API fuera del acceso público directo. Next.js y la API tienen políticas NODE_ENV independientes: next start usa su build de producción; la API de desarrollo local sigue con PGlite sin NODE_ENV=production.

Antes de exposición pública: revisar los pendientes de seguridad y autenticación; configurar HTTPS/reverse proxy y límites distribuidos; definir backups cifrados, restauración, monitoreo, retención y rotación. Esta versión de plataforma no satisface todavía esos requisitos comerciales.

## Entorno cloud reutilizable

Usar el checkout existente: cada tarea ya está aislada; no crear un worktree sin instrucción explícita. El install_script guardado debe ejecutar npm ci, typecheck y build desde /workspace/CashWash. start_skill debe indicar ambos procesos de desarrollo, comprobar /health de la API y la página/rutas de autenticación de la web, además de las pruebas aisladas de navegador cuando proceda.

Las dependencias y archivos se conservan en snapshot; los procesos deben arrancarse en cada tarea. Guardar el borrador no aplica red ni publica. Revisar/guardar configuración y publicar desde los controles del entorno.
