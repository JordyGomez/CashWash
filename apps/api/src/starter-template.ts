import { randomUUID } from 'node:crypto';
import type { Sql } from './database.js';

// Plantilla inicial de cada empresa nueva: servicios con precios SUGERIDOS en pesos dominicanos
// por tipo de vehículo y tres áreas de lavado. Es solo un punto de partida editable: no se
// aplica si la empresa ya tiene servicios, así que nunca sobrescribe una configuración existente.
// No crea empleados ficticios ni activa métodos de cobro.

type Category = 'MOTORCYCLE' | 'SEDAN' | 'SUV' | 'PICKUP' | 'VAN' | 'TRUCK' | 'BUS' | 'OTHER';
const order: Category[] = ['MOTORCYCLE', 'SEDAN', 'SUV', 'PICKUP', 'VAN', 'TRUCK', 'BUS', 'OTHER'];
/** Precio en pesos por categoría, en el orden de `order`; null = no aplica a ese vehículo. */
export const starterServices: { name: string; minutes: number; prices: (number | null)[] }[] = [
  { name: 'Lavado básico', minutes: 30, prices: [200, 400, 500, 550, 600, 900, 1200, 450] },
  { name: 'Lavado completo', minutes: 60, prices: [350, 800, 1000, 1100, 1200, 1800, 2500, 900] },
  { name: 'Lavado exterior', minutes: 30, prices: [150, 350, 450, 500, 550, 800, 1100, 400] },
  { name: 'Lavado interior', minutes: 40, prices: [null, 400, 500, 550, 600, 900, 1200, 450] },
  { name: 'Aspirado', minutes: 20, prices: [null, 200, 250, 250, 300, 400, 600, 250] },
  { name: 'Encerado', minutes: 45, prices: [300, 700, 900, 950, 1000, 1500, 2200, 800] },
  { name: 'Lavado de motor', minutes: 30, prices: [250, 500, 600, 650, 700, 1000, 1400, 550] },
  { name: 'Limpieza de tapicería', minutes: 120, prices: [null, 2500, 3200, 3000, 3800, 4500, 7000, 3000] },
];
export const starterBays = ['Área 1', 'Área 2', 'Área 3'];
const note = 'Precio sugerido por CashWash; ajústalo a tu negocio.';

/** Aplica la plantilla en la sucursal indicada. Debe ejecutarse en el contexto RLS de la empresa. */
export async function applyStarterTemplate(sql: Sql, tenantId: string, branchId: string) {
  const existing = (await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM services'))[0]!.n;
  if (existing > 0) return { applied: false };
  for (const service of starterServices) {
    const id = randomUUID();
    await sql.query('INSERT INTO services(id,tenant_id,branch_id,name,description,duration_minutes) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, tenantId, branchId, service.name, note, service.minutes]);
    for (const [index, pesos] of service.prices.entries())
      if (pesos !== null)
        await sql.query('INSERT INTO service_prices(tenant_id,service_id,category,amount_minor) VALUES ($1,$2,$3,$4)',
          [tenantId, id, order[index], pesos * 100]);
  }
  const bays = (await sql.query<{ n: number }>('SELECT count(*)::int AS n FROM wash_bays WHERE branch_id=$1', [branchId]))[0]!.n;
  if (bays === 0)
    for (const name of starterBays)
      await sql.query('INSERT INTO wash_bays(id,tenant_id,branch_id,name,capacity) VALUES ($1,$2,$3,$4,1)', [randomUUID(), tenantId, branchId, name]);
  return { applied: true };
}
