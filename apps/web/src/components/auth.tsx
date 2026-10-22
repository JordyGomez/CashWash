'use client';
import { useState, type FormEvent } from 'react';
import { branding } from '@cashwash/config/branding';
import { api } from '../lib/client';
import { Field, Icon, Notice } from './ui';

export function Auth({ onLogin, message }: { onLogin: () => void; message?: string }) {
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
          <span className="brand-mark">
            <Icon name="car" size={24} />
          </span>
          {branding.productName}
        </a>
        <div className="auth-story-copy">
          <p className="eyebrow">HECHO PARA TU CAR WASH</p>
          <h1>
            Cada vehículo.
            <br />
            Todo en orden.
          </h1>
          <p>
            De la primera recepción a la última entrega. Una forma más clara de llevar tu operación.
          </p>
          <div className="flow-illustration" aria-hidden="true">
            <span>
              <Icon name="car" size={28} />
              Recibir
            </span>
            <i />
            <span>
              <Icon name="services" size={28} />
              Lavar
            </span>
            <i />
            <span>
              <Icon name="check" size={28} />
              Entregar
            </span>
          </div>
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
          <h2>{register ? 'Dale espacio a tu negocio' : 'Bienvenido de nuevo'}</h2>
          <p className="muted">
            {register
              ? 'Registra tu empresa y configura tus propios servicios.'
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
              help={register ? 'Usa una frase de al menos 15 caracteres.' : undefined}
            >
              <input
                name="password"
                type="password"
                minLength={register ? 15 : 1}
                maxLength={128}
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
              {busy ? 'Conectando…' : register ? 'Crear mi empresa' : 'Entrar a mi car wash'}
              <Icon name="arrow" size={18} />
            </button>
          </form>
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
              {register ? 'Iniciar sesión' : 'Registrar mi empresa'}
            </button>
          </div>
          <p className="auth-help">
            ¿No puedes acceder? Solicita al propietario un restablecimiento de tu cuenta.
          </p>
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
          <input name="currentPassword" type="password" autoComplete="current-password" required />
        </Field>
        <Field
          label="Nueva contraseña"
          help="Al menos 15 caracteres. Puedes usar una frase fácil de recordar."
        >
          <input
            name="newPassword"
            type="password"
            minLength={15}
            maxLength={128}
            autoComplete="new-password"
            required
          />
        </Field>
        <Field label="Confirmar nueva contraseña">
          <input
            name="confirmPassword"
            type="password"
            minLength={15}
            maxLength={128}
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
