# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

DocuExtract ("docuextract" / package name, folder `reliant-project`) is an AI-powered vendor
statement extraction and review system. Users upload PDF statements/invoices/credit notes,
an LLM (LlamaCloud LlamaExtract) extracts line items, a pipeline auto-matches each row to a
vendor code and a GL (General Ledger / account) code, and rows that can't be confidently
matched are routed to a human reviewer through the frontend before being exported to Excel.

The system is currently single-tenant in practice: one `Client` row ("MCT Vision Sdn Bhd")
exists in the DB, and two request handlers hardcode a fallback to that client's id
(`apps/gateway/src/routes/upload.ts`, `apps/gateway/src/routes/jobs.ts`, both fall back to
`'mct-vision-client-id'` because JWTs never carry a `clientId` and `User` has no `clientId`
column). The frontend sidebar renders a client list (`GET /api/clients`) but the selection
doesn't actually scope any requests yet.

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
`DIRECT_URL` for Neon Postgres, `LLAMA_CLOUD_API_KEY`, `JWT_SECRET` — the gateway refuses to boot
without it, `UPLOAD_DIR`, `CORS_ORIGIN`). Set `MOCK_EXTRACTION=true` to bypass LlamaCloud and use
fixture data from `apps/gateway/src/pipeline/llamaExtractMock.ts` — useful for local dev without
burning LlamaCloud credits/needing an API key.

Swagger UI is served at `/docs` when the gateway is running.

Docker: single-stage `Dockerfile` at repo root builds the frontend, generates the Prisma client,
and runs the gateway (which serves the built SPA) — one container for the whole app.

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
     multi-code vendors that need disambiguation by description/invoice-number regex (currently
     just "Focus Point") before falling through to fuzzy matching.
   - **GL code matching** (`glMapper.ts`, `assignGLCode()`) — 3-tier priority: (1) exact
     `vendorCodeOverride` match on the client's `ChartOfAccount` rows always wins regardless of
     description; (2) else, case-insensitive substring keyword match against
     `documentDescription`, first matching rule in array order wins; (3) else `glCode: null` and
     `glMatchMethod: 'fallback'` — not an error, it's the designed signal for human review. GL
     code and "account code" are the same thing (the export report labels the column "Account
     Code"). Note: `ChartOfAccount.vendorCodeOverride` is a plain string with no DB-level FK to
     `VendorMaster.vendorCode` — nothing enforces the two stay consistent.
   - **Routing** (`router.ts`, `routeRow()`) — decides final `Transaction.status`: pre-tagged
     `low_confidence`/`row_count_mismatch` → `needs_review`; no `vendorCode` → `needs_review`
     (`vendor_unmatched`); no `glCode` → `needs_review` (`gl_unmatched`); else → `approved`.

4. **Review** (`routes/review.ts`, frontend `pages/JobDetails.jsx`) — reviewers page through
   `needs_review` rows and PATCH corrections; any manual correction force-sets
   `glMatchMethod: 'manual'`. An "integrity guard" runs whenever the last `needs_review` row in a
   job clears: it re-checks for any `reviewed` row that still has `glCode: null` and flips it back
   to `needs_review`/`gl_unmatched` rather than letting a job silently complete without a GL code.

5. **Export** (`routes/export.ts`) — read-only, streams approved/reviewed transactions to an Excel
   workbook (`exceljs`) with `glCode`/`glLabel` as "Account Code"/"Account Desc." columns.

### Two status enums to keep straight

- `Job.status` (`JobStatus`): `queued → extracting → enriching → pending_review → complete`
  (or `failed`) — tracks the whole uploaded document/batch.
- `Transaction.status` (`TransactionStatus`): `raw → approved | needs_review → reviewed` — tracks
  an individual extracted line item. `Transaction.reviewReason` (only meaningful when
  `needs_review`) records *why*: `vendor_unmatched`, `gl_unmatched`, `low_confidence`, or
  `row_count_mismatch`.

### Multi-tenancy status (important context for any client-related work)

`Client`, `VendorMaster`, and `ChartOfAccount` are already modeled as per-client
(`packages/db/prisma/schema.prisma`), but the system doesn't actually support multiple clients
end-to-end yet:

- No API/UI exists to create a `Client`, or to add/edit/bulk-upload `VendorMaster`/
  `ChartOfAccount` rows — today that data only exists because `packages/db/src/seed.ts` hardcodes
  it for MCT Vision.
- `User` has no `clientId`, and login JWTs (`routes/auth.ts`) never include one, so
  `upload.ts`/`jobs.ts` always fall back to the hardcoded `'mct-vision-client-id'` regardless of
  who's logged in.
- The frontend's sidebar client list is cosmetic only — selecting a client sets a `?client=`
  query param that's never read by `Dashboard.jsx`'s data fetching.

If asked to add multi-client support, treat these as the known gaps to close, and flag GL-rule
upload validation (duplicate `vendorCodeOverride`s, overlapping/order-dependent keywords) as a
correctness risk, not just a CRUD feature.
