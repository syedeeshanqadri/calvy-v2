// Admin rules for changing, deleting and archiving a Calvy coupon (pure; the routes apply them inside a transaction).
//  - Name, end date, max uses, on/off and the plans it applies to can always change.
//  - The code, the kind (percent / flat) and the value change only while the coupon has never been redeemed.
//  - Delete is for a never-redeemed coupon; one that has been redeemed is archived instead (past payments keep pointing at it).

export const USED_MESSAGE = "Already used. Deactivate it and create a new one.";
export const DELETE_USED_MESSAGE = "Already used, so it cannot be deleted. Archive it instead.";

export interface CouponEditInput {
  code?: string; kind?: string; value?: number;
  name?: string; endsAt?: Date | null; maxRedemptions?: number | null; active?: boolean; planIds?: string[];
}

/** Does this edit touch a field that is locked once the coupon has been used? `current` is the stored coupon. */
export function touchesLockedFields(input: CouponEditInput, current: { code: string; kind: string; value: number }): boolean {
  return (input.code !== undefined && input.code !== current.code)
    || (input.kind !== undefined && input.kind !== current.kind)
    || (input.value !== undefined && input.value !== current.value);
}

export type ManageVerdict = { ok: true } | { ok: false; status: 409; error: string };

export function canEdit(input: CouponEditInput, current: { code: string; kind: string; value: number }, redemptions: number): ManageVerdict {
  if (redemptions > 0 && touchesLockedFields(input, current)) return { ok: false, status: 409, error: USED_MESSAGE };
  return { ok: true };
}

export function canDelete(redemptions: number): ManageVerdict {
  return redemptions > 0 ? { ok: false, status: 409, error: DELETE_USED_MESSAGE } : { ok: true };
}

/** Which button the list shows: delete for a never-used coupon, archive for a used one, restore for an archived one. */
export function removeAction(redemptions: number, archived: boolean): "restore" | "archive" | "delete" {
  return archived ? "restore" : redemptions > 0 ? "archive" : "delete";
}
