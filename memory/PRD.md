# EMBZ — Street-Inspired Fashion Store (PRD)

## Original request
A street-inspired online clothing store with a big wow factor and heavy interactivity. It has an admin panel opened with access code 369010, and an AI agent the owner can swap to any model. The agent handles orders, funnels, marketing, analytics and dev advice, creates products, writes campaigns and generates images. Stripe payments are ready with no setup. Social, local-media and print-on-demand slots are included. No mock products or prices. A very detailed settings page includes 67 AI feature toggles. Later request: make the storefront feel like a scrolling video game with full HDR.

## Architecture
- FastAPI (server.py, core.py, payments.py, ai_agent.py, settings_store.py, ai_features.py, storage.py) + MongoDB
- React + Tailwind + framer-motion + recharts + react-markdown
- Integrations: Emergent-managed Stripe sandbox (Checkout + webhook /api/stripe/webhook), Emergent LLM key (chat via emergentintegrations, swappable provider/model plus an optional own key), Gemini Nano Banana image generation, Emergent Object Storage (product images served at /api/media/{path})

## Implemented (2026-12-05)
- Storefront: press-start intro, HUD (score/XP/level/achievements/minimap/sound), particle field, scroll-driven level gates, HDR glow, hero with tilt and crosshair, ticker, empty-vault state, product grid with 3D tilt, product page with zoom, cart drawer, Stripe checkout, success and cancel pages
- Admin (code gate keypad, 7-day sessions): Overview analytics and AI brief, Products CRUD (upload, AI image, archive), Orders (status, tracking, refund), AI Agent console (streaming, modes, sessions, apply product actions, autonomous mode), Marketing studio (14 channels, saved campaigns), Integrations (Stripe status, 12 socials, 5 POD slots, local media list), Settings (10 tabs, 67 AI toggles, game-mode toggle)
- Fixes from review: stock check is per product across sizes, the charged Stripe total (with tax) is saved, stock can't go below 0, cancelled orders don't count as revenue, the success page retries on network errors

## Implemented (2026-12-05, iteration 2)
- Stock per size (size_stock map, total auto-summed, sold-out sizes disabled on product page, checkout validates per size, legacy/AI products auto-split)
- Boss Fight reward: full-scroll completion -> POST /api/game/claim -> one-use BOSS-XXXXXX code (settings: on/off, %, days), auto-applied in cart, Stripe coupon at checkout, marked used on payment
- Printful live sync (printful.py): status, sync product/variant linking per size in product editor, auto-create+confirm on paid order (auto-confirm toggle), manual "Send to Printful" retry, tracking webhook /api/printful/webhook/{secret} (register button). Needs PRINTFUL_API_KEY (+ optional PRINTFUL_STORE_ID) secret
- Drop-alert mass emails DECLINED (managed email is transactional only); subscribers stored

## Implemented (2026-12-05, iteration 3)
- Per-product POD supplier (Printful auto / Printdoors / Yoycol / Merchize / Other) with SKU map per size x colour (variant_map "SIZE|COLOR"); Printful colour matching; supplier + SKU frozen on order items at checkout
- Admin Fulfilment queue per supplier with CSV export + mark sent (Printdoors/Yoycol/Merchize have no confirmed public order API -> CSV import flow)
- Buyer order confirmation + shipped emails (Emergent managed email, emailer.py + email_guard.py), public tracking page /track/:token, resend from admin, toggles in Settings
- Hall of Fame leaderboard (/api/game/score, /api/game/leaderboard) on storefront
- Pending: Mailchimp sync of drop-alert subscribers (waiting on user connecting Mailchimp)

## Implemented (2026-12-05, iteration 4-5)
- AI Agent chat attachments (paperclip, drag/drop, paste, chips, progress, retry; images 10MB, docs 20MB, max 5) via /api/admin/chat/upload (ext + magic-byte validation, private object storage), text extraction PDF/DOCX(+tables)/TXT/CSV and legacy .doc (olefile piece-table parser)
- Mailchimp sync of drop-alert sign-ups (connector MAILCHIMP_CONNECTION_ID), audience choice, double opt-in, sync-now, Mailchimp campaign drafts from Marketing
- Brand Vault: shared logos/guides reused in every AI conversation (up to 4 images + 80k chars of guide text), per-file usage indicator
- Index-key lint fixes on dynamic lists

## Implemented (2026-12-05, iteration 6)
- Brand logo auto-applied to AI product images (Brand Vault image named/noted "logo", else first active image)
- Tech pack -> product draft (POST /api/admin/ai/techpack), prefilled ProductForm with source notes
- Brand style check (POST /api/admin/ai/brand-check; warn/block/off) on going live, live edits, Publish toggle, campaign save, Mailchimp draft; AI agent actions can't publish in block mode
- PDF page vision (pypdfium2, first 6 pages) + DOCX embedded images sent to the AI

## Implemented (2026-12-05, iteration 7)
- Multi-style tech packs -> TechPackReview dialog (create selected drafts, edit one), price-less styles must be priced first
- AI Brand Guide Builder (async job /api/admin/ai/brand-guide + polling) saved to Brand Vault
- Brand score badges on product cards (stale detection, click to re-check, needs-attention filter); scores stored on product.brand_check
- Logo placement choice (auto/chest/left chest/back/sleeve/label) per image + default setting

## Implemented (2026-12-06, iteration 8-9)
- Homepage = 13 stages in one game frame (Stage component: stage bar with objective, XP, CLEAR state, corner brackets; identical LevelGate "loading stage" transitions between all stages): The Streets, The Drop, Beat Lab (sequencer), Chroma Lab, Reflex Strike, Night Runway (lookbook), The Code, Drop Radar (countdown), Sound Vault (synth), Tech Pack blueprint, Boss Level (drop-alert boss fight), Loot Vault, Hall of Fame
- Products are designed only in print-on-demand stores and imported: Printful (sync products API), Yoycol (product templates API, HMAC V4), Merchize (catalog API + print-file links), Printdoors (CSV, no public API). Manual creation / tech-pack-to-product / AI product images removed; AI images kept for marketing (lookbooks)
- Paid orders auto-sent to Yoycol/Merchize by API (Send now retry in Fulfilment); Yoycol tracking webhook /api/pod/yoycol/webhook
- Drop Launch Planner (/admin/drops): scheduled drops, AI launch kit, Mailchimp send/draft at launch, social posts saved to Marketing, storefront countdown; cron .emergent/crons.yml every 15 min -> /api/cron/drops
- Lookbook generator (AI editorial images per imported product), publish to /lookbook/:id and stage 06
- Bulk brand fix (rewrite red-scored <60 products, review, apply)
- Checkout blocks size/colour combos not linked to a print-store variant; imported products without a store price must be priced before publishing

## Implemented (2026-12-06, iteration 9)
- XP Rewards Shop in Stage 12 (tiers 5%/free ship/10%/15%/20%, emailed codes, one per email per tier, XP deducted); codes stack up to 50% + free shipping + credit; 5% cashback credit code emailed after paid orders; settings editor
- Multi-code checkout (one Stripe amount_off coupon), codes reserved 30 min per checkout (no parallel reuse)
- Drop launch safety: saved steps, resume on retry, Mailchimp campaign reuse, idempotent social posts, failed status + Retry, auto-retry x3, stale launch recovery
- Stripe: Emergent sandbox — owner must claim via onboarding link for live payments

## Backlog
- P1: Printful variant mapping per size+colour, Mailchimp sync for drop-alert subscribers, order confirmation emails
- P1: JPY zero-decimal currency handling, only allowing unpaid orders to move to fulfilment states
- P2: discount codes, customer accounts, daily AI brief email, mobile logout button in the admin
