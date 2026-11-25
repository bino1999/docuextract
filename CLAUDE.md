# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

DocuExtract ("docuextract" / package name, folder `reliant-project`) is an AI-powered vendor
statement extraction and review system. Users upload PDF statements/invoices/credit notes,
an LLM (LlamaCloud LlamaExtract) extracts line items, a pipeline auto-matches each row to a
vendor code and a GL (General Ledger / account) code, and rows that can't be confidently
matched are routed to a human reviewer through the frontend before being exported to Excel.

The system is multi-tenant in the data model and end-to-end request flow: `Client`,
`VendorMaster`, and `ChartOfAccount` all carry `clientId`, every route that touches them is
`/clients/:clientId/...` and filters by it, and the frontend (`SelectClient.jsx` →
`/clients/:clientId/dashboard`, `/vendors`, `/gl-codes`, ...) threads the selected client through
the URL, not a hardcoded id. `packages/db/src/seed.ts` seeds one demo client ("MCT Vision Sdn
Bhd") but the app isn't limited to it — `POST /clients` plus the vendor/GL CRUD and `.xlsx`
bulk-upload routes (`routes/vendors.ts`, `routes/chartOfAccounts.ts`) let a new client be fully
onboarded via the API.

See `ACCOUNT_CODE_REFERENCE.md` for the detailed, plain-language reference on how GL/Account Code
matching actually works — the exact priority order, worked examples verified against the real
Standard Ledger, and known limitations. It's the source of truth for that logic; the summary below
in "Enrichment" is intentionally short. Keep `ACCOUNT_CODE_REFERENCE.md` updated whenever
`glMapper.ts`, the `ChartOfAccount` schema, or the seeded rules in `seed.ts` change.

What's *not* enforced is per-user client access: JWTs (`routes/auth.ts`) carry only
`{ id, email, role }`, `User` has no `clientId` column, and `authenticate()`
(`middleware/auth.ts`) just checks the JWT is valid — it never checks that the caller is allowed
to touch the `clientId` in the URL. Any authenticated user, any role, can hit any client's routes
by changing the id in the path. This is the accepted current design, not a bug to fix — treat it
as intentional unless a task explicitly asks for per-client user scoping.

## Monorepo layout

pnpm workspace, two apps + two shared packages:

- `apps/gateway` — Fastify API server (TypeScript, ESM/NodeNext). Owns the extraction/enrichment
  pipeline, all business logic, and serves the built frontend as static files in production
  (single-service deploy — see `FRONTEND_DIST_DIR` handling in `src/index.ts`).
- `apps/frontend` — React 19 + Vite SPA (JSX, not TSX), Tailwind v4, React Router, TanStack Query,
  axios. Talks to the gateway via `/api/*`.
- `packages/db` — Prisma schema/client, shared by the gateway. `@docuextract/db`.
- `packages/types` — Shared TypeScript types (e.g. `GLMatchMethod`, `Transaction`, `ExportRow`)
  used by both `packages/db` and `apps/gateway`. `@docuextract/types`.

There are no automated tests in this repo currently.

## Commands

Run from the repo root (`reliant-project/`) unless noted.

```bash
pnpm install                                   # install all workspace deps

pnpm dev                                       # gateway dev server (tsx watch), reads apps/gateway/.env
pnpm --filter frontend dev                     # frontend dev server (Vite, localhost:5173)

pnpm build                                     # tsc build of the gateway
pnpm --filter frontend build                   # vite build of the SPA (gateway serves this in prod)

pnpm --filter frontend lint                    # eslint on the frontend

pnpm --filter @docuextract/db run db:generate  # regenerate Prisma client after schema changes
pnpm --filter @docuextract/db run db:migrate   # create/apply a dev migration
pnpm --filter @docuextract/db run db:push      # push schema without a migration (prototyping)
pnpm --filter @docuextract/db run db:studio    # Prisma Studio GUI
pnpm --filter @docuextract/db run db:seed      # run packages/db/src/seed.ts (seeds the MCT Vision client)
```

Gateway env vars live in `apps/gateway/.env` (see `.env.example` for the full list: `DATABASE_URL`/
`DIRECT_URL` for Supabase Postgres, `LLAMA_CLOUD_API_KEY`, `JWT_SECRET` — the gateway refuses to boot
without it, `UPLOAD_DIR`, `CORS_ORIGIN`). Set `MOCK_EXTRACTION=true` to bypass LlamaCloud and use
fixture data from `apps/gateway/src/pipeline/llamaExtractMock.ts` — useful for local dev without
burning LlamaCloud credits/needing an API key.

Swagger UI is served at `/docs` when the gateway is running.

Deploy model: no containers. The gateway builds the frontend, generates the Prisma client, and
runs as a single long-lived Node process that also serves the built SPA (`FRONTEND_DIST_DIR` /
the `../../frontend/dist` default in `src/index.ts`). Exactly one gateway instance — the
in-process FIFO queue (`pipeline/runner.ts`) and `recoverStuckJobs()` on boot assume no peers.

## Architecture: the extraction → enrichment → review pipeline

This is the core flow and spans multiple files in `apps/gateway/src/pipeline/`:

1. **Upload** (`routes/upload.ts`) — a PDF is saved (`utils/fileStorage.ts`), a `Job` row is
   created (`status: queued`), and the job is handed to an in-process queue (`pipeline/runner.ts`).
   There is no external queue/worker (no BullMQ/Redis) — `runner.ts` is a single-flight FIFO queue
   running inside the gateway process itself, deliberately concurrency-1 to protect LlamaCloud
   API quota.

2. **Extraction** (`pipeline/llamaExtract.ts`) — sends the PDF to LlamaCloud LlamaExtract with a
   Zod schema (`TransactionRowSchema`) whose `.describe()` field annotations encode the actual
   business rules for how to read these documents (vendor-name-per-page-header carryover,
   `documentCategory` definitions for SOA/INVOICE/CN/PAYMENT, etc.) — read these descriptions
   before changing extraction behavior, they're the source of truth, not a comment. Rows land as
   `Transaction` records with `status: raw`. `cleanup.ts` does post-extraction normalization and
   flags `row_count_mismatch`/`low_confidence` rows for review before enrichment even runs.

3. **Enrichment** (`runner.ts` orchestrates, per-client `ChartOfAccount`/`VendorMaster` rows loaded
   once per job):
   - **Vendor matching** (`vendorMatcher.ts`) — fuzzy match (Fuse.js, threshold 0.35) against that
     client's `VendorMaster.vendorName`/`aliases`. `specialRules.ts` runs first for known
     multi-code vendors that need disambiguation by raw vendor name / description / invoice-number
     regex (currently just "Focus Point", which spans 4 vendor codes) before falling through to
     fuzzy matching. `matchVendor()` also rejects a match outright (falls through to
     `vendor_unmatched`) if the top two Fuse.js candidates are within 0.01 of each other but point
     to different vendor codes — a near-tie is a coin-flip, not a match (confirmed real risk: a
     truncated raw name like `"RELIANT"` scores identically against two different real vendors
     that map to different GL codes; silently picking one would miscode the row).
   - **GL code matching** (`glMapper.ts`, `assignGLCode()`) — see `ACCOUNT_CODE_REFERENCE.md` for
     the full priority order and worked examples; short version here. `PAYMENT`-category rows skip
     GL matching entirely (`glCode: null`, `glMatchMethod: 'payment_skip'`): a payment settles an
     invoice that was already GL-coded when it was first recorded, so stamping the vendor's usual
     purchases code on the payment row too would double-count the expense — its real
     double-entry counter-account is Bank, which this pipeline doesn't track per-row. For every
     other category, priority order: (1) vendor + `documentCategoryOverride` combined match — e.g.
     Focus Point HQ Trade (`FV100001`/`4000/F01`) returns get `6020/000` "Purchases Returned - HQ"
     instead of its normal `6010/000`; this is real, admin-editable `ChartOfAccount` data (Vendor
     Override + Doc Category on the GL Codes screen), not a hardcoded special case; (1B) vendor +
     `outletOverride` combined match — for a vendor whose correct code depends on *which physical
     outlet/meter* billed it, not on document type (e.g. TNB electricity: outlet F5080 has one
     meter with a dedicated code, outlet F5063 has two meters that read identically on the bill and
     deliberately have no rule, so those rows fall through to review instead of guessing);
     `outletCode` is parsed once from the upload filename (`routes/upload.ts`), stamped on
     `Job`/`Transaction`, and passed into `assignGLCode()` by `runner.ts` — it's not read per row
     from the statement itself; (1C) vendor + `invoiceNumberPrefixOverride` combined match — for a
     vendor whose reference-number convention reliably signals what a row is even when the
     statement gives it no description text for keyword matching to catch (e.g. Malaysian Hoya
     Lens `CH`-prefixed credit notes → `6021/000`, verified against the real Standard Ledger
     across multiple months); real, admin-editable `ChartOfAccount` data (Vendor Override +
     Invoice Prefix on the GL Codes screen), same shape as Doc Category/Outlet, not a hardcoded
     special case; (2) case-insensitive substring keyword match against
     `documentDescription`, first matching rule in array/sortOrder order wins — checked **before**
     vendor override on purpose, confirmed against real ledger postings that a vendor's
     return/discount line must not be swallowed by that vendor's own default code (e.g.
     Malaysian Hoya Lens's "GOODS RETURNED" notes post to `6021/000`, not Hoya's usual `6011/000`;
     ILT Optics's "PROMPT PAYMENT DISCOUNT" posts to `6025/000`, not ILT's usual `6011/000`); (3)
     else exact `vendorCodeOverride` match with no category/outlet condition on the client's
     `ChartOfAccount` rows — the vendor's plain default when nothing more specific matched; (4)
     else `glCode: null` and `glMatchMethod: 'fallback'` — not an error, it's the designed signal
     for human review. GL code and "account code" are the same thing (the export report labels the
     column "Account Code"). Note: `ChartOfAccount.vendorCodeOverride` is a plain string with no
     DB-level FK to `VendorMaster.vendorCode` — nothing enforces the two stay consistent.
   - **Routing** (`router.ts`, `routeRow()`) — decides final `Transaction.status`: pre-tagged
     `low_confidence`/`row_count_mismatch` → `needs_review`; no `vendorCode` → `needs_review`
     (`vendor_unmatched`); no `glCode` on a non-`PAYMENT` row → `needs_review` (`gl_unmatched`);
     else → `approved`. A `PAYMENT` row with a matched vendor and no GL code is a valid
     `approved` state, not an error.

4. **Review** (`routes/review.ts`, frontend `pages/JobDetails.jsx`) — reviewers page through
   `needs_review` rows and PATCH corrections; any manual correction force-sets
   `glMatchMethod: 'manual'`. An "integrity guard" runs whenever the last `needs_review` row in a
   job clears: it re-checks for any *non-`PAYMENT`* `reviewed` row that still has `glCode: null`
   and flips it back to `needs_review`/`gl_unmatched` rather than letting a job silently complete
   without a GL code — `PAYMENT` rows are expected to have a null `glCode` and are exempt.

5. **Export** (`routes/export.ts`) — read-only, streams *every* transaction in the job to an Excel
   workbook (`exceljs`) with its current `Status`/`Review Reason` (so rows still `needs_review` are
   included and marked, not hidden), and `glCode`/`glLabel` as "Account Code"/"Account Desc." columns.

### Two status enums to keep straight

- `Job.status` (`JobStatus`): `queued → extracting → enriching → pending_review → complete`
  (or `failed`) — tracks the whole uploaded document/batch.
- `Transaction.status` (`TransactionStatus`): `raw → approved | needs_review → reviewed` — tracks
  an individual extracted line item. `Transaction.reviewReason` (only meaningful when
  `needs_review`) records *why*: `vendor_unmatched`, `gl_unmatched`, `low_confidence`, or
  `row_count_mismatch`.

### Multi-tenancy status (important context for any client-related work)

`Client`, `VendorMaster`, and `ChartOfAccount` are modeled as per-client
(`packages/db/prisma/schema.prisma`) and wired end-to-end: `POST /clients` creates a client, the
vendor/GL CRUD + bulk-upload routes populate its data, and the frontend routes
(`/clients/:clientId/...`) scope every request to the selected client via the URL.

The one deliberate gap is *authorization*, not data modeling: nothing ties a `User` to a
`Client` (no `clientId` on `User`, none in the JWT), so `authenticate()` only proves "this is a
logged-in user," not "this user may access this client." Any authenticated user can reach any
client's routes by changing the `clientId` in the URL. This is accepted as-is — don't treat it as
a bug to silently fix. If a task explicitly asks for per-client user scoping, the shape of the fix
is: add `clientId` to `User`, include it in the JWT at login, and check it against
`params.clientId` in client-scoped routes (with an admin-role exception if cross-client admin
access is still wanted).

Separately, flag GL-rule upload validation (duplicate `vendorCodeOverride`s, overlapping/
order-dependent keywords) as a correctness risk worth attention in `chartOfAccounts.ts`'s
bulk-upload route, independent of the authorization question above.
