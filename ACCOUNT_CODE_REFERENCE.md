# Account Code (GL Code) Reference

This is a plain-language reference for how **Account Code** — also called **GL Code**
(General Ledger code) in the code and database — gets assigned to every extracted
transaction line in DocuExtract. Keep this open when you're adding new GL rules or
changing anything in the matching pipeline.

Code locations referenced throughout:
- `apps/gateway/src/pipeline/glMapper.ts` — the actual account-code matching logic
- `apps/gateway/src/pipeline/vendorMatcher.ts` — vendor-name matching (a prerequisite)
- `apps/gateway/src/pipeline/specialRules.ts` — Focus Point vendor disambiguation
- `apps/gateway/src/pipeline/runner.ts` — calls `assignGLCode()`, passes `Transaction.outletCode` in
- `apps/gateway/src/routes/upload.ts` — parses `outletCode` from the upload filename (one per Job)
- `apps/gateway/src/pipeline/router.ts` — decides approved vs. needs_review
- `apps/gateway/src/routes/chartOfAccounts.ts` — the admin API for GL rules
- `apps/frontend/src/pages/GLCodes.jsx` — the "GL Codes" admin screen
- `packages/db/prisma/schema.prisma` — the `ChartOfAccount` table definition
- `packages/db/src/seed.ts` — the actual seeded rules for MCT Vision

This file is the source of truth for how GL/Account Code matching works — CLAUDE.md links here
rather than duplicating the detail. Keep this updated whenever `glMapper.ts`, the `ChartOfAccount`
schema, or the seeded rules in `seed.ts` change.

---

## 1. What is an Account Code?

Every bill a business receives needs two separate labels before it can be filed away:

1. **Vendor Code** — *who* sent the bill. Just an ID for that specific supplier
   (e.g. `VTLO10010457` = Malaysian Hoya Lens). Used to know who to pay.
2. **Account Code / GL Code** — *what kind* of spending it was. A category label
   used for financial reporting (e.g. `6011/000` = "Purchases - Other Supplies").
   Used to know how much was spent on what, across the whole business.

Same bill, two labels, two different jobs. This document is about the second one —
how the system decides *which category* a transaction belongs to.

**Important source of confusion:** your Chart of Accounts (`AccountCode.pdf`) mixes
both kinds of codes in one list — vendor sub-ledger accounts (e.g. `4000/A03` = Alcon's
own account) *and* real expense/category accounts (e.g. `6011/000` = Purchases). Only
the second kind is what this app calls "Account Code" / `glCode`. The first kind is
what it calls `vendorCode`.

---

## 2. Where this fits in the pipeline

```
Upload PDF
   → Extraction (reads TYPE/REF/DESCRIPTION/DEBIT/CREDIT off the statement,
                 turns them into documentCategory / invoiceNumber / documentDescription /
                 debit / credit)
   → Cleanup (drops balance-forward, zero-amount, subtotal, aging-summary rows)
   → Vendor matching  →  produces vendorCode
   → Account code matching (glMapper.ts)  →  produces glCode      ⟵ THIS DOCUMENT
   → Routing (router.ts)  →  approved or needs_review
   → Human review (only for needs_review rows)
   → Export to Excel
```

Account code matching **always runs after** vendor matching, and the vendor code it
receives is one of its main inputs (see §4, Step 1/1B/3). It also receives the Job's
`outletCode` (parsed from the upload filename, not extracted per row — see §4 Step 1B).

---

## 3. The raw statement columns, and where they actually go

Your vendor statements have columns like `TYPE`, `REF`, `DESCRIPTION`, `DEBIT`, `CREDIT`.
The app does not keep those column names — it translates them:

| On the statement | Becomes, in the app | Used for account-code matching? |
|---|---|---|
| `TYPE` (e.g. `IN`, `RV`, `CN`, `OR`) | `documentCategory` (`SOA` / `INVOICE` / `CN` / `PAYMENT`) | **Yes** — the single most important signal. See §4. |
| `REF` (e.g. `01062834`, `OR00026066`) | `invoiceNumber` (a generic "document reference number", not literally invoice-only) | Only indirectly, and only for Focus Point vendor identification (§6) — never for account-code matching itself |
| `DESCRIPTION` | `documentDescription` | **Yes** — this is what Keyword rules scan (§4, Priority 2) |
| `DEBIT` / `CREDIT` | `debit` / `credit` | Not directly — but the direction is usually implied by the description text (e.g. "GOODS RETURNED" only ever appears on credit lines) |

---

## 4. How account-code matching actually works (`assignGLCode()`)

Checked in this exact order. **First match wins — everything below stops.**

### Step 0 — PAYMENT rows are skipped entirely
```
if (documentCategory === 'PAYMENT') → glCode: null, glMatchMethod: 'payment_skip'
```
A payment settles a bill that was *already* given an account code when it was first
recorded. Stamping the vendor's usual code on the payment too would double-count the
expense. A payment's real double-entry counter-account is Bank, which this pipeline
doesn't track per row — so it just gets no account code at all. This is a valid,
**approved** state, not an error (`router.ts` only requires a vendor match for
PAYMENT rows, not a GL code).

### Step 1 — Vendor + Document Category combined match (most specific)
```
find a rule where: rule.vendorCodeOverride === vendorCode
                AND rule.documentCategoryOverride === documentCategory
```
For a vendor that needs a *different* code depending on document type. Example:
Focus Point HQ Trade (`FV100001`) normally gets `6010/000` (Purchases - HQ), but its
credit notes (returns) get `6020/000` (Purchases Returned - HQ) instead. This is a
real rule in the GL Codes table (Vendor Override = `FV100001`, Doc Category = `CN`),
not hardcoded — you can add more rules shaped like this yourself.

### Step 1B — Vendor + Outlet combined match
```
if outletCode is present:
find a rule where: rule.vendorCodeOverride === vendorCode
                AND rule.outletOverride === outletCode
                AND rule.documentCategoryOverride is empty
```
For a vendor whose correct code depends on *which physical outlet/meter* the bill is
for, not on document type. `outletCode` isn't read per row — it's parsed once from the
upload filename (`upload.ts`, e.g. a filename containing `F5063` → `outletCode: 'F5063'`)
and stamped onto every `Transaction` in that Job (`Job.outletCode` / `Transaction.outletCode`),
then passed into `assignGLCode()` alongside `vendorCode` (`runner.ts`).

Example, verified against the real Standard Ledger: TNB (Tenaga Nasional, `4001/T01`)
has one rule — vendor `4001/T01` + outlet `F5080` → `9C08/002`. Outlet F5080 has a
single electricity meter, so this is unambiguous. Outlet F5063 has **two** meters,
billed as separate line items that read identically ("TNB 10/25", no distinguishing
text anywhere in the extracted description) — this deliberately has **no** rule.
Guessing which meter a given F5063 TNB row belongs to would be wrong roughly half the
time, so those rows fall through to Step 4 (`fallback` → `needs_review`) for a human
with the actual meter bill in hand, rather than a rule guessing for them.

### Step 2 — Keyword match on description
```
for each rule with keywords, in table order:
  if any keyword appears in documentDescription → use this rule's glCode
```
**Checked before a vendor's plain default on purpose.** A vendor's blanket code must
not silently swallow a return/discount/adjustment line just because the vendor has a
fixed default. Confirmed against real ledger postings:
- Malaysian Hoya Lens's "GOODS RETURNED" credit notes post to `6021/000`
  (Purchases Returned), **not** Hoya's usual `6011/000` override.
- ILT Optics's "PROMPT PAYMENT DISCOUNT" posts to `6025/000` (Discount Allowed),
  **not** ILT's usual `6011/000` override.

Order matters *within* keyword rules — the first one (top to bottom in the table)
whose keyword is found wins. E.g. "ROYALTY FEE AND SINKING FUND" matches the Royalty
rule before the Sinking Fund rule because Royalty is listed first.

### Step 3 — Vendor's plain default
```
find a rule where: rule.vendorCodeOverride === vendorCode
                AND rule.documentCategoryOverride is empty
                AND rule.outletOverride is empty
```
The vendor's fallback code, used only when nothing more specific matched. This is
what most rules in your GL Codes table are — one vendor, one code, no keywords, no
document-category condition, no outlet condition (e.g. "anything from Malaysian Hoya
Lens → `6011/000`"). A rule with either a Doc Category or an Outlet set is more
specific and was already checked at Step 1 / Step 1B — it must not also double as
this vendor's catch-all for the categories/outlets it doesn't name.

### Step 4 — Fallback
```
glCode: null, glMatchMethod: 'fallback'
```
Nothing matched. **Not an error** — this is the designed signal to send the row to a
human reviewer instead of guessing wrong.

---

## 5. The GL Codes admin screen, column by column

| Column | What it means |
|---|---|
| **Order** | This rule's position. **Only matters for rules that have Keywords** — reordering a plain Vendor Override row (no keywords) does nothing, because vendor lookups aren't order-dependent (a vendor code can only have one rule per Doc Category, and one per Outlet, anyway). |
| **GL Code** | The account/category code that gets stamped on the transaction. |
| **Label** | Human-readable name, pulled from the Chart of Accounts. Purely descriptive — doesn't affect matching. |
| **Keywords** | Text that, if found anywhere in the transaction's description, triggers this rule (Step 2). Shown as `—` when empty. |
| **Vendor Override** | The specific vendor this rule applies to (Step 1, 1B, or 3). Shown as `—` when empty (a pure keyword rule, any vendor). |
| **Doc Category** | Narrows a Vendor Override rule to one document type only (`SOA` / `INVOICE` / `CN` / `PAYMENT`). **Can only be set together with a Vendor Override** — it doesn't mean anything on its own. Shown as `—` (meaning "any category / the vendor's default") when empty. |
| **Outlet** | Narrows a Vendor Override rule to one physical outlet only (e.g. `F5063`, `F5080` — matched against `Transaction.outletCode`, which comes from the upload filename, not from anything on the statement itself). **Can only be set together with a Vendor Override**, same rule as Doc Category. A vendor rule can have a Doc Category *or* an Outlet narrowing it, not both at once currently. Shown as `—` when empty. |

---

## 6. Vendor matching (the prerequisite step)

Account-code matching can't run correctly without a correct `vendorCode` first, so it's
worth knowing how that step works too:

- **Focus Point special case** (`specialRules.ts`): "Focus Point" bills under 4 different
  vendor codes (`FV100001` Trade, `4001/F01` Non-Trade, `4001/F05` Royalty,
  `4001/F06` Franchise). Resolved by checking, in order: the raw vendor name for a
  qualifier like `"(ROYALTY)"` or `"(FRANCHISE FEE)"` or `"NON-TRADE"` (most reliable
  when present) → description keywords (royalty/franchise/rental/sales
  comm/bonuslink) → invoice-number prefix (`INR`/`CNR`/`OI`/`BR` = Non-Trade,
  `IV` = usually Trade, *unless* the description mentions non-merchandise/equipment
  wording like "machine" or "heater" — an `IV` prefix alone isn't fully reliable) →
  default to Non-Trade if nothing else matched.
- **Everyone else**: fuzzy name match (Fuse.js) against the Vendor Master, threshold
  0.35. If the top two candidates are near-tied but point to *different* vendor
  codes (e.g. a truncated name matching both "Reliant Management" and "Reliant Tax"
  equally), the match is **rejected** rather than guessed — it falls through to
  `vendor_unmatched` for a human to resolve, since guessing wrong here would cascade
  into a wrong account code too.

---

## 7. Worked examples (verified against the real Standard Ledger)

| Raw statement line | vendorCode | documentCategory | Result | Why |
|---|---|---|---|---|
| Hoya invoice, desc "PURCHASES" | `VTLO10010457` | SOA | `6011/000` | Step 3 — Hoya's plain default |
| Hoya credit note, desc "GOODS RETURNED" | `VTLO10010457` | CN | `6021/000` | Step 2 — keyword beats Hoya's default |
| ILT credit note, desc "PROMPT PAYMENT DISCOUNT" | `4000/I01` | CN | `6025/000` | Step 2 — keyword beats ILT's default |
| Focus Point HQ invoice, desc "PURCHASES" | `FV100001` | INVOICE | `6010/000` | Step 3 — FV100001's plain default |
| Focus Point HQ credit note, desc "GOODS RETURNED" | `FV100001` | CN | `6020/000` | Step 1 — vendor+category rule, more specific than the plain default |
| Pearl Vision receipt voucher, desc "INV : NOV'25" | `VTLO10010330` | PAYMENT | `null` (approved) | Step 0 — payments never get a GL code |
| Focus Point Non-Trade, desc "BONUSLINK EXPENSES..." | `4001/F01` | SOA | `9C04/000` | Step 2 — `4001/F01` has no vendor override at all, so it's keyword-only |
| GD Express invoice | `4001/G01` | SOA | `9C09/000` | Step 3 — GDEX's plain default (Transportation & Courier, **not** Carriage Inwards) |
| TNB electricity, outlet F5080 | `4001/T01` | SOA | `9C08/002` | Step 1B — vendor+outlet rule; F5080 has one meter so this is unambiguous |
| TNB electricity, outlet F5063 | `4001/T01` | SOA | `null` (needs_review) | Step 4 — F5063 has two meters that read identically on the bill; deliberately no rule, a human resolves it |
| Focus Point Non-Trade, desc "...COURIER" | `4001/F01` | SOA | `9C09/000` | Step 2 — keyword; `4001/F01` has no vendor default so this only works because the keyword exists |

---

## 8. How to add a new GL rule correctly

1. **Just a category of spending, any vendor** → set **Keywords** only, leave Vendor
   Override and Doc Category blank. Example: any description containing "INSURANCE"
   or "ROAD TAX" → `9D04/000`.
2. **A vendor that always means one category, no matter what it's billing for** →
   set **Vendor Override** only, leave Keywords and Doc Category blank. Example:
   anything from GD Express → `9C09/000`.
3. **A vendor that needs a different code only for one document type** → set
   **both Vendor Override and Doc Category**. Example: Focus Point HQ's returns
   (`CN`) → `6020/000`, distinct from its normal purchases default.
4. **A vendor that needs a different code only for one physical outlet** → set
   **both Vendor Override and Outlet**. Example: TNB electricity at outlet `F5080`
   → `9C08/002`. Only add this when the outlet genuinely disambiguates — if two
   sub-locations *within* the same outlet can't be told apart from the extracted
   description (e.g. F5063's two electricity meters), don't guess: leave it
   unmatched so it falls to review instead.
5. **Doc Category and Outlet can never stand alone** — the API rejects either
   (400 error) if Vendor Override is empty. They only make sense as a narrower
   version of a vendor rule, and currently a single rule can only be narrowed by
   one of the two (not both at once).
6. **One vendor can have at most one "default" rule** (Doc Category and Outlet both
   blank) — trying to add a second default for the same vendor is rejected (409
   error). It *can* have several Doc-Category-narrowed and/or Outlet-narrowed rules
   on top of that default, one per category/outlet, each distinct from the others.
7. **Bulk upload (.xlsx)** accepts optional `documentCategory` and `outletOverride`
   columns, same rules as above — both only valid alongside a `vendorCodeOverride`
   value in the same row.
8. **Order only matters for Keyword rules.** If two keyword rules could both match
   the same description, put the more specific one higher in the list. Reordering
   Vendor-Override-only rows (with or without a Doc Category/Outlet) has no effect
   on anything — those are matched by lookup, not by scanning in order.

---

## 9. Known limitations (things this system deliberately does NOT do)

- **One extracted line = one account code.** Some real invoices get split by a
  bookkeeper into two GL postings from one document (e.g. one "ROYALTY FEE AND
  SINKING FUND" invoice becomes both a Royalty posting and a Sinking Fund posting).
  This pipeline can't auto-split a line — it assigns one code to the full amount.
  Decide case by case whether that's acceptable or needs a review flag.
- **The Focus Point `IV`-prefix Trade signal is a heuristic, not a certainty.** It's
  right most of the time but has a known evidenced failure mode (non-merchandise
  items billed with an `IV` number). The real fix would be capturing the
  statement's own "Entry Type: TRADE / NON TRADE" heading at extraction time
  instead of inferring it — not currently built.
- **The `Doc Type` column in the review screen (`JobDetails.jsx`) is currently dead
  weight** — it's set to the exact same value as `Doc Category` every time
  (`documentType: row.documentCategory` in `llamaExtract.ts`), so it shows no extra
  information. Doesn't affect account-code correctness, just confusing/redundant UI.
- **Fuzzy vendor-name matching has no protection against *all* collision risk**,
  only exact/near-exact ties (§6). Two similarly-but-not-identically-named vendors
  that map to different GL codes could still theoretically be confused in an
  ambiguous middle ground between "clearly different" and "exact tie" — worth
  testing if you add vendors with very similar names. Confirmed candidate, not yet
  tested against a real statement: `4000/H01` "HOYA LENS MANUFACTURING MALAYSIA
  SDN BHD - TRUVIEW", `4000/H02` "...(INST)", and `VTLO10010040` "..." (no
  suffix) are three real vendors differing only by a trailing qualifier — see the
  comment above the `4000/H01` entry in `seed.ts`.
- **Outlet-level rules can't go finer than one-per-upload.** `outletCode` is parsed
  once from the upload filename and applied to every row in that Job — there's no
  signal in the extracted data to tell apart two sub-locations *within* the same
  outlet (e.g. TNB's F42 and F43 electricity meters, both billed under outlet
  `F5063`). Confirmed real gap: 2 of 3 real TNB transactions in one month came from
  the same outlet but different meters, indistinguishable from the bill text alone
  — resolved by deliberately leaving F5063 TNB rows unmatched (see Step 1B) rather
  than guessing which meter.

---

## 10. Changelog (fixes made to this logic, for context on *why* it works this way)

1. **Payment rows no longer get a GL code** — previously they'd get the vendor's
   normal purchases code, double-counting an already-recorded expense.
2. **Keyword rules now checked before vendor override** — previously a vendor's
   default code always won, silently swallowing returns/discounts.
3. **Added the missing HQ-returns rule** (`6020/000`) — previously no rule existed
   for it at all; Focus Point HQ returns had nowhere correct to go.
4. **Focus Point disambiguation now checks the raw vendor name first**, and no
   longer trusts a bare `IV` prefix as an absolute Trade signal.
5. **Vendor fuzzy-matching rejects near-ties between different vendors** instead of
   silently picking one — confirmed with a real 0.0000-score tie between two real
   vendors mapping to different GL codes.
6. **The vendor+Doc-Category combination is now real, admin-editable data** instead
   of a hardcoded special case — this is what made items 3–4 possible to expose on
   the GL Codes screen instead of hiding them in code.
7. **Outlet-aware GL matching added** (Step 1B) — `ChartOfAccount.outletOverride`
   existed in the schema and route/bulk-upload layer already but was dead: never
   read by `assignGLCode()`, no UI to set it, no validation. Wired it end-to-end
   (`upload.ts` → `Job`/`Transaction.outletCode` → `runner.ts` → `glMapper.ts`,
   plus dependency/duplicate validation in `chartOfAccounts.ts` and a new Outlet
   column in `GLCodes.jsx`). Fixed a confirmed real miscoding: TNB electricity was
   blanket-mapped to one code regardless of which outlet/meter, wrong for 2 of 3
   real October transactions.
8. **Three keyword gaps closed**, found by cross-checking the real Standard Ledger
   against transactions that had a dedicated Chart-of-Accounts code but no rule
   pointing to it: `COURIER` → `9C09/000`; `EZY PAYMENT`/`EZY PMT`/`MERCHANT
   CHARGE` → new rule `9D06/004`; `CONTINENTAL AUTO`/`LUMILEDS`/`RED ALERT` added
   to the existing Cash Voucher (`3002/004`) list (every other corp-customer name
   in that list already had a keyword, these three didn't).
9. **`seed.ts` re-seeding fixed to survive mid-array rule insertions** — the old
   upsert-by-array-position approach (`gl-${i}` ids) broke as soon as a new rule
   was inserted between existing ones, since everything after it shifted index and
   collided with the DB's unique constraint. It now deletes and recreates this
   seeded demo client's full `ChartOfAccount` set on every run instead of
   upserting by position — safe because this script is the sole owner of that
   one fixed client's GL rules.
10. **Vendor master data fix**: `4000/H02` ("...(INST)") moved from `TRADE` to
    `OTHERS` creditor type in `seed.ts`, matching the official `VendorCode.pdf` —
    was previously mismatched. Doesn't affect GL matching itself, affects
    Trade/Non-Trade creditor reporting.
