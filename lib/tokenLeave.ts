// Leave and holidays for token sessions (pure): a doctor's time off, or the whole clinic closed (staffId null), covers a session when the two overlap.
export interface LeaveRow { staffId: string | null; startAt: Date; endAt: Date }

export function onLeave(rows: LeaveRow[], staffId: string | null, from: Date, to: Date): boolean {
  return rows.some((r) => (r.staffId === null || r.staffId === staffId) && r.startAt < to && r.endAt > from);
}

export const ON_LEAVE_MESSAGE = "The doctor is on leave that day. Please pick another day or doctor.";
