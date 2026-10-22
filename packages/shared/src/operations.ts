export const vehicleCategories = ['MOTORCYCLE', 'SEDAN', 'SUV', 'PICKUP', 'VAN', 'TRUCK', 'BUS', 'OTHER'] as const;
export const washStates = ['RECEIVED', 'WAITING', 'ASSIGNED', 'EXTERIOR', 'INTERIOR', 'DETAILING', 'DRYING', 'INSPECTION', 'READY', 'DELIVERED', 'CANCELLED'] as const;
export type WashState = typeof washStates[number];
export const defaultWorkflow: WashState[] = ['RECEIVED', 'WAITING', 'ASSIGNED', 'EXTERIOR', 'INTERIOR', 'DETAILING', 'DRYING', 'INSPECTION', 'READY', 'DELIVERED', 'CANCELLED'];
export const workingStates: readonly WashState[] = ['EXTERIOR', 'INTERIOR', 'DETAILING', 'DRYING', 'INSPECTION'];
export function canTransition(from: WashState, to: WashState, workflow: readonly WashState[]): boolean {
  if (from === 'DELIVERED' || from === 'CANCELLED' || from === to) return false;
  if (!workflow.includes(to)) return false;
  if (to === 'CANCELLED') return true;
  if (to === 'DELIVERED') return from === 'READY';
  if (to === 'READY') return workingStates.includes(from);
  return workflow.indexOf(to) > workflow.indexOf(from);
}
