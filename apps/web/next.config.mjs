const nextConfig = {
  transpilePackages: ['@cashwash/shared', '@cashwash/config'],
  poweredByHeader: false,
  experimental: { cpus: 2 },
  serverExternalPackages: ['@node-rs/argon2', 'pg', '@electric-sql/pglite'],
  webpack(config) {
    // La API usa importaciones NodeNext .js cuyo origen es TypeScript.
    config.resolve.extensionAlias = { ...config.resolve.extensionAlias, '.js': ['.ts', '.js'] };
    return config;
  },
  async headers() {
    // Solo recursos propios: CashWash no carga scripts, fuentes ni imágenes de terceros.
    // 'unsafe-inline' en scripts es necesario para la hidratación de Next.js sin nonce; el riesgo
    // se acota porque React escapa todo el contenido y no hay HTML de usuario (sin innerHTML).
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"),
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "media-src 'self'",
      "frame-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
      ...(process.env.VERCEL === '1' ? ['upgrade-insecure-requests'] : []),
    ].join('; ');
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=()',
          },
          { key: 'Content-Security-Policy', value: csp },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
          { key: 'X-DNS-Prefetch-Control', value: 'off' },
          // HTTPS obligatorio en el navegador durante 2 años (Vercel ya redirige HTTP a HTTPS).
          ...(process.env.VERCEL === '1'
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' }]
            : []),
        ],
      },
      {
        // Las respuestas de la API y de sesión nunca se guardan en cachés compartidas.
        source: '/api/:path*',
        headers: [{ key: 'Cache-Control', value: 'no-store' }],
      },
    ];
  },
};
export default nextConfig;
