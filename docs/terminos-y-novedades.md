# Términos y condiciones, y «Novedades»

## Términos y condiciones

- **Texto:** `packages/shared/src/legal.ts` (secciones, `termsVersion` y `termsUpdated`). La web lo muestra en la página pública `/terminos` y en el aviso de aceptación.
- **Aceptación:** al crear o activar una empresa (autorregistro, invitación o acceso creado por LosYordis), la casilla «Acepto los Términos y condiciones» es obligatoria. La API registra la aceptación en `terms_acceptances` (persona, empresa, versión, fecha y vía: SIGNUP, INVITATION, OWNER_ACCESS o IN_APP). El registro no se puede editar ni borrar.
- **Nueva versión:** si cambias el texto de forma importante, sube `termsVersion` (formato `AAAA-MM-DD`) y `termsUpdated`, y agrega una entrada en «Novedades» explicando el cambio. Al entrar, cada propietario verá un aviso que no se puede cerrar hasta aceptar (o cerrar sesión). Los demás roles no aceptan: el propietario acepta por la empresa. La cuenta de soporte nunca acepta.
- **Consulta:** el detalle de empresa en `/superadmin` muestra la última versión aceptada por cada propietario y la fecha.
- **Revisión legal pendiente:** el texto lo preparó el Claude de Yordi Gómez a partir de cómo funciona CashWash hoy (soporte con ojito, archivo permanente, recibos internos, renovación manual). Debe revisarlo un abogado dominicano, en particular las cláusulas de responsabilidad, protección de datos (Ley 172-13), comercio electrónico (Ley 126-02) y jurisdicción. Si se cambia algo sustancial tras esa revisión, sube la versión.

## Novedades (qué cambió, en lenguaje sencillo)

- **Dónde:** `packages/shared/src/release-notes.ts`. Cada versión con cambios visibles para los clientes agrega una entrada **al principio** de `releases`, con la misma versión que `packages/config/src/version.ts`.
- **Cómo escribirla:** decir qué puede hacer ahora la persona y dónde encontrarlo, con frases cortas y sin términos técnicos. Nada de «API», «migración», «esquema», «endpoint», «bug» ni nombres de archivos (hay una prueba que lo comprueba). Cada punto lleva un icono y un público: `all` (todo el equipo) u `owner` (solo el propietario: pagos, licencia, configuración).
- **Cuándo se muestra:** una vez por persona y versión, al entrar al panel, después de aceptar los términos si estaban pendientes. Si la persona no entró en varias actualizaciones, ve todas juntas. Las cuentas nuevas empiezan al día y no ven novedades antiguas. Se guarda en `auth_users.release_notes_seen` (no depende del navegador).
- **Ejemplo bueno:** «Presiona Ctrl + K y escribe lo que quieres hacer, por ejemplo "cobrar", para ir directo.»
- **Ejemplo malo:** «Nuevo endpoint /v1/dashboard/today con agregaciones por zona horaria.»
