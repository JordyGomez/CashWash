import type { Metadata } from 'next';
import { branding } from '@cashwash/config/branding';
import { termsSections, termsUpdated, termsVersion } from '@cashwash/shared/legal';
import { BrandMark } from '../../components/brand';

export const metadata: Metadata = {
  title: 'Términos y condiciones · ' + branding.productName,
  description: 'Términos y condiciones de uso de ' + branding.productName + ' para empresas clientes.',
};

export default function TermsPage() {
  return (
    <main className="terms-page">
      <header className="terms-header">
        <a className="brand" href="/" aria-label={branding.productName + ', inicio'}>
          <BrandMark />
          {branding.productName}
        </a>
        <a className="button secondary small" href="/">Volver a CashWash</a>
      </header>
      <article className="terms-article">
        <p className="eyebrow">DOCUMENTO PARA EMPRESAS CLIENTES</p>
        <h1>Términos y condiciones</h1>
        <p className="terms-meta">Versión {termsVersion} · actualizada el {termsUpdated} · {branding.developer}</p>
        <nav className="terms-toc" aria-label="Contenido">
          {termsSections.map((section) => (
            <a key={section.id} href={'#' + section.id}>{section.title}</a>
          ))}
        </nav>
        {termsSections.map((section) => (
          <section key={section.id} id={section.id}>
            <h2>{section.title}</h2>
            {section.paragraphs.map((text) => <p key={text.slice(0, 40)}>{text}</p>)}
          </section>
        ))}
      </article>
    </main>
  );
}
