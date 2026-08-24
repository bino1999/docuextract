import type { ReviewReason } from '@docuextract/types';

export interface RouteResult {
  status: 'approved' | 'needs_review';
  reviewReason: ReviewReason | null;
}

export function routeRow(
  vendorCode: string | null | undefined,
  glCode: string | null | undefined,
  confidence?: number | null,
  preTaggedReason?: string | null,
  documentCategory?: string | null,
): RouteResult {
  // Pre-tagged at extraction stage (low confidence or row count mismatch)
  if (preTaggedReason === 'low_confidence' || preTaggedReason === 'row_count_mismatch') {
    return { status: 'needs_review', reviewReason: preTaggedReason as ReviewReason };
  }

  // Every row still needs a vendor match — we always want to know who was paid.
  if (!vendorCode) {
    return { status: 'needs_review', reviewReason: 'vendor_unmatched' };
  }
  // PAYMENT rows don't need a GL code (see glMapper.ts) — vendor match alone approves them.
  if (!glCode && documentCategory !== 'PAYMENT') {
    return { status: 'needs_review', reviewReason: 'gl_unmatched' };
  }

  return { status: 'approved', reviewReason: null };
}
