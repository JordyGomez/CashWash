import type { Metadata } from 'next';
import { branding } from '@cashwash/config/branding';
import { MotionProvider } from '../components/motion';
import './globals.css';
import './interface.css';
import './refinements.css';
export const metadata: Metadata = {
  title: branding.productName + ' · Tu operación, en orden',
  description: 'Gestión de operaciones de car wash por ' + branding.developer,
  robots: { index: false, follow: false },
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-DO" data-motion="off" suppressHydrationWarning>
      <body>
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
