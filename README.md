# EMBZ

Luxury streetwear storefront and back office. The app includes the storefront and
game experience, inventory and fulfilment, Stripe checkout, launch planning,
lookbooks, marketing and an AI-assisted admin console.

## Verify locally

- Frontend: Node 24 and Yarn 1.22.22. In `frontend/`, run
  `yarn install --frozen-lockfile`, `yarn test --watchAll=false --runInBand`,
  and `yarn build`.
- Backend: Python 3.12. In `backend/`, use an isolated virtual environment,
  install `requirements-dev.txt` and run `python -m pytest`.
- For local development, start the backend with
  `python -m uvicorn server:app --host 127.0.0.1 --port 8000` and the frontend
  with `yarn start` in `frontend/`. Configure an isolated test database,
  frontend origin, and development API override using [Environment setup](ENVIRONMENT_SETUP.md).

[Deployment](DEPLOYMENT.md) · [Architecture](ARCHITECTURE.md) ·
[Security](SECURITY.md) · [Tests](TEST_REPORT.md) ·
[Changes](CHANGELOG.md) · [Recovery](RECOVERY.md)
