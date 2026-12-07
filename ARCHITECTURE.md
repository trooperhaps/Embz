# Architecture

- **Frontend:** Create React App / CRACO, React Router and route-level chunks.
  Store context covers the cart and settings; the game and admin use separate
  entry routes. The deployed storefront calls relative `/api` endpoints.
- **API:** FastAPI in `backend/server.py`; exactly one public API namespace,
  `/api`. Core contains models, authentication and shared MongoDB access.
  Settings are stored in MongoDB; secret values belong to the runtime, not the
  browser bundle or repository.
- **Checkout:** Server-owned product, variant, stock and commerce settings
  determine payable amounts. Stripe payment state is verified independently
  of the browser return URL. Provider delivery and receipts have a separate
  failure boundary from the paid order.
- **Operations:** Printful and alternate POD modules, Mailchimp, email, storage,
  launch scheduler and AI feature modules are separate behind the API. Durable
  state is held in MongoDB or the configured storage provider, not local files.
  Heavy jobs have a time budget; they are not a production durable queue.
- **Vercel:** Root project configuration dispatches `/api` to FastAPI before the
  frontend fallback. CRA handles deep links through its SPA entrypoint.
