# Aplicación web 0.4

Interfaz española en blanco y turquesa, con tema oscuro opcional y adaptación a móvil. Todos los datos operativos provienen de la API: no hay semillas comerciales, gráficos de ingresos inventados ni accesos predeterminados.

## Arranque y configuración

Desde la raíz, npm ci y npm run dev. En otra terminal, npm run dev:web. La API utiliza el puerto 3001 y la web el 3000, ambos en loopback. npm run build compila ambos; después pueden ejecutarse npm start y npm run start --workspace=@cashwash/web en terminales separadas. No iniciar dos API sobre el mismo directorio PGlite.

WEB_ORIGIN es el origen exacto esperado en las escrituras del navegador; en local utiliza HTTP loopback. CASHWASH_API_ORIGIN es la ubicación interna de una API separada, exclusivamente del servidor. Exportar estas variables en el proceso Next.js; no usar NEXT_PUBLIC. Al publicar, el origen debe ser HTTPS, servir todo el frontend/BFF en ese origen y mantener la API fuera del acceso público directo. En Vercel, sin CASHWASH_API_ORIGIN, se integra la API en la función y se obtiene el origen de las variables del despliegue; ver [despliegue](despliegue.md#vercel). Los puertos de prueba 3100/3101 son independientes.

## Uso

1. Registrar la empresa con datos propios y una frase de paso de 15 caracteres o más. Se crea una sucursal y licencia de prueba.
2. En Servicios, crear tarifas por categoría. En Equipo, crear los accesos necesarios; guardar la contraseña inicial en un canal privado. El empleado debe cambiarla al entrar por primera vez.
3. En Recepción, buscar una placa o recibir sin placa, elegir categoría y servicios, añadir contacto registrado si existe y recibir. El servidor determina los precios y controla duplicados.
4. En Operación, consultar las órdenes, asignar una persona, registrar etapas y marcar listo/entregado. El detalle muestra historial y conflictos de versión. La entrega no registra un pago.
5. En Configuración, editar identidad/color, módulos, sucursales según licencia, etapas y roles. Desactivar empleados conserva su historial; la navegación respeta su activación y los permisos efectivos.

El lavador solo ve sus órdenes asignadas, sin importes ni administración. El contexto propio se refresca cada 30 segundos y el tablero cada 15 segundos mientras la pestaña esté visible; también puede actualizarse manualmente. El servidor vuelve a comprobar permisos, módulos y licencia en cada operación. El tema, la pausa del mundo visual y su vista de día/noche y ángulo se guardan como preferencias opcionales en localStorage; no contienen datos de acceso ni borradores del negocio.

## Alcance y límites

La licencia restringida conserva consultas y bloquea escrituras. El superadmin, previamente aprovisionado con MFA, dispone de un formulario por ID de empresa para actualizar todas las condiciones de una licencia; dispone de listado de empresas e invitaciones; no hay impersonación de soporte.

Clientes/vehículos tienen búsqueda y paginación. Catálogo muestra hasta 50 servicios y recepción hasta 100, con indicación del límite; los selectores de contactos usan los primeros 100. El tablero muestra hasta 100 órdenes con aviso; la API ofrece el histórico paginado, cuya pantalla completa está pendiente. Editar/desactivar empleados y reasignar roles todavía no tiene contrato API. No hay recuperación automática de contraseña del propietario, invitaciones por correo, notificaciones push, arrastre de tarjetas ni uso offline.

Caja y cobros permite abrir turnos, registrar pagos manuales mixtos y descuentos/abonos autorizados, imprimir recibos internos, devolver recibos y cerrar con arqueo. La preferencia billing se habilita en Configuración; una prueba gratuita lo incluye. Consulta docs/caja-cobros.md. Facturas fiscales, terminales integradas y demás módulos previstos continúan pendientes y no simulan autorizaciones. Revisar docs/seguridad.md antes de exponer públicamente.

En 0.5, «Tengo una invitación» permite activar una empresa con el código de LosYordis. No existe registro abierto con prueba automática. `/superadmin` es la entrada de administración de plataforma y `/superadmin/activar` permite a los fundadores elegir contraseña y configurar TOTP usando una invitación privada.

En 0.6, el superadmin puede registrar nombre de plan, período mensual/anual/personalizado, precio acordado opcional y moneda DOP/USD al invitar o gestionar una empresa. «Ver historial» muestra aprobaciones y cambios con autor, motivo y condiciones anteriores. Una edición desactualizada se rechaza y pide revisar el contrato vigente. En el negocio, Configuración → Mi licencia permite consultar plan, precio, vencimiento y límites; las renovaciones las autoriza LosYordis.

En 0.7, Historial permite consultar las visitas de la sucursal de trabajo, incluidas órdenes entregadas y canceladas. Filtra por placa completa/parcial, estado y fechas de recepción según la hora del negocio. «Ver detalle» abre servicios e historial con fecha y actor; los importes dependen del permiso. Los lavadores mantienen exclusivamente sus asignaciones. La consulta continúa disponible con licencia de solo lectura. Las páginas muestran 25 visitas, de más reciente a más antigua, y permiten volver, avanzar, limpiar filtros y actualizar.

En móvil, cada visita se presenta con sus datos y botón de detalle sin desplazamiento horizontal.

En 0.8, el propietario configura Áreas de lavado desde el menú de su sucursal: crea, renombra, cambia capacidad y desactiva áreas libres. Recepción y detalle de orden ofrecen un selector con ocupación real. Una orden puede permanecer sin área; al entregar, cancelar o reasignar libera la plaza. No se desactiva un área ocupada ni se reduce por debajo del uso actual. Los datos se refrescan cada 15 segundos y la capacidad se verifica de nuevo al guardar.

## Mundo CashWash · Isla Turquesa

El menú ofrece una visita opcional a una isla 3D original de la marca, con recepción, túnel de lavado, vehículos, palmeras y Nilo, su mascota. Los fundadores también pueden abrirla desde el botón Mundo CashWash de la cabecera del superadmin; «Volver al superadmin» conserva cualquier formulario en curso. Los controles permiten girar la vista, restablecerla, elegir día/noche y pausar. Los accesos a Recepción, Operación y Caja respetan los permisos y módulos de cada sesión. Operación sigue siendo la vista inicial.

Al visitar la isla se conserva la pantalla de trabajo de la empresa, incluidos formularios sin enviar, filtros y sección de Caja. «Volver a …», Esc o el acceso a esa misma sección devuelve el foco y la posición de lectura. La preservación funciona en la misma pestaña y sucursal; recargar, cerrar sesión o cambiar de sección/sucursal conserva su comportamiento habitual. Los borradores permanecen en la pantalla y no se guardan en el almacenamiento del navegador. Si una recepción ya enviada termina mientras la isla está abierta, el resultado abre directamente el detalle de la nueva orden.

La miniatura es artística: sus vehículos y edificios no representan órdenes ni ocupación real de una sucursal. No realiza escrituras ni añade consultas a la API; la pantalla de trabajo conservada mantiene sus actualizaciones habituales. Está construida con geometría CSS, sin modelos, texturas, bibliotecas 3D ni servicios externos. El panel completo se carga al abrirlo; al salir se desmonta. Sus animaciones se pausan al ocultar la pestaña o salir de pantalla, y la preferencia del dispositivo de movimiento reducido las desactiva por completo. La pausa manual, la vista de día/noche y el ángulo se conservan al volver; las preferencias inválidas se ignoran. Si el almacenamiento está bloqueado, los controles siguen funcionando durante la visita. La ilustración del acceso conserva su presentación diurna.

En el acceso de escritorio aparece una versión de la isla junto al formulario. En móvil el formulario conserva su acceso inmediato; la isla completa está disponible en Mundo CashWash después de iniciar sesión. No se añaden sonido, ventanas emergentes ni recorridos obligatorios.
