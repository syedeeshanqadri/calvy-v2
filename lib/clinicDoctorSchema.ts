// The doctor form body (pure: no database), shared by the API and the tests.
import { z } from "zod";
import { isSafeImageUrl } from "@/lib/siteSections";
import { weekSchema } from "@/lib/clinicSchedule";

/** The simple doctor form: everything the owner sets for one doctor, in one body. */
export const doctorInputSchema = z.object({
  name: z.string().trim().min(1, "Enter the doctor's name").max(120),
  specialty: z.string().trim().min(1, "Enter a specialty").max(80),
  photoUrl: z.string().max(500).refine((v) => v === "" || isSafeImageUrl(v), "The photo must be an uploaded image").optional(),
  fee: z.coerce.number({ error: "Enter the fee" }).min(0, "The fee cannot be negative").max(1_000_000),
  minutesPerToken: z.coerce.number().int().min(1, "Minutes per patient must be at least 1").max(240),
  maxTokens: z.coerce.number().int().min(1, "Max tokens must be at least 1").max(500).nullable(),
  /** Online booking closes this many minutes before the session starts (null = stays open until it starts). */
  bookingClosesMin: z.coerce.number().int().min(0).max(1440).nullable(),
  week: weekSchema,
});
export type DoctorInput = z.infer<typeof doctorInputSchema>;

