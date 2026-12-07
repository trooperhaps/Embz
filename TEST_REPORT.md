# EMBZ production-readiness test report

## Completed and verified locally

- Branch baseline: `recovery/production-readiness-audit` and `main` had the
  exact same commit (`c06b011b41f045d1477485123a58148002fd5bb6`).
  Full binary base and worktree diffs were both empty before edits.
- Reviewed application and deployment source, the dependency locks, nested
  legacy Emergent configuration, test fixtures inventory, and the release diff.
  Legacy Emergent test/deployment artifacts are not runtime inputs for Vercel.
- Python 3.12: backend modules compiled and FastAPI OpenAPI generated without
  secrets. Local liveness succeeds; readiness returns 503 without MongoDB.
  Existing xdist settings were retained: **31 tests passed**. OpenAPI exposed
  81 paths. `uv pip check` found a compatible 56-package environment; the
  PyPI advisory scan of that environment found no known vulnerabilities.
- Frontend: frozen Yarn 1.22.22 install, **5 Jest tests** and the production
  CRA build succeeded on Node 24. A local Chromium smoke check with mocked
  endpoints covered a narrow viewport, reduced motion, product deep link,
  same-origin API, fixture payment confirmation and the admin gate.
- Frontend audit: **10 moderate and 2 high** matches, no critical findings,
  in the retained legacy CRA build/test dependency tree (SVGO and glob
  transitive paths). These are not claimed fixed; review before promotion.
- Vercel: configuration matches the published config schema; CLI 68.6.0
  detected Create React App and FastAPI; FastAPI startup logs reached
  application startup complete. The CLI service-to-service routing smoke
  did not complete during frontend dependency synchronization. The standalone
  CRA build and fixture browser smoke are not a hosted Vercel proof.
- Checked changed paths for whitespace errors, unintended files, and
  recognizable credential formats without printing matched values.

## Go-live blockers / untested

- GitHub: the available identity is read-only and the terminal has no GitHub
  authentication. No push, pull request, or hosted CI run was performed.
- Vercel: the available account has no matching EMBZ project; the
  `xavier-os1` team returned 403. No cloud deployment, preview URL, hosted
  build or runtime logs, alias change, or production promotion.
- No live Stripe, Printful, Mailchimp, AI, storage, campaigns, fulfilment,
  cron sends, MongoDB migrations or data changes. Real provider test-mode
  checkout, transaction-capable MongoDB, and webhook retries still need
  an isolated end-to-end test. Validate taxes in Stripe's test account.
- Last-unit cart races can require manual stock review; automatic refund,
  fulfilment or retry is not performed for a stock-review order. Long jobs
  still need a durable worker if they cannot finish within the serverless
  budget. Existing storage/provider compatibility and signed Printful V2
  registration need an authorized preview/launch review.
- No recommendation to merge until the Preview smoke checks and open
  security/toolchain findings are addressed or explicitly accepted.

See [Environment setup](ENVIRONMENT_SETUP.md), [Deployment](DEPLOYMENT.md),
[Security](SECURITY.md), and [Recovery](RECOVERY.md).
