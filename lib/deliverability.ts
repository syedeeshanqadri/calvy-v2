// Addresses that can never receive mail (test and reserved domains). Reminder emails skip them and log instead: sending to them only bounces,
// which hurts the sender reputation of Calvy's Resend account. Client-safe.

const DEAD_DOMAINS: ReadonlySet<string> = new Set(["test.com", "example.com", "example.org", "example.net", "localhost"]);
const DEAD_SUFFIXES = [".test", ".invalid", ".example", ".localhost"];

/** True for an address at test.com, example.com/.org/.net, *.test, *.invalid, *.example, localhost or *.localhost (or with no domain). */
export function isUndeliverableEmail(email: string | null | undefined): boolean {
  const domain = (email ?? "").trim().toLowerCase().split("@")[1]?.replace(/\.$/, "") ?? "";
  if (!domain) return true;
  return DEAD_DOMAINS.has(domain) || DEAD_SUFFIXES.some((s) => domain.endsWith(s));
}
