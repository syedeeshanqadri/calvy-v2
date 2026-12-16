Free clinic QA (PR 11c)

Screens: owner, doctor and reception (Queue, Appointments, Patients, Settings and its sub-screens, Share, walk-in, details) and the patient pages (book, confirmation, tracking), at 390, 1440 and 1920 px (1280 px was checked too, not kept). From 1024 px a glass side panel is fixed on the left and the content fills the rest; below 1024 px the bottom bar stays.
Axe (WCAG 2 A and AA): no serious or critical issues at either width, after fixing the unnamed sidebar toggle, the low-contrast sidebar labels and the red danger button.
Regenerate: QA_SHOTS=1 npx playwright test tests/e2e/qa-clinic-free.spec.ts --project=desktop-1440 --workers=1 (QA_SIZES=390,1280 to choose widths; after queue-roles, against a test database).
