// Sharing a clinic's booking page (pure): the WhatsApp link and the text that goes with it.
export function shareText(clinicName: string, bookingUrl: string): string {
  return `Book your token at ${clinicName} online and follow the queue from your phone: ${bookingUrl}`;
}

/** wa.me link with the text pre-filled (no phone number: the person picks who to send it to). */
export function whatsappShareUrl(clinicName: string, bookingUrl: string): string {
  return `https://wa.me/?text=${encodeURIComponent(shareText(clinicName, bookingUrl))}`;
}

/** Only an uploaded logo (Vercel Blob) is fetched for the poster: a pasted link could point anywhere, so it is skipped. */
export function posterLogoAllowed(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.endsWith(".public.blob.vercel-storage.com");
  } catch {
    return false;
  }
}
