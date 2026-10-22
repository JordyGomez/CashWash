import type { Metadata } from 'next';
import { branding } from '@cashwash/config/branding';
import './globals.css';
export const metadata: Metadata = {
  title: branding.productName + ' · Tu operación, en orden',
  description: 'Gestión de operaciones de car wash por ' + branding.developer,
  robots: { index: false, follow: false },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-DO">
      <body>{children}</body>
    </html>
  );
}
