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
      <head>
        {/* Tema automático según el navegador o sistema (prefers-color-scheme), aplicado antes
            de pintar para evitar el destello del tema equivocado, y actualizado en tiempo real. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var m=window.matchMedia('(prefers-color-scheme: dark)');var a=function(){document.documentElement.dataset.theme=m.matches?'dark':'light'};a();if(m.addEventListener)m.addEventListener('change',a);else m.addListener(a)}catch(e){}})()",
          }}
        />
        <meta name="color-scheme" content="light dark" />
      </head>
      <body>
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
