// «Novedades»: lo que cambió en cada versión, explicado para cualquier persona, sin términos
// técnicos. Cada publicación que cambie algo visible para los clientes debe agregar una
// entrada AL PRINCIPIO de esta lista. El sistema la muestra una vez a cada persona.
//
// Reglas de redacción: hablar de lo que la persona puede hacer ahora y dónde encontrarlo;
// frases cortas; nada de «API», «migración», «esquema», «endpoint», «bug» ni nombres de archivos.

export type ReleaseItem = {
  title: string;
  text: string;
  icon: string;
  /** owner = solo quien administra el negocio (propietario); all = todo el equipo. */
  audience: 'owner' | 'all';
};
export type Release = { version: string; date: string; title: string; items: ReleaseItem[] };

export const releases: Release[] = [
  {
    version: '0.17.0',
    date: '29 de noviembre de 2026',
    title: 'Tu car wash, listo y más sencillo',
    items: [
      {
        icon: 'board',
        title: 'El tablero, lo primero',
        text: 'Al entrar ves el tablero con cada orden en su etapa: pendientes, en espera, asignadas, en proceso y terminadas. Los números y gráficas ahora están en la nueva sección Reportes.',
        audience: 'all',
      },
      {
        icon: 'people',
        title: 'Lavador y área asignados solos',
        text: 'Cada vehículo que recibes se asigna a un lavador y un área libres. Si todos están ocupados, la orden queda en espera y se asigna sola en cuanto alguien termine. Puedes cambiar la asignación cuando quieras.',
        audience: 'all',
      },
      {
        icon: 'lock',
        title: '¿Olvidaste tu contraseña?',
        text: 'Desde la pantalla de entrada puedes pedir un enlace a tu correo para elegir una contraseña nueva.',
        audience: 'all',
      },
      {
        icon: 'help',
        title: 'Soporte en tu menú',
        text: 'Para sumar una persona al equipo, recuperar un acceso o cambiar permisos, pídelo en Soporte y nuestro equipo lo hace por ti. Ahí ves el estado de cada solicitud.',
        audience: 'owner',
      },
      {
        icon: 'chart',
        title: 'Reportes de tu negocio',
        text: 'Ingresos, servicios más pedidos, desempeño de cada lavador, horas de más trabajo, métodos de pago y clientes frecuentes, por el período que elijas.',
        audience: 'owner',
      },
      {
        icon: 'check',
        title: 'Actualizamos los términos',
        text: 'Explicamos cómo te ayuda el equipo de soporte y cómo se gestionan las cuentas de tu empresa. Te pediremos aceptarlos una vez.',
        audience: 'owner',
      },
    ],
  },
  {
    version: '0.16.0',
    date: '29 de noviembre de 2026',
    title: 'Tu cuenta, mejor protegida',
    items: [
      {
        icon: 'lock',
        title: 'Cierre automático por inactividad',
        text: 'Si dejas CashWash abierto sin usarlo durante 2 horas, se cierra la sesión para que nadie más pueda usarla. Solo tienes que volver a entrar.',
        audience: 'all',
      },
      {
        icon: 'check',
        title: 'Contraseñas más seguras',
        text: 'Al crear o cambiar tu contraseña no se aceptan las más usadas (como «12345678» o «password123»), ni tu correo o el nombre de tu negocio. Tu contraseña actual sigue funcionando.',
        audience: 'all',
      },
      {
        icon: 'clock',
        title: 'Freno a quien intente adivinar tu clave',
        text: 'Después de varios intentos fallidos seguidos, el acceso a esa cuenta se pausa unos minutos. Si te pasa, espera un momento y vuelve a intentarlo con calma.',
        audience: 'all',
      },
    ],
  },
  {
    version: '0.14.0',
    date: '9 de noviembre de 2026',
    title: 'Más simple para entrar y para contar tus días',
    items: [
      {
        icon: 'check',
        title: 'Contraseñas más cómodas',
        text: 'Ahora tu contraseña puede tener desde 8 caracteres. Puedes usar una frase larga, espacios o cualquier símbolo; no te pediremos mayúsculas ni números. Tu contraseña actual sigue funcionando igual.',
        audience: 'all',
      },
      {
        icon: 'clock',
        title: 'Tu licencia cuenta desde que la activas',
        text: 'Los días de tu plan empiezan a contar el día en que activas tu empresa, no antes. En Configuración, Mi licencia, ves cuándo se activó y hasta cuándo es válida.',
        audience: 'owner',
      },
      {
        icon: 'settings',
        title: 'Elige tu zona horaria',
        text: 'En Configuración, Identidad del negocio, puedes indicar la zona horaria de tu car wash. Las fechas y los vencimientos se calculan con tu hora local.',
        audience: 'owner',
      },
    ],
  },
  {
    version: '0.13.0',
    date: '8 de noviembre de 2026',
    title: 'Te podemos ayudar con todo',
    items: [
      {
        icon: 'eye',
        title: 'Ayuda completa desde soporte',
        text: 'Cuando necesites ayuda, nuestro equipo podrá hacer en tu panel lo mismo que tú: cobrar, configurar servicios, preparar a tu equipo, ajustar permisos o activar funciones. Siempre verás el ojito mientras estemos dentro y todo quedará anotado con nuestro nombre.',
        audience: 'owner',
      },
      {
        icon: 'clock',
        title: 'Tu licencia se cuida sola',
        text: 'Si llega la fecha de vencimiento sin que se registre tu pago, CashWash se pausa solo y te avisamos por correo. Tu información queda guardada y puedes consultarla. En cuanto registremos tu pago, vuelve a funcionar al momento y te llega un correo confirmándolo.',
        audience: 'owner',
      },
      {
        icon: 'check',
        title: 'Actualizamos los términos',
        text: 'Ajustamos los términos para explicar cómo te ayudamos desde soporte y qué pasa cuando vence tu licencia. Te pediremos aceptarlos una vez al entrar.',
        audience: 'owner',
      },
    ],
  },
  {
    version: '0.12.0',
    date: '8 de noviembre de 2026',
    title: 'Términos claros y estas novedades',
    items: [
      {
        icon: 'check',
        title: 'Nuevos términos y condiciones',
        text: 'Publicamos los términos de uso de CashWash en un lenguaje sencillo: cómo cuidamos tu información, cómo funcionan los pagos y qué hacemos cuando te ayudamos desde soporte. Puedes leerlos cuando quieras desde Configuración.',
        audience: 'owner',
      },
      {
        icon: 'spark',
        title: 'Te contamos lo nuevo',
        text: 'Cada vez que mejoremos CashWash verás una ventana como esta con los cambios explicados de forma simple. Aparece una sola vez.',
        audience: 'all',
      },
    ],
  },
  {
    version: '0.11.0',
    date: '8 de noviembre de 2026',
    title: 'Tu día, de un vistazo',
    items: [
      {
        icon: 'board',
        title: 'Resumen de hoy en Operación',
        text: 'Al entrar ves cuántos vehículos llegaron, cuántos esperan, cuántos se están lavando y cuántos están listos. También a qué horas llega más gente y cuáles son los servicios más pedidos del día.',
        audience: 'all',
      },
      {
        icon: 'cash',
        title: 'Lo cobrado hoy',
        text: 'Si manejas la caja, el resumen te muestra cuánto se ha cobrado en el día, sin tener que abrir los reportes.',
        audience: 'owner',
      },
      {
        icon: 'check',
        title: 'Primeros pasos guiados',
        text: 'Si estás empezando, una guía te dice qué falta configurar (servicios, áreas, equipo, caja) y te lleva directo a cada lugar con un botón.',
        audience: 'owner',
      },
      {
        icon: 'search',
        title: 'Encuentra todo más rápido',
        text: 'Presiona Ctrl + K (o toca «Buscar o ir a…» arriba) y escribe lo que quieres hacer, por ejemplo «cobrar» o «caja», para ir directo.',
        audience: 'all',
      },
      {
        icon: 'eye',
        title: 'Sabrás cuando te ayudamos',
        text: 'Si nuestro equipo entra a tu panel para ayudarte, verás un pequeño ojo arriba a la derecha. Todo lo que hagamos queda anotado con nuestro nombre y lo puedes revisar en Configuración.',
        audience: 'all',
      },
      {
        icon: 'clock',
        title: 'Aviso antes de tu próximo pago',
        text: 'Unos días antes de la fecha de pago de tu suscripción verás un aviso pequeño y discreto. En «Mi licencia» tienes la fecha de pago, el vencimiento y tus pagos anteriores.',
        audience: 'owner',
      },
    ],
  },
];
export const latestRelease = releases[0]!.version;

/** Compara versiones «x.y.z». */
export function newerThan(a: string, b: string) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}
