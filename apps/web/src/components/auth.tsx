'use client';
import { useState, type FormEvent } from 'react';
import { branding } from '@cashwash/config/branding';
import { passwordPolicy } from '@cashwash/shared/passwords';
import { api } from '../lib/client';
import { Field, Icon, Notice } from './ui';
import { BrandMark, BrandRelief } from './brand';
import { MotionToggle } from './motion';

export function Auth({
  onLogin,
  message,
  platformOnly = false,
}: {
  onLogin: () => void;
  message?: string;
  platformOnly?: boolean;
}) {
  const [register, setRegister] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [mfa, setMfa] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    const email = String(data.get('email')),
      password = String(data.get('password'));
    try {
      if (register) {
        await api('/auth/register', {
          method: 'POST',
          body: {
            email,
            password,
            businessName: data.get('businessName'),
            ownerName: data.get('ownerName'),
            invitationCode: data.get('invitationCode'),
          },
        });
        setRegister(false);
      }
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
        if (result.error === 'MFA_REQUIRED') setMfa(true);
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
        <div className="auth-form">
          <span className="auth-icon">
            <Icon name="lock" size={26} />
          </span>
          <p className="eyebrow">TU OPERACIÓN COMIENZA AQUÍ</p>
          <h2>
            {register
              ? 'Activa tu empresa'
              : platformOnly
                ? 'Administración LosYordis'
                : 'Bienvenido de nuevo'}
          </h2>
          <p className="muted">
            {register
              ? 'Necesitas una invitación de LosYordis con una licencia asignada.'
              : 'Entra para ver qué está pasando en tu car wash.'}
          </p>
          <Notice kind="success">{message}</Notice>
          <Notice>{error}</Notice>
          <form onSubmit={submit}>
            {register && (
              <>
                <Field label="Nombre de tu car wash">
                  <input name="businessName" required maxLength={120} autoComplete="organization" />
                </Field>
                <Field label="Código de invitación">
                  <input
                    name="invitationCode"
                    type="password"
                    required
                    minLength={43}
                    maxLength={43}
                    autoComplete="off"
                  />
                </Field>
                <Field label="Tu nombre">
                  <input name="ownerName" required maxLength={120} autoComplete="name" />
                </Field>
              </>
            )}
            <Field label={register ? 'Correo electrónico' : 'Correo o identificador de acceso'}>
              <input
                name="email"
                type="email"
                required
                autoComplete="username"
                maxLength={254}
                placeholder="tu@carwash.com"
              />
            </Field>
            <Field
              label="Contraseña"
              help={
                register
                  ? 'Mínimo ' + passwordPolicy.min + ' caracteres. Puedes usar frases largas, espacios y cualquier símbolo.'
                  : undefined
              }
            >
              <input
                name="password"
                type="password"
                minLength={register ? passwordPolicy.min : 1}
                maxLength={passwordPolicy.max}
                required
                autoComplete={register ? 'new-password' : 'current-password'}
              />
            </Field>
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
                : register
                  ? 'Activar mi empresa'
                  : platformOnly
                    ? 'Entrar al superadmin'
                    : 'Entrar a mi car wash'}
              <Icon name="arrow" size={18} />
            </button>
          </form>
          {!platformOnly && (
            <div className="auth-switch">
              {register ? '¿Ya tienes una cuenta?' : '¿Es tu primera vez?'}{' '}
              <button
                className="text-button"
                onClick={() => {
                  setRegister(!register);
                  setError('');
                  setMfa(false);
                }}
              >
                {register ? 'Iniciar sesión' : 'Tengo una invitación'}
              </button>
            </div>
          )}
          {platformOnly && (
            <p>
              <a href="/superadmin/activar">Activar acceso de fundador</a>
            </p>
          )}
          <p className="auth-help">
            Para activar una empresa, contacta a LosYordis y solicita tu licencia e invitación.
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
