# Production checklist (Calvy Test Clinic)

Run 2026-12-19T13:02:28.040Z, clinic days 2026-12-21 and 2026-12-22. Logins refused once with valid credentials, then accepted on retry: 0.

| # | Item | Result | Detail |
|---|---|---|---|
| 01 | Reception sees both doctors, and search finds a patient | PASS | 2 doctor cards; search found the patient |
| 02 | Reception check-in shows on the doctor's screen | PASS | token 1 marked Arrived by reception, visible to Dr A |
| 03 | Skip and Not present (Dr A) | PASS | A1: one missed call (not present); A2: skipped one place back with no strike, A3 called next |
| 04 | Running late moves the patient's ETA (Dr B, +15 min) | PASS | ETA 2389 -> 2404 min |
| 05 | Booking until Full (Dr A: 5 tokens, the 6th is refused) | PASS | 5 booked, 6th refused (409 SESSION_FULL); Dr B has 3 |
| 06 | Leave for Dr B blocks booking on that day | PASS | booking refused (409) on 2026-12-22 |
| 07 | Queue control Reception / Doctors disables the right buttons | PASS | RECEPTION: doctor off, reception on; DOCTORS: doctor on, reception off; BOTH: doctor on, reception on |
| 08 | Close session notifies Dr B's waiting patients only | PASS | Dr B: 3 moved, 0 free rebookings, 3 close notices queued, tracking says "moved"; Dr A: untouched, 0 close notices |
| 09 | QR poster PDF links to the booking page | PASS | PDF 15269 bytes; URL is the share-link URL (the poster QR is an image); test-clinic-calvy.calvy.io/book answers 200 |
| 10 | Signup only allows Clinic | PASS | clinicOnly lock on; non-clinic type refused (400) |
| 11 | Premium is not purchasable | PASS | checkout refused (403 PREMIUM_CLOSED); billing page says coming soon |
| 12 | Doctor notes hidden from reception unless the owner turns the toggle on | PASS | off 403, on 200 (read only), off again 403 |
| 98 | Settings restored (queue control, notes toggle, business type) | PASS | {"queueControl":"BOTH","doctorNotesForReception":false,"packId":"CLINIC"} |
| 99 | Clinic is back to its starting state | PASS | counts unchanged: {"appointments":6,"payments":0,"notifications":6,"waivers":0,"visitNotes":1,"timeOff":0,"sessionDays":0,"emailLogs":0,"outbox":16} |
