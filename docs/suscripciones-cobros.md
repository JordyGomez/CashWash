# Cobro de suscripciones y reparto entre fundadores

Estado al 2026-11-08 (versión 0.9). Describe cómo cobra LosYordis las suscripciones de CashWash, cómo se recuerdan los pagos y cómo se reparten los ingresos entre Yordi Gómez y Yordi Lewis (50/50).

## Qué funciona hoy

1. **Cobro manual (migración 007).** El cliente paga por transferencia, efectivo o tarjeta en otro canal. Un superadmin lo registra en `/superadmin` → «Registrar pago». El servidor calcula el nuevo período, renueva la licencia, deja el pago en un registro inmutable y lo audita.
2. **Próxima fecha de pago (0.9).** Separada del vencimiento. El propietario la ve en Mi licencia y recibe un aviso discreto dentro del sistema.
3. **Recordatorios por correo (0.9).** Programados en el servidor; envían solo si hay proveedor configurado.
4. **Reparto (0.9).** Cada pago registrado genera automáticamente la parte de cada fundador; las transferencias se anotan con su referencia bancaria.

## Recordatorios por correo

- **Cuándo.** Por defecto 7 días antes, 2 días antes y el día del pago (días de calendario en la zona horaria del negocio). Se configura en `/superadmin` → Recordatorios (hasta 5 valores entre 0 y 30) y se puede desactivar globalmente o por empresa («Enviar recordatorios de pago a esta empresa» en Gestionar licencia).
- **A quién.** Al propietario activo con correo real. Los identificadores internos de empleados nunca reciben correos.
- **Contenido.** Asunto «Tu próxima renovación de CashWash» (o «… vence hoy»), nombre de la empresa, plan, fecha, importe y botón «Ver mi suscripción» que abre CashWash (`/?vista=suscripcion`, exige iniciar sesión). Colores e identidad de CashWash y firma de LosYordis. Sin enlaces de pago directos ni tokens.
- **Sin duplicados.** Un aviso por empresa, fecha de pago y anticipación (restricción única). Si el trabajo corre tarde, solo se envía el aviso más cercano y los anteriores quedan «Omitido».
- **Cancelación.** Al registrar el pago o cambiar la fecha, los avisos pendientes pasan a «Cancelado»; antes de enviar se vuelve a comprobar la fecha.
- **Reintentos.** Ante fallos temporales del proveedor: 15 min, 30 min, 1 h y 2 h; luego «Fallido». Los errores permanentes (credenciales, datos) fallan sin reintentar. Cada envío usa una clave de idempotencia del proveedor.
- **Sin proveedor.** Los avisos se programan y quedan «Pendiente» con `EMAIL_PROVIDER_NOT_CONFIGURED`; nunca se marcan como enviados.
- **Ejecución.** En el servidor: Vercel Cron diario (`/api/cron/maintenance`, requiere `CRON_SECRET`), `JOBS_INTERVAL_MINUTES` en un servidor propio, o «Ejecutar revisión ahora» en el panel. No depende de que nadie tenga la web abierta.
- **Historial.** `/superadmin` → Recordatorios: estado, destinatario, intentos y motivo de cada aviso; Detalle de empresa muestra los suyos.

**Avisos de licencia (0.13).** La misma cola envía «Tu licencia de CashWash venció» al vencer y «Tu sistema CashWash fue activado nuevamente» al registrar el pago (detalle en `docs/licencias.md`). Registrar un pago cancela tanto los recordatorios pendientes como un aviso de vencimiento aún no enviado.

Credenciales necesarias: `RESEND_API_KEY` (API key de Resend con permiso de envío) y `EMAIL_FROM` con un dominio verificado en Resend (registros SPF/DKIM en el DNS de LosYordis). Para usar otro proveedor basta con implementar la interfaz `EmailProvider` de `apps/api/src/email.ts`.

## Pago en línea y suscripción recurrente: investigación

Fuentes revisadas el 2026-11-08 (ver también `docs/integracion-azul.md` y `docs/integracion-cardnet.md`):

- **AZUL** (documento oficial *E-Commerce Webservices* v3.2, 2023): Página de Pago y Webservices con `Sale`, `Hold/Post`, `Void`, `Refund`; **DataVault** para tokenizar la tarjeta y cobrar después sin volver a pedirla; y **recurrencia vía Webservices** (`recurringsubscriptioncreate`) con frecuencia y número máximo de cobros. El tarifario los lista como productos con costo. Es la opción más documentada para cobrar CashWash de forma recurrente.
- **CardNET**: su portal de desarrolladores tiene Botón de Pago y Tokenización y la empresa anuncia «Pagos recurrentes»; no se pudo leer la documentación técnica (desafío anti-bots).
- Ambos requieren afiliación del comercio (registro mercantil y cuenta bancaria a nombre del comercio), ambiente de pruebas y certificación.

**Diseño recomendado cuando haya afiliación:** el cliente paga en la Página de Pago del adquirente (CashWash nunca recibe la tarjeta), se guarda solo el token y los últimos cuatro dígitos, el servidor de CashWash cobra con el token en cada fecha de pago (o el adquirente gestiona la recurrencia) y una notificación verificada del adquirente registra el pago con la misma función que hoy usa el cobro manual. Solo entonces `auto_renew` podrá activarse y la web mostrará «Renovación automática: activada».

## Reparto 50/50 entre fundadores

**¿Existe reparto automático entre beneficiarios?** En la documentación oficial revisada de AZUL no; su «Captura múltiple / Split Shipment» sirve para hacer varias capturas de una preautorización, no para dividir fondos entre cuentas. En CardNET no se encontró documentación pública de dispersión. La liquidación de un adquirente llega a la cuenta bancaria del comercio afiliado.

**Flujo implementado (cobro centralizado y distribución posterior):**
1. El cliente hace **un solo pago** a la cuenta del comercio afiliado (idealmente una cuenta empresarial de LosYordis).
2. Al registrar el pago, CashWash calcula la parte de cada beneficiario según `platform_beneficiaries.share_bps` (5000 + 5000). El cálculo usa centavos enteros y el método del mayor resto: la suma de las partes siempre es exactamente el neto (bruto − comisión).
3. Cada parte queda «Pendiente de transferir». Cuando una persona hace la transferencia en su banco, la anota con referencia y fecha («Transferido») y, al verla en el estado de cuenta, la concilia («Conciliado»). Todo queda en la auditoría de plataforma; los importes no pueden editarse.
4. CashWash **no** ejecuta transferencias ni las simula: no hay API bancaria conectada.

**Transparencia.** Los beneficiarios están identificados por nombre, con banco, titular y últimos cuatro dígitos (nunca el número completo). Cada transferencia apunta a un pago concreto de un cliente concreto. Antes de operar a escala, confirmar con un contador la figura correcta (sociedad con cuenta empresarial y distribución de beneficios o pago de honorarios), el concepto de las transferencias y los comprobantes fiscales de la suscripción. Si se necesita automatizar las transferencias, hace falta una API bancaria empresarial autorizada por el banco del comercio.

**Comisiones.** El cobro manual registra comisión 0. Cuando haya un adquirente, su comisión por transacción debe guardarse en `fee_minor` para que el neto repartido coincida con la liquidación real.
