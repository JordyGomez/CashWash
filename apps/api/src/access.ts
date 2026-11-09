import { z } from 'zod';
import { moduleDefinitions, type ModuleKey } from '../../../packages/shared/src/modules.js';
import { billingCycles } from './license-periods.js';

export const founderEmails = ['jordygtbusiness@gmail.com', 'yordilewis@gmail.com'] as const;
export const commercialTerms = z.object({
  planName: z.string().trim().min(1).max(80),
  billingCycle: z.enum(billingCycles),
  priceMinor: z.number().int().min(0).max(999999999).nullable(),
  currency: z.enum(['DOP', 'USD']),
}).strict();
const legacyCommercialTerms = {
  planName: 'Personalizado', billingCycle: 'CUSTOM' as const, priceMinor: null, currency: 'DOP' as const,
};
export const licenseTerms = z
  .object({
    status: z.enum(['TRIAL', 'ACTIVE']),
    // Solo para CUSTOM: los ciclos periódicos vencen un período después de la activación real.
    expiresAt: z.iso.datetime().optional(),
    renewalMode: z.enum(['MANUAL', 'AUTOMATIC']).default('MANUAL'),
    maxBranches: z.number().int().min(1).max(1000),
    maxEmployees: z.number().int().min(1).max(10000),
    modules: z.array(z.enum(Object.keys(moduleDefinitions) as [ModuleKey, ...ModuleKey[]])).max(18),
    // Invitaciones emitidas antes de 0.6 siguen siendo válidas sin inventar precios.
    commercial: commercialTerms.default(legacyCommercialTerms),
  })
  .strict()
  .refine((v) => v.modules.includes('operations'), 'La licencia debe incluir operaciones')
  .refine((v) => v.commercial.billingCycle !== 'CUSTOM' || Boolean(v.expiresAt), {
    message: 'Las licencias personalizadas necesitan fecha de vencimiento',
    path: ['expiresAt'],
  });
export type LicenseTerms = z.infer<typeof licenseTerms>;
