# Environment setup

Only set the variables needed for the features being used. See the checked-in
[example](.env.example) for names; no credentials belong in it. Local backend
values go in `backend/.env`. Local React development options go in
`frontend/.env.local`. Every `REACT_APP_*` value must be safe to expose in the
client. For Vercel, scope data and credentials to Preview or Production
independently. Verify the system-provided `VERCEL` and `VERCEL_ENV` are exposed;
do not fake them to bypass preview safeguards.

| Feature | Actual code variables |
| --- | --- |
| Store/data and admin | `MONGO_URL`, `DB_NAME`; `ADMIN_ACCESS_CODE` to sign in as admin |
| Development origin | `CORS_ORIGINS` comma-separated exact origins (e.g. `http://localhost:3000`); `REACT_APP_BACKEND_URL=http://localhost:8000` for React development only. Omit both when deployed same-origin |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`. Use test values in Preview. Paid settlement needs MongoDB transaction support (Atlas, replica set or sharded cluster) |
| Media | `EMERGENT_STORAGE_KEY` to read/write existing media with the connected provider; `INTEGRATION_PROXY_URL` optional provider endpoint override |
| Transactional email | `EMERGENT_EMAIL_KEY` and optional integration proxy override. Do not use live credentials in Preview |
| Mailchimp | `EMERGENT_LLM_KEY`, `MAILCHIMP_CONNECTION_ID` and optional integration proxy override. These refer to the existing Emergent Mailchimp connection, not a direct Mailchimp API key |
| AI | `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY` or `GEMINI_API_KEY`, as selected; optional per-provider key through admin settings. Do not run live jobs in CI |
| Suppliers | `PRINTFUL_API_KEY` and optional `PRINTFUL_STORE_ID`; `YOYCOL_ACCESS_KEY`, `YOYCOL_SECRET_KEY`; `MERCHIZE_BASE_URL`, `MERCHIZE_ACCESS_TOKEN`. Omit from Preview. Signed Printful V2 tracking is registered separately by an authorized admin |
| Scheduled launches | `CRON_SECRET` for GET or `WEBHOOK_CRON_SECRET` for the existing POST integration. Do not enable both schedulers |
| XP redemption | `ALLOW_UNVERIFIED_REWARD_CLAIMS`: leave unset or false until there is a server-owned reward ledger |
| Optional development tooling | `ENABLE_EMERGENT_DEV_TOOLS`, `DISABLE_EMERGENT_OVERLAY`, `ENABLE_HEALTH_CHECK`. Not needed for the storefront build |

The backend can import and serve liveness without secrets; readiness and DB
routes require MongoDB. Use an isolated empty/synthetic database for Preview,
and keep production data and administrator sessions out of it.
