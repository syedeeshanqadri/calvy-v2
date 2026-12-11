// Booking rules a business sets (pure; safe in the browser). The server decides again on every booking (app/api/bookings/route.ts).

/** Types that take one service per booking unless the business says otherwise. */
const SINGLE_BY_DEFAULT = ["CLINIC", "LAWYER", "CONSULTANT"];

export const multiServiceDefault = (packId: string | null | undefined): boolean => !SINGLE_BY_DEFAULT.includes(packId ?? "");

export const allowsMultiService = (b: { packId?: string | null; allowMultiService?: boolean | null }): boolean => b.allowMultiService ?? multiServiceDefault(b.packId);

export const defaultLabel = (packId: string | null | undefined): string => (multiServiceDefault(packId) ? "several services per booking" : "one service per booking");

export type SelectionProblem = { code: "ONE_SERVICE" | "NOT_COMBINABLE"; message: string };

export function selectionProblem(services: { name: string; exclusive?: boolean | null }[], multi: boolean): SelectionProblem | null {
  if (services.length < 2) return null;
  if (!multi) return { code: "ONE_SERVICE", message: "Please book one service at a time." };
  const alone = services.find((s) => s.exclusive);
  return alone ? { code: "NOT_COMBINABLE", message: `${alone.name} can't be combined with other services. Please book it on its own.` } : null;
}

/** The selection after tapping a service: one at a time when that is the rule, and a "can't be combined" service never has company. */
export function toggleSelection(selected: string[], id: string, services: { id: string; exclusive?: boolean | null }[], multi: boolean): string[] {
  if (selected.includes(id)) return multi ? selected.filter((s) => s !== id) : selected;
  const alone = (x: string) => !!services.find((s) => s.id === x)?.exclusive;
  return !multi || alone(id) || selected.some(alone) ? [id] : [...selected, id];
}
