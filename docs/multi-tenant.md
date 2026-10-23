# Aislamiento multiempresa

1. El token opaco se resuelve en auth_sessions y auth_users.
2. El servidor obtiene tenant_id, rol y sucursal de la identidad persistida.
3. La operación toma una conexión, abre BEGIN y ejecuta set_config('app.tenant_id', tenant, true).
4. Reconsulta permisos y licencia; ejecuta SQL parametrizado.
5. COMMIT/ROLLBACK libera el contexto local antes de devolver la conexión.

Las tablas empresariales tienen ENABLE y FORCE ROW LEVEL SECURITY. USING controla visibilidad y WITH CHECK nuevas filas. Sin contexto no hay filas. No hay una política de bypass para superadmin. El runtime rechaza roles SQL superusuario o BYPASSRLS.

No se admite tenant_id en cuerpos de operaciones empresariales. La ruta administrativa de licencia acepta el identificador de un negocio únicamente después de autenticar un superadmin con TOTP. No admite lectura general de datos de ese negocio.

Sucursal: empleados ligados a sucursal solo ven su sucursal; el restablecimiento y la creación de empleados comprueban alcance y permisos. FKs compuestas impiden unir roles/sucursales de empresas distintas.

Las pruebas intentan lectura, UPDATE e INSERT cruzados, roles ajenos, parámetros falsificados y fuga del contexto al reutilizar transacciones. Se ejecutan en PGlite y PostgreSQL.

En 0.2 se extiende FORCE RLS a clientes, vehículos, servicios, tarifas, flujo, órdenes, líneas e historial. Las referencias compuestas controlan empresa en cliente/vehículo/sucursal/servicio/empleado. Asignaciones y catálogo verifican además la sucursal; el trabajador solo ve órdenes asignadas a él y los importes requieren permiso separado.

Pendiente: almacenamiento de fotos, caché, colas, exportaciones y eventos en vivo; cuando existan deberán propagar y verificar el tenant en cada consumidor. No afirmar aislamiento de componentes aún no construidos. El almacén global de autenticación y la separación de roles SQL requieren revisión de seguridad antes de comercialización.

En 0.4 se extiende FORCE RLS a cajas, turnos, cuentas internas, recibos, reembolsos y movimientos. Las referencias compuestas incluyen empresa y sucursal para impedir asociar un cobro con otra orden o turno. La API limita además cada lectura al alcance del usuario y cada escritura al turno propio salvo cash.manage. La administración global de licencias no concede acceso al libro financiero de empresas.
