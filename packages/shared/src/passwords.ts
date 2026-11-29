// Política única de contraseñas para la web y la API.
// Sin reglas de composición: se admiten frases largas y cualquier carácter.
// El máximo solo evita abusos de recursos; Argon2id no trunca la entrada.
export const passwordPolicy = {
  /** Mínimo para cuentas de empresa. */
  min: 8,
  /** Mínimo para superadmin: la contraseña es su único factor de acceso. */
  platformMin: 15,
  /** Límite técnico amplio, muy por encima de cualquier frase legítima. */
  max: 1024,
} as const;

// Contraseñas filtradas con más frecuencia (8+ caracteres) y variantes locales evidentes.
// La lista es corta a propósito: frena los primeros intentos de cualquier ataque de diccionario
// sin depender de un servicio externo ni enviar la contraseña a terceros.
const common = new Set([
  '12345678', '123456789', '1234567890', '12345678910', '0123456789', '11111111', '00000000', '12341234',
  '87654321', '11223344', '123123123', '147258369', '123qweasd', '1q2w3e4r', '1q2w3e4r5t', '1qaz2wsx',
  'qwerty12', 'qwerty123', 'qwertyuiop', 'asdfghjk', 'asdf1234', 'zxcvbnm1', 'abcd1234', 'abc12345',
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssw0rd', 'iloveyou', 'sunshine',
  'princess', 'football', 'baseball', 'superman', 'dragon123', 'letmein1', 'welcome1', 'welcome123',
  'monkey123', 'admin123', 'admin1234', 'administrator', 'changeme', 'trustno1', 'whatever',
  'contraseña', 'contrasena', 'contraseña1', 'contrasena1', 'contraseña123', 'contrasena123',
  'administrador', 'bienvenido', 'bienvenido1', 'teamo123', 'tequiero', 'micontraseña', 'micontrasena',
  'cashwash', 'cashwash1', 'cashwash123', 'carwash1', 'carwash123', 'lavadero', 'lavadero1',
  'republicadominicana', 'santodomingo', 'dominicana', 'losyordis',
]);
const compact = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/**
 * Motivo por el que una contraseña nueva es demasiado débil, o null si se acepta. No impone
 * reglas de composición: solo rechaza contraseñas conocidas, repetitivas o iguales a datos propios.
 */
export function passwordWeakness(password: string, context: { email?: string | null; names?: (string | null | undefined)[] } = {}) {
  const value = compact(password);
  if (common.has(value) || common.has(value.replace(/[0-9!.@#$%*_-]+$/, '')))
    return 'Esa contraseña es muy común y fácil de adivinar. Usa una frase propia.';
  if (/^(.)\1+$/u.test(value)) return 'La contraseña no puede repetir un solo carácter.';
  const email = context.email ? compact(context.email) : '';
  const own = [email, email.split('@')[0] ?? '', ...(context.names ?? []).map((n) => (n ? compact(n) : ''))].filter((v): v is string => typeof v === 'string' && v.length >= 4);
  if (own.some((v) => value === v)) return 'La contraseña no puede ser tu correo ni el nombre de tu negocio.';
  return null;
}
