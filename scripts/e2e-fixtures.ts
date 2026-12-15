// Extra rows the Playwright smoke suite needs on top of `prisma db seed`: a verified customer account
// and an online-only consultation service on the demo salon. Idempotent; test databases only (CI or dev).
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

const E2E_CUSTOMER_EMAIL = "e2e-customer@calvy.test";
const PASSWORD = process.env.TEST_PASSWORD || "CalvyDev#2026";

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    throw new Error("e2e fixtures are for throwaway test databases only.");
  }
  await prisma.customer.upsert({
    where: { email: E2E_CUSTOMER_EMAIL },
    update: { emailVerified: new Date(), password: await bcrypt.hash(PASSWORD, 12) },
    create: { name: "E2E Customer", email: E2E_CUSTOMER_EMAIL, password: await bcrypt.hash(PASSWORD, 12), emailVerified: new Date() },
  });

  const business = await prisma.business.findUnique({ where: { slug: "alex-johnson-studio" } });
  if (!business) throw new Error("Demo salon not found: run `npm run db:seed` first.");
  // The demo salon takes slot bookings (the seed default); a hand-edited database may have switched it to queue mode.
  await prisma.business.update({ where: { id: business.id }, data: { bookingMode: "SLOT" } });
  // The demo clinic runs on tokens (prisma/seed.ts); the queue-booking smoke test needs that, and a hand-edited database may have switched it.
  await prisma.business.updateMany({ where: { slug: "city-care-clinic" }, data: { bookingMode: "TOKEN" } });
  const existing = await prisma.service.findFirst({ where: { businessId: business.id, name: "Online Consultation" } });
  if (!existing) {
    const service = await prisma.service.create({
      data: {
        businessId: business.id, name: "Online Consultation", description: "Video call", duration: 30, price: 0,
        category: "consultation", mode: "ONLINE", meetingUrl: "https://meet.example.com/e2e-room", isActive: true,
      },
    });
    const staff = await prisma.staff.findMany({ where: { businessId: business.id, isActive: true } });
    for (const s of staff) await prisma.staffService.create({ data: { staffId: s.id, serviceId: service.id } });
  }
  await payFixture(business.id);
  await planFixture(business.id);
  await indiaRazorpayFixture(business.id);
  await unverifiedFixture(business.id);
  await rulesFixtures(business.id);
  await queueRolesFixture(business.id);
  await launchLocksOff();
  console.log("e2e fixtures ready");
}

/**
 * An Indian business on the Basic plan with one 500-rupee service: the booking asks for Calvy's confirmation fee online, which is the
 * checkout path tests/e2e/tenant-checkout.spec.ts drives. Copied from the demo salon so it has the same hours, then made INR + free.
 */
async function payFixture(salonId: string) {
  const SLUG = "e2e-pay-studio";
  if (await prisma.business.findUnique({ where: { slug: SLUG } })) return;
  const salon = await prisma.business.findUniqueOrThrow({ where: { id: salonId } });
  const owner = await prisma.user.create({ data: { name: "E2E Pay Owner", email: "e2e-pay-owner@calvy.test", password: await bcrypt.hash(PASSWORD, 12), emailVerified: new Date() } });
  const { id: _id, createdAt: _c, updatedAt: _u, ownerId: _o, slug: _s, name: _n, ...rest } = salon;
  void _id; void _c; void _u; void _o; void _s; void _n;
  const biz = await prisma.business.create({
    data: { ...rest, name: "E2E Pay Studio", slug: SLUG, ownerId: owner.id, currency: "INR", plan: "free", planStatus: "free", bookingMode: "SLOT" } as never,
  });
  const svc = await prisma.service.create({ data: { businessId: biz.id, name: "Pay Test Cut", description: "Fixture", duration: 30, price: 500, category: "haircare", color: "#e84545", isActive: true } });
  const staffSrc = await prisma.staff.findFirstOrThrow({ where: { businessId: salonId, isActive: true } });
  const staff = await prisma.staff.create({ data: { businessId: biz.id, name: "Pay Tester", role: "Stylist", email: "pay-tester@calvy.test", color: "#3b82f6", isActive: true, workingHours: staffSrc.workingHours as never } });
  await prisma.staffService.create({ data: { staffId: staff.id, serviceId: svc.id } });
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());

/**
 * A second Indian Free-plan business with its own owner, for tests/e2e/plan-return.spec.ts: that test really upgrades the plan, which would
 * change the Rs 10 fee behaviour of e2e-pay-studio that the checkout test depends on, so the two must not share a business.
 */
async function planFixture(salonId: string) {
  const SLUG = "e2e-plan-studio";
  if (await prisma.business.findUnique({ where: { slug: SLUG } })) return;
  const salon = await prisma.business.findUniqueOrThrow({ where: { id: salonId } });
  const owner = await prisma.user.create({ data: { name: "E2E Plan Owner", email: "e2e-plan-owner@calvy.test", password: await bcrypt.hash(PASSWORD, 12), emailVerified: new Date() } });
  const { id: _id, createdAt: _c, updatedAt: _u, ownerId: _o, slug: _s, name: _n, ...rest } = salon;
  void _id; void _c; void _u; void _o; void _s; void _n;
  await prisma.business.create({
    data: { ...rest, name: "E2E Plan Studio", slug: SLUG, ownerId: owner.id, currency: "INR", plan: "free", planStatus: "free", bookingMode: "SLOT", phone: "9876543211", email: "e2e-plan-studio@calvy.test" } as never,
  });
}

/** An owner who has not verified the email yet (tests/e2e/billing-verify.spec.ts): Billing must ask for the 6-digit code before any checkout opens. */
async function unverifiedFixture(salonId: string) {
  const SLUG = "e2e-unverified-studio";
  if (await prisma.business.findUnique({ where: { slug: SLUG } })) return;
  const salon = await prisma.business.findUniqueOrThrow({ where: { id: salonId } });
  const owner = await prisma.user.create({ data: { name: "E2E Unverified Owner", email: "e2e-unverified-owner@calvy.test", password: await bcrypt.hash(PASSWORD, 12), emailVerified: null } });
  const { id: _id, createdAt: _c, updatedAt: _u, ownerId: _o, slug: _s, name: _n, ...rest } = salon;
  void _id; void _c; void _u; void _o; void _s; void _n;
  await prisma.business.create({
    data: { ...rest, name: "E2E Unverified Studio", slug: SLUG, ownerId: owner.id, currency: "INR", plan: "free", planStatus: "free", bookingMode: "SLOT", phone: "9876543212", email: "e2e-unverified-studio@calvy.test" } as never,
  });
}

/**
 * Booking rules (tests/e2e/booking-rules.spec.ts): a clinic (one service per booking by default) with a returning-only "Follow-up Visit" that
 * e2e-returning@calvy.test has unlocked with a completed visit, and a salon (several services) with one service that is booked on its own.
 * Both are USD on the free plan, so a booking pays at the venue and needs no gateway.
 */
async function rulesFixtures(salonId: string) {
  const salon = await prisma.business.findUniqueOrThrow({ where: { id: salonId } });
  const staffSrc = await prisma.staff.findFirstOrThrow({ where: { businessId: salonId, isActive: true } });
  const { id: _id, createdAt: _c, updatedAt: _u, ownerId: _o, slug: _s, name: _n, ...rest } = salon;
  void _id; void _c; void _u; void _o; void _s; void _n;

  async function make(slug: string, name: string, packId: "CLINIC" | "SALON_SPA", services: { name: string; returningOnly?: boolean; exclusive?: boolean }[]) {
    if (await prisma.business.findUnique({ where: { slug } })) return null;
    const owner = await prisma.user.create({ data: { name: `${name} Owner`, email: `${slug}-owner@calvy.test`, password: await bcrypt.hash(PASSWORD, 12), emailVerified: new Date() } });
    const biz = await prisma.business.create({
      data: { ...rest, name, slug, ownerId: owner.id, packId, businessType: packId === "CLINIC" ? "clinic" : "salon", currency: "USD", plan: "free", planStatus: "free", bookingMode: "SLOT", allowMultiService: null, email: `${slug}@calvy.test` } as never,
    });
    const staff = await prisma.staff.create({ data: { businessId: biz.id, name: packId === "CLINIC" ? "Dr Rules" : "Rules Stylist", role: packId === "CLINIC" ? "Doctor" : "Stylist", email: `${slug}-staff@calvy.test`, color: "#3b82f6", isActive: true, workingHours: staffSrc.workingHours as never } });
    const made = [];
    for (const s of services) {
      const svc = await prisma.service.create({ data: { businessId: biz.id, description: "", duration: 30, price: 20, category: "General", color: "#e84545", isActive: true, ...s } });
      await prisma.staffService.create({ data: { staffId: staff.id, serviceId: svc.id } });
      made.push(svc);
    }
    return { biz, staff, services: made };
  }

  const clinic = await make("e2e-rules-clinic", "E2E Rules Clinic", "CLINIC", [{ name: "General Visit" }, { name: "Vaccination" }, { name: "Follow-up Visit", returningOnly: true }]);
  if (clinic) {
    const client = await prisma.client.create({ data: { businessId: clinic.biz.id, name: "Returning Rita", email: "e2e-returning@calvy.test" } });
    const date = new Date(Date.now() - 7 * 86_400_000);
    await prisma.appointment.create({ data: { businessId: clinic.biz.id, clientId: client.id, staffId: clinic.staff.id, serviceId: clinic.services[0].id, date, endAt: new Date(date.getTime() + 30 * 60_000), duration: 30, price: 20, status: "completed", patientName: "Returning Rita", paymentStatus: "unpaid", paymentMode: "postpaid" } });
  }
  await make("e2e-rules-salon", "E2E Rules Salon", "SALON_SPA", [{ name: "Haircut" }, { name: "Blow Dry" }, { name: "Keratin Treatment", exclusive: true }]);
}

/**
 * India plan billing on Razorpay (tests/e2e/plan-india-razorpay.spec.ts): its own INR Free business (the test upgrades it) and two Calvy
 * subscription coupons, E2E100 (100% off) and E2E20 (20% off), valid for every plan and any number of businesses.
 */
async function indiaRazorpayFixture(salonId: string) {
  const SLUG = "e2e-india-rzp-studio";
  if (await prisma.business.findUnique({ where: { slug: SLUG } })) return;
  const salon = await prisma.business.findUniqueOrThrow({ where: { id: salonId } });
  const owner = await prisma.user.create({ data: { name: "E2E India Razorpay Owner", email: "e2e-india-rzp-owner@calvy.test", password: await bcrypt.hash(PASSWORD, 12), emailVerified: new Date() } });
  const { id: _id, createdAt: _c, updatedAt: _u, ownerId: _o, slug: _s, name: _n, ...rest } = salon;
  void _id; void _c; void _u; void _o; void _s; void _n;
  await prisma.business.create({
    data: { ...rest, name: "E2E India Razorpay Studio", slug: SLUG, ownerId: owner.id, currency: "INR", plan: "free", planStatus: "free", bookingMode: "SLOT", phone: "9876543213", email: "e2e-india-rzp-studio@calvy.test" } as never,
  });
  for (const [code, value] of [["E2E100", 100], ["E2E20", 20]] as const) {
    await prisma.coupon.upsert({
      where: { ownerKey_code: { ownerKey: "CALVY", code } },
      create: { ownerKey: "CALVY", code, name: `E2E ${value}%`, target: "SUBSCRIPTION", kind: "PERCENT", value, planIds: [], businessIds: [], serviceIds: [] },
      update: {},
    });
  }
}

/**
 * tests/e2e/queue-roles.spec.ts: an India clinic on Free that runs on tokens, with its own owner, two doctors (each with a morning session; doctor A's is
 * capped at 3 tokens) and one service. Logins, bookings and payments are made by the spec itself through the real routes.
 */
async function queueRolesFixture(salonId: string) {
  const SLUG = "e2e-queue-clinic";
  if (await prisma.business.findUnique({ where: { slug: SLUG } })) return;
  const salon = await prisma.business.findUniqueOrThrow({ where: { id: salonId } });
  const staffSrc = await prisma.staff.findFirstOrThrow({ where: { businessId: salonId, isActive: true } });
  const owner = await prisma.user.create({ data: { name: "E2E Queue Owner", email: "e2e-queue-owner@calvy.test", password: await bcrypt.hash(PASSWORD, 12), emailVerified: new Date() } });
  const { id: _id, createdAt: _c, updatedAt: _u, ownerId: _o, slug: _s, name: _n, ...rest } = salon;
  void _id; void _c; void _u; void _o; void _s; void _n;
  const biz = await prisma.business.create({
    data: { ...rest, name: "E2E Queue Clinic", slug: SLUG, ownerId: owner.id, packId: "CLINIC", businessType: "clinic", currency: "INR", plan: "free", planStatus: "free", bookingMode: "TOKEN", phone: "9876543214", email: "e2e-queue-clinic@calvy.test" } as never,
  });
  const svc = await prisma.service.create({ data: { businessId: biz.id, name: "Consultation", description: "Fixture", duration: 10, price: 300, category: "General", color: "#0d9488", isActive: true } });
  for (const [name, maxTokens] of [["Dr A", 3], ["Dr B", null]] as const) {
    const doctor = await prisma.staff.create({ data: { businessId: biz.id, name, role: "Doctor", email: `${name.replace(" ", "-").toLowerCase()}@calvy.test`, color: "#3b82f6", isActive: true, workingHours: staffSrc.workingHours as never } });
    await prisma.staffService.create({ data: { staffId: doctor.id, serviceId: svc.id } });
    await prisma.tokenSession.create({ data: { businessId: biz.id, staffId: doctor.id, name: `${name} morning`, weekdays: [0, 1, 2, 3, 4, 5, 6], startMin: 540, endMin: 780, minutesPerToken: 10, maxTokens } });
  }
}

/** The launch locks (lib/launchLocks.ts) are ON by default; the e2e suites pick Salon and buy plans, so the fixtures reopen both. tests/e2e/launch-locks.spec.ts turns them on while it runs. */
async function launchLocksOff() {
  for (const key of ["lock.clinicOnly", "lock.premiumClosed"]) await prisma.appSetting.upsert({ where: { key }, update: { value: "0" }, create: { key, value: "0" } });
}
