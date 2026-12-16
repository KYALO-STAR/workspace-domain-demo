# Architecture

## Goal

This repository isolates one SiteForge capability: a brand owner allocates a
self-serve subdomain of a verified workspace domain. The implementation keeps
the real decision-making logic in a framework-free domain package and surrounds
it with a small HTTP adapter and UI.

The key safety property is that an invalid or conflicting request must not
create a partial domain allocation or write DNS records. The demo makes that
property visible through its seeded cases and pending state.

## Runtime shape

```text
Browser
  |
  | React 18 + Vite at 127.0.0.1:5173
  | /api/* proxied to 127.0.0.1:4400
  v
Fastify API
  |-- session cookie: demo_session (HttpOnly, SameSite=Lax)
  |-- role checks in DomainService
  |-- Origin checks on mutations
  v
DomainService
  |-- DemoStore
  |     |-- seeded users and brands
  |     |-- workspace domains
  |     |-- brand domain allocations
  |     |-- audit events
  |     `-- per-host promise lock
  `-- FakeCloudflareProvider
        |-- zones: demo-workspace.test (active), pending-workspace.test (pending)
        |-- seeded records: existing-shop TXT/CNAME, blocked-shop A
        `-- in-memory TXT/CNAME creation and provider availability toggle
```

There is no database, no external API call, and no persistent state. Restarting
the API resets everything; the admin reset control resets the store in place.

## Workspace structure

- `packages/domain`: pure TypeScript domain logic plus `node:test` tests. It has
  no Fastify or React dependency.
- `apps/api`: Fastify adapter, session cookie handling, request validation, and
  API tests using `app.inject`.
- `apps/web`: React UI with brand, workspace, and activity views, demo controls,
  and a login drawer.

The root is an npm workspace. The web build aliases Rollup to
`@rollup/wasm-node` so builds are not blocked on Windows machines where native
`.node` binaries are policy-blocked.

## Seed data

Workspace domains for tenant `tenant-demo`:

| Domain | Status | Verification | Import | Usable |
| --- | --- | --- | --- | --- |
| `demo-workspace.test` | active | verified | imported | yes |
| `pending-workspace.test` | pending | pending | pending | no |

Brands:

| Brand | Slug | Owner | Purpose |
| --- | --- | --- | --- |
| Demo Shop | `demo-shop` | owner | Happy-path allocation and pending fallback |
| Blocked Shop | `blocked-shop` | owner | Seeded `A` record at `blocked-shop.demo-workspace.test` causes `409` |
| Existing Shop | `existing-shop` | owner | Already attached to `existing-shop.demo-workspace.test` |

Seeded fake Cloudflare records in `demo-workspace.test`:

- `TXT _siteforge-verification.existing-shop.demo-workspace.test`
- `CNAME existing-shop.demo-workspace.test -> existing-shop.pages.dev` (proxied)
- `A blocked-shop.demo-workspace.test -> 203.0.113.10`

All names use `.test`, which is reserved for documentation and testing.

## Allocation flow

`DomainService.allocateWorkspaceSubdomain(actor, slug, workspaceDomainInput)`
runs these steps under a host-level lock:

1. Require an authenticated actor.
2. Normalize and validate the input domain.
3. Compute the target host: `<brand-slug>.<workspace-domain>`.
4. Require the actor to be the brand owner or a workspace admin.
5. Re-check the brand and target inside the lock.
6. Confirm the workspace domain belongs to the tenant and is **usable**:
   `verificationStatus === "verified" && status === "active" &&
   importStatus === "imported"`.
7. Reject if any brand domain or brand domain list already uses the host.
8. If Cloudflare is available:
   - Find the workspace zone and require it to be active.
   - List records and reject A, AAAA, or CNAME records at the target host
     with `409`.
   - Create the verification TXT and proxied CNAME.
   - Mark the brand domain `active` with method `managed_zone`.
9. If Cloudflare is unavailable or the zone is not active:
   - Save the brand domain as `pending_ownership` with a token and a warning.
   - Do not create DNS records.
10. Append the host to the brand domain list and write an audit event.
11. Return the allocation result.

Conflict checks happen before brand-domain or DNS writes, so the `409` path
does not leave partial state.

### Concurrency

`DemoStore.withHostLock(host, operation)` chains operations on the same host
through a promise gate. Allocate and verify use the same lock key (the full
target host), so a duplicate concurrent allocation waits and then sees the
committed allocation before writing again. Different hosts proceed
independently.

## Verification flow

`DomainService.verifyWorkspaceSubdomain(actor, slug, domain)`:

1. Require an authenticated owner or admin and a valid domain.
2. Find the brand domain under the lock; `404` if the allocation does not exist.
3. If the domain is already active/verified, return the existing result without
   creating records or another audit event.
4. Require the stored base workspace domain and an available provider, otherwise
   `503` or `409`.
5. Require the Cloudflare zone to be active.
6. Re-run A/AAAA/CNAME conflict preflight at the host.
7. Ensure the verification TXT record and proxied CNAME exist. Existing matching
   TXT is reused.
8. Mark the brand domain active with `managed_zone` and a verified timestamp.
9. Append an audit event and return the result.

This is why a domain saved during an outage can be verified after Cloudflare is
restored, and why a conflict introduced in the meantime still blocks activation.

## DNS rules

- Managed target: `<brand-slug>.pages.dev`.
- Verification record name: `_siteforge-verification.<host>`.
- Web conflict types: `A`, `AAAA`, `CNAME`.
- Host matching normalizes case and trailing dots, and treats `@` as the zone
  apex.
- Apex detection is simplified for `.test` demo names: two labels are treated
  as apex. A production implementation would use a public suffix list.

## API and security boundaries

- Sessions are local, random UUID cookies stored in memory. The cookie is
  `HttpOnly`, `SameSite=Lax`, and `Secure` when `DEMO_COOKIE_SECURE=true`.
- Mutating routes check the `Origin` header when present against
  `DEMO_WEB_ORIGINS`, defaulting to the two local Vite origins. Requests with no
  `Origin` header are allowed for local tooling; a browser cross-site form POST
  carries an `Origin`/`Referer` boundary that is rejected. The UI always uses
  same-origin fetches through the Vite proxy.
- Visitors are read-only. `GET /api/audit` requires a session.
- Owners can manage only brands where `ownerUserId` matches. Workspace admins
  can manage all seeded brands and use demo controls.
- Error responses are `{ "error": "..." }`; domain errors map to `400`, `401`,
  `403`, `404`, `409`, or `503`.
- Unknown server errors return a generic message and do not leak stacks.

## UI behavior

- **Brands** view: brand selector, Domains/Overview tabs, allocation form with
  preview, domain cards with status, Pages status, verification metadata, and a
  Verify now action for pending domains.
- **Workspace domains** view: readiness, verification/import state, and brand
  allocations per workspace domain.
- **Activity** view: audit trail for signed-in users.
- Header: visitor/session state, login drawer with demo accounts, sign out.
- Demo bar: Cloudflare availability, toggle, reset, and a note that controls are
  admin-only.

The UI always re-fetches state after a mutation and surfaces server errors in a
dismissible banner. A pending allocation shows the TXT record name and token so
the verification step is inspectable.

## Intentional demo shortcuts

- Plain-text demo passwords and pre-seeded accounts.
- In-memory sessions and state (lost on API restart).
- Fake provider does not simulate latency, partial network failures, or zone
  management.
- No token expiry or background verification job; verification is manual for
  pending domains and automatic at allocation time.
- No production authentication, database, billing, email, or deployment.

These trade-offs keep the repository small and make the domain rules easy to
inspect and test.
