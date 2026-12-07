# Recovery and rollback

The audit branch started from `c06b011b41f045d1477485123a58148002fd5bb6`, the
same base as `main` when the audit began. The initial working tree and
base-to-branch binary diffs were empty. The older similarly named recovery
branch is not part of this release.

- **Before merge:** Close the pull request or revert individual audit commits
  on the audit branch using `git revert`. Do not reset remote history or
  force-push. Leave `main` and production as they are.
- **Preview failure:** Keep the previous deployment and aliases untouched.
  Fix and redeploy the preview only. Never promote this preview as a rollback.
- **After a future approved production release:** An authorized admin can
  redeploy the last known-good commit and restore its reviewed environment
  configuration. Application rollback is not a database rollback. Do not drop
  collections, reset records or re-run provider jobs blindly.
- **External effects:** Check Stripe, the order, and the provider record before
  retry. Reconcile incomplete orders/campaigns with the provider; source reverts
  cannot reverse charges, mail or submitted fulfilment.
