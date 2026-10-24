/** The CashWash monogram is drawn here; no image, font or 3D asset is downloaded. */
export function BrandGlyph() {
  return (
    <svg viewBox="0 0 64 48" fill="none" aria-hidden="true">
      <path d="M31 5H16L5 16v17l11 11h15v-9H20l-6-6V20l6-6h11V5Z" fill="currentColor" />
      <path
        d="m28 18 7 25h8l5-11 5 11h8l7-25h-9l-3 14-5-14h-6l-5 14-3-14h-9Z"
        fill="currentColor"
        transform="translate(-5 -1)"
      />
      <path d="M16 5 5 16h9l6-6h11V5H16Z" fill="white" opacity=".34" />
      <path d="M5 33 16 44h15v-5H18L9 30l-4 3Z" fill="#052e32" opacity=".22" />
    </svg>
  );
}

export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <BrandGlyph />
    </span>
  );
}

export function BrandRelief() {
  return (
    <figure className="brand-relief" aria-label="Monograma tridimensional de CashWash">
      <div className="relief-guide" aria-hidden="true" />
      <div className="relief-object" aria-hidden="true">
        <div className="relief-plate relief-back" />
        <div className="relief-plate relief-middle" />
        <div className="relief-plate relief-front">
          <BrandGlyph />
          <span>CASHWASH</span>
        </div>
        <i className="relief-edge" />
      </div>
      <figcaption>
        <span>LOSYORDIS / CASHWASH</span>
        <span>Precisión en cada etapa.</span>
      </figcaption>
    </figure>
  );
}
