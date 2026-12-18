Restore of the patient booking flow (step 56)

Every public patient step of a token clinic (City Care Clinic): service, date and session, details, review, confirmation, tracking page, the no-JS simple form, and the customer /account sign-in, at 390 and 1440 px.
- `before/`: the build at c0dea47 (the commit before PR #178), built with webpack so it could run from a separate worktree.
- `after/`: this branch.
- `side-by-side/`: both, labelled. Remaining pixel differences are under 1.5% and are dates, names and token numbers; the simple form is identical (0.00%). The /account sign-in shows a different font in "before" only because of the webpack versus turbopack font handling of that comparison build: no account source file differs between c0dea47 and this branch.
Regenerate: `QA_RB=after npx playwright test tests/e2e/qa-restore-booking.spec.ts --project=desktop-1440 --workers=1` (`QA_RB=before` with `PLAYWRIGHT_BASE_URL` pointing at a server of the old commit). A 100% code (QAFLOW) stands in for the Rs 10 so no gateway is needed; the coupon apply is rate limited, restart the server between runs.
