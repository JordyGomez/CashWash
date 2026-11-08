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
