import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { TenantAction } from './context.js';

// Preparación de facturación electrónica (e-CF) de la DGII. Fuente: «Descripción Técnica
// de Facturación Electrónica», DGII, versión 1.5 (mayo 2023). El sitio dgii.gov.do respondió
// HTTP 403 desde este entorno el 2026-11-08; antes de emitir, validar contra los XSD y el
// instructivo de firma vigentes publicados por la DGII.
//
// Nada de este módulo emite, firma ni transmite comprobantes. Un recibo interno de caja
// nunca se presenta como comprobante fiscal.

export const ecfTypes = {
  31: 'Factura de Crédito Fiscal Electrónica',
  32: 'Factura de Consumo Electrónica',
  33: 'Nota de Débito Electrónica',
  34: 'Nota de Crédito Electrónica',
  41: 'Compras Electrónico',
  43: 'Gastos Menores Electrónico',
  44: 'Regímenes Especiales Electrónico',
  45: 'Gubernamental Electrónico',
  46: 'Comprobante de Exportaciones Electrónico',
  47: 'Comprobante para Pagos al Exterior Electrónico',
} as const;
export type EcfType = keyof typeof ecfTypes;
export type DgiiEnvironment = 'TESTECF' | 'CERTECF' | 'ECF';
const environmentPath: Record<DgiiEnvironment, string> = { TESTECF: 'testecf', CERTECF: 'certecf', ECF: 'ecf' };

/** Las facturas de consumo (32) menores a RD$250,000.00 se envían como resumen (RFCE). */
export const rfceThresholdMinor = 25_000_000;
export function submissionKind(type: EcfType, totalMinor: number): 'ECF' | 'RFCE' {
  return type === 32 && totalMinor < rfceThresholdMinor ? 'RFCE' : 'ECF';
}

/** e-NCF: «E» + tipo de 2 dígitos + secuencia de 10 dígitos (13 caracteres). */
export function formatEncf(type: EcfType, sequence: number) {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 9_999_999_999) throw new Error('Secuencia e-NCF fuera de rango');
  return 'E' + type + String(sequence).padStart(10, '0');
}
export function parseEncf(value: string): { type: EcfType; sequence: number } | null {
  const match = /^E(31|32|33|34|41|43|44|45|46|47)(\d{10})$/.exec(value);
  return match ? { type: Number(match[1]) as EcfType, sequence: Number(match[2]) } : null;
}

/** Dígito verificador de RNC (9 dígitos), algoritmo público de módulo 11 de la DGII. */
export function validRnc(value: string) {
  if (!/^\d{9}$/.test(value)) return false;
  const weights = [7, 9, 8, 6, 5, 4, 3, 2];
  const sum = weights.reduce((total, w, i) => total + w * Number(value[i]), 0);
  const remainder = sum % 11;
  const check = remainder === 0 ? 2 : remainder === 1 ? 1 : 11 - remainder;
  return check === Number(value[8]);
}
/** Dígito verificador de cédula (11 dígitos), Luhn con pesos 1-2. */
export function validCedula(value: string) {
  if (!/^\d{11}$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let product = Number(value[i]) * (i % 2 === 0 ? 1 : 2);
    if (product > 9) product -= 9;
    sum += product;
  }
  return (10 - (sum % 10)) % 10 === Number(value[10]);
}
export const validTaxId = (value: string) => validRnc(value) || validCedula(value);

/** Código de seguridad: primeros seis caracteres del SignatureValue de la firma del e-CF. */
export function securityCode(signatureValue: string) {
  const compact = signatureValue.replace(/\s+/g, '');
  if (compact.length < 6) throw new Error('SignatureValue incompleto');
  return compact.slice(0, 6);
}
/** Nombre de archivo exigido: RNCEmisor + e-NCF + «.xml». */
export const ecfFileName = (rncEmisor: string, encf: string) => rncEmisor + encf + '.xml';

/** Rutas de los servicios web por ambiente (sección «Descripción de Servicios Web»). */
export function dgiiEndpoints(env: DgiiEnvironment) {
  const p = environmentPath[env], ecf = 'https://ecf.dgii.gov.do/' + p, fc = 'https://fc.dgii.gov.do/' + p;
  return {
    seed: ecf + '/autenticacion/api/autenticacion/semilla',
    validateSeed: ecf + '/autenticacion/api/autenticacion/validarsemilla',
    submitEcf: ecf + '/recepcion/api/facturaselectronicas',
    submitRfce: fc + '/recepcionfc/api/recepcion/ecf',
    trackStatus: ecf + '/consultaresultado/api/consultas/estado',
    documentStatus: ecf + '/consultaestado/api/consultas/estado',
    trackIds: ecf + '/consultatrackids/api/trackids/consulta',
    commercialApproval: ecf + '/aprobacioncomercial/api/aprobacioncomercial',
    voidRanges: ecf + '/anulacionrangos/api/operaciones/anularrango',
    directory: ecf + '/consultadirectorio/api/consultas/listado',
    stamp: ecf + '/consultatimbre',
    stampFc: fc + '/consultatimbrefc',
  };
}

/** Estados devueltos por consulta de resultado (trackId). */
export const dgiiStatuses = { 0: 'NOT_FOUND', 1: 'ACCEPTED', 2: 'REJECTED', 3: 'IN_PROCESS', 4: 'CONDITIONALLY_ACCEPTED' } as const;
export function documentStatusFromDgii(code: number) {
  const status = dgiiStatuses[code as keyof typeof dgiiStatuses];
  if (!status) throw new Error('Código de estado DGII desconocido');
  return status;
}

const dd = (date: Date, tz: string) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).map((p) => [p.type, p.value]));
  return { date: parts.day + '-' + parts.month + '-' + parts.year, time: parts.hour + ':' + parts.minute + ':' + parts.second };
};
const amount = (minor: number) => (minor / 100).toFixed(2);
/** URL del timbre (QR) de la representación impresa. */
export function stampUrl(env: DgiiEnvironment, input: {
  rncEmisor: string; rncComprador?: string | null; encf: string; issuedAt: Date; totalMinor: number;
  signedAt: Date; securityCode: string; timeZone?: string;
}) {
  const tz = input.timeZone ?? 'America/Santo_Domingo', e = dgiiEndpoints(env);
  const parsed = parseEncf(input.encf);
  if (!parsed) throw new Error('e-NCF inválido');
  const params = new URLSearchParams();
  if (submissionKind(parsed.type, input.totalMinor) === 'RFCE') {
    params.set('rncemisor', input.rncEmisor); params.set('encf', input.encf);
    params.set('montototal', amount(input.totalMinor)); params.set('codigoseguridad', input.securityCode);
    return e.stampFc + '?' + params.toString();
  }
  params.set('rncemisor', input.rncEmisor);
  if (input.rncComprador) params.set('rnccomprador', input.rncComprador);
  params.set('encf', input.encf);
  params.set('fechaemision', dd(input.issuedAt, tz).date);
  params.set('montototal', amount(input.totalMinor));
  const signed = dd(input.signedAt, tz);
  params.set('fechafirma', signed.date + ' ' + signed.time);
  params.set('codigoseguridad', input.securityCode);
  return e.stamp + '?' + params.toString();
}

/**
 * Contrato del futuro cliente DGII. La implementación real necesita un certificado digital
 * emitido por una entidad autorizada (SN = RNC/cédula), firma XMLDSig SHA-256 sin
 * preservar espacios y los XSD vigentes. Hasta entonces se usa notConfiguredDgii.
 */
export interface DgiiClient {
  readonly configured: boolean;
  authenticate(): Promise<{ token: string; expiresAt: Date }>;
  submit(kind: 'ECF' | 'RFCE', signedXml: string, fileName: string): Promise<{ trackId: string } | { status: number; messages: unknown[] }>;
  status(trackId: string): Promise<{ code: number; messages: unknown[] }>;
}
export const notConfiguredDgii: DgiiClient = {
  configured: false,
  async authenticate() { throw new Error('DGII_NOT_CONFIGURED'); },
  async submit() { throw new Error('DGII_NOT_CONFIGURED'); },
  async status() { throw new Error('DGII_NOT_CONFIGURED'); },
};

export function registerFiscal(app: FastifyInstance, tenantAction: TenantAction) {
  // Lista de verificación para el propietario: qué falta para emitir e-CF reales.
  app.get('/v1/fiscal/readiness', async (request, reply) => {
    const result = await tenantAction(request, 'tenant.write', false, async (sql) => {
      z.object({}).strict().parse(request.query);
      const tenant = (await sql.query<{ rnc: string | null; legal_name: string | null }>('SELECT rnc,legal_name FROM tenants'))[0]!;
      const profile = (await sql.query<{ environment: string; status: string; certificate_ref: string | null; certificate_expires_at: string | null }>(
        'SELECT environment,status,certificate_ref,certificate_expires_at FROM fiscal_profiles'))[0] ?? null;
      const sequences = (await sql.query<{ count: number }>('SELECT count(*)::int AS count FROM fiscal_sequences WHERE active'))[0]!.count;
      const rncOk = tenant.rnc ? validTaxId(tenant.rnc) : false;
      const checks = [
        { key: 'rnc', ok: rncOk, text: rncOk ? 'RNC o cédula con dígito verificador válido' : 'Registra un RNC o cédula válido en Identidad del negocio' },
        { key: 'legal_name', ok: Boolean(tenant.legal_name), text: tenant.legal_name ? 'Razón social registrada' : 'Registra la razón social' },
        { key: 'habilitation', ok: profile?.status === 'AUTHORIZED', text: 'Habilitación como emisor electrónico ante la DGII (postulación, pruebas y certificación)' },
        { key: 'certificate', ok: Boolean(profile?.certificate_ref), text: 'Certificado digital de una entidad autorizada, custodiado fuera de la base de datos' },
        { key: 'sequences', ok: sequences > 0, text: 'Secuencias e-NCF autorizadas por la DGII' },
        { key: 'software', ok: false, text: 'Firma XMLDSig, XSD vigentes y cliente DGII de CashWash (pendiente de desarrollo y certificación)' },
      ];
      return { canIssue: false, environment: profile?.environment ?? null, checks, types: ecfTypes };
    });
    return reply.header('Cache-Control', 'no-store').send(result);
  });
}
