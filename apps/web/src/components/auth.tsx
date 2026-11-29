'use client';
import { useState, type FormEvent } from 'react';
import { branding } from '@cashwash/config/branding';
import { passwordPolicy } from '@cashwash/shared/passwords';
import { api } from '../lib/client';
import { Field, Icon, Notice } from './ui';
import { BrandMark, BrandRelief } from './brand';
import { MotionToggle } from './motion';

type Mode = 'login' | 'invite' | 'signup' | 'owner';
const titles: Record<Mode, string> = {
  login: 'Bienvenido de nuevo',
  invite: 'Activa tu empresa',
  signup: 'Crea tu empresa',
  owner: 'Activa tu acceso',
};
const intros: Record<Mode, string> = {
  login: 'Entra para ver qué está pasando en tu car wash.',
  invite: 'Necesitas una invitación de LosYordis con una licencia asignada.',
  signup:
    'Registra tu negocio y tu cuenta de propietario. LosYordis revisará la solicitud y activará tu licencia; mientras tanto podrás entrar y consultar tu espacio.',
  owner: 'LosYordis creó tu empresa. Usa el código privado que te entregaron para elegir tu contraseña.',
};
export function Auth({
  onLogin,
  message,
  platformOnly = false,
}: {
  onLogin: () => void;
  message?: string;
  platformOnly?: boolean;
}) {
  const [mode, setMode] = useState<Mode>('login'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [mfa, setMfa] = useState(false),
    [enrollment, setEnrollment] = useState<{ secret: string; uri: string } | null>(null);
  const creating = mode !== 'login';
  function switchTo(next: Mode) {
    setMode(next);
    setError('');
    setMfa(false);
    setEnrollment(null);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    const email = String(data.get('email')),
      password = String(data.get('password'));
    try {
      if (mode === 'invite') {
        await api('/auth/register', {
          method: 'POST',
          body: {
            email,
            password,
            businessName: data.get('businessName'),
            ownerName: data.get('ownerName'),
            invitationCode: data.get('invitationCode'),
            acceptTerms: true,
          },
        });
      } else if (mode === 'signup') {
        const phone = String(data.get('phone') ?? '').trim();
        await api('/auth/signup', {
          method: 'POST',
          body: {
            email,
            password,
            businessName: data.get('businessName'),
            ownerName: data.get('ownerName'),
            ...(phone ? { phone } : {}),
            acceptTerms: true,
          },
        });
      } else if (mode === 'owner') {
        await api('/auth/owner-access', {
          method: 'POST',
          body: { email, password, invitationCode: data.get('invitationCode'), acceptTerms: true },
        });
      }
      if (creating) setMode('login');
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          ...(data.get('code') ? { code: data.get('code') } : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (result.error === 'MFA_REQUIRED' || result.error === 'INVALID_MFA') setMfa(true);
        if (result.error === 'MFA_ENROLLMENT_REQUIRED' && result.enrollment) {
          setEnrollment(result.enrollment);
          setMfa(true);
        }
        throw new Error(result.message ?? 'No pudimos iniciar tu sesión');
      }
      onLogin();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-layout">
      <aside className="auth-story">
        <a className="brand" href="/" aria-label={branding.productName + ', inicio'}>
          <BrandMark />
          {branding.productName}
        </a>
        <div className="auth-story-copy">
          <p className="eyebrow">GESTIÓN ESPECIALIZADA PARA CAR WASH</p>
          <h1>
            Cada detalle.
            <br />
            Bajo control.
          </h1>
          <p>
            Operación, equipo y cobros en un solo lugar. El control de tu negocio, con la claridad
            que necesitas.
          </p>
          <BrandRelief />
        </div>
        <p className="brand-credit">
          Desarrollado por <strong>{branding.developer}</strong>
        </p>
      </aside>
      <section className="auth-form-wrap">
        <div className="auth-form" key={mode}>
          <span className="auth-icon">
            <Icon name="lock" size={26} />
          </span>
          <p className="eyebrow">TU OPERACIÓN COMIENZA AQUÍ</p>
          <h2>{platformOnly ? 'Administración LosYordis' : titles[mode]}</h2>
          <p className="muted">{intros[mode]}</p>
          <Notice kind="success">{message}</Notice>
          <Notice>{error}</Notice>
          <form onSubmit={submit}>
            {(mode === 'invite' || mode === 'signup') && (
              <Field label="Nombre de tu car wash">
                <input name="businessName" required maxLength={120} autoComplete="organization" />
              </Field>
            )}
            {(mode === 'invite' || mode === 'owner') && (
              <Field label={mode === 'owner' ? 'Código de acceso' : 'Código de invitación'}>
                <input
                  name="invitationCode"
                  type="password"
                  required
                  minLength={43}
                  maxLength={43}
                  autoComplete="off"
                />
              </Field>
            )}
            {(mode === 'invite' || mode === 'signup') && (
              <Field label="Tu nombre">
                <input name="ownerName" required maxLength={120} autoComplete="name" />
              </Field>
            )}
            <Field label={creating ? 'Correo electrónico' : 'Correo o identificador de acceso'}>
              <input
                name="email"
                type="email"
                required
                autoComplete="username"
                maxLength={254}
                placeholder="tu@carwash.com"
              />
            </Field>
            {mode === 'signup' && (
              <Field label="Teléfono de contacto (opcional)">
                <input
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  maxLength={20}
                  autoComplete="tel"
                />
              </Field>
            )}
            <Field
              label="Contraseña"
              help={creating ? 'Mínimo ' + passwordPolicy.min + ' caracteres. Puedes usar frases largas, espacios y cualquier símbolo.' : undefined}
            >
              <input
                name="password"
                type="password"
                minLength={creating ? passwordPolicy.min : 1}
                maxLength={passwordPolicy.max}
                required
                autoComplete={creating ? 'new-password' : 'current-password'}
              />
            </Field>
            {creating && (
              <label className="check-row terms-check">
                <input name="acceptTerms" type="checkbox" required />
                <span>
                  Acepto los{' '}
                  <a href="/terminos" target="_blank" rel="noreferrer">Términos y condiciones</a> de CashWash
                </span>
              </label>
            )}
            {enrollment && (
              <div className="notice info" role="status">
                <p>
                  <strong>Configura tu autenticador.</strong> En Google Authenticator, Microsoft
                  Authenticator u otra app, añade una cuenta manual basada en tiempo con esta clave.
                  Luego escribe el código de 6 dígitos que muestre. La clave caduca en 10 minutos.
                </p>
                <Field label="Clave para tu autenticador">
                  <input readOnly value={enrollment.secret} autoComplete="off" spellCheck={false} />
                </Field>
                <button
                  type="button"
                  className="button secondary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(enrollment.secret);
                    } catch {
                      setError('No se pudo copiar. Selecciona la clave y cópiala manualmente.');
                    }
                  }}
                >
                  Copiar clave
                </button>
              </div>
            )}
            {mfa && (
              <Field label="Código del autenticador">
                <input
                  name="code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  autoComplete="one-time-code"
                  required
                />
              </Field>
            )}
            <button className="button primary full" disabled={busy}>
              {busy
                ? 'Conectando…'
                : mode === 'invite'
                  ? 'Activar mi empresa'
                  : mode === 'signup'
                    ? 'Crear mi empresa'
                    : mode === 'owner'
                      ? 'Activar mi acceso'
                      : platformOnly
                        ? 'Entrar al superadmin'
                        : 'Entrar a mi car wash'}
              <Icon name="arrow" size={18} />
            </button>
          </form>
          {!platformOnly && (
            <div className="auth-switch">
              {creating ? (
                <>
                  ¿Ya tienes una cuenta?{' '}
                  <button className="text-button" onClick={() => switchTo('login')}>
                    Iniciar sesión
                  </button>
                </>
              ) : (
                <>
                  ¿Es tu primera vez?{' '}
                  <button className="text-button" onClick={() => switchTo('invite')}>
                    Tengo una invitación
                  </button>
                  <span className="auth-switch-options">
                    <button className="text-button" onClick={() => switchTo('signup')}>
                      Quiero crear mi empresa
                    </button>
                    <button className="text-button" onClick={() => switchTo('owner')}>
                      LosYordis creó mi empresa
                    </button>
                  </span>
                </>
              )}
            </div>
          )}
          {platformOnly && (
            <p>
              <a href="/superadmin/activar">Activar acceso de fundador</a>
            </p>
          )}
          <p className="auth-help">
            {mode === 'signup'
              ? 'Crear la empresa no activa una prueba gratis ni una licencia comercial: LosYordis las autoriza después de revisar tu solicitud.'
              : 'Para activar una empresa con licencia, contacta a LosYordis o crea tu empresa y espera su aprobación.'}
          </p>
          <MotionToggle label />
        </div>
      </section>
    </main>
  );
}
export function PasswordForm({
  onChanged,
  forced = false,
}: {
  onChanged: () => void;
  forced?: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    if (data.get('newPassword') !== data.get('confirmPassword')) {
      setError('Las contraseñas nuevas no coinciden');
      setBusy(false);
      return;
    }
    try {
      await api('/auth/password', {
        method: 'POST',
        body: {
          currentPassword: data.get('currentPassword'),
          newPassword: data.get('newPassword'),
        },
      });
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface narrow">
      <p className="eyebrow">MI ACCESO</p>
      <h1>{forced ? 'Haz tuya esta cuenta' : 'Cambiar contraseña'}</h1>
      <p className="muted">
        {forced
          ? 'Cambia la contraseña inicial antes de comenzar a trabajar.'
          : 'Al guardar, se cerrarán todas tus sesiones y tendrás que entrar de nuevo.'}
      </p>
      <Notice>{error}</Notice>
      <form onSubmit={submit}>
        <Field label="Contraseña actual">
          <input
            name="currentPassword"
            type="password"
            maxLength={passwordPolicy.max}
            autoComplete="current-password"
            required
          />
        </Field>
        <Field
          label="Nueva contraseña"
          help={
            'Mínimo ' + passwordPolicy.min + ' caracteres (' + passwordPolicy.platformMin +
            ' en cuentas de superadmin). Puedes usar una frase larga y fácil de recordar.'
          }
        >
          <input
            name="newPassword"
            type="password"
            minLength={passwordPolicy.min}
            maxLength={passwordPolicy.max}
            autoComplete="new-password"
            required
          />
        </Field>
        <Field label="Confirmar nueva contraseña">
          <input
            name="confirmPassword"
            type="password"
            minLength={passwordPolicy.min}
            maxLength={passwordPolicy.max}
            autoComplete="new-password"
            required
          />
        </Field>
        <button className="button primary" disabled={busy}>
          {busy ? 'Guardando…' : 'Guardar contraseña'}
        </button>
      </form>
    </section>
  );
}
