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
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
          },
        ],
      },
    ];
  },
};
export default nextConfig;
