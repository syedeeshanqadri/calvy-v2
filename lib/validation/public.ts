import { z } from "zod";
import { text, emailField, phoneField, blankToUndef } from "./common";
import { CURRENCIES } from "@/lib/currency";
import { isValidTimeZone } from "@/lib/time";
import { PACK_IDS } from "@/lib/packs/types";
import { detectRegion } from "@/lib/onboarding";
import { REGION_CODES, currencyForRegion } from "@/lib/regions";

const currencyCodes = CURRENCIES.map((c) => c.code) as [string, ...string[]];
const timezone = z.string().max(64).refine(isValidTimeZone, "Invalid timezone.").optional().catch(undefined);
/** Business pack picked at signup/onboarding; anything missing or unknown becomes OTHER. */
const packId = z.enum(PACK_IDS).optional().catch(undefined);
const REGION_REQUIRED = "Please select your country or region.";
/** The form sends `region`; the currency is derived from it. `currency` is still accepted from older clients. */
const regionFields = {
  region: z.enum(REGION_CODES, { error: REGION_REQUIRED }).optional(),
  currency: z.enum(currencyCodes, { error: REGION_REQUIRED }).optional(),
};
function withCurrency<T extends { region?: string; currency?: string }>(v: T, ctx: z.RefinementCtx): T & { currency: string } {
  const currency = currencyForRegion(v.region) ?? v.currency;
  if (!currency) {
    ctx.addIssue({ code: "custom", message: REGION_REQUIRED, path: ["region"] });
    return z.NEVER;
  }
  return { ...v, currency };
}

/** Sign-up asks for the minimum: name, business name, email and phone (required in India only). No password and no business type (onboarding asks). */
export const signupSchema = z.object({
  name: text(120).min(1, "Please enter your name."),
  businessName: text(120).min(1, "Please enter your business name."),
  email: emailField,
  phone: z.preprocess(blankToUndef, phoneField.optional()),
  timezone,
  /** The invisible bot check's token (absent when the keys are not configured). */
  turnstileToken: z.string().max(4096).optional(),
  /** What the browser reports when it got no token: sent with the sign-up so the server writes the one [turnstile] line and decides on the fallback. */
  turnstileClient: z.object({
    reason: z.enum(["timeout", "script-failed", "not-loaded", "widget-error"]),
    code: z.string().regex(/^\d{3,8}$/).optional(),
    waitedMs: z.number().int().min(0).max(120_000).optional(),
    /** navigator.brave says so (the User-Agent cannot): recorded with a fallback sign-up. */
    brave: z.boolean().optional(),
  }).optional(),
  /** Fallback-path signals: a hidden field (must stay empty) and the time in ms the form was open. */
  hp_company_url: z.string().max(200).optional(),
  /** Set by the plain-form sign-up (no JavaScript, so no Turnstile): always the fallback path and its gates, never a skipped check. */
  noJs: z.literal(true).optional(),
  formMs: z.number().int().min(0).max(86_400_000).optional(),
}).superRefine((v, ctx) => {
  if (detectRegion(v.timezone) === "IN" && !v.phone) {
    ctx.addIssue({ code: "custom", path: ["phone"], message: "Please enter your phone number." });
  }
});

export const onboardingSchema = z.object({
  businessName: text(120).min(1, "Business name is required."),
  ...regionFields,
  timezone,
  packId,
}).transform(withCurrency);

export const leadSchema = z.object({
  name: z.preprocess(blankToUndef, text(120).optional()),
  email: emailField,
  phone: z.preprocess(blankToUndef, text(40).optional()),
  businessType: z.preprocess(blankToUndef, text(80).optional()),
  demoRequested: z.coerce.boolean().optional(),
  message: z.preprocess(blankToUndef, text(2000).optional()),
  source: z.string().max(64).optional().catch(undefined),
});
