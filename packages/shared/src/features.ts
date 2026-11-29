// Funcionalidades que LosYordis activa o desactiva por empresa desde /superadmin.
// Dos fuentes de verdad, sin duplicar: los módulos contratados (license.entitled_modules) y las
// banderas de esta lista (tabla tenant_features). La API las aplica; la web solo las refleja.

export type FeatureCategory = 'Operación' | 'Cobros' | 'Análisis' | 'Equipo y sucursales' | 'Comunicación' | 'Soporte';
export type FeatureDefinition = {
  label: string;
  description: string;
  category: FeatureCategory;
  /** Valor para empresas nuevas (y para las existentes si no tienen una fila guardada). */
  defaultEnabled: boolean;
  /** Imprescindible (seguridad, recuperación o integridad): no se puede desactivar. */
  essential?: boolean;
  /** Otras banderas o módulos que deben estar activos. */
  requires?: readonly string[];
};

export const featureDefinitions = {
  kanban: {
    label: 'Tablero Kanban', category: 'Operación', defaultEnabled: true,
    description: 'Tablero de órdenes por estado en la pantalla principal.',
  },
  auto_assign: {
    label: 'Asignación automática', category: 'Operación', defaultEnabled: true, requires: ['wash_areas', 'module:employees'],
    description: 'Cada orden nueva recibe un lavador y un área disponibles; si no hay, queda en espera.',
  },
  order_history: {
    label: 'Historial de órdenes', category: 'Operación', defaultEnabled: true,
    description: 'Búsqueda de órdenes anteriores por fecha, placa y estado.',
  },
  wash_areas: {
    label: 'Áreas de lavado', category: 'Operación', defaultEnabled: true,
    description: 'Espacios de lavado con capacidad, usados para asignar órdenes.',
  },
  discounts: {
    label: 'Descuentos', category: 'Cobros', defaultEnabled: true, requires: ['module:billing'],
    description: 'Aplicar descuentos con motivo al cobrar.',
  },
  refunds: {
    label: 'Reembolsos', category: 'Cobros', defaultEnabled: true, requires: ['module:billing'],
    description: 'Registrar reembolsos de cobros.',
  },
  reports: {
    label: 'Reportes', category: 'Análisis', defaultEnabled: true,
    description: 'Ingresos, servicios, lavadores, horarios, métodos de pago y clientes frecuentes.',
  },
  multi_branch: {
    label: 'Varias sucursales', category: 'Equipo y sucursales', defaultEnabled: true,
    description: 'Crear y administrar más de una sucursal (dentro del límite de la licencia).',
  },
  payment_reminders: {
    label: 'Recordatorios de pago', category: 'Comunicación', defaultEnabled: true,
    description: 'Correos al dueño antes de la fecha de pago de su licencia.',
  },
  support_requests: {
    label: 'Solicitudes a soporte', category: 'Soporte', defaultEnabled: true, essential: true,
    description: 'Pedir usuarios, recuperación de acceso y cambios de cuenta. Imprescindible para recuperar el acceso.',
  },
} as const satisfies Record<string, FeatureDefinition>;
export type FeatureKey = keyof typeof featureDefinitions;
export const featureKeys = Object.keys(featureDefinitions) as FeatureKey[];
