import { z } from "zod";
import { storageDriver } from "@/lib/storage";

// Describes every environment variable the app reads. This module only
// reports names (never values) and is not used to refactor existing reads.

const optional = z.string().optional();

/** Required in production. */
const requiredInProduction = {
  DATABASE_URL: z.string().min(1),
  NEXTAUTH_SECRET: z.string().min(1),
};

/** Optional: the matching feature/service is disabled when absent. */
const optionalVars = {
  NEXTAUTH_URL: optional,
  NEXT_PUBLIC_APP_URL: optional,
  NEXT_PUBLIC_ROOT_DOMAIN: optional,
  PLAN_ENFORCEMENT: optional,
  CRON_SECRET: optional,
  RESEND_API_KEY: optional,
  EMAIL_FROM: optional,
  NOTIFY_EMAIL: optional,
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  BLOB_READ_WRITE_TOKEN: optional,
  S3_ENDPOINT: optional,
  S3_BUCKET: optional,
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  S3_PUBLIC_URL: optional,
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: optional,
  VAPID_PRIVATE_KEY: optional,
  VAPID_SUBJECT: optional,
  CALVY_PAYMENT_GATEWAY: optional, // ignored since step 34 (Razorpay only)
  RAZORPAY_API_URL: optional, // tests only; honoured with rzp_test_ keys
  CASHFREE_APP_ID: optional,
  CASHFREE_SECRET_KEY: optional,
  CASHFREE_ENV: optional,
  CASHFREE_SUBS_WEBHOOK_SECRET: optional,
  CALVY_CIN: optional,
  SHADOW_DATABASE_URL: optional,
  UPSTASH_REDIS_REST_URL: optional,
  UPSTASH_REDIS_REST_TOKEN: optional,
  KV_REST_API_URL: optional,
  KV_REST_API_TOKEN: optional,
  RATE_LIMIT_FAIL_CLOSED: optional,
  SENTRY_DSN: optional,
  NEXT_PUBLIC_SENTRY_DSN: optional,
  R2_BACKUP_ENDPOINT: optional,
  R2_BACKUP_BUCKET: optional,
  R2_BACKUP_ACCESS_KEY_ID: optional,
  R2_BACKUP_SECRET_ACCESS_KEY: optional,
  R2_BACKUP_PREFIX: optional,
};

export const envSchema = z.object({ ...requiredInProduction, ...optionalVars });

export const REQUIRED_ENV = Object.keys(requiredInProduction);
export const OPTIONAL_ENV = Object.keys(optionalVars);

/** Needed only when the s3 driver is chosen (lib/storage.ts); Vercel Blob needs just BLOB_READ_WRITE_TOKEN. */
export const S3_ENV = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "S3_PUBLIC_URL"];

/** What each group of optional variables switches on (for startup logging). */
export const OPTIONAL_SERVICES: Record<string, string[]> = {
  email: ["RESEND_API_KEY"],
  "web-push": ["NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"],
  "blog-image-uploads": ["BLOB_READ_WRITE_TOKEN"],
  "google-login": ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  "cron-reminders": ["CRON_SECRET"],
  "distributed-rate-limit": ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
};

export interface EnvCheck {
  missingRequired: string[];
  missingOptional: string[];
}

function isSet(env: NodeJS.ProcessEnv, name: string) {
  const v = env[name];
  return typeof v === "string" && v.trim() !== "";
}

/** Returns the NAMES of missing variables only; never values. */
export function checkEnv(env: NodeJS.ProcessEnv = process.env): EnvCheck {
  return {
    missingRequired: REQUIRED_ENV.filter((n) => !isSet(env, n)),
    missingOptional: OPTIONAL_ENV.filter((n) => !isSet(env, n)),
  };
}

/** What is missing so uploads can work: nothing when Vercel Blob or S3 is configured (or in development); otherwise the Blob token. */
export function missingStorageEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const driver = storageDriver(env as Record<string, string | undefined>);
  if (driver === "none") return ["BLOB_READ_WRITE_TOKEN"];
  if (driver === "s3") return S3_ENV.filter((n) => !isSet(env, n));
  if (driver === "blob" && !isSet(env, "BLOB_READ_WRITE_TOKEN")) return ["BLOB_READ_WRITE_TOKEN"];
  return [];
}

/**
 * Resend's default sender (onboarding@resend.dev) only delivers to the Resend account owner, so mail to
 * real customers silently fails. Returns a warning when email is on but no sender of our own is set.
 */
export function emailSenderWarning(env: NodeJS.ProcessEnv = process.env): string | null {
  if (!isSet(env, "RESEND_API_KEY") || env.RESEND_API_KEY === "re_REPLACE_ME") return null;
  if (isSet(env, "EMAIL_FROM") && !/@resend\.dev>?\s*$/i.test(env.EMAIL_FROM!.trim())) return null;
  return "[env] EMAIL_FROM is not set to an address on a verified domain: Resend's test sender only delivers to the account owner, so customer emails will fail. Set EMAIL_FROM, e.g. \"Calvy <noreply@calvy.io>\".";
}

/** Names of optional services that are disabled because a variable is missing. */
export function disabledServices(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.entries(OPTIONAL_SERVICES)
    .filter(([service, vars]) => {
      // The Vercel Marketplace Upstash integration names its variables KV_REST_API_*: either pair turns the shared limiter on.
      if (service === "distributed-rate-limit" && isSet(env, "KV_REST_API_URL") && isSet(env, "KV_REST_API_TOKEN")) return false;
      return vars.some((v) => !isSet(env, v));
    })
    .map(([service]) => service);
}
