/** verify_reminder carries two secrets (the code and the one-click link) in its one encrypted secret field, as JSON. */
export const packVerifySecret = (code: string, link: string): string => JSON.stringify({ code, link });
export function parseVerifySecret(secret: string): { code: string; link: string } {
  const v = JSON.parse(secret) as { code?: unknown; link?: unknown };
  if (typeof v.code !== "string" || typeof v.link !== "string") throw new Error("verify_reminder: malformed secret");
  return { code: v.code, link: v.link };
}
