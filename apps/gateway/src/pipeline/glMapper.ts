import type { ChartOfAccount } from '@docuextract/db';
import type { GLMatchMethod } from '@docuextract/types';

export interface GLResult {
  glCode: string | null;
  glLabel: string | null;
  glMatchMethod: GLMatchMethod;
}

export function assignGLCode(
  vendorCode: string | null,
  documentCategory: string,
  documentDescription: string,
  chartOfAccounts: ChartOfAccount[],
  outletCode: string | null = null,
): GLResult {
  // PAYMENT rows settle an already-recorded invoice — they don't get a fresh
  // expense code (that would double-count the spend). Their real counter-account
  // is Bank, which this pipeline doesn't track per-row, so skip GL matching
  // entirely rather than stamping the vendor's usual purchases code on a payment.
  if (documentCategory === 'PAYMENT') {
    return { glCode: null, glLabel: null, glMatchMethod: 'payment_skip' };
  }

  const desc = documentDescription.toUpperCase();

  // Priority 1: Vendor + document-category combined match — the most specific
  // rule shape, for a vendor that needs a different GL code for a specific
  // document type. E.g. Focus Point HQ Trade purchases have their own dedicated
  // code (6010/000), so its returns need a dedicated code too (6020/000) —
  // distinct from the generic "Purchases Returned - Other Supplies" (6021/000)
  // every other trade vendor's returns share. This used to be a hand-coded
  // special case here; it's now real, admin-editable ChartOfAccount data
  // (vendorCodeOverride + documentCategoryOverride together).
  if (vendorCode) {
    const vendorCategoryRule = chartOfAccounts.find(
      (r) => r.vendorCodeOverride === vendorCode && r.documentCategoryOverride === documentCategory,
    );
    if (vendorCategoryRule) {
      return {
        glCode: vendorCategoryRule.glCode,
        glLabel: vendorCategoryRule.glLabel,
        glMatchMethod: 'vendor_override',
      };
    }
  }

  // Priority 1B: Vendor + outlet combined match — for a vendor whose correct GL
  // code depends on which physical outlet/meter the bill is for, rather than on
  // document type. E.g. TNB electricity: outlet F5080 has a single meter (a
  // dedicated, unambiguous GL code), while outlet F5063 has two meters (F42/F43)
  // that can't be told apart from the bill text alone — so intentionally there's
  // no rule for F5063 here; those rows fall through to fallback/needs_review
  // rather than guessing which meter.
  if (vendorCode && outletCode) {
    const vendorOutletRule = chartOfAccounts.find(
      (r) => r.vendorCodeOverride === vendorCode && r.outletOverride === outletCode && !r.documentCategoryOverride,
    );
    if (vendorOutletRule) {
      return {
        glCode: vendorOutletRule.glCode,
        glLabel: vendorOutletRule.glLabel,
        glMatchMethod: 'vendor_override',
      };
    }
  }

  // Priority 2: Keyword match on description. Checked BEFORE a vendor's plain
  // default — a vendor's blanket code must not silently swallow a
  // return/discount/adjustment line. Confirmed against real postings: Malaysian
  // Hoya Lens's "GOODS RETURNED" credit notes are booked to 6021/000 (Purchases
  // Returned), not Hoya's usual 6011/000 override; ILT Optics's "PROMPT PAYMENT
  // DISCOUNT" is booked to 6025/000 (Discount Allowed), not ILT's usual
  // 6011/000 override.
  for (const rule of chartOfAccounts) {
    if (rule.keywords.length === 0) continue;
    if (rule.keywords.some((kw) => desc.includes(kw.toUpperCase()))) {
      return {
        glCode: rule.glCode,
        glLabel: rule.glLabel,
        glMatchMethod: 'keyword',
      };
    }
  }

  // Priority 3: Vendor's plain default — no documentCategoryOverride AND no
  // outletOverride condition (a rule with either of those is more specific and
  // was already checked above; it must not also double as this vendor's
  // catch-all for outlets/categories it doesn't name).
  if (vendorCode) {
    const vendorRule = chartOfAccounts.find(
      (r) => r.vendorCodeOverride === vendorCode && !r.documentCategoryOverride && !r.outletOverride,
    );
    if (vendorRule) {
      return {
        glCode: vendorRule.glCode,
        glLabel: vendorRule.glLabel,
        glMatchMethod: 'vendor_override',
      };
    }
  }

  // Priority 4: Fallback — flag for human review
  return { glCode: null, glLabel: null, glMatchMethod: 'fallback' };
}
