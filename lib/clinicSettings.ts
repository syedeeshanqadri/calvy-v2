import { z } from "zod";
import { isSafeImageUrl } from "@/lib/siteSections";

const httpsUrl = z.string().trim().max(500).refine((v) => v === "" || /^https:\/\/[^\s]+$/i.test(v), "The link must start with https://");

/** The clinic's simple settings (Free clinic Settings screens). Every field is optional: a screen sends only its own. */
export const clinicSettingsSchema = z.object({
  name: z.string().trim().min(1, "Enter the clinic name").max(120).optional(),
  address: z.string().trim().max(300).optional(),
  phone: z.string().trim().max(40).optional(),
  mapsUrl: httpsUrl.optional(),
  logoUrl: z.string().max(500).refine((v) => v === "" || isSafeImageUrl(v), "The logo must be an uploaded image").optional(),
  queueControl: z.enum(["RECEPTION", "DOCTORS", "BOTH"]).optional(),
  doctorNotesForReception: z.boolean().optional(),
  maxAdvanceDays: z.coerce.number().int().min(1, "Days ahead must be at least 1").max(365).optional(),
  /** Online booking closes this many minutes before each session starts (null = stays open until it starts). Applies to every doctor's sessions. */
  bookingClosesMin: z.coerce.number().int().min(0).max(1440).nullable().optional(),
});

