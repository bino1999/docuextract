import { FastifyInstance } from 'fastify';
import { authenticate } from '../middleware/auth.js';
import { prisma } from '@docuextract/db';
import type { JwtPayload } from '@docuextract/types';
import ExcelJS from 'exceljs';

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
}

// The frontend sends cleared override fields as null (and schema validation can
// coerce that to ''). Both mean "not set" for these optional columns — collapse
// them to null so Prisma never receives an empty string for an enum/text field.
function blankToNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[\s_]/g, '');
}

function keywordsOverlap(a: string, b: string): boolean {
  const upperA = a.toUpperCase();
  const upperB = b.toUpperCase();
  return upperA.includes(upperB) || upperB.includes(upperA);
}

const DOCUMENT_CATEGORIES = ['SOA', 'INVOICE', 'CN', 'PAYMENT'] as const;
type DocumentCategoryValue = (typeof DOCUMENT_CATEGORIES)[number];

function isValidDocumentCategory(value: unknown): value is DocumentCategoryValue {
  return typeof value === 'string' && (DOCUMENT_CATEGORIES as readonly string[]).includes(value);
}

interface ParsedGLRow {
  glCode: string;
  glLabel: string;
  keywords: string[];
  vendorCodeOverride: string | null;
  documentCategoryOverride: DocumentCategoryValue | null;
  outletOverride: string | null;
  invoiceNumberPrefixOverride: string | null;
}

// GL rules match a transaction's vendorCode by exact string equality, so a
// vendorCodeOverride that isn't a real vendor code for this client is a dead
// rule that silently never fires. Reject it at write time.
async function vendorCodeExists(clientId: string, vendorCode: string): Promise<boolean> {
  const match = await prisma.vendorMaster.findFirst({
    where: { clientId, vendorCode },
    select: { id: true },
  });
  return match !== null;
}

async function nextSortOrder(clientId: string): Promise<number> {
  const result = await prisma.chartOfAccount.aggregate({
    where: { clientId },
    _max: { sortOrder: true },
  });
  return (result._max.sortOrder ?? -1) + 1;
}

export async function chartOfAccountsRoutes(fastify: FastifyInstance) {
  // GET /clients/:clientId/gl-codes — list GL rules for a client, in matching-priority order
  fastify.get('/clients/:clientId/gl-codes', {
    preHandler: authenticate,
    schema: {
      tags: ['GL Codes'],
      summary: 'List GL account rules for a client, ordered by matching priority',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId'],
        properties: { clientId: { type: 'string' } },
      },
      response: {
        200: { type: 'array', items: { type: 'object', additionalProperties: true } },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const { clientId } = request.params as { clientId: string };
    const glCodes = await prisma.chartOfAccount.findMany({
      where: { clientId },
      orderBy: { sortOrder: 'asc' },
    });
    return glCodes;
  });

  // POST /clients/:clientId/gl-codes — create a GL rule
  fastify.post('/clients/:clientId/gl-codes', {
    preHandler: authenticate,
    schema: {
      tags: ['GL Codes'],
      summary: 'Create a GL account rule',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId'],
        properties: { clientId: { type: 'string' } },
      },
      body: {
        type: 'object',
        required: ['glCode', 'glLabel'],
        properties: {
          glCode: { type: 'string', minLength: 1 },
          glLabel: { type: 'string', minLength: 1 },
          keywords: { type: 'array', items: { type: 'string' } },
          vendorCodeOverride: { type: ['string', 'null'] },
          documentCategoryOverride: { type: ['string', 'null'], enum: ['SOA', 'INVOICE', 'CN', 'PAYMENT', null] },
          outletOverride: { type: ['string', 'null'] },
          invoiceNumberPrefixOverride: { type: ['string', 'null'] },
        },
      },
      response: {
        201: { type: 'object', additionalProperties: true },
        400: { $ref: 'ErrorResponse#' },
        403: { $ref: 'ErrorResponse#' },
        409: { $ref: 'ErrorResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const jwtUser = request.user as JwtPayload;

    const { clientId } = request.params as { clientId: string };
    const body = request.body as {
      glCode: string;
      glLabel: string;
      keywords?: string[];
      vendorCodeOverride?: string | null;
      documentCategoryOverride?: string | null;
      outletOverride?: string | null;
      invoiceNumberPrefixOverride?: string | null;
    };

    if (!body.glCode || !body.glLabel) {
      return reply.status(400).send({ error: 'glCode and glLabel are required' });
    }
    if (body.documentCategoryOverride != null && !isValidDocumentCategory(body.documentCategoryOverride)) {
      return reply.status(400).send({ error: 'documentCategoryOverride must be one of SOA, INVOICE, CN, PAYMENT' });
    }
    if (body.documentCategoryOverride && !body.vendorCodeOverride) {
      return reply.status(400).send({ error: 'documentCategoryOverride can only be set together with vendorCodeOverride — it narrows that vendor\'s rule to one document type, it does not stand alone' });
    }
    if (body.outletOverride && !body.vendorCodeOverride) {
      return reply.status(400).send({ error: 'outletOverride can only be set together with vendorCodeOverride — it narrows that vendor\'s rule to one outlet, it does not stand alone' });
    }
    if (body.invoiceNumberPrefixOverride && !body.vendorCodeOverride) {
      return reply.status(400).send({ error: 'invoiceNumberPrefixOverride can only be set together with vendorCodeOverride — it narrows that vendor\'s rule to invoice numbers starting with this prefix, it does not stand alone' });
    }

    const vendorCodeOverride = blankToNull(body.vendorCodeOverride);
    if (vendorCodeOverride && !(await vendorCodeExists(clientId, vendorCodeOverride))) {
      return reply.status(400).send({ error: `vendorCodeOverride '${vendorCodeOverride}' is not a vendor code for this client — add the vendor first` });
    }

    // The DB-level unique constraint allows two rows for the same vendor to both
    // have documentCategoryOverride: null (Postgres treats NULL as distinct from
    // NULL), so a duplicate "vendor default" row has to be caught here instead.
    // Scoped by outletOverride and invoiceNumberPrefixOverride too, so a vendor
    // can have a true catch-all default (neither set) plus one or more
    // outlet-narrowed and/or prefix-narrowed rules, all without colliding.
    if (body.vendorCodeOverride && !body.documentCategoryOverride) {
      const outletOverride = body.outletOverride?.trim() || null;
      const invoiceNumberPrefixOverride = body.invoiceNumberPrefixOverride?.trim() || null;
      const existingDefault = await prisma.chartOfAccount.findFirst({
        where: { clientId, vendorCodeOverride: body.vendorCodeOverride, documentCategoryOverride: null, outletOverride, invoiceNumberPrefixOverride },
      });
      if (existingDefault) {
        return reply.status(409).send({ error: `vendorCodeOverride '${body.vendorCodeOverride}'${outletOverride ? ` + outlet '${outletOverride}'` : ''}${invoiceNumberPrefixOverride ? ` + invoice prefix '${invoiceNumberPrefixOverride}'` : ''} already has a rule (glCode ${existingDefault.glCode}) for this client` });
      }
    }

    try {
      const sortOrder = await nextSortOrder(clientId);
      const rule = await prisma.chartOfAccount.create({
        data: {
          clientId,
          glCode: body.glCode,
          glLabel: body.glLabel,
          keywords: body.keywords ?? [],
          vendorCodeOverride: blankToNull(body.vendorCodeOverride),
          documentCategoryOverride: blankToNull(body.documentCategoryOverride) as DocumentCategoryValue | null,
          outletOverride: blankToNull(body.outletOverride),
          invoiceNumberPrefixOverride: blankToNull(body.invoiceNumberPrefixOverride),
          sortOrder,
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: jwtUser.id,
          userEmail: jwtUser.email,
          action: 'create_gl_code',
          detail: `${rule.glCode} — ${rule.glLabel}`,
        },
      });

      return reply.status(201).send(rule);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return reply.status(409).send({ error: 'this vendorCodeOverride + documentCategoryOverride combination already exists for this client' });
      }
      throw error;
    }
  });

  // PUT /clients/:clientId/gl-codes/:glId — update a GL rule
  fastify.put('/clients/:clientId/gl-codes/:glId', {
    preHandler: authenticate,
    schema: {
      tags: ['GL Codes'],
      summary: 'Update a GL account rule',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId', 'glId'],
        properties: {
          clientId: { type: 'string' },
          glId: { type: 'string', format: 'uuid' },
        },
      },
      body: {
        type: 'object',
        required: ['glCode', 'glLabel'],
        properties: {
          glCode: { type: 'string', minLength: 1 },
          glLabel: { type: 'string', minLength: 1 },
          keywords: { type: 'array', items: { type: 'string' } },
          vendorCodeOverride: { type: ['string', 'null'] },
          documentCategoryOverride: { type: ['string', 'null'], enum: ['SOA', 'INVOICE', 'CN', 'PAYMENT', null] },
          outletOverride: { type: ['string', 'null'] },
          invoiceNumberPrefixOverride: { type: ['string', 'null'] },
        },
      },
      response: {
        200: { type: 'object', additionalProperties: true },
        400: { $ref: 'ErrorResponse#' },
        403: { $ref: 'ErrorResponse#' },
        404: { $ref: 'ErrorResponse#' },
        409: { $ref: 'ErrorResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const jwtUser = request.user as JwtPayload;

    const { clientId, glId } = request.params as { clientId: string; glId: string };
    const body = request.body as {
      glCode: string;
      glLabel: string;
      keywords?: string[];
      vendorCodeOverride?: string | null;
      documentCategoryOverride?: string | null;
      outletOverride?: string | null;
      invoiceNumberPrefixOverride?: string | null;
    };

    if (!body.glCode || !body.glLabel) {
      return reply.status(400).send({ error: 'glCode and glLabel are required' });
    }
    if (body.documentCategoryOverride != null && !isValidDocumentCategory(body.documentCategoryOverride)) {
      return reply.status(400).send({ error: 'documentCategoryOverride must be one of SOA, INVOICE, CN, PAYMENT' });
    }
    if (body.documentCategoryOverride && !body.vendorCodeOverride) {
      return reply.status(400).send({ error: 'documentCategoryOverride can only be set together with vendorCodeOverride — it narrows that vendor\'s rule to one document type, it does not stand alone' });
    }
    if (body.outletOverride && !body.vendorCodeOverride) {
      return reply.status(400).send({ error: 'outletOverride can only be set together with vendorCodeOverride — it narrows that vendor\'s rule to one outlet, it does not stand alone' });
    }
    if (body.invoiceNumberPrefixOverride && !body.vendorCodeOverride) {
      return reply.status(400).send({ error: 'invoiceNumberPrefixOverride can only be set together with vendorCodeOverride — it narrows that vendor\'s rule to invoice numbers starting with this prefix, it does not stand alone' });
    }

    const existing = await prisma.chartOfAccount.findFirst({ where: { id: glId, clientId } });
    if (!existing) {
      return reply.status(404).send({ error: 'GL rule not found' });
    }

    const vendorCodeOverride = blankToNull(body.vendorCodeOverride);
    if (vendorCodeOverride && !(await vendorCodeExists(clientId, vendorCodeOverride))) {
      return reply.status(400).send({ error: `vendorCodeOverride '${vendorCodeOverride}' is not a vendor code for this client — add the vendor first` });
    }

    if (body.vendorCodeOverride && !body.documentCategoryOverride) {
      const outletOverride = body.outletOverride?.trim() || null;
      const invoiceNumberPrefixOverride = body.invoiceNumberPrefixOverride?.trim() || null;
      const existingDefault = await prisma.chartOfAccount.findFirst({
        where: { clientId, vendorCodeOverride: body.vendorCodeOverride, documentCategoryOverride: null, outletOverride, invoiceNumberPrefixOverride, id: { not: glId } },
      });
      if (existingDefault) {
        return reply.status(409).send({ error: `vendorCodeOverride '${body.vendorCodeOverride}'${outletOverride ? ` + outlet '${outletOverride}'` : ''}${invoiceNumberPrefixOverride ? ` + invoice prefix '${invoiceNumberPrefixOverride}'` : ''} already has a rule (glCode ${existingDefault.glCode}) for this client` });
      }
    }

    try {
      const rule = await prisma.chartOfAccount.update({
        where: { id: glId },
        data: {
          glCode: body.glCode,
          glLabel: body.glLabel,
          keywords: body.keywords ?? [],
          vendorCodeOverride: blankToNull(body.vendorCodeOverride),
          documentCategoryOverride: blankToNull(body.documentCategoryOverride) as DocumentCategoryValue | null,
          outletOverride: blankToNull(body.outletOverride),
          invoiceNumberPrefixOverride: blankToNull(body.invoiceNumberPrefixOverride),
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: jwtUser.id,
          userEmail: jwtUser.email,
          action: 'update_gl_code',
          detail: `${rule.glCode} — ${rule.glLabel}`,
        },
      });

      return rule;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return reply.status(409).send({ error: 'this vendorCodeOverride + documentCategoryOverride combination already exists for this client' });
      }
      throw error;
    }
  });

  // DELETE /clients/:clientId/gl-codes/:glId — remove a GL rule
  fastify.delete('/clients/:clientId/gl-codes/:glId', {
    preHandler: authenticate,
    schema: {
      tags: ['GL Codes'],
      summary: 'Delete a GL account rule',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId', 'glId'],
        properties: {
          clientId: { type: 'string' },
          glId: { type: 'string', format: 'uuid' },
        },
      },
      response: {
        200: { type: 'object', properties: { glId: { type: 'string' } } },
        403: { $ref: 'ErrorResponse#' },
        404: { $ref: 'ErrorResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const jwtUser = request.user as JwtPayload;

    const { clientId, glId } = request.params as { clientId: string; glId: string };
    const existing = await prisma.chartOfAccount.findFirst({ where: { id: glId, clientId } });
    if (!existing) {
      return reply.status(404).send({ error: 'GL rule not found' });
    }

    await prisma.chartOfAccount.delete({ where: { id: glId } });

    await prisma.auditLog.create({
      data: {
        userId: jwtUser.id,
        userEmail: jwtUser.email,
        action: 'delete_gl_code',
        detail: `${existing.glCode} — ${existing.glLabel}`,
      },
    });

    return { glId };
  });

  // POST /clients/:clientId/gl-codes/reorder — set the matching-priority order
  fastify.post('/clients/:clientId/gl-codes/reorder', {
    preHandler: authenticate,
    schema: {
      tags: ['GL Codes'],
      summary: 'Reorder GL account rules by matching priority',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId'],
        properties: { clientId: { type: 'string' } },
      },
      body: {
        type: 'object',
        required: ['orderedIds'],
        properties: {
          orderedIds: { type: 'array', items: { type: 'string' } },
        },
      },
      response: {
        200: { type: 'object', properties: { updatedCount: { type: 'integer' } } },
        400: { $ref: 'ErrorResponse#' },
        403: { $ref: 'ErrorResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const jwtUser = request.user as JwtPayload;

    const { clientId } = request.params as { clientId: string };
    const { orderedIds } = request.body as { orderedIds: string[] };

    const existingRules = await prisma.chartOfAccount.findMany({
      where: { clientId },
      select: { id: true },
    });
    const existingIds = new Set(existingRules.map((r) => r.id));
    const providedIds = new Set(orderedIds);

    const mismatched =
      orderedIds.length !== existingIds.size ||
      orderedIds.some((id) => !existingIds.has(id)) ||
      [...existingIds].some((id) => !providedIds.has(id));

    if (mismatched) {
      return reply.status(400).send({ error: 'orderedIds must contain exactly the set of GL rule ids for this client' });
    }

    for (let i = 0; i < orderedIds.length; i++) {
      await prisma.chartOfAccount.update({ where: { id: orderedIds[i] }, data: { sortOrder: i } });
    }

    await prisma.auditLog.create({
      data: {
        userId: jwtUser.id,
        userEmail: jwtUser.email,
        action: 'reorder_gl_codes',
        detail: clientId,
      },
    });

    return { updatedCount: orderedIds.length };
  });

  // GET /clients/:clientId/gl-codes/export — download the GL account rules as .xlsx
  fastify.get('/clients/:clientId/gl-codes/export', {
    preHandler: authenticate,
    schema: {
      tags: ['GL Codes'],
      summary: 'Download the GL account rules as an .xlsx file',
      description:
        'Columns mirror the bulk-upload template (glCode, glLabel, keywords, vendorCodeOverride, ' +
        'documentCategory, outletOverride, invoiceNumberPrefixOverride) so the downloaded file can ' +
        'be edited and re-imported via bulk-upload.',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId'],
        properties: { clientId: { type: 'string' } },
      },
      response: {
        200: { type: 'string', format: 'binary', description: 'Excel file — save as .xlsx' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const jwtUser = request.user as JwtPayload;
    const { clientId } = request.params as { clientId: string };

    const rules = await prisma.chartOfAccount.findMany({
      where: { clientId },
      orderBy: { sortOrder: 'asc' },
    });

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Account Codes');
    sheet.columns = [
      { header: 'glCode', key: 'glCode', width: 14 },
      { header: 'glLabel', key: 'glLabel', width: 30 },
      { header: 'keywords', key: 'keywords', width: 30 },
      { header: 'vendorCodeOverride', key: 'vendorCodeOverride', width: 20 },
      { header: 'documentCategory', key: 'documentCategory', width: 16 },
      { header: 'outletOverride', key: 'outletOverride', width: 14 },
      { header: 'invoiceNumberPrefixOverride', key: 'invoiceNumberPrefixOverride', width: 26 },
    ];

    for (const rule of rules) {
      sheet.addRow({
        glCode: rule.glCode,
        glLabel: rule.glLabel,
        keywords: (rule.keywords ?? []).join(', '),
        vendorCodeOverride: rule.vendorCodeOverride ?? '',
        documentCategory: rule.documentCategoryOverride ?? '',
        outletOverride: rule.outletOverride ?? '',
        invoiceNumberPrefixOverride: rule.invoiceNumberPrefixOverride ?? '',
      });
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const filename = `account_codes_${clientId}_${new Date().toISOString().split('T')[0]}.xlsx`;

    await prisma.auditLog.create({
      data: {
        userId: jwtUser.id,
        userEmail: jwtUser.email,
        action: 'export_gl_codes',
        detail: `${rules.length} rows`,
      },
    });

    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return reply.send(Buffer.from(buffer));
  });

  // POST /clients/:clientId/gl-codes/bulk-upload — bulk-create GL rules from an .xlsx file
  fastify.post('/clients/:clientId/gl-codes/bulk-upload', {
    preHandler: authenticate,
    schema: {
      tags: ['GL Codes'],
      summary: 'Bulk upload GL account rules from an .xlsx file',
      description:
        'Send as `multipart/form-data`. The `file` field must be a `.xlsx` file with a header ' +
        'row and columns: glCode, glLabel, keywords (optional, comma-separated), ' +
        'vendorCodeOverride (optional), documentCategory (optional, one of SOA/INVOICE/CN/PAYMENT ' +
        '— only valid together with vendorCodeOverride, narrows that vendor\'s rule to one ' +
        'document type), outletOverride (optional, only valid together with vendorCodeOverride), ' +
        'invoiceNumberPrefixOverride (optional, only valid together with vendorCodeOverride — ' +
        'narrows that vendor\'s rule to invoice numbers starting with this prefix).',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId'],
        properties: { clientId: { type: 'string' } },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            totalRows: { type: 'integer' },
            insertedCount: { type: 'integer' },
            errors: { type: 'array', items: { type: 'object', additionalProperties: true } },
            warnings: { type: 'array', items: { type: 'object', additionalProperties: true } },
          },
        },
        400: { $ref: 'ErrorResponse#' },
        403: { $ref: 'ErrorResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const jwtUser = request.user as JwtPayload;

    const { clientId } = request.params as { clientId: string };

    const data = await request.file();
    if (!data) {
      return reply.status(400).send({ error: 'No file uploaded' });
    }
    if (!data.filename.toLowerCase().endsWith('.xlsx')) {
      return reply.status(400).send({ error: 'Only .xlsx files are accepted' });
    }

    const buffer = await data.toBuffer();
    const workbook = new ExcelJS.Workbook();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await workbook.xlsx.load(buffer as any);
    const sheet = workbook.worksheets[0];
    if (!sheet) {
      return reply.status(400).send({ error: 'Workbook has no worksheets' });
    }

    const headerRow = sheet.getRow(1);
    const columnIndex: Record<string, number> = {};
    headerRow.eachCell((cell, colNumber) => {
      columnIndex[normalizeHeader(String(cell.value ?? ''))] = colNumber;
    });

    const requiredHeaders = ['glcode', 'gllabel'];
    const missingHeaders = requiredHeaders.filter((h) => !(h in columnIndex));
    if (missingHeaders.length > 0) {
      return reply.status(400).send({ error: `Missing required column(s): ${missingHeaders.join(', ')}` });
    }

    const existingRules = await prisma.chartOfAccount.findMany({
      where: { clientId },
      select: { glCode: true, glLabel: true, keywords: true, vendorCodeOverride: true, documentCategoryOverride: true, outletOverride: true, invoiceNumberPrefixOverride: true },
    });
    // Keyed by `${vendorCode}::${category ?? 'DEFAULT'}::${outlet ?? 'ANY'}::${prefix ?? 'ANY'}`
    // so a vendor can have a default row, category-narrowed rules,
    // outlet-narrowed rules, and prefix-narrowed rules all at once without
    // colliding with each other.
    const existingVendorRules = new Set(
      existingRules
        .filter((r) => r.vendorCodeOverride)
        .map((r) => `${r.vendorCodeOverride}::${r.documentCategoryOverride ?? 'DEFAULT'}::${r.outletOverride ?? 'ANY'}::${r.invoiceNumberPrefixOverride ?? 'ANY'}`),
    );
    const seenVendorRulesInFile = new Set<string>();

    // A vendorCodeOverride must name a real vendor for this client, or the rule
    // silently never matches anything (see vendorCodeExists above).
    const clientVendorCodes = new Set(
      (await prisma.vendorMaster.findMany({ where: { clientId }, select: { vendorCode: true } })).map((v) => v.vendorCode),
    );

    const errors: { row: number; reason: string }[] = [];
    const warnings: { row: number; reason: string }[] = [];
    const validRows: ParsedGLRow[] = [];

    const totalRows = sheet.rowCount - 1;
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber++) {
      const row = sheet.getRow(rowNumber);
      if (row.actualCellCount === 0) continue;

      const glCode = String(row.getCell(columnIndex.glcode).value ?? '').trim();
      const glLabel = String(row.getCell(columnIndex.gllabel).value ?? '').trim();
      const keywordsRaw = columnIndex.keywords
        ? String(row.getCell(columnIndex.keywords).value ?? '').trim()
        : '';
      const vendorCodeOverrideRaw = columnIndex.vendorcodeoverride
        ? String(row.getCell(columnIndex.vendorcodeoverride).value ?? '').trim()
        : '';
      const documentCategoryRaw = columnIndex.documentcategory
        ? String(row.getCell(columnIndex.documentcategory).value ?? '').trim().toUpperCase()
        : '';
      const outletOverrideRaw = columnIndex.outletoverride
        ? String(row.getCell(columnIndex.outletoverride).value ?? '').trim()
        : '';
      const invoiceNumberPrefixOverrideRaw = columnIndex.invoicenumberprefixoverride
        ? String(row.getCell(columnIndex.invoicenumberprefixoverride).value ?? '').trim()
        : '';

      if (!glCode || !glLabel) {
        errors.push({ row: rowNumber, reason: 'missing glCode or glLabel' });
        continue;
      }

      if (documentCategoryRaw && !isValidDocumentCategory(documentCategoryRaw)) {
        errors.push({ row: rowNumber, reason: `documentCategory '${documentCategoryRaw}' must be one of SOA, INVOICE, CN, PAYMENT` });
        continue;
      }
      const vendorCodeOverride = vendorCodeOverrideRaw || null;
      const documentCategoryOverride = documentCategoryRaw ? (documentCategoryRaw as DocumentCategoryValue) : null;
      const outletOverride = outletOverrideRaw || null;
      const invoiceNumberPrefixOverride = invoiceNumberPrefixOverrideRaw || null;
      if (documentCategoryOverride && !vendorCodeOverride) {
        errors.push({ row: rowNumber, reason: 'documentCategory can only be set together with vendorCodeOverride' });
        continue;
      }
      if (outletOverride && !vendorCodeOverride) {
        errors.push({ row: rowNumber, reason: 'outletOverride can only be set together with vendorCodeOverride' });
        continue;
      }
      if (invoiceNumberPrefixOverride && !vendorCodeOverride) {
        errors.push({ row: rowNumber, reason: 'invoiceNumberPrefixOverride can only be set together with vendorCodeOverride' });
        continue;
      }

      if (vendorCodeOverride) {
        if (!clientVendorCodes.has(vendorCodeOverride)) {
          errors.push({ row: rowNumber, reason: `vendorCodeOverride '${vendorCodeOverride}' is not a vendor code for this client — add the vendor first` });
          continue;
        }
        const vendorRuleKey = `${vendorCodeOverride}::${documentCategoryOverride ?? 'DEFAULT'}::${outletOverride ?? 'ANY'}::${invoiceNumberPrefixOverride ?? 'ANY'}`;
        if (seenVendorRulesInFile.has(vendorRuleKey)) {
          errors.push({ row: rowNumber, reason: `duplicate rule for vendorCodeOverride '${vendorCodeOverride}'${documentCategoryOverride ? ` + ${documentCategoryOverride}` : ''}${outletOverride ? ` + outlet ${outletOverride}` : ''}${invoiceNumberPrefixOverride ? ` + invoice prefix ${invoiceNumberPrefixOverride}` : ''} within file` });
          continue;
        }
        if (existingVendorRules.has(vendorRuleKey)) {
          errors.push({ row: rowNumber, reason: `vendorCodeOverride '${vendorCodeOverride}'${documentCategoryOverride ? ` + ${documentCategoryOverride}` : ''}${outletOverride ? ` + outlet ${outletOverride}` : ''}${invoiceNumberPrefixOverride ? ` + invoice prefix ${invoiceNumberPrefixOverride}` : ''} already assigned for this client` });
          continue;
        }
      }

      const keywords = keywordsRaw ? keywordsRaw.split(',').map((k) => k.trim()).filter(Boolean) : [];

      for (const kw of keywords) {
        const overlapExisting = existingRules.find((r) => r.keywords.some((existingKw) => keywordsOverlap(kw, existingKw)));
        if (overlapExisting) {
          warnings.push({
            row: rowNumber,
            reason: `keyword '${kw}' overlaps with existing rule for glCode ${overlapExisting.glCode} — check sortOrder priority after upload`,
          });
        }
        const overlapInFile = validRows.find((r) => r.keywords.some((seenKw) => keywordsOverlap(kw, seenKw)));
        if (overlapInFile) {
          warnings.push({
            row: rowNumber,
            reason: `keyword '${kw}' overlaps with another row in this file (glCode ${overlapInFile.glCode})`,
          });
        }
      }

      if (vendorCodeOverride) seenVendorRulesInFile.add(`${vendorCodeOverride}::${documentCategoryOverride ?? 'DEFAULT'}::${outletOverride ?? 'ANY'}::${invoiceNumberPrefixOverride ?? 'ANY'}`);
      validRows.push({ glCode, glLabel, keywords, vendorCodeOverride, documentCategoryOverride, outletOverride, invoiceNumberPrefixOverride });
    }

    let insertedCount = 0;
    if (validRows.length > 0) {
      const startSortOrder = await nextSortOrder(clientId);
      const result = await prisma.chartOfAccount.createMany({
        data: validRows.map((row, i) => ({ ...row, clientId, sortOrder: startSortOrder + i })),
        skipDuplicates: true,
      });
      insertedCount = result.count;
    }

    await prisma.auditLog.create({
      data: {
        userId: jwtUser.id,
        userEmail: jwtUser.email,
        action: 'bulk_upload_gl_codes',
        detail: `${insertedCount}/${totalRows} rows from ${data.filename}`,
      },
    });

    return { totalRows, insertedCount, errors, warnings };
  });
}
