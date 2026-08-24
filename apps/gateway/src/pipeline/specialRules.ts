/**
 * Focus Point Vision Care Group appears with 4 different vendor codes:
 *   FV100001  — Trade (lens/product invoices, IV prefix)
 *   4001/F01  — Non-Trade (rental, sales commission, bonuslink, rebills)
 *   4001/F05  — Royalty + Sinking Fund
 *   4001/F06  — Franchise Fee
 *
 * This must be resolved BEFORE running Fuse.js.
 */
export function disambiguateFocusPoint(
  description: string,
  invoiceNumber: string,
  vendorNameRaw: string = '',
): string {
  const desc = description.toUpperCase();
  const docNo = (invoiceNumber || '').toUpperCase();
  const name = vendorNameRaw.toUpperCase();

  // The raw vendor name is the most reliable signal when present — real
  // statement/bank lines often spell out the sub-entity directly, e.g.
  // "FOCUS POINT VISION CARE GROUP SDN BHD (ROYALTY)" or "(FRANCHISE FEE)" or
  // "FOCUS POINT - NON-TRADE". Check it before falling back to guessing from
  // the description/invoice-number text.
  if (/\(ROYALTY\)/.test(name)) return '4001/F05';
  if (/\(FRANCHISE FEE\)/.test(name)) return '4001/F06';
  if (/NON[\s-]?TRADE/.test(name)) return '4001/F01';

  // Royalty and sinking fund → 4001/F05
  if (/royalty|sinking fund|outlet maintenance deposit/i.test(desc)) {
    return '4001/F05';
  }

  // Franchise fee → 4001/F06
  if (/franchise fee/i.test(desc)) {
    return '4001/F06';
  }

  // INR/CNR/OI/BR doc number prefixes = Non-Trade invoices/credit notes
  if (/^(INR|CNR|OI|BR)/.test(docNo)) {
    return '4001/F01';
  }

  // Non-Trade description keywords
  if (/rental|sales comm|bonuslink|rebill|non.?trade/i.test(desc)) {
    return '4001/F01';
  }

  // An "IV" doc number alone is NOT a reliable Trade signal — confirmed against
  // a real Focus Point statement where invoice "IV2511/0503, FRAME HEATER
  // NH-320" (equipment, not lens stock) was filed under Focus Point's own
  // Non-Trade ledger despite the IV prefix. Focus Point's own vendor master
  // similarly lists "(MACHINE GT-3000)" as Non-Trade. Non-merchandise/equipment
  // wording overrides the IV-prefix default back to Non-Trade.
  // (This list is evidence-based, not exhaustive — the real fix is capturing
  // the statement's own "Entry Type: TRADE / NON TRADE" heading at extraction
  // time instead of inferring it here.)
  if (/^IV/.test(docNo) && /\b(machine|heater|equipment|device|tool)\b/i.test(desc)) {
    return '4001/F01';
  }

  // IV prefix = Trade (HQ lens purchase invoices)
  if (/^IV/.test(docNo) || /\btrade\b/i.test(desc)) {
    return 'FV100001';
  }

  // Default — Non-Trade is more common than Trade for ambiguous FP rows
  return '4001/F01';
}
