import type { FastifyRequest } from 'fastify';
import type { Sql } from './database.js';
import type { ModuleKey, Permission } from '../../../packages/shared/src/modules.js';

export type User = Record<string, unknown> & { id: string; email: string; display_name: string; tenant_id: string | null; branch_id: string | null; role_id: string | null; platform_admin: boolean; must_change_password: boolean };
export type License = Record<string, unknown> & { status: string; expires_at: Date | string; grace_until: Date | string | null; approved_at: Date | string | null; max_branches: number; max_employees: number; entitled_modules: ModuleKey[] };
export type Context = { user: User; license: License; permissions: Permission[] };
export type TenantAction = <T>(request: FastifyRequest, permission: Permission, write: boolean, work: (sql: Sql, context: Context) => Promise<T>) => Promise<T>;
export type Audit = (sql: Sql, user: Pick<User, 'id' | 'tenant_id'>, action: string, resourceId: string | null, details?: Record<string, unknown>) => Promise<void>;
