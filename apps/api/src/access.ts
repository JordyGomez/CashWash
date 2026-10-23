import { z } from 'zod';
import { moduleDefinitions, type ModuleKey } from '../../../packages/shared/src/modules.js';

export const founderEmails = ['jordygtbusiness@gmail.com', 'yordilewis@gmail.com'] as const;
export const licenseTerms = z
  .object({
    status: z.enum(['TRIAL', 'ACTIVE']),
    expiresAt: z.iso.datetime(),
    maxBranches: z.number().int().min(1).max(1000),
    maxEmployees: z.number().int().min(1).max(10000),
    modules: z.array(z.enum(Object.keys(moduleDefinitions) as [ModuleKey, ...ModuleKey[]])).max(18),
  })
  .strict()
  .refine((v) => v.modules.includes('operations'), 'La licencia debe incluir operaciones');
export type LicenseTerms = z.infer<typeof licenseTerms>;
