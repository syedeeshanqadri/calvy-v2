# Clinic on Calvy: as built (2026-12-15)

Read-only audit. Nothing here changes code. "Clinic" = a business with `packId = CLINIC` ([prisma/schema.prisma](../prisma/schema.prisma) `PackId`) that books by token (`Business.bookingMode = TOKEN`). Items marked *(not checked)* were not read in detail.

## 1. Patient journey today

| Step | What happens | Where |
|---|---|---|
| Find the clinic | Public site at `{slug}.calvy.io`, booking at `/{slug}/book` (and `/book/simple`, no JavaScript) | `app/[slug]/book/page.tsx`, `app/simple-booking/[slug]/page.tsx` |
| Pick | Steps in token mode: **service → date & session → details → confirm** (`TOKEN_STEPS`). There is NO separate doctor step: the doctor is the session's `staffId`, shown as `staffName` on each session option. | `components/booking/BookingClient.tsx`, `components/tokens/TokenPicker.tsx`, `lib/tokenBooking.ts` |
| Tokens | `GET /api/token-availability` lists sessions per date with tokens left. A token is the next number in `(tokenSessionId, sessionDate)`, issued under an advisory lock (`issueToken`), never reused. ETA = session start + (n-1) × `minutesPerToken`. | `lib/tokens.ts`, `lib/tokenBooking.ts`, `app/api/token-availability/route.ts` |
| Details | Name, **email REQUIRED**, phone REQUIRED in India (`contactRequirements`), optional "for someone else" (relation, age, gender, name), notes, WhatsApp consent tick (only if the business has WhatsApp). | `lib/validation/bookings.ts` (`clientEmail: emailField`), `lib/patients.ts` |
| Fee | India Free plan: ₹10 confirmation fee through Calvy's Razorpay; the booking is held (`pending_payment`, `holdExpiresAt`) until paid. Paid plans: business's own gateway or pay at venue. | `lib/fees.ts`, `lib/holds.ts`, `lib/payments/` |
| Confirmation | Page + email; tracking link `…/booking/<signed code>` (HMAC of the appointment id, no login). | `lib/tracking.ts` (`trackingUrl`), `app/booking/[code]` |
| Tracking page | Shows state (waiting, serving, done, missed, moved, cancelled), your token, now serving, people ahead, ETA, missed-call notice, "moved to" link. Polls `/api/track/[code]` every **15 s**. No names of other patients. No directions, no running-late notice, no "Can't come" button on this page. | `app/booking/[code]/TrackClient.tsx`, `lib/trackingDb.ts`, `lib/tracking.ts` |
| Cancel | From "My bookings" (`/account/bookings`, `POST /api/customer/appointments/[id]/cancel`). The ₹10 is kept and gives ONE fee-free rebooking at that business (`ConfirmationWaiver`, `lib/waiver.ts`). Reschedule and slots endpoints also exist (`…/reschedule`, `…/slots`). | `app/api/customer/appointments/[id]/` |
| Follow-up | Business setting `followUpDays` (default **0 = off**). After a COMPLETED visit the same person can book ONE free follow-up with the same doctor and service within N days, through a signed ticket from "My bookings". | `lib/followUp.ts`, `lib/followUpDb.ts`, `app/api/customer/follow-up` |
| Patient account | Customer accounts (`/account`, signup, claim, forgot password, level-up rewards). A booking's email can claim an account. | `app/account/`, `lib/customerSession.ts`, `lib/customerClaim.ts`, `lib/rewards/` |

### Messages sent (every one is an outbox row; email by Resend, WhatsApp only if the business connected its own number AND the patient agreed, push to the owner/team devices)

Customer templates (`lib/notifications/events.ts`, `templates.tsx`): **confirmation**, **reminder** (lead time per `reminderRules.ts`), **reschedule**, **cancellation**, **status_change** (completed / no-show, with follow-up date), **receipt/invoice**, **meeting_link** (online consults), **queue_next** ("your turn is near", `tokenNextAhead` default 3, max twice per move-back epoch), **queue_moved_back** (missed call 1-3), **queue_closed** (missed 4 calls or cancelled, says the fee is kept), thanks/review request after completion (`lib/notifications/completion.ts`), customer booking code email.
Owner/team: `ownerAlert` for new, cancelled, rescheduled, status changes; in-app bell polls every 30 s; Web Push via `lib/push.ts`; chime kinds in `lib/alertEvents.ts`.
Account emails: verify code, magic link, team invite, deletion notices, onboarding reminders.
**SMS: none.** No SMS provider exists in the repo. A patient with no email gets no message at all except WhatsApp (if consented).

## 2. Dashboard menu (clinic, token mode) — works / partial / hidden

Source: `components/dashboard/Sidebar.tsx` (`NAV_ITEMS`), gates in each `app/dashboard/*/page.tsx`.

| Item | State on Free | Notes |
|---|---|---|
| Dashboard `/dashboard` | works | Owner: revenue chart, KPIs, today list, mini calendar, team widget (`app/dashboard/page.tsx`). Members get `MemberHome`. Not queue-first. |
| Queue `/dashboard/queue` | works (token mode only, else "switch to Tokens") | one session at a time, see §4 |
| Appointments | works | scoped by `appointmentWhere` for own-only members |
| Clients (term "Patients" in the clinic pack) | works | `app/dashboard/clients`, detail page, CSV export gated by `csvExport` |
| Staff (= doctors) | works | Free allows `maxStaff: 1` |
| Calendar | partial | slot-oriented; tokens appear as appointments |
| Payments | hidden unless flag `payments` | `Sidebar` flag |
| Analytics | **visible, locked** (`UpgradeGate`) | `analytics: false` on Free |
| Expenses | **visible and OPEN on Free** (`expenseTracking: true` in `PLAN_LIMITS.free`) | target hides it |
| Services | works | Free `maxServices: 3` |
| Offers | visible, locked (`offers: false`) | |
| Broadcasts | hidden unless flag `broadcasts`; also locked | |
| Booking Page | works | share link, WhatsApp share button. **No QR / poster PDF** (the `qrcode` package is used only in `app/onboarding/live/LiveScreen.tsx`) |
| Website | works | `website.edit` permission |
| Plan & billing | always listed, greyed for members | owner only |
| Support, Phone alerts | works | always open to members |
| Settings | works | tabs: profile, availability, booking, payments; sub-pages notifications, team, whatsapp, activity |

## 3. Roles, logins, permissions

- **Owner**: the signed-in user with `session.user.businessId`; has every permission (`lib/access.ts`, `resolveAccessUncached`).
- **Team member**: `TeamMember` row (`prisma/schema.prisma` ~L962): `email` unique across all businesses, `roleName` (free text, display only), `permissions String[]`, **`staffId` optional link to a `Staff` record**, `userId` set when the invite is accepted. The row is read from the DB on every request (never from the JWT), so revoking is immediate.
- **Staff**: a bookable record (`Staff`: name, role, photo, bio, specialisation, hours, services). It is NOT a login. A login is linked to it only through `TeamMember.staffId` (set in `POST /api/team`, `PATCH /api/team/[id]`; validated to the same business).
- **Can a login be linked to a Staff (doctor) record? Yes**, but the link only scopes *appointments* (permission `appointments.view_own`, `appointmentScope`, `appointmentWhere`). It does NOT scope the queue (see gaps).
- **Permissions** (`lib/permissions.ts`): `appointments.view_all | view_own | write | cancel`, `queue.control`, `calendar.manage`, `customers.view | edit | export`, `services.manage`, `website.edit`, `reviews.settings`, `notifications.settings`, `reports.view`. Presets "Receptionist" and "Practitioner" only pre-tick boxes. Owner-only areas (billing, team, payment settings, WhatsApp credentials, delete business) are not permissions.
- **Route gate**: `ROUTE_PERMISSIONS` maps a path prefix to permissions; `/dashboard/queue` needs `queue.control`. Anything not listed is owner-only.
- **Plan limits on logins**: `maxTeamMembers` ([lib/planData.ts](../lib/planData.ts)): **Free 0 (owner only)**, Starter 0, Pro 3, Business more. `POST /api/team` calls `checkLimit(businessId, "team")`. Free also has `maxStaff: 1`, `maxServices: 3`, `maxMonthlyAppointments: 60`. Limits are DB-driven (`PlanConfig`, editable in `/admin/plans`), so the code defaults are not always what runs.
- Verified-owner rule: manager-level grants require a verified owner email.
- E2E: `tests/e2e/team-roles.spec.ts` covers receptionist export denial only.

## 4. Arrival day today

**Reception (and the owner) use ONE screen: `/dashboard/queue`** ([QueueClient.tsx](../app/dashboard/queue/QueueClient.tsx), 271 lines).
- Date + session picker (all sessions, all doctors). "Now serving" card with **Next**, **Not present**; waiting list with **Not coming** per row; **Walk-in** form (name, phone, service, optional desk WhatsApp consent, no fee, last in line).
- **Check-in**: only `POST /api/appointments/[id]/arrived`, which stamps `arrivedAt` and works only on the token currently SERVING (`lib/arrived.ts`). There is no Arrived / On the way / Not arrived state while waiting.
- **Next** = current token DONE and the next promoted to SERVING (`planNext`); it also fires the "visit completed" notices (`notifyTokenVisitCompleted`). There is no separate "attended" vs "call next".
- **Not present** (`planNotPresent`, `MAX_CALLS = 4`): miss 1-2 move the token back 2 places, miss 3 to the end, miss 4 closes it as NO_SHOW (fee kept, one free rebooking). The next token is called each time.
- **Not coming** (`planNotComing`): closes as CANCELLED, fee kept.
- **Skip**: none. **Book follow-up** from the queue: none. **Running late +15/+30**: none. **Close today's session**: none. **Doctor notes**: none (`Appointment.notes` is the patient's own booking note; nothing per-visit for the doctor).
- **Doctor**: no doctor screen. A doctor with a team login and `queue.control` sees the SAME business-wide queue UI; `queue.control` is not limited to their own sessions, and every queue API (`/api/queue`, `/action`, `/walk-in`) uses `queueContext()` which filters by business only (`lib/queueApi.ts`).
- **Live updates**: polling, no SSE or websockets. Queue screen every 10 s (`POLL_MS`), tracking page 15 s, bell 30 s; `useLivePoll` pauses on hidden tabs and refetches on focus (`lib/useLivePoll.ts`).
- **Concurrency**: each action takes an advisory lock per `(session, date)` and runs in a transaction (`runQueueAction`, `lockKey`).

## 5. Token mode internals

- **Session** (`TokenSession`): `staffId` (null = one business-wide queue), `name`, `weekdays Int[]`, `startMin`, `endMin`, `minutesPerToken`, `isActive`. One business runs EITHER business-wide sessions OR per-doctor sessions, never both (`queueKindConflict`, `lib/tokens.ts`). Overlap check per queue (`sessionsOverlap`). CRUD: `app/api/settings/token-sessions`.
- **Max tokens**: NOT a field. Capacity = `floor((end - start) / minutesPerToken)` (`sessionCapacity`); full means last number ≥ capacity. A walk-in ignores capacity ("reception decides").
- **Per-doctor queues**: yes when sessions carry a `staffId`; each (session, date) is its own queue, so ETA and numbering are per doctor. Services must be linked to that doctor (`StaffService`) to be offered (`lib/tokenBooking.ts` `provides`).
- **Queue fields** on `Appointment`: `tokenSessionId`, `sessionDate`, `tokenNumber`, `estimatedAt`, `queuePosition`, `queueState` (WAITING, SERVING, DONE, NO_SHOW, MOVED, CANCELLED), `notPresentCount`, `servingStartedAt`, `arrivedAt`, `source` (ONLINE, DASHBOARD, WALK_IN), `carriedFromId`.
- **ETA** (`computeEtas`, `lib/queue.ts`): `max(session start, serving started) + k × minutesPerToken`, k = people ahead (the one being served counts). It is a fixed average, not learned from real durations, and has no "running late" offset.
- **"Coming up" notice**: `notifyComingUp`, `lib/queueNear.ts`, per-business `tokenNextAhead`.
- **Holidays**: `TimeOff` (`staffId` null = whole business). Token availability honouring it: *(not checked)*.
- **Booking rules**: `Business.maxAdvanceDays` (90), `minNoticeMinutes` (0), `cancellationCutoffHours` (0) — a "booking closes at" time per session does not exist.

## 6. Plans today (India)

`lib/pricing.ts` shows Free, Pro (₹349/mo, ₹299/mo yearly = ₹3,588), Business (₹799 / ₹699 = ₹8,388) and the international USD set. Internal plan ids `free | starter | professional | business` (`lib/planData.ts`); `starter` is hidden. India billing is Razorpay (rupee UPI Autopay, step 34). The Free-plan ₹10 booking fee is `platformFeeMinorIN: 1000`; paid plans have `0` today (target keeps ₹10 on Premium). There is no "Contact sales" card.

## 7. Gaps vs the target, ranked

1. **Doctor logins are not scoped to their queue** (security/privacy): `queue.control` is business-wide; the `staffId` link only filters appointments. A doctor sees every doctor's queue and patients. *Blocks the whole target.*
2. **Free allows 0 team logins** (`maxTeamMembers: 0`) and 1 staff. Target: 6 doctors + 1 reception on Free.
3. **No doctor screen, no reception cards, no Queue-first landing**: owner lands on the revenue dashboard; reception and doctor share one owner-style page. No `Queue control` setting (who sends in / marks attended).
4. **Queue actions missing**: skip, attended vs call-next, Arrived / On the way / Not arrived while waiting, running late +15/+30 (ETA offset), close today's session (+ notify), book follow-up, "Now seeing" card with age/sex/follow-up tag/source (data exists: `patientAge`, `patientGender`, `followUpOfId`, `source`).
5. **Doctor notes per visit**: no storage; needs a new column or table with visibility rules (doctor + owner, reception only if allowed).
6. **Email is mandatory** for patients; target makes it optional with phone required. With no email and no WhatsApp the patient gets nothing, so tracking-link delivery needs SMS or on-screen only.
7. **No SMS** (provider adapter, DLT templates, OTP limits). Patient login codes are email today.
8. **Free dashboard is not 4 tabs**: 18 nav items, expenses open on Free, no always-visible Share, no QR poster PDF.
9. **Plans**: only Free/Pro/Business in India, Pro at 349 with yearly 3,588 (target ~2,999), Business 799; no Contact-sales card; existing test Pro/Business businesses need mapping; Premium keeps ₹10.
10. **Tracking page** lacks running-late notice, directions, "Can't come" (it exists only in My bookings).
11. **Max tokens per session** is derived, not set; "booking closes" per session does not exist.
12. **Live updates** are polling (10-15 s). Acceptable for Free; TV display wants faster or SSE.
13. **Premium extras absent**: TV display, VIP tokens, voice clips; WhatsApp alerts exist but only through the business's own WhatsApp Business account.
14. **Design system**: current dashboard is flat white/sky; none of the "liquid glass" tokens, fonts (Bricolage Grotesque, DM Sans) or illustrations exist *(fonts: not checked)*.
