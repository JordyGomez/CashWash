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
