# SiteForge - Public Portfolio Edition

A focused, self-contained slice of SiteForge: **brand owners can claim their own
subdomain under a verified workspace domain**. The slice covers the full
allocation flow, not just the happy path: readiness checks, DNS preflight,
managed verification, conflict safety, a pending path when Cloudflare is
unavailable, role checks, audit events, and a reset control.

Everything here is synthetic and local. The app uses `.test` hostnames, an
in-memory store, and a fake Cloudflare provider. It never touches real DNS, a
real Cloudflare account, or any production infrastructure.

## Run locally

Requires Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. The API runs on <http://127.0.0.1:4400> and Vite
proxies `/api` to it. No environment file is required for local use; optional
settings are documented in `.env.example`.

### Demo accounts

| Account | Email | Password | What it can do |
| --- | --- | --- | --- |
| Brand owner | `owner@demo.test` | `demo-owner` | Allocate and verify subdomains for the seeded brands |
| Workspace admin | `admin@demo.test` | `demo-admin` | Everything the owner can do, plus Cloudflare toggle and demo reset |
| Visitor | - | - | Read-only access to brands, workspace domains, and domain state |

Visitors can browse brands and domains, but cannot mutate state or read the
signed-in audit trail. The login drawer has one-click buttons for both seeded
accounts as well as the manual form.

## What the demo shows

1. **Visitor read-only mode** - browse seeded brands, workspace domains, and
   verification states without signing in.
2. **Happy path** - as the owner, allocate `demo-shop.demo-workspace.test` under
   `demo-workspace.test`. The service creates a verification TXT record and a
   proxied CNAME in the fake provider, then marks the subdomain active.
3. **Conflict safety** - try `blocked-shop.demo-workspace.test`. A seeded `A`
   record at that host causes a `409` before any brand or DNS write happens.
4. **Readiness** - `pending-workspace.test` is visible but not usable. Allocating
   from it returns `409`.
5. **Pending fallback and manual verification** - sign in as the admin, choose
   **Simulate outage**, then allocate `demo-shop.demo-workspace.test` as the
   owner. It is saved as `pending_ownership` with a verification token. Restore
   Cloudflare, then choose **Verify now** to activate it.
6. **Already allocated** - `existing-shop.demo-workspace.test` is seeded as an
   attached domain; trying to allocate it again returns `409`.
7. **Audit and reset** - allocation, pending, verification, Cloudflare, and
   reset actions are recorded. The admin can reset brands, allocations, records,
   audit events, and provider availability.

The full interview walkthrough is in [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md).

## Verified scenarios

Root tests use `node:test` through `tsx` and Fastify's `app.inject`:

- Domain service: `10` tests covering authentication, visitor access, happy
  path, managed DNS records, `409` conflict with no partial writes, not-ready
  workspace domains, duplicate allocation, authorization, pending fallback and
  restore, idempotent verification, reset, and malformed input.
- API: `4` tests covering visitor reads and mutation denial, session cookies,
  allocation, conflict responses, logout, pending verification, role checks,
  admin controls, and untrusted-origin rejection.

Run everything:

```bash
npm run check
```

That runs workspace typechecks, both test suites, and the production web build.

## Design rules

- **Ready means ready.** A workspace domain is usable only when its
  verification status is `verified`, its zone status is `active`, and its
  import status is `imported`.
- **Preflight before writes.** A, AAAA, and CNAME records at the target host
  are checked before any allocation writes. A conflict returns `409` and leaves
  no partial allocation behind.
- **Host-level serialization.** Allocate and verify operations for the same
  hostname run through an in-memory per-host lock so concurrent requests cannot
  create duplicate allocations.
- **Managed verification.** On success the fake provider gets a TXT record at
  `_siteforge-verification.<host>` and a proxied CNAME at `<host>` pointing to
  `<brand-slug>.pages.dev`.
- **Pending is a real state.** If the provider is unavailable or the zone is
  not active, allocation is saved as `pending_ownership` with a token. Manual
  verification checks conflicts again before activating it.
- **Roles are enforced server-side.** Visitors cannot mutate. A brand owner can
  manage only their own brands. Only the demo admin can toggle Cloudflare or
  reset the demo.
- **Synthetic only.** All hostnames end in `.test`. The provider is an
  in-memory fake. Credentials are local demo strings, not secrets.

More detail is in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Architecture at a glance

```text
React UI (:5173)
   |  /api proxy
   v
Fastify API (:4400)
   |  session cookie + role checks + origin checks
   v
DomainService (packages/domain)
   |-- DemoStore: seeded users, brands, workspace domains, brand domains, audit
   |-- FakeCloudflareProvider: seeded zones and DNS records in memory
   `-- Domain rules: readiness, preflight, lock, verification
```

```text
packages/domain/src/     framework-free domain service and tests
apps/api/src/            Fastify HTTP adapter, sessions, API tests
apps/web/src/            React 18 + Vite UI
docs/                    architecture notes and demo script
.github/workflows/ci.yml Node 20 typecheck, tests, and build
```

## API surface

| Method | Route | Who | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Anyone | Health check |
| `GET` | `/api/auth/me` | Anyone | Current session user or `null` |
| `POST` | `/api/auth/login` | Anyone | Create a local demo session |
| `POST` | `/api/auth/logout` | Anyone | Clear the session |
| `GET` | `/api/demo/state` | Anyone | Cloudflare availability and tenant name |
| `GET` | `/api/brands` | Anyone | List seeded brands |
| `GET` | `/api/brands/:slug/domains` | Anyone | Brand domains and workspace domain options |
| `POST` | `/api/brands/:slug/domains/workspace` | Owner or admin | Allocate a workspace subdomain |
| `POST` | `/api/brands/:slug/domains/:domain/verify` | Owner or admin | Verify a pending subdomain |
| `GET` | `/api/workspace/domains` | Anyone | Workspace domains and brand allocations |
| `GET` | `/api/audit` | Signed-in user | Audit events, latest first |
| `PATCH` | `/api/demo/cloudflare` | Admin | Simulate provider availability changes |
| `POST` | `/api/demo/reset` | Admin | Reset all in-memory demo state |

Mutating routes check the browser `Origin` header against
`DEMO_WEB_ORIGINS` (defaults to the local Vite origins). Session cookies are
`HttpOnly` and `SameSite=Lax`.

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run API and Vite dev server together |
| `npm run dev:api` | Run only the API with watch mode |
| `npm run dev:web` | Run only the Vite dev server |
| `npm run build` | Build the React web app |
| `npm start` | Run the API server without watch mode |
| `npm run typecheck` | Typecheck all three workspaces |
| `npm test` | Run domain and API test suites |
| `npm run check` | Typecheck, test, then build |

## Build note

The root `devDependencies` aliases `rollup` to `@rollup/wasm-node`. This is a
build-tool-only choice that lets `npm run build` work on Windows machines where
Application Control blocks Rollup's native `.node` binary. It does not affect
runtime behavior.

## Scope and non-goals

This is a portfolio edition, not the full SiteForge product. It intentionally
leaves out production authentication/OAuth, a persistent database, real
Cloudflare provisioning, billing, email, tenant onboarding, and deployment
automation. The focus is the workspace-subdomain domain logic and the
user-visible states around it.

## License

This repository is public for portfolio review only. No open-source license is
granted; all rights are reserved by the author.
