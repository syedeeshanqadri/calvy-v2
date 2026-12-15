# Clinic phase 1: implementation plan

Companion to [clinic-as-built.md](clinic-as-built.md) (what exists today). This is the plan to reach the locked target below. **Nothing here is built yet; code starts only after the owner's OK.**

## Target (locked decisions, summarised)

- **Plans, India only:** FREE (₹10/booking) and PREMIUM (₹349/mo, about ₹2,999/yr, also ₹10/booking) plus a third "Contact sales" card. International plans and pricing are not touched.
- **Accounts:** first account = owner. Free: up to 6 doctor logins + 1 reception login. A doctor login is linked to a Staff (doctor) record and sees ONLY that doctor's queue, patients and appointments. Setting **Queue control** = Reception / Doctors / Both (default Both) decides who sends in, marks attended, not present, skip. Doctor notes per visit (doctor + owner; reception only if the owner allows).
- **Free dashboard:** 4 tabs (Queue = landing, Appointments, Patients, Settings) + always-visible Share (link, WhatsApp, printable QR poster PDF). Hidden on Free: revenue, analytics, expenses, offers/coupons, WhatsApp, VIP tokens, TV display, branding.
- **Queue and reception screens, simple settings, patient flow, SMS (later, DLT), Premium extras, "liquid glass" design:** as in the brief; each is a PR below.

## Ground rules for every PR

- One branch per PR (`step-N/name`), from the latest `main`; CI green (`checks`, `smoke`, `docker-build`) before merge; unit tests for every pure rule; e2e only where a flow crosses pages.
- **Migrations are additive** (expand → migrate → contract). The production image applies them at start-up while the old container still runs, so a column is added (nullable or with a default) in one release, used in the next, and old columns are dropped in the final "contract" PR.
- Every tenant query stays filtered by `businessId`; every new doctor-scoped query is also filtered by the doctor's `staffId` **on the server** (UI hiding is never the protection).
- International behaviour must not change: every limit/pricing change is gated by region `IN` (`limitsForRegion`, `lib/pricing.ts` `IN` set) and, where it is clinic-specific, by `packId = CLINIC`. A test per PR proves an INTL business is unchanged.
- No payment-gateway code is touched except PR 2 (plan rows only, no gateway logic).

## Decisions I need from the owner (before PR 2 and PR 3)

1. **Premium also pays ₹10/booking.** Today paid plans have `platformFeeMinorIN = 0` and a paid business connects its OWN gateway ([CLAUDE.md](../CLAUDE.md) "Payments"). The target says Premium also pays ₹10 through Calvy's Razorpay. Proposal: for India CLINIC businesses on Premium, `platformFeeMinorIN = 1000` and the Calvy fee path is used (no own gateway needed); other India Pro/Business businesses are unchanged. Confirm.
2. **Plan ids.** Proposal: keep internal ids (no data migration). India shows `free` → "Free", `professional` → "Premium" (₹349 / ₹2,999 yearly), and the `business` card becomes "Contact sales" (not purchasable). The rupee price for yearly: today ₹3,588 (₹299 × 12); the target is about ₹2,999 (₹250/mo). Confirm the exact yearly figure. Razorpay India plans are keyed by amount, so a new yearly amount creates a new Razorpay plan on first use (existing subscribers keep their old amount).
3. **Doctor/reception login counts.** "6 doctors + 1 reception" is enforced per role (`TeamMember.kind`), not as one total of 7.
4. **Patient with no email:** the tracking link must then reach them by SMS (PR 13) or on screen at booking. Until DLT is approved, a patient without email only sees the link on the confirmation screen (and can screenshot or have the reception re-share it). Confirm this interim.
5. **Doctor notes and privacy:** notes are health data. Confirm retention and that "visible to reception" is an owner toggle, default off.

## PR list (in order)

### PR 1: schema, expand only (no behaviour)
- **Changes:** add (all nullable or defaulted)
  - `TeamMember.kind` enum `OWNER_LIKE|DOCTOR|RECEPTION|OTHER` default `OTHER`.
  - `Business.queueControl` enum `RECEPTION|DOCTORS|BOTH` default `BOTH`; `Business.doctorNotesForReception Boolean @default(false)`.
  - `Appointment.checkIn` enum `NOT_ARRIVED|ON_THE_WAY|ARRIVED` nullable (today `arrivedAt` only exists); keep `arrivedAt`.
  - `QueueState` gains `SKIPPED` (additive enum value; see risk).
  - `TokenSession.maxTokens Int?` (null = derived capacity) and `bookingClosesMin Int?` (minutes before start; null = until start).
  - `SessionDay` table `(tokenSessionId, date, lateMinutes, closedAt, closedBy)` unique on session+date: running late and "close today's session".
  - `VisitNote` table `(id, businessId, appointmentId unique, staffId, body, updatedAt, authorUserId)`.
- **Migrations:** one additive migration. Contract later: none needed.
- **Tests:** schema smoke (client generates), seed unaffected, no route changes.
- **Risks:** adding an enum value in Postgres cannot be used in the same transaction as it is added; use it from PR 4 on. Neon (staging) is migrated separately with `npm run db:migrate`.

### PR 2: India plans and limits (plan data only)
- **Changes:** extend `limitsForRegion` ([lib/planData.ts](../lib/planData.ts)) so for region `IN` + clinic: Free gets `maxStaff 6`, `maxTeamMembers 7` (split by `kind`), `expenseTracking false`, `maxMonthlyAppointments -1` (already); Premium (`professional`) gets `platformFeeMinorIN 1000` for clinics. `lib/pricing.ts` IN set shows Free, Premium, Contact sales (a card with a mailto/WhatsApp link, no checkout). Billing page and `razorpayService` hide the `business` plan for new India purchases. PlanConfig (DB) rows are editable at `/admin/plans`, so the effective values are read through `getLimitsFromDB` then `limitsForRegion`; add the admin plans UI field only if a new flag is introduced (none planned).
- **Existing test Pro/Business businesses:** list them first (read-only SQL: plan ≠ free, region IN). Pro stays Premium by id. Business-plan test businesses stay on `business` (grandfathered, still working, not shown to new buyers); the owner chooses per business whether to move them to Premium. Done as an admin script with a prior DB backup and a `docs/server-changes.md` entry, one business at a time, after the owner's OK.
- **Migrations:** none (data-only for PlanConfig if the owner approves new default values, in a migration with `UPDATE ... WHERE planId = ...`, additive).
- **Tests:** `limitsForRegion` table test (IN clinic Free/Premium, IN non-clinic unchanged, INTL unchanged); pricing snapshot; checkout refuses "business" for new India buyers.
- **Risks:** `maxStaff`/`maxTeamMembers` are enforced in many routes (`checkLimit`); the unit tests must cover every caller. A mistake could cap or uncap INTL, so every test asserts INTL equality.

### PR 3: accounts and doctor scoping (security core)
- **Changes:**
  - Team invite sets `kind` (Doctor requires a `staffId`; Reception none). Server checks the per-role caps (6 / 1).
  - New permission keys: `queue.own` (only own sessions) next to `queue.control`; a pure `queueScope(access)` returns `{ all } | { staffId }`. Every queue API (`/api/queue`, `/action`, `/walk-in`), `/api/appointments/*`, `/api/clients*`, `/api/today`, `/api/appointments/[id]/arrived` applies it; sessions of other doctors answer 404.
  - Patients (Clients) list/detail for a doctor = only clients with at least one appointment with that doctor.
  - Queue control: a pure `canDo(action, who, business.queueControl)` (Reception / Doctors / Both) used by the action route (403 with a clear message) and by the UI to hide buttons.
  - Presets: "Doctor" (`queue.own`, `appointments.view_own`, `customers.view` scoped) and "Reception" (queue.control, appointments, customers).
- **Migrations:** none beyond PR 1.
- **Tests:** unit matrix (owner/doctor/reception × control mode × action); route tests with a doctor of clinic A against doctor B's session, another business's session, and a doctor with no `staffId` (sees nothing); `tests/security-audit.test.ts` stays green; e2e: doctor login cannot open another doctor's queue by URL.
- **Risks:** highest. A missed route leaks another doctor's patients. Mitigation: a grep-based test that fails when a route under `app/api/{queue,appointments,clients,today}` does not call the scope helper; threat-model review (`security-auditor`, owner-triggered) before merge.

### PR 4: queue engine (pure rules + actions, no UI)
- **Changes:** extend `lib/queue.ts` / `lib/queueDb.ts` with new plans, each pure and tested: `attend` (mark attended = DONE, optional call next), `skip` (move one place back, no strike), existing `not_present` (4-strike rules unchanged), check-in `ARRIVED / ON_THE_WAY / NOT_ARRIVED` (patient or reception), `bookFollowUp` (free, same doctor/service within 14 days, uses the existing follow-up ticket logic with `followUpDays` default 14 for clinics), `runningLate(+15|+30)` writes `SessionDay.lateMinutes`; `computeEtas` takes a late offset; `closeSession` (marks remaining WAITING as `MOVED`/closed, emails/SMS them, applies the existing one-free-rebooking waiver rule). New `POST /api/queue/action` actions share the advisory lock and transaction.
- **Migrations:** none (PR 1 holds the columns).
- **Tests:** property-style tests for order invariants (no token lost or duplicated), ETA with late offset, close-session fee rule, idempotent repeats, concurrency (two reception devices pressing Next).
- **Risks:** queue semantic change for existing token businesses: old actions keep their exact behaviour (tests pin them); new ones only appear in new screens.

### PR 5: design system "liquid glass"
- **Changes:** tokens in `app/globals.css`/Tailwind (background `#E9F2F5` with blurred teal `#9FDCD6`, blue `#B9CFF5`, marigold `#FCE3A6` shapes; glass `rgba(255,255,255,.58)` + `backdrop-filter: blur(26px) saturate(170%)`, 1px `rgba(255,255,255,.85)` border, radius 22-28, soft shadow; text `#0B2545`, muted `#4A5D75`, primary `#123C8C`, dark card `#0F2F63`, accent `#F2B33D` with `#3A2600` text, teal `#0E8A85`); fonts Bricolage Grotesque (headings) and DM Sans (body) through `next/font` (self-hosted, no layout shift); components `GlassPanel`, `GlassButton`, `Counter`, `FullScreenSheet`, `ClinicIllustration` (line-art SVGs, no emoji); `@supports not (backdrop-filter)` solid fallback; 44 px touch targets; a contrast check script/test (4.5:1) over the token pairs.
- **Migrations:** none.
- **Tests:** contrast unit test (WCAG formula) for every text/background pair; component render tests; Playwright axe-style check on a gallery page behind an admin route.
- **Risks:** scope creep onto existing screens: the tokens are scoped to a wrapper class (`.glass-app`) used only by the new screens, so existing dashboards do not change. Check `backdrop-filter` cost on low-end Android (limit blur layers; solid fallback under `prefers-reduced-transparency`).

### PR 6: Queue screen (default landing page)
- **Changes:** new `/dashboard/queue` UI for owner and doctor (mobile-first): welcome header (doctor name + photo + clinic illustration), counters (Booked / Waiting / Seen / Not present), session + doctor picker (owner/reception only; a doctor is locked to themselves), "Now seeing" card (token, name, age/sex, follow-up tag, source), notes box (PR 11 plugs in), buttons **Attended · Call next**, **Not present**, **Skip**, **Book follow-up**, waiting list with **Arrived / On the way / Not arrived / Walk-in**, **+ Walk-in** (name + phone, no fee), **Running late +15/+30**, **Close today's session**. Buttons follow `canDo`. Landing: `/dashboard` redirects Free clinic users to `/dashboard/queue`.
- **Migrations:** none. **Tests:** component tests per button state; e2e: book → check in → call → attend; a doctor cannot see another doctor's picker option.
- **Risks:** the old `QueueClient` stays reachable for non-clinic token businesses until the contract PR, so nothing regresses.

### PR 7: Reception screen
- **Changes:** `/dashboard/reception` (permission `queue.control`): a card per doctor (token in the cabin, next 3, **Send in next / Check in / Not present**), search by name, phone or token, **+ Walk-in token**. Respects Queue control (buttons disabled with the reason when "Doctors only").
- **Tests:** unit for the per-doctor card view model; e2e with two doctors.
- **Risks:** two screens driving one queue: covered by the lock and idempotent actions from PR 4.

### PR 8: Free shell: four tabs, Share, QR poster
- **Changes:** for India CLINIC businesses on Free, the sidebar/bottom nav shows Queue, Appointments, Patients, Settings only; a **Share** button always visible (copy link, share to WhatsApp via `wa.me`, **QR poster PDF**: A4 with clinic name, logo, QR (existing `qrcode` package), short instructions; generated server-side with a small PDF writer, no headless browser). Hidden routes answer with the existing `UpgradeGate` or redirect to Queue. Premium unlocks the extra nav items.
- **Tests:** nav matrix (plan × pack × region); the PDF route returns a valid `%PDF` for the owner only; deep links to hidden pages are gated server-side (not just hidden in the nav).
- **Risks:** a hidden page still reachable by URL; the test covers every hidden route.

### PR 9: Simple settings
- **Changes:** one Settings tab with six cards on full-screen sheets: Clinic (name, address, phone, maps link, logo), Doctors (name, specialty, photo, fee shown, sessions per weekday, **max tokens per session**, minutes per patient), Booking rules (days ahead, booking closes), Holidays/leave (per doctor + whole clinic, uses `TimeOff`), Team (doctor and reception logins), Queue control. These edit the same tables as today's pages; they only simplify the forms.
- **Migrations:** none (PR 1). **Tests:** validation unit tests (max tokens ≤ capacity, closes-before-start), route tests for scoping; holiday blocks token availability (add the missing test if the audit's *(not checked)* item turns out untrue).
- **Risks:** `maxTokens` must be honoured by `assignToken` and by walk-ins (walk-ins may exceed it, as today).

### PR 10: Patient flow and tracking page
- **Changes:** booking: doctor → day + session (tokens left or Full) → token + ETA → name, phone REQUIRED, age/sex optional, email OPTIONAL → ₹10 UPI → confirmation. `contactRequirements` for India CLINIC: phone required, email optional; the notifications code already tolerates `to: null` for WhatsApp-capable builders, so confirmation shows the tracking link on screen. Tracking page redesigned in the glass system: now serving, your token, people before you, about N minutes, running-late notice (from `SessionDay`), directions (maps link), **Can't come** (the existing cancel path with the free-rebooking rule), and the one free follow-up within 14 days.
- **Migrations:** none. **Tests:** validation (email optional only for India clinics, required elsewhere), booking with no email creates the client without crashing every email builder, tracking view model with late offset.
- **Risks:** patient with no email and no SMS: see decision 4. Duplicate-client matching by phone must not merge two people sharing a phone (families): match on phone + patient name.

### PR 11: Doctor notes
- **Changes:** `VisitNote` read/write API (`PUT /api/queue/notes/[appointmentId]`), shown in the Now-seeing card and the patient's history for that doctor. Visible to that doctor and the owner; to reception only when `doctorNotesForReception` is on. Never in tracking, emails or exports unless the owner exports patient data.
- **Tests:** access matrix; the notes never appear in `/api/track`, CSV exports or the customer's account data; deletion with the patient/account purge.
- **Risks:** health data: encryption at rest is the database's; excluded from logs; add to `accountPurge` and data-export paths.

### PR 12: live updates
- **Changes:** keep polling but add a cheap `GET /api/queue/version?session&date` (a counter or max `updatedAt`) so screens poll every 3-5 s and fetch the full list only on change; tracking page 5-8 s. If load tests say otherwise, decide SSE later (Coolify single container makes in-memory SSE fan-out workable, but not horizontally).
- **Tests:** version changes on each action; no data in the version endpoint.
- **Risks:** polling cost × number of open screens; measure before lowering intervals.

### PR 13: SMS (flagged; only after DLT approval)
- **Changes:** provider adapter interface (`lib/sms/provider.ts`) with MSG91 and 2Factor implementations; DLT template ids and sender id in env (names only, in docs); booking confirmation and login/OTP codes; OTP rate limits per phone and per IP; Indian numbers only (`+91`, 10 digits); behind a feature flag with email fallback until the flag is on; delivery logged in the existing outbox (new channel `SMS`).
- **Migrations:** `NotifChannel` gains `SMS` (additive enum value). **Tests:** adapter contract tests with a fake HTTP server, rate-limit tests, template variable mapping, flag-off fallback.
- **Risks:** DLT template text must match exactly; cost per SMS (Free plan pays the ₹10 fee, an SMS costs real money: cap per booking); SMS pumping fraud: OTP limits, India-only, per-phone daily cap.

### PR 14: Premium: TV display
- **Changes:** `/tv/[code]` public-by-secret page (signed link): now calling token → doctor/cabin, next numbers, chime and pre-recorded English voice clips (digits 0-9, "token", "please go to", "cabin"), a "Tap to start" button because browsers block audio before a gesture. Premium-gated server-side.
- **Tests:** gate test, number-to-clips function, no patient names on the page.
- **Risks:** autoplay policy; clip licensing/production (owner supplies or we generate); leaking the signed link.

### PR 15: Premium: VIP tokens
- **Changes:** 10 VIP tokens per session reserved ahead of the sequence (`Appointment.isVip`, reserved numbers), assignable by the desk only. **Migrations:** `Appointment.isVip Boolean @default(false)`. **Tests:** capacity maths with reserved numbers; ordering. **Risks:** ETA and "tokens left" must count VIPs.

### PR 16: Premium: WhatsApp alerts, analytics, expenses, offers
- **Changes:** unlock WhatsApp "turn is near" (reuses `notifyComingUp`), revenue/analytics/expenses, offers/coupons for Premium in the clinic nav; no new engines.
- **Tests:** nav/gate matrix for Premium. **Risks:** Meta template approval for the "turn is near" message.

### PR 17: contract
- **Changes:** remove replaced screens and dead code (old queue client for clinics, unused plan copy), drop nothing that is still read. Any column drop is announced one release ahead.

## Cross-cutting risks

- **Privacy:** doctors must never see another doctor's patients or notes (PR 3, PR 11 tests).
- **Free plan economics:** unlimited appointments for India Free (already so) plus SMS later: watch cost per booking.
- **Staging:** every migration must also be applied to Neon with `npm run db:migrate`.
- **Rollback:** each PR is independent after PR 1; screens are additive, so a revert restores the previous behaviour.
