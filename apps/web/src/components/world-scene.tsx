'use client';

import { memo, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import styles from './world.module.css';
import { Icon } from './ui';

type BoxProps = {
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
  z?: number;
  color?: 'mint' | 'white' | 'teal' | 'glass' | 'sand' | 'dark' | 'leaf' | 'wood';
  className?: string;
  children?: ReactNode;
};

/** Original CSS geometry: no models, textures, external assets or render loop. */
function Box({ x, y, w, d, h, z = 0, color = 'white', className = '', children }: BoxProps) {
  return (
    <div
      className={`${styles.box} ${styles[color]} ${className}`}
      style={
        {
          '--x': `${x}px`,
          '--y': `${y}px`,
          '--w': `${w}px`,
          '--d': `${d}px`,
          '--h': `${h}px`,
          '--z': `${z}px`,
        } as CSSProperties
      }
    >
      <div className={styles.faceTop}>{children}</div>
      <div className={styles.faceFront} />
      <div className={styles.faceBack} />
      <div className={styles.faceLeft} />
      <div className={styles.faceRight} />
    </div>
  );
}

function Palm({ x, y, small = false }: { x: number; y: number; small?: boolean }) {
  return (
    <div className={`${styles.palm} ${small ? styles.smallPalm : ''}`} style={{ left: x, top: y }}>
      <Box x={-17} y={-17} w={42} d={42} h={9} color="sand" />
      <Box x={0} y={0} w={9} d={9} h={86} color="wood" />
      <div className={styles.palmCrown}>
        {[0, 60, 120, 180, 240, 300].map((angle) => (
          <i key={angle} style={{ '--leaf-angle': `${angle}deg` } as CSSProperties} />
        ))}
      </div>
    </div>
  );
}

function Car({ parked = false }: { parked?: boolean }) {
  return (
    <div className={parked ? styles.parkedCar : styles.travelCar}>
      <div className={styles.carShadow} />
      <Box
        x={0}
        y={0}
        w={43}
        d={84}
        h={17}
        z={9}
        color={parked ? 'teal' : 'sand'}
        className={styles.carBody}
      />
      <Box x={4} y={24} w={35} d={39} h={16} z={26} color="glass" className={styles.carCabin} />
      <Box x={6} y={34} w={31} d={20} h={2} z={42} color={parked ? 'teal' : 'sand'} />
      {[
        [-4, 13],
        [39, 13],
        [-4, 61],
        [39, 61],
      ].map(([x, y], index) => (
        <Box
          key={index}
          x={x!}
          y={y!}
          w={8}
          d={17}
          h={16}
          z={3}
          color="dark"
          className={styles.wheel}
        />
      ))}
      <Box x={4} y={81} w={10} d={3} h={5} z={17} color="white" />
      <Box x={29} y={81} w={10} d={3} h={5} z={17} color="white" />
    </div>
  );
}

const Island = memo(function Island() {
  return (
    <div className={styles.island}>
      <Box x={0} y={0} w={620} d={430} h={28} z={-28} color="mint" className={styles.foundation} />
      <div className={styles.groundGrid} />
      <Box x={18} y={20} w={246} d={385} h={3} color="white" />
      <div className={styles.road}>
        <span />
        <span />
        <span />
      </div>
      <div className={styles.parking}>
        <i />
        <i />
        <i />
      </div>
      <div className={styles.pool}>
        <span />
        <span />
        <span />
      </div>
      <Box
        x={76}
        y={100}
        w={164}
        d={117}
        h={73}
        color="white"
        className={styles.receptionBuilding}
      />
      <Box x={72} y={96} w={172} d={125} h={9} z={73} color="teal">
        <span className={styles.roofWordmark}>
          CW<span>LOSYORDIS</span>
        </span>
      </Box>
      <Box x={90} y={218} w={76} d={3} h={41} z={12} color="glass" />
      <Box x={175} y={218} w={45} d={3} h={60} color="glass" />
      <Box x={67} y={220} w={179} d={26} h={5} color="sand" />
      <Box x={87} y={105} w={51} d={12} h={5} z={83} color="mint" />
      <Box x={148} y={105} w={51} d={12} h={5} z={83} color="mint" />
      {[
        [338, 130],
        [502, 130],
        [338, 272],
        [502, 272],
      ].map(([x, y], index) => (
        <Box key={index} x={x!} y={y!} w={10} d={10} h={98} color="teal" />
      ))}
      <Box x={327} y={121} w={196} d={168} h={11} z={98} color="white" className={styles.canopy}>
        <div className={styles.solarPanels}>
          <i />
          <i />
          <i />
        </div>
        <span className={styles.canopyLabel}>CASHWASH</span>
      </Box>
      <div className={styles.washWater}>
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className={styles.washRing} />
      <Car />
      <Car parked />
      <Box x={293} y={335} w={40} d={57} h={5} color="sand" />
      <Box x={301} y={350} w={24} d={25} h={30} z={5} color="teal" />
      <Box x={297} y={346} w={32} d={33} h={4} z={35} color="white" />
      <Palm x={50} y={55} />
      <Palm x={565} y={71} />
      <Palm x={554} y={353} />
      <Palm x={47} y={345} small />
      <Box x={275} y={55} w={32} d={74} h={10} color="sand" />
      <Box x={278} y={59} w={26} d={66} h={18} z={10} color="leaf" />
      <Box x={275} y={178} w={32} d={74} h={10} color="sand" />
      <Box x={278} y={182} w={26} d={66} h={18} z={10} color="leaf" />
      <div className={styles.groundType}>
        ISLA TURQUESA <span>EST. LOSYORDIS</span>
      </div>
      <div className={styles.beacon}>
        <i />
      </div>
    </div>
  );
});

export function WorldScene({ welcome = false }: { welcome?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(true);
  const [reduced, setReduced] = useState(false);
  const [visible, setVisible] = useState(false);
  const [foreground, setForeground] = useState(true);
  const [night, setNight] = useState(false);
  const [angle, setAngle] = useState(0);
  const [turning, setTurning] = useState(false);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const preference = () => setReduced(media.matches);
    const visibility = () => setForeground(document.visibilityState === 'visible');
    const motion = () => {
      try {
        setPaused(localStorage.getItem('cashwash_world_motion') === 'paused');
      } catch {
        setPaused(false);
      }
    };
    preference();
    visibility();
    motion();
    if (!welcome) {
      try {
        const saved: unknown = JSON.parse(localStorage.getItem('cashwash_world_view') ?? 'null');
        if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
          const view = saved as Record<string, unknown>;
          if (typeof view.night === 'boolean') setNight(view.night);
          if (
            typeof view.angle === 'number' &&
            Number.isInteger(view.angle) &&
            view.angle >= -30 &&
            view.angle <= 30 &&
            view.angle % 15 === 0
          )
            setAngle(view.angle);
        }
      } catch {
        /* Invalid or unavailable preferences do not prevent visiting the island. */
      }
    }
    media.addEventListener('change', preference);
    document.addEventListener('visibilitychange', visibility);
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    const resize = new ResizeObserver(([entry]) => {
      if (entry)
        ref.current?.style.setProperty(
          '--scene-scale',
          // Fit the complete projected island, including the palms and its foundation.
          String(Math.min(entry.contentRect.width / 800, entry.contentRect.height / 560)),
        );
    });
    if (ref.current) {
      observer.observe(ref.current);
      resize.observe(ref.current);
    }
    return () => {
      media.removeEventListener('change', preference);
      document.removeEventListener('visibilitychange', visibility);
      observer.disconnect();
      resize.disconnect();
    };
  }, [welcome]);

  function toggleMotion() {
    const next = !paused;
    setPaused(next);
    try {
      localStorage.setItem('cashwash_world_motion', next ? 'paused' : 'running');
    } catch {
      /* Motion preference is optional. */
    }
  }

  function saveView(nextNight: boolean, nextAngle: number) {
    try {
      localStorage.setItem(
        'cashwash_world_view',
        JSON.stringify({ night: nextNight, angle: nextAngle }),
      );
    } catch {
      /* The current visit still works when storage is unavailable. */
    }
  }
  function turn(nextAngle: number) {
    setTurning(true);
    setAngle(nextAngle);
    saveView(night, nextAngle);
  }
  function toggleNight() {
    const nextNight = !night;
    setNight(nextNight);
    saveView(nextNight, angle);
  }

  const still = paused || reduced || !visible || !foreground;
  return (
    <div
      className={`${styles.world} ${welcome ? styles.welcome : ''}`}
      data-night={night}
      data-motion={still ? 'paused' : 'running'}
      data-turning={turning}
    >
      <div className={styles.sceneMeta}>
        <span className={styles.islandLabel}>
          <span /> ISLA TURQUESA <small>01</small>
        </span>
        {!welcome && <span className={styles.edition}>UN MUNDO DE LOSYORDIS</span>}
      </div>
      <div
        className={styles.viewport}
        ref={ref}
        role="img"
        aria-label="Miniatura artística 3D de Isla Turquesa: recepción, túnel de lavado, vehículos y palmeras. Escena decorativa de CashWash."
      >
        <div className={styles.orbit} aria-hidden="true" />
        <div className={styles.orbitSecond} aria-hidden="true" />
        <div className={styles.skyDots} aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div
          className={styles.camera}
          style={{ '--turn': `${angle}deg` } as CSSProperties}
          aria-hidden="true"
        >
          <Island />
        </div>
        <div className={styles.mascot} aria-hidden="true">
          <div className={styles.mascotBody}>
            <i />
            <i />
            <span />
          </div>
          <span className={styles.mascotShadow} />
        </div>
        {!welcome && (
          <span className={styles.niloLabel}>
            Nilo <span>tu copiloto visual</span>
          </span>
        )}
      </div>
      <div className={styles.sceneFooter}>
        <span className={styles.sceneCaption}>
          {welcome
            ? 'Un pequeño mundo. Una gran operación.'
            : 'Miniatura de marca · Explora a tu ritmo'}
        </span>
        <div className={styles.controls} role="group" aria-label="Controles del mundo virtual">
          {!welcome && (
            <>
              <button
                type="button"
                aria-label="Girar vista a la izquierda"
                disabled={angle <= -30}
                onClick={() => turn(Math.max(-30, angle - 15))}
              >
                <Icon name="rotate-left" size={17} />
              </button>
              <button type="button" aria-label="Restablecer vista" onClick={() => turn(0)}>
                <Icon name="world" size={17} />
              </button>
              <button
                type="button"
                aria-label="Girar vista a la derecha"
                disabled={angle >= 30}
                onClick={() => turn(Math.min(30, angle + 15))}
              >
                <Icon name="rotate-right" size={17} />
              </button>
              <span className={styles.controlDivider} />
              <button
                type="button"
                aria-label={night ? 'Ver isla de día' : 'Ver isla de noche'}
                onClick={toggleNight}
              >
                <Icon name={night ? 'sun' : 'moon'} size={17} />
              </button>
            </>
          )}
          <button
            type="button"
            className={styles.motionButton}
            aria-label={
              reduced
                ? 'Movimiento reducido del dispositivo'
                : paused
                  ? 'Reanudar animaciones'
                  : 'Pausar animaciones'
            }
            disabled={reduced}
            onClick={toggleMotion}
          >
            <Icon name={still ? 'play' : 'pause'} size={15} />
            <span>{reduced ? 'Movimiento reducido' : paused ? 'Reanudar' : 'Pausar'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
