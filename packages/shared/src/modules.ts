export const moduleDefinitions = {
  operations: { essential: true, dependencies: [], available: true },
  billing: { essential: false, dependencies: ['operations'], available: true },
  inventory: { essential: false, dependencies: [], available: false },
  beverages: { essential: false, dependencies: ['inventory', 'billing'], available: false },
  memberships: { essential: false, dependencies: ['operations', 'billing'], available: false },
  appointments: { essential: false, dependencies: ['operations'], available: false },
  employees: { essential: false, dependencies: [], available: true },
  commissions: { essential: false, dependencies: ['employees'], available: false },
  tips: { essential: false, dependencies: ['billing'], available: false },
  mobile_wash: { essential: false, dependencies: ['appointments'], available: false },
  loyalty: { essential: false, dependencies: ['billing'], available: false },
  detailing: { essential: false, dependencies: ['operations'], available: false },
  photos: { essential: false, dependencies: ['operations'], available: false },
  notifications: { essential: false, dependencies: [], available: false },
  expenses: { essential: false, dependencies: ['billing'], available: false },
  advanced_reports: { essential: false, dependencies: [], available: false },
  electronic_invoicing: { essential: false, dependencies: ['billing'], available: false },
  integrated_terminals: { essential: false, dependencies: ['billing'], available: false },
} as const;

export type ModuleKey = keyof typeof moduleDefinitions;
export const permissions = ['tenant.read', 'tenant.write', 'branches.read', 'branches.write',
  'employees.read', 'employees.write', 'roles.write', 'modules.write', 'audit.read',
  'customers.read', 'customers.write', 'catalog.read', 'catalog.write',
  'orders.read', 'orders.create', 'orders.transition', 'orders.assign', 'orders.cancel', 'orders.deliver', 'orders.prices', 'workflow.write', 'billing.read', 'billing.collect', 'billing.partial', 'billing.discount', 'billing.refund', 'billing.reports', 'cash.manage', 'cash.open', 'cash.close', 'cash.adjust'] as const;
export type Permission = typeof permissions[number];
export const builtInRoles: Record<string, readonly Permission[]> = {
  OWNER: permissions,
  BRANCH_ADMIN: ['tenant.read', 'branches.read', 'employees.read', 'employees.write', 'audit.read', 'customers.read', 'customers.write', 'catalog.read', 'catalog.write', 'orders.read', 'orders.create', 'orders.transition', 'orders.assign', 'orders.cancel', 'orders.deliver', 'orders.prices', 'billing.read', 'billing.collect', 'billing.partial', 'billing.discount', 'billing.refund', 'billing.reports', 'cash.manage', 'cash.open', 'cash.close', 'cash.adjust'],
  MANAGER: ['tenant.read', 'branches.read', 'employees.read', 'customers.read', 'customers.write', 'catalog.read', 'orders.read', 'orders.create', 'orders.transition', 'orders.assign', 'orders.cancel', 'orders.deliver', 'orders.prices', 'billing.read', 'billing.collect', 'billing.partial', 'billing.discount', 'billing.reports', 'cash.open', 'cash.close', 'cash.adjust'],
  CASHIER: ['tenant.read', 'branches.read', 'customers.read', 'catalog.read', 'orders.read', 'orders.deliver', 'orders.prices', 'billing.read', 'billing.collect', 'cash.open', 'cash.close'],
  RECEPTIONIST: ['tenant.read', 'branches.read', 'customers.read', 'customers.write', 'catalog.read', 'orders.read', 'orders.create', 'orders.transition', 'orders.assign', 'orders.deliver', 'orders.prices'],
  WASHER: ['tenant.read', 'branches.read', 'orders.read', 'orders.transition'],
  DETAILER: ['tenant.read', 'branches.read', 'orders.read', 'orders.transition'],
  SUPERVISOR: ['tenant.read', 'branches.read', 'employees.read', 'orders.read', 'orders.transition', 'orders.assign'],
};
