// Términos y condiciones de CashWash para las empresas clientes.
// Cambiar el texto de forma sustancial exige subir `termsVersion`: a cada propietario se le
// pedirá aceptar la nueva versión y la aceptación queda registrada (terms_acceptances).
// Texto preparado por LosYordis; debe revisarlo un abogado en República Dominicana antes de
// considerarse definitivo (ver docs/terminos-y-novedades.md).

export const termsVersion = '2026-11-29';
export const termsUpdated = '29 de noviembre de 2026';

export type TermsSection = { id: string; title: string; paragraphs: string[] };

export const termsSections: TermsSection[] = [
  {
    id: 'objeto',
    title: '1. Qué es CashWash y quién lo ofrece',
    paragraphs: [
      'CashWash es un sistema en línea para administrar car wash: recepción de vehículos, etapas de lavado, equipo, caja, cobros, recibos internos y reportes. Lo desarrolla y ofrece LosYordis (en adelante, «LosYordis» o «nosotros»).',
      'Estos términos regulan el uso de CashWash por la empresa que lo contrata (en adelante, «el Cliente») y por las personas a las que el Cliente da acceso. Al crear o activar una cuenta, o al aceptarlos dentro del sistema, el Cliente declara que los ha leído y que los acepta en nombre de su empresa.',
    ],
  },
  {
    id: 'cuentas',
    title: '2. Cuentas, accesos y responsabilidad del Cliente',
    paragraphs: [
      'La persona que registra la empresa actúa como propietaria y declara tener autoridad para obligarla. El Cliente es responsable de la información que registra, de las personas a las que da acceso, de los permisos que asigna y de mantener sus contraseñas en secreto.',
      'Cada persona debe usar su propio acceso. El Cliente debe avisarnos de inmediato si sospecha que alguien entró sin autorización. Podemos suspender un acceso para proteger la cuenta o a otros clientes.',
    ],
  },
  {
    id: 'licencia',
    title: '3. Licencia, prueba gratuita y aprobación',
    paragraphs: [
      'El uso de CashWash requiere una licencia activa autorizada por LosYordis. Una empresa registrada por su cuenta queda pendiente de aprobación y, mientras tanto, solo puede consultar su información.',
      'LosYordis puede otorgar pruebas gratuitas por el plazo, los módulos y los límites que indique. La prueba termina automáticamente en la fecha indicada y no genera cobros. Al terminar, la cuenta queda en modo consulta hasta que se contrate una licencia.',
      'La licencia indica el plan, el período (mensual, trimestral, semestral, anual o personalizado), el precio acordado, los módulos y los límites de sucursales y personas. No se puede revender ni ceder sin autorización escrita.',
    ],
  },
  {
    id: 'pagos',
    title: '4. Pagos, renovación y atrasos',
    paragraphs: [
      'El Cliente paga el precio acordado en cada período. La fecha de vencimiento de la licencia y la fecha del próximo pago pueden no coincidir; ambas se muestran en Configuración, en «Mi licencia».',
      'Hoy la renovación es manual: el Cliente paga por los medios que indique LosYordis y LosYordis registra el pago, que renueva la licencia. No se hacen cargos automáticos a tarjetas. Si en el futuro se habilita la renovación automática, solo se aplicará si el Cliente la autoriza expresamente.',
      'Enviamos avisos dentro del sistema y por correo antes de la fecha de pago. Si la licencia llega a su fecha de vencimiento sin renovarse, el sistema la marca como vencida de forma automática, deja de permitir operaciones y se lo avisamos por correo; si se acordó un período de gracia, el bloqueo ocurre al terminar la gracia. Mientras esté vencida o suspendida, el Cliente conserva acceso de consulta a su historial.',
      'Cuando se registra el pago o se reactiva la licencia, CashWash vuelve a funcionar de inmediato y se lo avisamos por correo.',
      'Salvo acuerdo escrito distinto o lo que exija la ley, los pagos de períodos ya iniciados no son reembolsables.',
    ],
  },
  {
    id: 'fiscal',
    title: '5. Recibos internos y comprobantes fiscales',
    paragraphs: [
      'Los recibos que genera CashWash son internos: sirven para el control del negocio y no son comprobantes fiscales (NCF ni e-CF) ante la DGII. CashWash todavía no emite comprobantes fiscales electrónicos.',
      'El Cliente sigue siendo responsable de cumplir sus obligaciones tributarias, incluida la emisión de comprobantes fiscales y el pago de impuestos. Cuando la facturación electrónica esté disponible, se activará solo con los requisitos y autorizaciones de la DGII y se informará al Cliente.',
    ],
  },
  {
    id: 'datos',
    title: '6. Datos e información del Cliente',
    paragraphs: [
      'La información que el Cliente registra (sus clientes, vehículos, órdenes, cobros, equipo y configuración) le pertenece. LosYordis la trata solo para prestar el servicio, darle soporte, mantener la seguridad y cumplir la ley, conforme a la Ley 172-13 sobre protección de datos personales y demás normas aplicables.',
      'El Cliente es responsable de informar a sus propios clientes y empleados sobre el uso de sus datos y de contar con la base legal para registrarlos. No debe registrar datos de tarjetas (número completo, PIN o código de seguridad) en ningún campo del sistema.',
      'Cada empresa está aislada de las demás: ninguna otra empresa puede ver la información del Cliente. No vendemos ni compartimos la información del Cliente con terceros con fines comerciales.',
    ],
  },
  {
    id: 'soporte',
    title: '7. Soporte y acceso de LosYordis a la cuenta',
    paragraphs: [
      'Para ayudar al Cliente (por ejemplo, registrar un cobro, corregir una orden, configurar servicios o preparar el equipo), el equipo de LosYordis puede entrar al panel del Cliente en «modo soporte», sin necesidad de una solicitud previa. En modo soporte LosYordis puede hacer todo lo que puede hacer el propietario: operar, cobrar, configurar el negocio, los módulos, los roles y el equipo.',
      'Cada acceso de soporte tiene un motivo registrado y un tiempo máximo, y queda registrado internamente con la persona de LosYordis que lo hizo. El panel del Cliente no muestra un indicador mientras el equipo de soporte está dentro. Los cambios hechos en modo soporte aparecen en el historial del Cliente firmados como «Soporte CashWash», y el Cliente puede pedir en cualquier momento el detalle de los accesos (quién, cuándo y por qué).',
      'Las cuentas de usuario de la empresa (altas, cambios de permisos, suspensiones y recuperación de acceso) las gestiona el equipo de CashWash a solicitud del Cliente desde la sección Soporte, para proteger la seguridad de la cuenta.',
      'En modo soporte no se puede cambiar la contraseña del propietario ni aceptar estos términos en nombre del Cliente. El Cliente puede pedir en cualquier momento que se deshaga un cambio hecho por soporte; cada cambio queda identificado en su historial.',
    ],
  },
  {
    id: 'conservacion',
    title: '8. Conservación de la información y cierre de la cuenta',
    paragraphs: [
      'El historial de órdenes, cobros, recibos, reembolsos, movimientos de caja y auditoría no se puede modificar ni borrar: los errores se corrigen con un registro nuevo. Esto protege al Cliente y permite revisar lo ocurrido.',
      'Si la cuenta se cierra o se elimina, los accesos se desactivan y la información se conserva archivada de forma segura y permanente, con un registro de la eliminación (quién, cuándo y por qué). El Cliente puede solicitar una copia de su información.',
      'Las solicitudes relacionadas con datos personales (acceso, rectificación u otras que reconozca la ley) se atenderán dentro de lo que permitan las obligaciones legales de conservación.',
    ],
  },
  {
    id: 'seguridad',
    title: '9. Seguridad y disponibilidad',
    paragraphs: [
      'Aplicamos medidas razonables de seguridad: contraseñas cifradas, sesiones con vencimiento, aislamiento entre empresas, permisos por rol y registros de auditoría. Ningún sistema es infalible; el Cliente debe proteger sus dispositivos y contraseñas.',
      'Procuramos que CashWash esté disponible de forma continua, pero puede haber interrupciones por mantenimiento, actualizaciones o causas ajenas a nosotros. Cuando hagamos cambios importantes los explicaremos dentro del sistema en «Novedades».',
    ],
  },
  {
    id: 'uso',
    title: '10. Uso aceptable',
    paragraphs: [
      'El Cliente no debe usar CashWash para actividades ilícitas, intentar acceder a información de otras empresas, interferir con el funcionamiento del sistema, copiarlo, descompilarlo o crear productos derivados.',
      'El software, la marca CashWash y los materiales del sistema son propiedad de LosYordis. La licencia solo concede el derecho de uso durante su vigencia.',
    ],
  },
  {
    id: 'responsabilidad',
    title: '11. Limitación de responsabilidad',
    paragraphs: [
      'CashWash es una herramienta de gestión: las decisiones del negocio, los precios, los cobros y el cumplimiento de obligaciones laborales, fiscales y comerciales son responsabilidad del Cliente.',
      'En la medida permitida por la ley, la responsabilidad total de LosYordis frente al Cliente por cualquier reclamo relacionado con el servicio se limita al monto pagado por el Cliente en los tres meses anteriores al hecho que lo origina. No respondemos por lucro cesante ni daños indirectos.',
    ],
  },
  {
    id: 'cambios',
    title: '12. Cambios en estos términos',
    paragraphs: [
      'Podemos actualizar estos términos. Cuando el cambio sea importante, se mostrará la nueva versión dentro del sistema y el propietario deberá aceptarla para continuar. Cada aceptación queda registrada con la fecha y la versión.',
    ],
  },
  {
    id: 'terminacion',
    title: '13. Terminación',
    paragraphs: [
      'El Cliente puede dejar de usar CashWash cuando quiera; la licencia no se renovará si no se paga. LosYordis puede suspender o terminar el servicio si el Cliente incumple estos términos, no paga o usa el sistema de forma indebida, intentando avisar con anticipación salvo en casos urgentes de seguridad.',
    ],
  },
  {
    id: 'ley',
    title: '14. Ley aplicable',
    paragraphs: [
      'Estos términos se rigen por las leyes de la República Dominicana, incluidas la Ley 126-02 sobre comercio electrónico y la Ley 172-13 sobre protección de datos personales. Antes de acudir a los tribunales, ambas partes intentarán resolver cualquier diferencia de buena fe. Para cualquier controversia serán competentes los tribunales de Santo Domingo.',
    ],
  },
];
