# Diseño y rendimiento de la interfaz

Medición del 2026-10-24 sobre el build de producción local, en Chromium, a 1440 × 1000. La referencia es `a033b02`, antes de retirar la escena virtual. Se usan una API en loopback y una base PGlite temporal; no se crean datos en producción.

| Acceso inicial | Referencia | Interfaz actual |
| --- | ---: | ---: |
| JavaScript descomprimido | 587 124 bytes | 499 788 bytes |
| JavaScript transferido, comprimido | 169 948 bytes | 150 267 bytes |
| Solicitudes de JavaScript | 6 | 7 |
| Elementos del documento | 432 | 79 |
| Animaciones continuas en reposo | 11 | 0 |

La reducción es del 14,9 % en JavaScript descomprimido, 11,6 % transferido y 81,7 % en elementos del documento. Los módulos secundarios se descargan al necesitarlos; el acceso, la estructura común y el tablero principal permanecen en el núcleo. Se anticipan importaciones al enfocar o apuntar a una entrada del menú, respetando el ahorro de datos del navegador.

Una frontera Suspense persistente y las transiciones de React mantienen la pantalla actual mientras llega un módulo. Evitan el intervalo de unos 300 ms que introducía una frontera nueva por sección. Una sección ya visitada usa una actualización directa. Este registro solo contiene claves de vistas, sin datos de negocio ni respuestas API.

En la muestra final, el cambio visible de sección se registró 14,7–22,2 ms después del evento de clic en las primeras aperturas de Servicios y Recepción. Las siguientes visitas a las tres pantallas medidas registraron 1,6–4,7 ms hasta el encabezado y 24–29,6 ms hasta dos cuadros de animación. Con la CPU del navegador limitada a 4×, las visitas posteriores registraron 8,5–13,2 ms hasta el encabezado y 20,8–38,7 ms hasta dos cuadros. La primera apertura de Recepción con CPU 4× registró 88,9 ms y 151,6 ms respectivamente.

El LCP observado fue 364 ms en la muestra normal y 788 ms con CPU 4×. Son muestras de laboratorio locales: no son percentiles de usuarios reales ni incluyen latencia de Internet. Los tiempos de encabezado y cuadros no representan la finalización de todas las consultas de datos. El reporte separa el tiempo del evento de clic del tiempo total de Playwright, que incluye sus comprobaciones de estabilidad.

## Decisiones de implementación

- Identidad CW en SVG y relieve de marca con pocos planos CSS; no se descargan imágenes, fuentes, texturas ni bibliotecas 3D.
- Relieves y bordes estáticos; las animaciones usan únicamente transformación y opacidad, con duración acotada a 160–240 ms.
- Sin seguimiento de puntero, bucles de renderizado, animación decorativa en reposo ni capas de composición forzadas en todos los botones.
- Los formularios permanecen estables al escribir. Las tarjetas de formulario no se inclinan con el puntero.
- Movimiento reducido y desactivación manual eliminan las transiciones, animaciones y desplazamientos decorativos; los estados esenciales de controles siguen siendo visibles.
- Placeholders estáticos cuando una pantalla aún no está disponible; no se introducen esperas artificiales ni datos comerciales simulados.
- Permisos, licencias, autenticación y cálculos de caja conservan la validación del servidor. No se cachean respuestas privadas para producir estas cifras.

## Repetir la medición

Desde la raíz, con Node 24 y Chromium instalado:

~~~sh
npm run build:web
npm run measure:web -- actual
npm run measure:web -- cpu4 4
~~~

El comando exige que 3100 y 3101 estén libres; levanta sus propios servidores y los cierra al finalizar. Usa el Chromium del sistema, `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` o la instalación de Playwright. Guarda JSON sin credenciales en `.local/interface-<etiqueta>.json` y capturas de una empresa efímera en `/tmp/cashwash-<etiqueta>-*.png`.

`npm run test:web` verifica los recorridos de recepción, lavado, caja y licencias. También mantiene presupuestos de acceso de menos de 535 000 bytes de JavaScript descomprimido, menos de 200 elementos y cero animaciones continuas tras cargar, junto con preferencias, movimiento reducido, almacenamiento bloqueado y conservación de formularios al cambiar efectos.

## Medición 0.9 (2026-11-08)

Build de producción local, Chromium, 1440 × 1000, mismo script. «Antes» = rama con las funciones 0.9 sin `refinements.css`; «después» = con el pulido.

| Acceso inicial | 0.8 (2026-10-24) | 0.9 antes del pulido | 0.9 después |
| --- | ---: | ---: | ---: |
| JavaScript descomprimido | 499 788 bytes | 506 166 bytes | 506 219 bytes |
| JavaScript transferido | 150 267 bytes | 152 512 bytes | 152 521 bytes |
| Elementos del documento | 79 | 82 | 82 |
| Animaciones continuas en reposo | 0 | 0 | 0 |
| LCP (muestra local) | 364 ms | 352 ms | 220 ms |

El pulido es solo CSS (+53 bytes de JS por clases). El aumento de 6,4 KB frente a 0.8 corresponde a los nuevos modos de acceso y al aviso de suscripción; sigue dentro del presupuesto de 535 000 bytes. Los paneles del superadmin se cargan bajo demanda. Visitas posteriores de sección: 2,7–4,6 ms hasta el encabezado y 27,6–30,2 ms hasta dos cuadros; con CPU 4×, 13,6–16,7 ms y 28,7–42 ms. Las animaciones nuevas (paneles, confirmaciones y aviso) duran 140–220 ms, usan solo transformación y opacidad y se desactivan con movimiento reducido o con el interruptor de animaciones.
