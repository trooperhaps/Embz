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
| Store/data and admin | `MONGO_URL` (preferred) or `MONGO_MONGODB_URI` (fallback when `MONGO_URL` is unset/empty), `DB_NAME`; `ADMIN_ACCESS_CODE` to sign in as admin |
| Development origin | `CORS_ORIGINS` comma-separated exact origins (e.g. `http://localhost:3000`); `REACT_APP_BACKEND_URL=http://localhost:8000` for React development only. Omit both when deployed same-origin |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`. Use test values in Preview, scoped to the Preview branch being tested; never copy production values. Paid settlement needs MongoDB transaction support (Atlas, replica set or sharded cluster). Checkout fails closed unless store commerce currency is set to AUD in admin settings. Register the webhook at `/api/stripe/webhook` on the exact deployment origin, subscribed to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired` and `charge.refunded`; each environment needs its own endpoint secret. Only a signature-verified webhook settles an order — the payment success page is read-only |
| Media | `EMERGENT_STORAGE_KEY` to read/write existing media with the connected provider; `INTEGRATION_PROXY_URL` optional provider endpoint override |
| Transactional email | `EMERGENT_EMAIL_KEY` and optional integration proxy override. Do not use live credentials in Preview |
| Mailchimp | `EMERGENT_LLM_KEY`, `MAILCHIMP_CONNECTION_ID` and optional integration proxy override. These refer to the existing Emergent Mailchimp connection, not a direct Mailchimp API key |
| AI | `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY` or `GEMINI_API_KEY`, as selected; optional per-provider key through admin settings. Do not run live jobs in CI |
| Suppliers | `PRINTFUL_API_KEY` and optional `PRINTFUL_STORE_ID`; `YOYCOL_ACCESS_KEY`, `YOYCOL_SECRET_KEY`; `MERCHIZE_BASE_URL`, `MERCHIZE_ACCESS_TOKEN`. Omit from Preview. Automatic supplier dispatch is also default-off per supplier in admin settings (`pod.<supplier>.enabled`) and hard-blocked in Preview/development even if credentials are present. Signed Printful V2 tracking is registered separately by an authorized admin |
| Scheduled launches | `CRON_SECRET` for GET or `WEBHOOK_CRON_SECRET` for the existing POST integration. Do not enable both schedulers |
| XP redemption | `ALLOW_UNVERIFIED_REWARD_CLAIMS`: leave unset or false until there is a server-owned reward ledger |
| Optional development tooling | `ENABLE_EMERGENT_DEV_TOOLS`, `DISABLE_EMERGENT_OVERLAY`, `ENABLE_HEALTH_CHECK`. Not needed for the storefront build |

The backend can import and serve liveness without secrets; readiness and DB
routes require MongoDB. Use an isolated empty/synthetic database for Preview,
and keep production data and administrator sessions out of it.


### Optional open-weight admin assistant (Groq Free)

Use a dedicated **Free**, unbilled Groq organization. Save its key as a server-only
`GROQ_API_KEY`; set `EMBZ_FREE_ADMIN_AI=true` in the same deployment to activate.
The fixed model is `openai/gpt-oss-120b`. Free limits are set by Groq; limit errors
stop the request and never fall back to another model or provider. No billing
should be enabled on the Groq organization.

In this mode the authenticated AI Agent answers one text question at a time.
It does not send the store snapshot, previous messages, brand files or attachments,
does not save new chat history, and cannot apply product changes. Do not enter
customer information or secrets in prompts. The mode does not configure image
generation, scheduled jobs or a public chatbot. To revert, remove the feature
flag and redeploy; existing settings and chat history are preserved.

The product editor can preview replacement names and descriptions using only the
three fields shown in the draft panel. Applying a suggestion fills the form, not
the database. Save and publish remain separate operator decisions.

### Optional admin artwork previews (Cloudflare Workers Free)

In a **Workers Free** account, use the [Workers AI REST API token template](https://developers.cloudflare.com/workers-ai/get-started/rest-api/).
Set `CLOUDFLARE_ACCOUNT_ID` and a server-only `CLOUDFLARE_WORKERS_AI_TOKEN`.
Enable `EMBZ_FLUX_PREVIEWS=true` in a preview deployment first. Do not upgrade the account or enable prepaid credits.

The admin tool uses FLUX.2 Klein 4B only when someone clicks Generate. It sends the brief and optionally one re-encoded image,
caps requests at 20 per UTC day per database, and does not fall back to a paid model. Opening Admin sends no inference request.
Generated files download locally and are not saved to the catalog or sent to suppliers. Use ChatGPT manually if needed.
To disable, remove the feature flag and redeploy. No catalog or existing AI settings change.
