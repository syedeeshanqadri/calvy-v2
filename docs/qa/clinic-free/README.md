Free clinic QA (PR 11c)

Screens: owner, doctor and reception (Queue, Appointments, Patients, Settings and its sub-screens, Share, walk-in, details) and the patient pages (book, confirmation, tracking), at 390 px and 1440 px.
Axe (WCAG 2 A and AA): no serious or critical issues at either width, after fixing the unnamed sidebar toggle, the low-contrast sidebar labels and the red danger button.
Regenerate: QA_SHOTS=1 npx playwright test tests/e2e/qa-clinic-free.spec.ts --project=desktop-1440 --workers=1 (after queue-roles, against a test database).
