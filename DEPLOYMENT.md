# Deployment

The repository is set up as one Vercel Services project. The project root is
the repository root. Vercel's [current Services model](https://vercel.com/docs/services)
uses a service-relative Python module entrypoint, so `server:app` means
`backend/server.py` exporting `app`. The backend sees the original `/api`
path. Do not add a second prefix in the Vercel rewrite.

## Preview only

1. Link the authorized Vercel project and verify the production branch is
   **main**, never the audit branch. Use Preview-scoped variables only and a
   separate MongoDB database with a restricted user. Do not copy production
   configuration, keys, audience or supplier credentials into Preview.
2. From `backend/`, run `python server.py --ensure-indexes` against that
   isolated database. Stop on any index conflict. Do not modify production data.
3. With account access and Services enabled, deploy a non-production preview
   from `recovery/production-readiness-audit` (CLI: `vercel deploy`, never
   `--prod`). Keep Preview Protection enabled.
4. Inspect Vercel build/runtime logs; verify `/api/health`,
   `/api/health/ready`, the storefront and a direct hit to a client-side route,
   asset content types, and a same-origin browser API request. Use published
   test products and test-mode Stripe only; verify the webhook against the
   Preview-specific endpoint secret and retry the same event.
5. Preview must have no real campaign or fulfilment credentials. Explicitly
   check the Vercel system variable `VERCEL_ENV` is exposed as `preview`.
   Leave the scheduler off in preview and verify no outbound side effects.

## Scheduler

No schedule is activated by this branch. An administrator can configure a
scheduler to call authenticated `GET /api/cron/drops` (Vercel `CRON_SECRET`) or
retain the authenticated Emergent `POST` contract (`WEBHOOK_CRON_SECRET`).
Use one scheduler, one due drop per invocation, and a permitted cadence. Review
failed and stale states before retrying any external action. Vercel Cron should
only be enabled after approval and an isolated rehearsal. Existing Emergent
scheduler files are retained and should not run alongside a new scheduler.
