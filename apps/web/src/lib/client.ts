'use client';
import { useCallback, useEffect, useState } from 'react';
import type { Permission } from '@cashwash/shared/modules';
import type { Session } from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; key?: string; signal?: AbortSignal } = {},
): Promise<T> {
  const response = await fetch('/api/backend' + path, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(options.key ? { 'idempotency-key': options.key } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    credentials: 'same-origin',
    cache: 'no-store',
    signal: options.signal,
  });
  const data = response.status === 204 ? undefined : await response.json();
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('cashwash:unauthenticated'));
    if (data?.error === 'PASSWORD_CHANGE_REQUIRED')
      window.dispatchEvent(new Event('cashwash:password-required'));
    throw new ApiError(
      data?.message ?? 'No se pudo completar la solicitud',
      response.status,
      data?.error ?? 'REQUEST_FAILED',
    );
  }
  return data as T;
}
export function useResource<T>(path: string | null, pollMs = 0) {
  const [data, setData] = useState<T>(),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false),
    [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((v) => v + 1), []);
  useEffect(() => {
    if (!path) {
      setData(undefined);
      setError('');
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api<T>(path, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, revision]);
  useEffect(() => {
    if (!pollMs || !path) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, pollMs);
    return () => clearInterval(timer);
  }, [path, pollMs, refresh]);
  return { data, error, loading, refresh };
}
export const can = (session: Session, permission: Permission) =>
  session.permissions.includes(permission);
/** Funcionalidad activa (sin dato, se asume activa: la API decide y bloquea). */
export const featureEnabled = (session: Session, key: string) => session.features?.[key] !== false;
export const moduleEnabled = (session: Session, key: string) =>
  session.modules.some((m) => m.key === key && m.effectiveEnabled);
export const money = (minor: number) =>
  'RD$' +
  (minor / 100).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const categoryNames: Record<string, string> = {
  MOTORCYCLE: 'Motocicleta',
  SEDAN: 'Sedán',
  SUV: 'SUV',
  PICKUP: 'Camioneta',
  VAN: 'Furgoneta',
  TRUCK: 'Camión',
  BUS: 'Autobús',
  OTHER: 'Otro',
};
export const stateNames: Record<string, string> = {
  RECEIVED: 'Recibido',
  WAITING: 'En espera',
  ASSIGNED: 'Asignado',
  EXTERIOR: 'Lavado exterior',
  INTERIOR: 'Lavado interior',
  DETAILING: 'Detailing',
  DRYING: 'En secado',
  INSPECTION: 'En inspección',
  READY: 'Listo para entregar',
  DELIVERED: 'Entregado',
  CANCELLED: 'Cancelado',
};
export const roleNames: Record<string, string> = {
  OWNER: 'Propietario',
  BRANCH_ADMIN: 'Administrador de sucursal',
  MANAGER: 'Encargado',
  CASHIER: 'Cajero',
  RECEPTIONIST: 'Recepcionista',
  WASHER: 'Lavador',
  DETAILER: 'Detallador',
  SUPERVISOR: 'Supervisor',
};
export function minorAmount(value: FormDataEntryValue | null, maximum = 100000000): number {
  const text = String(value ?? '')
    .trim()
    .replace(',', '.');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text))
    throw new Error('Introduce un importe válido con hasta dos decimales');
  const [whole, decimal = ''] = text.split('.');
  const result = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
  if (result > maximum) throw new Error('El importe máximo es ' + money(maximum));
  return result;
}
