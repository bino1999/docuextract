import { z } from 'zod';
import LlamaCloud from '@llamaindex/llama-cloud';
import * as fs from 'node:fs';
import type { RawRow, DocumentCategory } from '@docuextract/types';
import { MOCK_EXTRACTION_ROWS } from './llamaExtractMock.js';

// ─── Config from environment ──────────────────────────────────────────────────
// LLAMA_CLOUD_API_KEY  — required, your LlamaCloud API key
// LLAMA_EXTRACT_TIER   — optional, defaults to "agentic" (cost_effective | agentic)
// MOCK_EXTRACTION      — optional, set to "true" to bypass LlamaCloud entirely

function getRequiredEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required environment variable: ${key}`);
  return value;
}

function getTier(): 'cost_effective' | 'agentic' {
  return process.env.LLAMA_EXTRACT_TIER === 'cost_effective' ? 'cost_effective' : 'agentic';
}

// ─── Extraction schema ─────────────────────────────────────────────────────────
// Every .describe() below carries the business rules that used to live in the
// single Gemini prompt (apps/extraction/src/gemini.ts's EXTRACTION_PROMPT).

const TransactionRowSchema = z.object({
  vendorNameRaw: z
    .string()
    .describe(
      'Vendor company name exactly as shown in the page header/letterhead. Each page or ' +
        'section starts with a vendor letterhead — carry that vendor name for ALL rows on ' +
        'that page/section until a new vendor header appears, even across page breaks.',
    ),
  documentCategory: z
    .enum(['SOA', 'INVOICE', 'CN', 'PAYMENT'])
    .describe(
      'SOA = a line from a Statement of Account (Date/DocNo/Debit/Credit columns). ' +
        'INVOICE = a standalone invoice document. ' +
        'CN = a standalone credit note, OR a credit note line within an SOA. ' +
        "PAYMENT = a payment receipt line (RV, OR, RC type, Direct Debit, receipt).",
    ),
  documentDescription: z
    .string()
    .describe(
      'Full description text from the transaction line. Do NOT output rows for: ' +
        '"Balance B/F", "Balance Forward", "Brought Forward", "Opening/Closing Balance"; ' +
        'aging analysis rows ("Current", "0-30 days", "31-60 days", "61-90 days", "> 90 days"); ' +
        'Grand Total/Subtotal/Total rows; rows where both debit and credit are zero or empty; ' +
        'TIN, UUID, IRBM validation fields from e-Invoices (metadata, not transactions). ' +
        'Ignore handwritten annotations, pen-written dates/amounts, tick marks, rubber stamps, ' +
        'and the running balance column entirely — never treat the running balance as debit/credit.',
    ),
  invoiceNumber: z.string().optional().describe('Invoice or document reference number.'),
  cnNumber: z.string().optional().describe('Credit note reference number — only for CN entries.'),
  date: z.string().describe('Transaction date, normalised to YYYY-MM-DD.'),
  debit: z
    .number()
    .optional()
    .describe(
      'Positive number, no currency symbol. Single-amount-column statements: if the line ' +
        'reads as invoice/outstanding, treat the amount as debit.',
    ),
  credit: z
    .number()
    .optional()
    .describe(
      'Positive number, no currency symbol. Single-amount-column statements: if the line ' +
        'reads as payment/credit, treat the amount as credit.',
    ),
  pageNumber: z.number().describe('PDF page number (1-indexed) where this row appears.'),
  lineItemsCount: z
    .number()
    .optional()
    .describe('Estimated total transaction row count for this vendor\'s section — used to detect truncated extraction.'),
  confidence: z.number().min(0).max(1).describe('Your confidence 0.0-1.0 that this extraction is correct.'),
  extractionRemarks: z
    .string()
    .optional()
    .describe(
      'Notes about ambiguous fields or unusual formatting. Special cases: Focus Point e-Invoices ' +
        '(INR/CNR prefix) — extract document code, date, description, amount per line item. ' +
        'ILT Optics multi-page statements (100+ rows) — extract ALL rows, do not stop early.',
    ),
});

const StatementSchema = z.object({
  companyName: z.string().optional().describe('Client company receiving the statements, e.g. "MCT VISION SDN BHD".'),
  transactions: z
    .array(TransactionRowSchema)
    .describe(
      'Every transaction line item from every page of the document. This PDF may contain ' +
        'statements from MULTIPLE vendors — each page or section may belong to a different vendor.',
    ),
});

type ExtractedStatement = z.infer<typeof StatementSchema>;

// ─── Main export ──────────────────────────────────────────────────────────────

export async function extractFromPDF(
  filePath: string,
  originalFilename: string,
  outletCode: string,
): Promise<RawRow[]> {
  // ─── Mock mode: bypass LlamaCloud entirely ───────────────────────────────
  if (process.env.MOCK_EXTRACTION === 'true') {
    console.log(`[LlamaExtract] MOCK MODE — returning fixture rows for "${originalFilename}" (set MOCK_EXTRACTION=false to use real API)`);
    return MOCK_EXTRACTION_ROWS.map((row) => ({ ...row, outletCode, fileName: originalFilename }));
  }
  // ─────────────────────────────────────────────────────────────────────────

  const apiKey = getRequiredEnv('LLAMA_CLOUD_API_KEY');
  const tier = getTier();
  console.log(`[LlamaExtract] Tier: ${tier} | File: ${originalFilename}`);

  const client = new LlamaCloud({ apiKey });

  const fileObj = await client.files.create({
    file: fs.createReadStream(filePath),
    purpose: 'extract',
  });

  // run() = create() + waitForCompletion() in one call; throws PollingTimeoutError
  // or PollingError if the job times out, fails, or is cancelled.
  //
  // extraction_target is 'per_page' rather than 'per_doc': a single per_doc call
  // asks the model for one JSON object covering the entire document, and on long
  // multi-vendor bundles (many pages, many distinct statements) it reliably stops
  // after fully transcribing the first section instead of continuing through the
  // rest. Running one extraction pass per page avoids that single-shot cliff.
  const job = await client.extract.run(
    {
      file_input: fileObj.id,
      configuration: {
        // The SDK's data_schema type is a loose structural type; z.toJSONSchema()'s
        // output is a real JSON Schema object and satisfies it at runtime.
        data_schema: z.toJSONSchema(StatementSchema) as any,
        extraction_target: 'per_page',
        tier,
      },
    },
    { verbose: true },
  );

  const pageResults = (
    Array.isArray(job.extract_result) ? job.extract_result : [job.extract_result]
  ) as ExtractedStatement[];

  const companyName =
    pageResults.find((page) => page?.companyName)?.companyName || 'MCT VISION SDN BHD';

  return pageResults.flatMap((page, pageIndex) =>
    (page?.transactions ?? []).map((row) => ({
      companyName,
      outletCode,
      documentCategory: row.documentCategory as DocumentCategory,
      documentType: row.documentCategory,
      documentDescription: row.documentDescription,
      invoiceNumber: row.invoiceNumber,
      cnNumber: row.cnNumber,
      date: row.date,
      debit: row.debit,
      credit: row.credit,
      vendorNameRaw: row.vendorNameRaw,
      // Trust the page's position in the array over the model's own guess —
      // per-page extraction only sees one page at a time and can't reliably
      // report its absolute position in the document.
      pageNumber: pageIndex + 1,
      lineItemsCount: row.lineItemsCount,
      confidence: row.confidence,
      extractionRemarks: row.extractionRemarks,
      fileName: originalFilename,
    })),
  );
}
