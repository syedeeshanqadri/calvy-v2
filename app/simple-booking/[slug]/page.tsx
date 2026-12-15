import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { PUBLIC_SITE_SELECT, visitorOutcome } from "@/lib/publicSite";
import { Unavailable } from "@/components/site/Unavailable";
import { CANONICAL_ROOT_DOMAIN } from "@/lib/site";
import { publicSiteUrl, siteBase } from "@/lib/siteBase";
import { publicOrigin } from "@/lib/publicUrl";
import { allowsMultiService, selectionProblem } from "@/lib/bookingRules";
import { unlockedServiceIds } from "@/lib/bookingRulesDb";
import { verifiedEmailFor } from "@/lib/verifiedLimits";
import { readDeviceTicket } from "@/lib/verifiedDevice";
import { formatCurrencyAmount } from "@/lib/currency";
import { formCsrfToken } from "@/lib/formPage";
import { DATE_RE, ID_RE, SIMPLE_DRAFT_COOKIE, TIME_RE, parseSimpleDraft, readDoneTicket, stepUrl } from "@/lib/simpleBooking";
import { GET as availabilityGET } from "@/app/api/availability/route";
import { GET as tokenAvailabilityGET } from "@/app/api/token-availability/route";

export const dynamic = "force-dynamic";

/** Same 404 rules as /book (unknown site: 404; unpublished, held or suspended: the same "unavailable" page). Never indexed; the main booking page is the canonical. */
export async function generateMetadata(props: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await props.params;
  return {
    title: "Book an appointment (simple form)",
    robots: { index: false, follow: false },
    alternates: { canonical: `${publicSiteUrl(slug, CANONICAL_ROOT_DOMAIN)}/book` },
  };
}

const CSRF_MESSAGE = "Your page was out of date. Please try again.";
const box: React.CSSProperties = { maxWidth: 560, margin: "0 auto", padding: "24px 16px", fontFamily: "system-ui, sans-serif", color: "#0f0f1a" };
const card: React.CSSProperties = { background: "#fff", border: "1px solid #e8e6e0", borderRadius: 16, padding: 16, marginBottom: 12 };
const btn: React.CSSProperties = { display: "inline-block", background: "#0f0f1a", color: "#fff", padding: "12px 20px", borderRadius: 12, border: 0, fontSize: 16, fontWeight: 600, cursor: "pointer", textDecoration: "none" };
const input: React.CSSProperties = { width: "100%", minHeight: 44, border: "1px solid #d9d6cf", borderRadius: 10, padding: "8px 12px", fontSize: 16, boxSizing: "border-box" };
const label: React.CSSProperties = { display: "block", fontSize: 14, fontWeight: 600, margin: "12px 0 4px" };

function Shell({ name, title, home, children }: { name: string; title: string; home: string; children: React.ReactNode }) {
  return (
    <main style={box} data-testid="simple-booking">
      <h1 style={{ fontSize: 22, margin: "0 0 4px" }}>{name}</h1>
      <p style={{ margin: "0 0 16px", color: "#6b6b80", fontSize: 14 }}>{title} · <a href={`${home}/book`}>Use the full booking page</a></p>
      {children}
    </main>
  );
}

async function callGet(handler: (r: NextRequest) => Promise<Response>, path: string): Promise<Record<string, unknown> | null> {
  const h = await headers();
  const fwd = new Headers();
  for (const k of ["x-forwarded-for", "x-real-ip", "user-agent"]) { const v = h.get(k); if (v) fwd.set(k, v); }
  const res = await handler(new NextRequest(`${publicOrigin(h.get("host"))}${path}`, { headers: fwd }));
  return res.ok ? ((await res.json()) as Record<string, unknown>) : null;
}

export default async function SimpleBookingPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await props.params;
  const sp = await props.searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const business = await prisma.business.findUnique({
    where: { slug },
    include: { owner: PUBLIC_SITE_SELECT.owner, services: { where: { isActive: true }, orderBy: { createdAt: "asc" } } },
  });
  // The same outcomes as the tenant layout and /book: unknown, unpublished and unverified sites are a real 404; a suspended one shows "unavailable".
  if (!business || slug.includes(".") || visitorOutcome(business) === "not-found") notFound();
  if (visitorOutcome(business) === "unavailable") return <Unavailable name={business.name} />;

  const host = (await headers()).get("host");
  const base = siteBase(host, slug, process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "calvy.io"); // "" on a business's own address, "/slug" on a plain host
  const multi = allowsMultiService(business);
  const vt = one("vt").slice(0, 800);
  const token = business.bookingMode === "TOKEN";
  const step = one("step") || "service";
  const chosen = (Array.isArray(sp.s) ? sp.s : sp.s ? [sp.s] : []).filter((x) => ID_RE.test(x)).slice(0, 10);
  const date = DATE_RE.test(one("date")) ? one("date") : "";
  const time = TIME_RE.test(one("time")) ? one("time") : "";
  const session = ID_RE.test(one("session")) ? one("session") : "";
  const money = (n: number) => formatCurrencyAmount(n, business.currency ?? "USD");

  // Returning-customers-only services: the same proof as the normal page (a signed link or the remembered device).
  let unlocked: string[] | null = null;
  if (business.services.some((s) => s.returningOnly)) {
    const email = await verifiedEmailFor(prisma, [vt || null, await readDeviceTicket()]);
    unlocked = email ? await unlockedServiceIds(prisma, business.id, email, business.services) : [];
  }
  const usable = business.services.filter((s) => !s.returningOnly || (unlocked ?? []).includes(s.id));
  const picked = usable.filter((s) => chosen.includes(s.id));

  // Confirmation: only with the signed ticket the booking just returned.
  if (step === "done") {
    const apptId = readDoneTicket(one("done"));
    const appt = apptId ? await prisma.appointment.findFirst({ where: { id: apptId, businessId: business.id }, select: { date: true, status: true, tokenNumber: true, service: { select: { name: true } } } }) : null;
    if (!appt) return <Shell name={business.name} home={base} title="Booking"><p>We could not find that booking. <a href={stepUrl(base, "service", {})}>Start again</a></p></Shell>;
    const when = appt.date.toLocaleString("en-IN", { timeZone: business.timezone || "UTC", dateStyle: "full", timeStyle: "short" });
    return (
      <Shell name={business.name} home={base} title="Booked">
        <div style={card} data-testid="simple-done">
          <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>You&apos;re booked</h2>
          <p style={{ margin: 0 }}>{appt.service?.name}{appt.tokenNumber ? ` · token ${appt.tokenNumber}` : ""}</p>
          <p style={{ margin: "4px 0 0" }}>{when}</p>
          <p style={{ margin: "12px 0 0", color: "#6b6b80", fontSize: 14 }}>We sent the details to your email.</p>
        </div>
      </Shell>
    );
  }

  // Step 1: services.
  if (step === "service" || picked.length === 0) {
    const problem = chosen.length > 0 && picked.length === 0 ? "Please choose a service." : "";
    return (
      <Shell name={business.name} home={base} title="Step 1 of 3: choose a service">
        {(problem || one("e") === "csrf") && <p role="alert" style={{ color: "#b42318" }}>{problem || CSRF_MESSAGE}</p>}
        <form method="get" action={`${base}/book/simple`}>
          <input type="hidden" name="step" value="when" />
          {vt && <input type="hidden" name="vt" value={vt} />}
          {usable.map((s) => (
            <label key={s.id} style={{ ...card, display: "flex", gap: 12, alignItems: "center", cursor: "pointer" }}>
              <input type={multi ? "checkbox" : "radio"} name="s" value={s.id} required={!multi} defaultChecked={chosen.includes(s.id)} style={{ width: 22, height: 22 }} />
              <span><strong>{s.name}</strong><br /><span style={{ color: "#6b6b80", fontSize: 14 }}>{s.duration} min · {money(s.price)}{s.exclusive ? " · book on its own" : ""}</span></span>
            </label>
          ))}
          {usable.length === 0 && <p>This business has no services you can book online right now.</p>}
          {multi && <p style={{ color: "#6b6b80", fontSize: 14 }}>You can choose more than one.</p>}
          <button type="submit" style={btn} disabled={usable.length === 0}>Continue</button>
        </form>
      </Shell>
    );
  }

  // The same one-or-many and "can't be combined" rule the normal page and the booking API apply.
  const selProblem = selectionProblem(picked, multi);
  if (selProblem) {
    return (
      <Shell name={business.name} home={base} title="Step 1 of 3: choose a service">
        <p role="alert" style={{ color: "#b42318" }}>{selProblem.message}</p>
        <a href={stepUrl(base, "service", { vt })} style={btn}>Back</a>
      </Shell>
    );
  }
  const ids = picked.map((s) => s.id);
  const total = picked.reduce((n, s) => n + s.price, 0);

  // Step 2: a date, then a time (or a session for token businesses).
  if (step === "when") {
    let slots: string[] = [];
    let sessions: { id: string; name: string; startTime: string; endTime: string; left: number }[] = [];
    let none = false;
    if (date) {
      if (token) {
        const r = await callGet(tokenAvailabilityGET as never, `/api/token-availability?slug=${slug}&date=${date}&serviceIds=${ids.join(",")}`);
        sessions = ((r?.sessions as typeof sessions) ?? []).filter((x) => x.left > 0);
        none = sessions.length === 0;
      } else {
        const r = await callGet(availabilityGET as never, `/api/availability?slug=${slug}&date=${date}&serviceIds=${ids.join(",")}`);
        slots = (r?.slots as string[]) ?? [];
        none = slots.length === 0;
      }
    }
    return (
      <Shell name={business.name} home={base} title={`Step 2 of 3: choose ${token ? "a session" : "a time"}`}>
        <p style={{ ...card }}>{picked.map((s) => s.name).join(" + ")} · {money(total)} · <a href={stepUrl(base, "service", { s: ids, vt })}>change</a></p>
        <form method="get" action={`${base}/book/simple`}>
          <input type="hidden" name="step" value="when" />
          {ids.map((id) => <input key={id} type="hidden" name="s" value={id} />)}
          {vt && <input type="hidden" name="vt" value={vt} />}
          <label htmlFor="sb-date" style={label}>Date</label>
          <input id="sb-date" type="date" name="date" required defaultValue={date} style={input} />
          <p><button type="submit" style={{ ...btn, background: "#3d3d4d" }}>{date ? "Show times for this date" : "Show times"}</button></p>
        </form>
        {date && none && <p data-testid="simple-none">Nothing is open on that date. Please try another day.</p>}
        {date && !none && (
          <form method="get" action={`${base}/book/simple`}>
            <input type="hidden" name="step" value="details" />
            <input type="hidden" name="date" value={date} />
            {ids.map((id) => <input key={id} type="hidden" name="s" value={id} />)}
            {vt && <input type="hidden" name="vt" value={vt} />}
            <fieldset style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
              <legend style={label}>{token ? "Sessions" : "Times"} on {date}</legend>
              {token
                ? sessions.map((x, i) => (
                    <label key={x.id} style={{ ...card, display: "block" }}><input type="radio" name="session" value={x.id} required defaultChecked={i === 0} /> {x.name} · {x.startTime}–{x.endTime} · {x.left} left</label>
                  ))
                : slots.map((t, i) => (
                    <label key={t} style={{ display: "inline-block", margin: "0 8px 8px 0", padding: "10px 14px", border: "1px solid #d9d6cf", borderRadius: 10, background: "#fff" }}><input type="radio" name="time" value={t} required defaultChecked={i === 0} /> {t}</label>
                  ))}
            </fieldset>
            <button type="submit" style={btn}>Continue</button>
          </form>
        )}
      </Shell>
    );
  }

  // Step 3: details, then one post. The token ties the post to this browser; the booking handler does the rest.
  const csrf = await formCsrfToken(stepUrl(base, "details", { s: ids, date, time, session, vt }));
  const draft = one("e") ? parseSimpleDraft((await cookies()).get(SIMPLE_DRAFT_COOKIE)?.value) : null;
  const phoneNote = business.currency === "INR" ? "A 10-digit mobile number (required for online payment in India)." : "Include the country code if it is not local.";
  return (
    <Shell name={business.name} home={base} title="Step 3 of 3: your details">
      <p style={card}>{picked.map((s) => s.name).join(" + ")} · {date} {time || ""} · {money(total)}</p>
      {draft?.error && <p role="alert" data-testid="simple-error" style={{ color: "#b42318" }}>{draft.error}</p>}
      <form method="post" action="/api/form/booking">
        <input type="hidden" name="csrf" value={csrf} />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="date" value={date} />
        {time && <input type="hidden" name="time" value={time} />}
        {session && <input type="hidden" name="session" value={session} />}
        {ids.map((id) => <input key={id} type="hidden" name="s" value={id} />)}
        {vt && <input type="hidden" name="vt" value={vt} />}
        <label htmlFor="sb-name" style={label}>Your name</label>
        <input id="sb-name" name="name" required autoComplete="name" defaultValue={draft?.name ?? ""} style={input} />
        <label htmlFor="sb-email" style={label}>Email</label>
        <input id="sb-email" name="email" type="email" required autoComplete="email" defaultValue={draft?.email ?? ""} style={input} />
        <label htmlFor="sb-phone" style={label}>Phone</label>
        <input id="sb-phone" name="phone" type="tel" autoComplete="tel" defaultValue={draft?.phone ?? ""} style={input} />
        <p style={{ margin: "4px 0 0", color: "#6b6b80", fontSize: 13 }}>{phoneNote}</p>
        <label htmlFor="sb-notes" style={label}>Notes (optional)</label>
        <input id="sb-notes" name="notes" defaultValue={draft?.notes ?? ""} style={input} />
        <label htmlFor="sb-coupon" style={label}>Discount or member code (optional)</label>
        <input id="sb-coupon" name="coupon" defaultValue={draft?.coupon ?? ""} style={input} />
        <p style={{ color: "#6b6b80", fontSize: 14 }}>If this business takes an online payment, you go to a secure payment page next.</p>
        <button type="submit" style={btn}>Confirm booking</button>
      </form>
    </Shell>
  );
}
