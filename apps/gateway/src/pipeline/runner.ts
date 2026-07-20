import { prisma } from '@docuextract/db';
import * as fs from 'node:fs';
import { extractFromPDF } from './llamaExtract.js';
import { cleanupRows, checkRowCountMismatch } from './cleanup.js';
import { buildFuseIndex, matchVendor } from './vendorMatcher.js';
import { disambiguateFocusPoint } from './specialRules.js';
import { assignGLCode } from './glMapper.js';
import { routeRow } from './router.js';

// ─── In-process job runner ──────────────────────────────────────────────────
// Replaces BullMQ + Redis: a single-flight FIFO queue running in this process.
// Only one job's extract→enrich pipeline runs at a time, mirroring the old
// extraction worker's concurrency:1 (protects LlamaCloud API quota).

const EXTRACT_BATCH_SIZE = 50;
const ENRICH_BATCH_SIZE = 25;
const MAX_ATTEMPTS = 3;
const CONFIDENCE_THRESHOLD = 0.6;

export interface EnqueueParams {
  jobId: string;
  filePath: string;
  outletCode: string;
  originalFilename: string;
}

interface QueuedJob extends EnqueueParams {
  attempt: number;
}

const queue: QueuedJob[] = [];
let processing = false;

export function enqueueJob(params: EnqueueParams): void {
  queue.push({ ...params, attempt: 0 });
  void drainQueue();
}

async function drainQueue(): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    while (queue.length > 0) {
      const job = queue.shift()!;
      await processJob(job);
    }
  } finally {
    processing = false;
  }
}

// ─── Error helpers ────────────────────────────────────────────────────────────

function parseRateLimitError(error: unknown): { is429: true; retryAfterMs: number } | { is429: false } {
  const message = error instanceof Error ? error.message : String(error);

  const is429 =
    message.includes('429') ||
    message.toLowerCase().includes('too many requests') ||
    message.toLowerCase().includes('quota exceeded') ||
    message.toLowerCase().includes('rate limit');

  if (!is429) return { is429: false };

  // Some providers echo a suggested delay in the error body — reuse it if present,
  // otherwise fall back to a fixed 60s cool-down.
  const secondsMatch = message.match(/"retryDelay"\s*:\s*"(\d+)s"/);
  const retryAfterSeconds = secondsMatch ? parseInt(secondsMatch[1], 10) : 60;

  return { is429: true, retryAfterMs: (retryAfterSeconds + 5) * 1000 };
}

// ─── Job processor ────────────────────────────────────────────────────────────

async function processJob(job: QueuedJob): Promise<void> {
  const { jobId, filePath, outletCode, originalFilename } = job;

  console.log(
    `[Pipeline] Starting job ${jobId} (attempt ${job.attempt + 1}/${MAX_ATTEMPTS}) — file: ${originalFilename}`,
  );

  await prisma.job.update({ where: { id: jobId }, data: { status: 'extracting' } });

  try {
    await runExtraction(jobId, filePath, outletCode, originalFilename);
    await runEnrichment(jobId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const rateLimit = parseRateLimitError(error);

    if (rateLimit.is429 && job.attempt + 1 < MAX_ATTEMPTS) {
      console.warn(
        `[Pipeline] Job ${jobId} rate-limited — retrying in ${Math.round(rateLimit.retryAfterMs / 1000)}s ` +
          `(attempt ${job.attempt + 1}/${MAX_ATTEMPTS})`,
      );
      setTimeout(() => {
        queue.push({ ...job, attempt: job.attempt + 1 });
        void drainQueue();
      }, rateLimit.retryAfterMs);
      return;
    }

    console.error(`[Pipeline] Job ${jobId} FAILED: ${message}`);
    await prisma.job.update({
      where: { id: jobId },
      data: {
        status: 'failed',
        errorMessage: rateLimit.is429
          ? `Rate limit exceeded after ${MAX_ATTEMPTS} attempts. Please retry later or upgrade your API quota.`
          : message,
      },
    });
  }
}

// ─── Stage 1: Extraction ──────────────────────────────────────────────────────

async function runExtraction(
  jobId: string,
  filePath: string,
  outletCode: string,
  originalFilename: string,
): Promise<void> {
  console.log(`[Extraction] Calling LlamaExtract for job ${jobId}`);
  const rawRows = await extractFromPDF(filePath, originalFilename, outletCode);
  console.log(`[Extraction] Parsed ${rawRows.length} raw rows`);

  const cleanedRows = cleanupRows(rawRows);
  console.log(`[Extraction] After cleanup: ${cleanedRows.length} rows`);
  const mismatchedVendors = checkRowCountMismatch(cleanedRows, jobId);
  const hasMismatch = mismatchedVendors.size > 0;

  if (hasMismatch) {
    console.warn(
      `[Extraction] Job ${jobId} has row count mismatch for vendors: ${[...mismatchedVendors].join(', ')}`,
    );
  }

  const jobRecord = await prisma.job.findUnique({ where: { id: jobId }, select: { clientId: true } });
  if (!jobRecord) throw new Error(`Job record ${jobId} not found in DB`);

  for (let i = 0; i < cleanedRows.length; i += EXTRACT_BATCH_SIZE) {
    const batch = cleanedRows.slice(i, i + EXTRACT_BATCH_SIZE);

    await prisma.transaction.createMany({
      data: batch.map((row) => {
        const isLowConfidence = row.confidence != null && row.confidence < CONFIDENCE_THRESHOLD;
        const isMismatch = mismatchedVendors.has(row.vendorNameRaw);

        const reviewReason = isLowConfidence
          ? 'low_confidence'
          : isMismatch
            ? 'row_count_mismatch'
            : null;

        return {
          jobId,
          outletCode: row.outletCode,
          pageNumber: row.pageNumber,
          date: new Date(row.date),
          documentDescription: row.documentDescription,
          invoiceNumber: row.invoiceNumber ?? null,
          cnNumber: row.cnNumber ?? null,
          debit: row.debit ?? null,
          credit: row.credit ?? null,
          documentCategory: row.documentCategory,
          documentType: row.documentType,
          vendorNameRaw: row.vendorNameRaw,
          vendorCode: null,
          vendorNameMatched: null,
          glCode: null,
          glLabel: null,
          status: 'raw',
          confidence: row.confidence ?? null,
          extractionRemarks: row.extractionRemarks ?? null,
          reviewReason,
        };
      }),
    });

    console.log(
      `[Extraction] Saved batch ${Math.floor(i / EXTRACT_BATCH_SIZE) + 1}/${Math.ceil(cleanedRows.length / EXTRACT_BATCH_SIZE)} for job ${jobId}`,
    );
  }

  // Delete the uploaded PDF now that all rows are safely in DB
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log(`[Extraction] Deleted uploaded file: ${filePath}`);
    }
  } catch (err) {
    console.warn(`[Extraction] Could not delete file ${filePath}:`, (err as Error).message);
  }

  await prisma.job.update({
    where: { id: jobId },
    data: {
      status: 'enriching',
      totalRows: cleanedRows.length,
      errorMessage: hasMismatch
        ? `Row count mismatch detected for: ${[...mismatchedVendors].join(', ')}`
        : null,
    },
  });

  console.log(`[Extraction] Job ${jobId} extraction complete — ${cleanedRows.length} rows saved`);
}

// ─── Recovery entry point ──────────────────────────────────────────────────────
// Used by recovery.ts for jobs stuck at "enriching" — their PDF has already been
// deleted (extraction succeeded), so only the enrichment stage needs to re-run.

export async function resumeEnrichmentOnly(jobId: string): Promise<void> {
  try {
    await runEnrichment(jobId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[Pipeline] Job ${jobId} FAILED during enrichment resume: ${message}`);
    await prisma.job.update({
      where: { id: jobId },
      data: { status: 'failed', errorMessage: message },
    });
  }
}

// ─── Stage 2: Enrichment ───────────────────────────────────────────────────────

async function runEnrichment(jobId: string): Promise<void> {
  console.log(`[Enrichment] Starting job ${jobId}`);

  const jobRecord = await prisma.job.findUnique({ where: { id: jobId }, select: { clientId: true } });
  if (!jobRecord) throw new Error(`Job record ${jobId} not found in DB`);
  const { clientId } = jobRecord;

  const [vendorMasters, chartOfAccounts] = await Promise.all([
    prisma.vendorMaster.findMany({ where: { clientId } }),
    prisma.chartOfAccount.findMany({ where: { clientId } }),
  ]);

  console.log(
    `[Enrichment] Loaded ${vendorMasters.length} vendors, ${chartOfAccounts.length} GL rules`,
  );

  const fuse = buildFuseIndex(vendorMasters);

  const transactions = await prisma.transaction.findMany({
    where: { jobId, status: 'raw' },
  });

  console.log(`[Enrichment] Processing ${transactions.length} transactions`);

  if (transactions.length === 0) {
    await prisma.job.update({
      where: { id: jobId },
      data: { status: 'complete', completedAt: new Date() },
    });
    return;
  }

  let approvedCount = 0;
  let reviewCount = 0;

  for (let i = 0; i < transactions.length; i += ENRICH_BATCH_SIZE) {
    const batch = transactions.slice(i, i + ENRICH_BATCH_SIZE);
    const updates = [];

    for (const tx of batch) {
      let vendorCode: string | null = null;
      let vendorNameMatched: string | null = null;
      let vendorMatchScore: number | null = null;

      const rawNameUpper = tx.vendorNameRaw.toUpperCase();

      if (rawNameUpper.includes('FOCUS POINT')) {
        const fpCode = disambiguateFocusPoint(tx.documentDescription, tx.invoiceNumber ?? '');
        const fpVendor = vendorMasters.find((v) => v.vendorCode === fpCode);
        if (fpVendor) {
          vendorCode = fpVendor.vendorCode;
          vendorNameMatched = fpVendor.vendorName;
          vendorMatchScore = 1.0;
        }
      } else {
        const match = matchVendor(tx.vendorNameRaw, fuse);
        if (match) {
          vendorCode = match.vendorCode;
          vendorNameMatched = match.vendorNameMatched;
          vendorMatchScore = match.vendorMatchScore;
        }
      }

      const glResult = assignGLCode(vendorCode, tx.documentCategory, tx.documentDescription, chartOfAccounts);
      const routeResult = routeRow(vendorCode, glResult.glCode, tx.confidence, tx.reviewReason);
      const { status, reviewReason } = routeResult;

      if (status === 'approved') approvedCount++;
      else reviewCount++;

      updates.push(
        prisma.transaction.update({
          where: { id: tx.id },
          data: {
            vendorCode,
            vendorNameMatched,
            vendorMatchScore,
            glCode: glResult.glCode,
            glLabel: glResult.glLabel,
            glMatchMethod: glResult.glMatchMethod,
            status,
            reviewReason,
          },
        }),
      );
    }

    await prisma.$transaction(updates);

    console.log(
      `[Enrichment] Batch ${i}–${i + batch.length} done (${approvedCount} approved, ${reviewCount} review so far)`,
    );
  }

  const jobStatus = reviewCount > 0 ? 'pending_review' : 'complete';

  await prisma.job.update({
    where: { id: jobId },
    data: {
      status: jobStatus,
      approvedRows: approvedCount,
      reviewRows: reviewCount,
      completedAt: jobStatus === 'complete' ? new Date() : null,
    },
  });

  console.log(
    `[Enrichment] Job ${jobId} complete — ${approvedCount} approved, ${reviewCount} needs_review → ${jobStatus}`,
  );
}
