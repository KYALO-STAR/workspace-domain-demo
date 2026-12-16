# Demo script

A short walkthrough for a portfolio review or interview. The whole flow runs
locally with synthetic data.

## Before the call

```bash
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. Keep the terminal and browser visible. If the
demo was already used, sign in as `admin@demo.test` / `demo-admin` and choose
**Reset demo**.

## 2-minute walkthrough

1. **Start in visitor mode.** Point out the read-only banner and note that the
   brand, workspace domain, and pending verification data are visible without a
   session. Click **Allocate subdomain** is disabled; reads work, writes do not.
2. **Sign in as the owner.** Open **Sign in** and choose **Sign in as demo
   owner** (`owner@demo.test` / `demo-owner`).
3. **Allocate the happy path.** With **Demo Shop** selected, keep
   `demo-workspace.test` and point at the preview:
   `demo-shop.demo-workspace.test`. Click **Allocate subdomain**.
   - Status becomes **Active**.
   - Method is `managed_zone`.
   - The UI refreshes from the API, and the Activity tab records
     `domain.allocated`.
   - In the API/domain layer this created a TXT record at
     `_siteforge-verification.demo-shop.demo-workspace.test` and a proxied CNAME
     at `demo-shop.demo-workspace.test` pointing to `demo-shop.pages.dev`.
4. **Show conflict safety.** Select **Blocked Shop** in the brand list, keep
   `demo-workspace.test`, and click **Allocate subdomain**. The error banner
   explains that `blocked-shop.demo-workspace.test` already has an `A` record
   and the response is `409`. Stay on the brand: no domain card appears, and
   the seeded record is unchanged. This is preflight before any write.
5. **Show readiness.** Select **Demo Shop** again. The workspace domain select
   includes `pending-workspace.test` as disabled / "not ready" because it is not
   verified, active, and imported. If you call the endpoint directly with it,
   the API returns `409`.
6. **Show already-allocated protection.** Select **Existing Shop** and try
   `demo-workspace.test`. It returns `409`; the seeded existing domain remains
   untouched.

## Pending fallback and recovery

1. Open **Sign in** and choose **Sign in as demo admin**
   (`admin@demo.test` / `demo-admin`). The controls in the demo bar become
   active.
2. Choose **Simulate outage**. The provider indicator changes to
   **Unavailable**.
3. Sign back in as the demo owner.
4. Select **Demo Shop** and allocate `demo-workspace.test` again. If the earlier
   happy-path allocation is still present, reset first or use a reset demo state
   before this segment. With no existing allocation, the result is saved as
   **Pending ownership**, with a warning, a verification TXT record name, and a
   token. No DNS records were written while the provider was unavailable.
5. Choose **Verify now**. The API returns `503` and the domain stays pending.
6. Sign in as the admin again and choose **Restore Cloudflare**.
7. Sign in as the owner and choose **Verify now**. The API re-checks conflicts,
   creates the managed TXT/CNAME records, and marks the domain **Active**.
   Choosing Verify now again is idempotent and returns the existing result.

If the test state is cluttered, admin **Reset demo** restores the seeded brands,
domains, records, audit log, provider availability, and selected view data.

## Deep-dive talking points

- **Where the rules live:** `packages/domain/src/service.ts` owns readiness,
  role checks, preflight, pending fallback, and manual verification. The API is
  a thin adapter; the UI only renders state and calls endpoints.
- **Why conflict returns no partial state:** `assertNoWebConflicts` runs before
  construction of the brand domain or provider writes. The test asserts both
  record and allocation counts are unchanged.
- **Concurrency:** `DemoStore.withHostLock` serializes operations on the same
  host and releases in `finally`, so duplicate requests cannot both pass the
  existence check.
- **Why pending exists:** a provider outage should not lose the intended
  allocation, but it must not claim the domain is live either. The pending
  state keeps the token and requires an explicit later verification that
  re-runs the safety checks.
- **Role model:** `requireActor` and `assertCanManageBrand` enforce session and
  ownership in the domain layer, not only by hiding buttons. Only
  `workspace_admin` can toggle the provider or reset the demo.
- **Browser boundary:** session cookies are `HttpOnly` and `SameSite=Lax`, and
  mutating endpoints reject untrusted `Origin` headers.
- **Test strategy:** domain tests exercise the state machine directly; API tests
  use Fastify injection to prove cookies, status codes, role restrictions,
  origin checks, and end-to-end pending recovery.
- **Scope:** synthetic `.test` data, fake Cloudflare, in-memory store, demo
  passwords. No real Cloudflare account, tokens, domains, or infrastructure are
  included.

## Likely follow-up questions

- **Would you use this in production?** This is the focused portfolio slice.
  Production would add persistent storage, real OAuth/sessions, a real provider
  adapter, audit persistence, retries/idempotency keys, and public-suffix-aware
  apex detection.
- **Why not rely on frontend validation?** The service must remain safe for
  direct API calls and concurrent requests. The UI only improves feedback.
- **What happens if two owners request the same host?** The host lock serializes
  them; the first commits, the second sees the existing allocation and returns
  `409`.
- **What happens if someone adds a conflicting DNS record after an outage?**
  Manual verification reruns preflight and refuses activation with `409`.
- **Why no real provider?** The goal is to make the domain rules reviewable and
  reproducible without risking real DNS or exposing credentials.
