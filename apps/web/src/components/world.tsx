'use client';

import { useEffect, useRef } from 'react';
import { Icon } from './ui';
import { WorldScene } from './world-scene';
import styles from './world.module.css';

export type WorldDestination = 'board' | 'reception' | 'cash';
const destinations: {
  key: WorldDestination;
  icon: string;
  title: string;
  copy: string;
  number: string;
}[] = [
  {
    key: 'reception',
    icon: 'car',
    title: 'Cada llegada, un comienzo.',
    copy: 'Recibe el próximo vehículo.',
    number: '01',
  },
  {
    key: 'board',
    icon: 'board',
    title: 'Todo fluye, todo en orden.',
    copy: 'Vuelve a la operación de tu sucursal.',
    number: '02',
  },
  {
    key: 'cash',
    icon: 'cash',
    title: 'Un cierre que se siente bien.',
    copy: 'Abre tu espacio de caja y cobros.',
    number: '03',
  },
];

export function CashWashWorld({
  destinations: allowed,
  onNavigate,
  onReturn,
  returnLabel = 'Volver a mi trabajo',
}: {
  destinations: WorldDestination[];
  onNavigate: (view: WorldDestination) => void;
  onReturn?: () => void;
  returnLabel?: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section className={styles.worldPage} aria-labelledby="world-title">
      <header className={styles.worldHeading}>
        <div>
          <p className="eyebrow">EL UNIVERSO DE CASHWASH</p>
          <h1 id="world-title" ref={heading} tabIndex={-1}>
            Tu car wash,
            <br />
            <span>en otra dimensión.</span>
          </h1>
        </div>
        <div className={styles.worldIntro}>
          <p>
            Bienvenido a Isla Turquesa. <br />
            Un rincón nuestro, creado para ti.
          </p>
          {onReturn && (
            <button
              type="button"
              className="button secondary small"
              onClick={onReturn}
              aria-keyshortcuts="Escape"
            >
              <Icon name="back" size={16} />
              {returnLabel}
            </button>
          )}
        </div>
      </header>
      <WorldScene />
      <div className={styles.worldBelow}>
        <div className={styles.worldNote}>
          <span className={styles.miniNilo} aria-hidden="true">
            ••
          </span>
          <p>
            <strong>Conoce a Nilo.</strong> Nuestro copiloto de Isla Turquesa. La isla es una escena
            de marca; tus órdenes y cobros están en sus paneles habituales.
          </p>
        </div>
        <span className={styles.worldSignature}>
          DISEÑADO POR LOSYORDIS <i>✳</i>
        </span>
      </div>
      <div className={styles.destinations}>
        {destinations
          .filter((item) => allowed.includes(item.key))
          .map((item) => (
            <button type="button" key={item.key} onClick={() => onNavigate(item.key)}>
              <span className={styles.destinationTop}>
                <Icon name={item.icon} size={22} />
                <span>{item.number}</span>
              </span>
              <strong>{item.title}</strong>
              <span className={styles.destinationCopy}>
                {item.copy}
                <Icon name="arrow" size={18} />
              </span>
            </button>
          ))}
      </div>
    </section>
  );
}
