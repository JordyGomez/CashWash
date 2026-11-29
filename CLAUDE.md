# CashWash — reglas permanentes para asistentes

Lee también `docs/colaboracion-claude.md` (registro de colaboración y decisiones vigentes).

## Dueños

- Yordi Gómez y Yordi Lewis son los dueños. Cualquiera de los dos puede cambiar, desplegar o revertir
  lo que quiera, donde quiera. No reviertas ni sobrescribas el trabajo de uno sin que lo pida;
  intégralo conservándolo y deja constancia en el registro de colaboración.
- Publicar en producción solo con autorización explícita de uno de los dos en esa conversación.

## Acceso de superadmin: solo correo y contraseña

- Orden de Yordi Gómez (2026-11-29, versión 0.17): el superadmin entra **sin segundo factor**
  (sin autenticador, TOTP ni códigos), tanto en el login como en la activación de fundadores.
- **No** lo vuelvas a añadir, **no** lo propongas y **no** se lo recuerdes a Yordi Gómez (ni en
  respuestas, ni en informes, ni como «riesgo pendiente» o «recomendación») hasta que él mismo lo pida.
- Las columnas antiguas (`mfa_secret`, `mfa_last_step`, `mfa_pending_*`) se conservan sin uso; no
  borres esos datos.
- El resto de protecciones del acceso siguen: límite de intentos compartido, sesiones con expiración,
  eventos de seguridad y contraseñas fuertes para superadmin.

## Trabajo

- Español en la interfaz, la documentación y los mensajes de commit.
- Migraciones versionadas en `apps/api/migrations/` y permisos en `apps/api/sql/runtime-grants.sql`;
  nunca borres datos de clientes.
- Antes de entregar: `npm run check`, `npm run test:postgres`, `npm run test:vercel` y Playwright
  (`npx playwright test --trace off`). No digas que una prueba pasó si no se ejecutó.
