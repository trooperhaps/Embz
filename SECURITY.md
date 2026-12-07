# Security

Do not include customer data, checkout links, access codes, provider credentials
or complete external error bodies in issues, logs, test fixtures or PRs.
Report vulnerabilities privately to the repository owner through GitHub.

- Keep the admin access code a high-entropy secret; control access through the
  hosting platform as an extra boundary. CORS explicitly allows only configured
  origins; same-origin deployments need no development origin. A shared access
  code is not a replacement for individual MFA/RBAC in a larger team.
- Treat browser input, documents and provider/AI output as untrusted. The AI can
  prepare drafts; a privileged human must explicitly approve consequential
  actions. Provider keys and arbitrary credentials are never model inputs.
- Fulfilment and marketing require verified permissions, isolated non-production
  credentials, and reconciliation after ambiguous provider responses. Do not
  retry an unconfirmed supplier submission until it is checked at the supplier.
- Keep client-reported game XP separate from monetary rewards. Redemptions are
  off by default until score validation is server-owned. Existing ephemeral game
  progress is not proof of a valid redemption.
- Run dependency checks before promotion. Review Vercel Firewall and production
  rate limits, storage policy, provider webhooks, individual admin access,
  error monitoring, tax configuration and the durable job handoff before go-live.
