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
  license: { status: string; expiresAt: string; readOnly: boolean; approved: boolean; locked?: boolean; reason?: string | null };
  /** Aviso discreto de pago o fin de prueba; solo llega a quien administra el negocio. */
  subscriptionNotice?: SubscriptionNotice | null;
  /** Modo soporte: «self» si eres soporte, «observed» si LosYordis está revisando el panel. */
  support?: SupportState | null;
  /** Versión de los términos que el propietario debe aceptar, si cambió. */
  termsPending?: { version: string } | null;
  /** Novedades que esta persona aún no vio, de la más reciente a la más antigua. */
  releaseNotes?: ReleaseNote[];
  modules: ModuleState[];
  /** Funcionalidades activas para la empresa (decididas por LosYordis). */
  features?: Record<string, boolean>;
  /** Sucursales de la empresa: con una sola se ocultan las opciones multisucursal. */
  branchCount?: number;
  observedAt: string;
};
export type Branch = { id: string; name: string; address: string };
export type Bay = { id: string; branch_id: string; name: string; capacity: number; occupied: number; active: boolean; version: number };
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
  bay_id: string | null;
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
  actor_name: string;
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

export type CashRegister = {
  id: string;
  branch_id: string;
  name: string;
  open_session_id: string | null;
  opened_by: string | null;
};
export type CashSession = {
  id: string;
  branch_id: string;
  register_id: string;
  opened_by: string;
  opening_minor: number;
  opened_by_name: string;
  closed_by_name: string | null;
  opened_at: string;
  state: 'OPEN' | 'CLOSED';
  version: number;
  closed_by: string | null;
  closed_at: string | null;
  expected_minor: number;
  counted_minor: number | null;
  difference_minor: number | null;
  closing_note: string | null;
  byMethod: {
    method: string;
    collectedMinor: number;
    refundedMinor: number;
    adjustedMinor: number;
  }[];
};
export type Tender = {
  method: 'CASH' | 'TRANSFER' | 'INDEPENDENT_CARD';
  amountMinor: number;
  reference: string | null;
  tenderedMinor: number | null;
  changeMinor: number;
};
export type Receipt = {
  id: string;
  branch_id: string;
  session_id: string;
  amount_minor: number;
  actor_name: string;
  recorded_at: string;
  refund_id: string | null;
  refund: {
    reason: string;
    reference: string | null;
    actorName: string;
    recordedAt: string;
  } | null;
  tenders: Tender[];
  sale: {
    id: string;
    order_id: string;
    subtotal_minor: number;
    discount_minor: number;
    discount_reason: string;
    total_minor: number;
    currency: string;
    snapshot: {
      merchant: { name: string; legal_name: string | null; rnc: string | null };
      branch: { name: string; address: string };
      customer: { name: string | null; rnc: string | null } | null;
      vehicle: { plate: string | null; make: string | null; model: string | null };
      lines: { name: string; amount_minor: number; duration_minutes: number }[];
    };
  };
};
export type BillingOrder = {
  id: string;
  branch_id: string;
  plate: string | null;
  state: string;
  total_minor: number;
  paid_minor: number;
  due_minor: number;
};
export type BillingAccount = {
  order: { id: string; branch_id: string; state: string };
  sale: Receipt['sale'] | null;
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  paidMinor: number;
  dueMinor: number;
  refundedMinor: number;
  paymentState: string;
  lines: { name: string; duration_minutes: number; amount_minor: number }[];
  receipts: {
    id: string;
    amount_minor: number;
    actor_name: string;
    recorded_at: string;
    refund_id: string | null;
  }[];
};
export type CashMovement = {
  id: string;
  kind: string;
  method: string;
  amount_minor: number;
  note: string;
  actor_name: string;
  recorded_at: string;
};
export type CashReport = {
  from: string;
  until: string;
  rows: {
    actor_id: string;
    actor_name: string;
    method: string;
    kind: string;
    amount_minor: number;
    entries: number;
  }[];
};

export type SubscriptionNotice = {
  kind: 'payment' | 'trial';
  stage: 'none' | 'upcoming' | 'soon' | 'due' | 'overdue';
  dueAt: string;
  days: number;
};
export type Subscription = {
  approved: boolean; status: string; planName: string; billingCycle: string;
  priceMinor: number | null; currency: string; expiresAt: string; graceUntil: string | null;
  trial: boolean; nextPaymentAt: string | null; nextPaymentSource: 'SCHEDULED' | 'EXPIRY' | null;
  daysUntilPayment: number | null; autoRenew: boolean; renewalMode?: 'MANUAL' | 'AUTOMATIC'; activatedAt?: string | null; remindersEnabled: boolean;
  notice: SubscriptionNotice | null;
  payments: { recorded_at: string; amount_minor: number; currency: string; method: string; periods: number; period_start: string; period_end: string }[];
};
export type SupportState = { mode: 'self' | 'observed'; by: string | null; until: string | null };
export type ReleaseNote = { version: string; date: string; title: string; items: { title: string; text: string; icon: string; audience: 'owner' | 'all' }[] };
