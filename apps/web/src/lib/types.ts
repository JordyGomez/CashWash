import type { Permission, ModuleKey } from '@cashwash/shared/modules';
import type { WashState } from '@cashwash/shared/operations';
export type Me = {
  id: string;
  email: string;
  name: string;
  tenantId: string | null;
  branchId: string | null;
  platformAdmin: boolean;
  mustChangePassword: boolean;
};
export type ModuleState = {
  key: ModuleKey;
  essential: boolean;
  available: boolean;
  enabled: boolean;
  entitled: boolean;
  effectiveEnabled: boolean;
};
export type Session = {
  user: { id: string; name: string; branchId: string | null };
  tenant: { id: string; name: string; primary_color: string; currency: string; timezone: string };
  permissions: Permission[];
  license: { status: string; expiresAt: string; readOnly: boolean };
  modules: ModuleState[];
  observedAt: string;
};
export type Branch = { id: string; name: string; address: string };
export type Customer = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
};
export type Vehicle = {
  id: string;
  customer_id: string | null;
  plate: string | null;
  category: string;
  make: string | null;
  model: string | null;
  color: string | null;
  version: number;
};
export type Price = { category: string; amountMinor: number };
export type Service = {
  id: string;
  branch_id: string;
  name: string;
  description: string;
  duration_minutes: number;
  active: boolean;
  version: number;
  prices: Price[];
};
export type Role = { id: string; name: string; permissions: Permission[]; system_role: boolean };
export type Employee = {
  id: string;
  email: string;
  display_name: string;
  branch_id: string | null;
  role_id: string;
  active: boolean;
  must_change_password: boolean;
};
export type Order = {
  id: string;
  branch_id: string;
  vehicle_id: string;
  plate: string | null;
  category: string;
  make: string | null;
  model: string | null;
  assigned_user_id: string | null;
  assigned_name: string | null;
  bay: string | null;
  notes: string;
  priority: boolean;
  total_minor?: number;
  currency?: string;
  state: WashState;
  version: number;
  created_at: string;
  updated_at: string;
  lines: {
    id: string;
    service_id: string;
    name: string;
    duration_minutes: number;
    amount_minor?: number;
  }[];
};
export type History = {
  id: string;
  event_type: string;
  new_state: WashState;
  previous_state: WashState | null;
  order_version: number;
  elapsed_seconds: number;
  occurred_at: string;
  details: { note?: string; assignedUserId?: string | null };
};
export type Page<T> = { items: T[]; hasMore: boolean; nextCursor: string | null };
export type Board = Page<Order> & { counts: Partial<Record<WashState, number>>; asOf: string };
export type Quote = {
  totalMinor: number;
  currency: string;
  lines: { id: string; name: string; amount_minor: number }[];
};
