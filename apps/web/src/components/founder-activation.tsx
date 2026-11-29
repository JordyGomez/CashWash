'use client';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { passwordPolicy } from '@cashwash/shared/passwords';
import { Field, Notice } from './ui';

export function FounderActivation() {
  const router = useRouter();
  const [setup, setSetup] = useState<{
    email: string;
    invitationCode: string;
    challenge: string;
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const data = new FormData(event.currentTarget);
    try {
      if (setup && data.get('password') !== data.get('confirmPassword'))
        throw new Error('Las contraseñas no coinciden');
      const result = await fetch('/api/auth/founder/' + (setup ? 'complete' : 'start'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          setup
            ? {
                email: setup.email,
                invitationCode: setup.invitationCode,
                challenge: setup.challenge,
                password: data.get('password'),
              }
            : { email: data.get('email'), invitationCode: data.get('invitationCode') },
        ),
      });
      const body = await result.json();
      if (!result.ok) throw new Error(body.message ?? 'No se pudo completar la activación');
      if (setup) {
        setSetup(null);
        router.replace('/superadmin');
      } else
        setSetup({
          email: String(data.get('email')),
          invitationCode: String(data.get('invitationCode')),
          ...body,
        });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="standalone">
      <section className="surface narrow">
        <p className="eyebrow">LOSYORDIS · ACCESO DE FUNDADORES</p>
        <h1>Activa tu acceso de superadmin</h1>
        <p className="muted">
          Necesitas una invitación privada de fundador. Después eliges tu contraseña.
        </p>
        <Notice>{error}</Notice>
        <form onSubmit={submit}>
          <fieldset disabled={busy}>
            {!setup ? (
              <>
                <Field label="Correo fundador">
                  <input
                    name="email"
                    type="email"
                    required
                    autoComplete="username"
                    maxLength={254}
                  />
                </Field>
                <Field label="Código privado de activación">
                  <input
                    name="invitationCode"
                    type="password"
                    required
                    minLength={43}
                    maxLength={43}
                    autoComplete="off"
                  />
                </Field>
              </>
            ) : (
              <>
                <p>Activando el acceso de {setup.email}.</p>
                <p className="muted">La confirmación caduca en 10 minutos.</p>
                <Field label="Tu nueva contraseña" help={'Mínimo ' + passwordPolicy.platformMin + ' caracteres. Puedes usar una frase larga.'}>
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={passwordPolicy.platformMin}
                    maxLength={passwordPolicy.max}
                    autoComplete="new-password"
                  />
                </Field>
                <Field label="Confirmar tu contraseña">
                  <input
                    name="confirmPassword"
                    type="password"
                    required
                    minLength={passwordPolicy.platformMin}
                    maxLength={passwordPolicy.max}
                    autoComplete="new-password"
                  />
                </Field>
              </>
            )}
            <button className="button primary full">
              {busy ? 'Verificando…' : setup ? 'Activar mi superadmin' : 'Configurar mi acceso'}
            </button>
            {setup && (
              <button
                className="button secondary"
                type="button"
                onClick={() => {
                  setSetup(null);
                  setError('');
                }}
              >
                Volver a validar invitación
              </button>
            )}
          </fieldset>
        </form>
        <p>
          <a href="/superadmin">Ya tengo acceso: iniciar sesión</a>
        </p>
      </section>
    </main>
  );
}
