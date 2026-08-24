import { FastifyInstance } from 'fastify';
import { authenticate } from '../middleware/auth.js';
import { prisma } from '@docuextract/db';

interface JwtPayload {
  id: string;
  email: string;
  role: string;
}

interface ReviewBody {
  // Vendor / GL (required for approval)
  vendorCode?: string;
  vendorNameMatched?: string;
  glCode?: string;
  glLabel?: string;
  // All other editable fields
  date?: string;
  documentDescription?: string;
  documentType?: string;
  documentCategory?: string;
  invoiceNumber?: string;
  cnNumber?: string;
  debit?: string | null;
  credit?: string | null;
  outletCode?: string;
  pageNumber?: number;
  extractionRemarks?: string;
  reviewNotes?: string;
}

export async function reviewRoutes(fastify: FastifyInstance) {
  // PATCH /jobs/:id/rows/:rowId — reviewer approves or corrects a flagged row
  fastify.patch(
    '/jobs/:id/rows/:rowId',
    {
      preHandler: authenticate,
      schema: {
        tags: ['Review'],
        summary: 'Correct a single transaction row',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id', 'rowId'],
          properties: {
            id: { type: 'string', format: 'uuid', description: 'Job ID' },
            rowId: { type: 'string', format: 'uuid', description: 'Transaction row ID' },
          },
        },
        body: {
          type: 'object',
          properties: {
            vendorCode:          { type: 'string' },
            vendorNameMatched:   { type: 'string' },
            glCode:              { type: 'string' },
            glLabel:             { type: 'string' },
            date:                { type: 'string' },
            documentDescription: { type: 'string' },
            documentType:        { type: 'string' },
            documentCategory:    { type: 'string', enum: ['SOA', 'INVOICE', 'CN', 'PAYMENT'] },
            invoiceNumber:       { type: 'string' },
            cnNumber:            { type: 'string' },
            debit:               { type: ['string', 'null'] },
            credit:              { type: ['string', 'null'] },
            outletCode:          { type: 'string' },
            pageNumber:          { type: 'integer' },
            extractionRemarks:   { type: 'string' },
            reviewNotes:         { type: 'string' },
          },
        },
        response: {
          200: { $ref: 'Transaction#' },
          404: { $ref: 'ErrorResponse#' },
          401: { $ref: 'ErrorResponse#' },
        },
      },
    },
    async (request, reply) => {
      const { id, rowId } = request.params as { id: string; rowId: string };
      const body = request.body as ReviewBody;
      const jwtUser = request.user as JwtPayload;

      // Verify job exists
      const job = await prisma.job.findUnique({ where: { id } });
      if (!job) {
        return reply.status(404).send({ error: 'Job not found' });
      }

      // Verify row belongs to this job
      const row = await prisma.transaction.findFirst({
        where: { id: rowId, jobId: id },
      });
      if (!row) {
        return reply.status(404).send({ error: 'Transaction not found' });
      }

      // Validate: all rows must have both glCode and glLabel — except PAYMENT rows,
      // which settle an already-recorded expense and don't get a fresh GL code.
      const resolvedDocumentCategory = body.documentCategory ?? row.documentCategory;
      const resolvedGlCode = body.glCode ?? row.glCode;
      const resolvedGlLabel = body.glLabel ?? row.glLabel;
      if (resolvedDocumentCategory !== 'PAYMENT' && (!resolvedGlCode || !resolvedGlLabel)) {
        return reply.status(400).send({
          error: 'glCode and glLabel are required',
        });
      }

      // Validate: vendor must be resolved before approving
      const resolvedVendorCode = body.vendorCode ?? row.vendorCode;
      const resolvedVendorName = body.vendorNameMatched ?? row.vendorNameMatched;
      if (!resolvedVendorCode || !resolvedVendorName) {
        return reply.status(400).send({
          error: 'vendorCode and vendorNameMatched are required',
        });
      }

      // Update the row
      const updated = await prisma.transaction.update({
        where: { id: rowId },
        data: {
          // Vendor / GL
          ...(body.vendorCode !== undefined          && { vendorCode: body.vendorCode }),
          ...(body.vendorNameMatched !== undefined   && { vendorNameMatched: body.vendorNameMatched }),
          ...(body.glCode !== undefined              && { glCode: body.glCode }),
          ...(body.glLabel !== undefined             && { glLabel: body.glLabel }),
          // Document fields
          ...(body.date !== undefined                && { date: new Date(body.date) }),
          ...(body.documentDescription !== undefined && { documentDescription: body.documentDescription }),
          ...(body.documentType !== undefined        && { documentType: body.documentType }),
          ...(body.documentCategory !== undefined    && { documentCategory: body.documentCategory as any }),
          ...(body.invoiceNumber !== undefined       && { invoiceNumber: body.invoiceNumber }),
          ...(body.cnNumber !== undefined            && { cnNumber: body.cnNumber }),
          ...(body.debit !== undefined               && { debit: body.debit?.trim() || null }),
          ...(body.credit !== undefined              && { credit: body.credit?.trim() || null }),
          ...(body.outletCode !== undefined          && { outletCode: body.outletCode }),
          ...(body.pageNumber !== undefined          && { pageNumber: body.pageNumber }),
          ...(body.extractionRemarks !== undefined   && { extractionRemarks: body.extractionRemarks }),
          ...(body.reviewNotes !== undefined         && { reviewNotes: body.reviewNotes }),
          glMatchMethod: 'manual',
          status: 'reviewed',
          reviewedById: jwtUser.id,
          reviewedAt: new Date(),
        },
      });

      // Audit log — per-row approve/edit
      const docRef = updated.invoiceNumber || updated.cnNumber || updated.documentDescription
      await prisma.auditLog.create({
        data: {
          userId:    jwtUser.id,
          userEmail: jwtUser.email,
          action:    'approve_row',
          detail:    `${job.originalFilename} — ${docRef}`,
        },
      });

      // Check if all needs_review rows are now resolved
      const pendingCount = await prisma.transaction.count({
        where: { jobId: id, status: 'needs_review' },
      });

      if (pendingCount === 0) {
        // Final integrity guard: ensure no reviewed non-PAYMENT row has null glCode
        // (PAYMENT rows are expected to have a null glCode — see glMapper.ts)
        const invalidCount = await prisma.transaction.count({
          where: {
            jobId: id,
            status: 'reviewed',
            glCode: null,
            documentCategory: { not: 'PAYMENT' },
          },
        });

        if (invalidCount > 0) {
          // Re-flag those rows rather than silently marking the job complete
          await prisma.transaction.updateMany({
            where: {
              jobId: id,
              status: 'reviewed',
              glCode: null,
              documentCategory: { not: 'PAYMENT' },
            },
            data: { status: 'needs_review', reviewReason: 'gl_unmatched' },
          });
          // Job stays pending_review
        } else {
          const reviewedCount = await prisma.transaction.count({
            where: { jobId: id, status: 'reviewed' },
          });
          const approvedCount = await prisma.transaction.count({
            where: { jobId: id, status: 'approved' },
          });

          await prisma.job.update({
            where: { id },
            data: {
              status: 'complete',
              approvedRows: approvedCount + reviewedCount,
              reviewRows: reviewedCount,
              completedAt: new Date(),
            },
          });

          // Audit log — review completed
          await prisma.auditLog.create({
            data: {
              userId:    jwtUser.id,
              userEmail: jwtUser.email,
              action:    'complete_review',
              detail:    job.originalFilename,
            },
          });
        }
      }

      return updated;
    },
  );

  // PUT /jobs/:id/rows/:rowId — manual edit of any row (no approval validation, no status change)
  fastify.put(
    '/jobs/:id/rows/:rowId',
    {
      preHandler: authenticate,
      schema: {
        tags: ['Review'],
        summary: 'Manually edit any transaction row (no status change or approval side effects)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id', 'rowId'],
          properties: {
            id: { type: 'string', format: 'uuid', description: 'Job ID' },
            rowId: { type: 'string', format: 'uuid', description: 'Transaction row ID' },
          },
        },
        body: {
          type: 'object',
          properties: {
            outletCode:          { type: 'string' },
            vendorCode:          { type: 'string' },
            vendorNameMatched:   { type: 'string' },
            vendorNameRaw:       { type: 'string' },
            glCode:              { type: 'string' },
            glLabel:             { type: 'string' },
            date:                { type: 'string' },
            documentDescription: { type: 'string' },
            documentType:        { type: 'string' },
            documentCategory:    { type: 'string', enum: ['SOA', 'INVOICE', 'CN', 'PAYMENT'] },
            invoiceNumber:       { type: 'string' },
            cnNumber:            { type: 'string' },
            debit:               { type: ['string', 'null'] },
            credit:              { type: ['string', 'null'] },
            pageNumber:          { type: 'integer' },
            extractionRemarks:   { type: 'string' },
          },
        },
        response: {
          200: { $ref: 'Transaction#' },
          404: { $ref: 'ErrorResponse#' },
          401: { $ref: 'ErrorResponse#' },
        },
      },
    },
    async (request, reply) => {
      const { id, rowId } = request.params as { id: string; rowId: string };
      const body = request.body as ReviewBody & { vendorNameRaw?: string };
      const jwtUser = request.user as JwtPayload;

      const row = await prisma.transaction.findFirst({ where: { id: rowId, jobId: id } });
      if (!row) {
        return reply.status(404).send({ error: 'Transaction not found' });
      }

      const updated = await prisma.transaction.update({
        where: { id: rowId },
        data: {
          ...(body.outletCode !== undefined          && { outletCode: body.outletCode }),
          ...(body.vendorCode !== undefined          && { vendorCode: body.vendorCode }),
          ...(body.vendorNameMatched !== undefined   && { vendorNameMatched: body.vendorNameMatched }),
          ...(body.vendorNameRaw !== undefined       && { vendorNameRaw: body.vendorNameRaw }),
          ...(body.glCode !== undefined              && { glCode: body.glCode }),
          ...(body.glLabel !== undefined             && { glLabel: body.glLabel }),
          ...(body.date !== undefined                && { date: new Date(body.date) }),
          ...(body.documentDescription !== undefined && { documentDescription: body.documentDescription }),
          ...(body.documentType !== undefined        && { documentType: body.documentType }),
          ...(body.documentCategory !== undefined    && { documentCategory: body.documentCategory as any }),
          ...(body.invoiceNumber !== undefined       && { invoiceNumber: body.invoiceNumber }),
          ...(body.cnNumber !== undefined            && { cnNumber: body.cnNumber }),
          ...(body.debit !== undefined               && { debit: body.debit?.trim() || null }),
          ...(body.credit !== undefined              && { credit: body.credit?.trim() || null }),
          ...(body.pageNumber !== undefined          && { pageNumber: body.pageNumber }),
          ...(body.extractionRemarks !== undefined   && { extractionRemarks: body.extractionRemarks }),
          reviewedById: jwtUser.id,
          reviewedAt: new Date(),
        },
      });

      const job = await prisma.job.findUnique({ where: { id } });
      await prisma.auditLog.create({
        data: {
          userId:    jwtUser.id,
          userEmail: jwtUser.email,
          action:    'edit_row',
          detail:    `${job?.originalFilename ?? id} — ${updated.invoiceNumber || updated.cnNumber || updated.documentDescription}`,
        },
      });

      return updated;
    },
  );

  // POST /jobs/:id/rows — manually add a new transaction row
  fastify.post(
    '/jobs/:id/rows',
    {
      preHandler: authenticate,
      schema: {
        tags: ['Review'],
        summary: 'Manually add a new transaction row for a job',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', format: 'uuid' } },
        },
        body: {
          type: 'object',
          required: ['outletCode', 'date', 'documentDescription', 'documentCategory', 'vendorNameRaw'],
          properties: {
            outletCode:          { type: 'string' },
            date:                { type: 'string' },
            documentDescription: { type: 'string' },
            documentCategory:    { type: 'string', enum: ['SOA', 'INVOICE', 'CN', 'PAYMENT'] },
            vendorNameRaw:       { type: 'string' },
            documentType:        { type: 'string' },
            invoiceNumber:       { type: 'string' },
            cnNumber:            { type: 'string' },
            debit:               { type: ['string', 'null'] },
            credit:              { type: ['string', 'null'] },
            vendorCode:          { type: 'string' },
            vendorNameMatched:   { type: 'string' },
            glCode:              { type: 'string' },
            glLabel:             { type: 'string' },
            pageNumber:          { type: 'integer' },
            extractionRemarks:   { type: 'string' },
          },
        },
        response: {
          201: { $ref: 'Transaction#' },
          400: { $ref: 'ErrorResponse#' },
          404: { $ref: 'ErrorResponse#' },
          401: { $ref: 'ErrorResponse#' },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        outletCode: string;
        date: string;
        documentDescription: string;
        documentCategory: string;
        vendorNameRaw: string;
        documentType?: string;
        invoiceNumber?: string;
        cnNumber?: string;
        debit?: string | null;
        credit?: string | null;
        vendorCode?: string;
        vendorNameMatched?: string;
        glCode?: string;
        glLabel?: string;
        pageNumber?: number;
        extractionRemarks?: string;
      };
      const jwtUser = request.user as JwtPayload;

      const job = await prisma.job.findUnique({ where: { id } });
      if (!job) {
        return reply.status(404).send({ error: 'Job not found' });
      }

      if (!body.outletCode || !body.date || !body.documentDescription || !body.documentCategory || !body.vendorNameRaw) {
        return reply.status(400).send({
          error: 'outletCode, date, documentDescription, documentCategory and vendorNameRaw are required',
        });
      }

      const created = await prisma.transaction.create({
        data: {
          jobId: id,
          outletCode: body.outletCode,
          pageNumber: body.pageNumber ?? 0,
          date: new Date(body.date),
          documentDescription: body.documentDescription,
          documentCategory: body.documentCategory as any,
          vendorNameRaw: body.vendorNameRaw,
          documentType: body.documentType,
          invoiceNumber: body.invoiceNumber,
          cnNumber: body.cnNumber,
          debit: body.debit?.trim() || null,
          credit: body.credit?.trim() || null,
          vendorCode: body.vendorCode,
          vendorNameMatched: body.vendorNameMatched,
          glCode: body.glCode,
          glLabel: body.glLabel,
          glMatchMethod: body.glCode ? 'manual' : undefined,
          extractionRemarks: body.extractionRemarks,
          status: 'reviewed',
          reviewedById: jwtUser.id,
          reviewedAt: new Date(),
        },
      });

      await prisma.job.update({
        where: { id },
        data: { totalRows: { increment: 1 } },
      });

      await prisma.auditLog.create({
        data: {
          userId:    jwtUser.id,
          userEmail: jwtUser.email,
          action:    'add_row',
          detail:    `${job.originalFilename} — ${created.invoiceNumber || created.cnNumber || created.documentDescription}`,
        },
      });

      return reply.status(201).send(created);
    },
  );

  // DELETE /jobs/:id/rows/:rowId — remove a transaction row
  fastify.delete(
    '/jobs/:id/rows/:rowId',
    {
      preHandler: authenticate,
      schema: {
        tags: ['Review'],
        summary: 'Delete a transaction row',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id', 'rowId'],
          properties: {
            id: { type: 'string', format: 'uuid' },
            rowId: { type: 'string', format: 'uuid' },
          },
        },
        response: {
          200: { type: 'object', properties: { id: { type: 'string' } } },
          404: { $ref: 'ErrorResponse#' },
          401: { $ref: 'ErrorResponse#' },
        },
      },
    },
    async (request, reply) => {
      const { id, rowId } = request.params as { id: string; rowId: string };
      const jwtUser = request.user as JwtPayload;

      const row = await prisma.transaction.findFirst({ where: { id: rowId, jobId: id } });
      if (!row) {
        return reply.status(404).send({ error: 'Transaction not found' });
      }

      const job = await prisma.job.findUnique({ where: { id } });

      await prisma.transaction.delete({ where: { id: rowId } });

      await prisma.job.update({
        where: { id },
        data: { totalRows: { decrement: 1 } },
      }).catch(() => {});

      await prisma.auditLog.create({
        data: {
          userId:    jwtUser.id,
          userEmail: jwtUser.email,
          action:    'delete_row',
          detail:    `${job?.originalFilename ?? id} — ${row.invoiceNumber || row.cnNumber || row.documentDescription}`,
        },
      });

      return { id: rowId };
    },
  );

  // GET /jobs/:id/rows/pending — get only needs_review rows for the review queue
  fastify.get(
    '/jobs/:id/rows/pending',
    {
      preHandler: authenticate,
      schema: {
        tags: ['Review'],
        summary: 'Get all needs_review rows for a job',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', format: 'uuid' } },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              total: { type: 'integer' },
              rows: { type: 'array', items: { $ref: 'Transaction#' } },
            },
          },
          401: { $ref: 'ErrorResponse#' },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };

      const rows = await prisma.transaction.findMany({
        where: { jobId: id, status: 'needs_review' },
        orderBy: [{ pageNumber: 'asc' }],
        include: {
          job: {
            select: {
              originalFilename: true,
              client: { select: { name: true } },
            },
          },
        },
      });

      const mapped = rows.map(({ job, ...r }) => ({
        ...r,
        companyName: job.client.name,
        originalFilename: job.originalFilename,
      }));

      return { total: mapped.length, rows: mapped };
    },
  );

  // POST /jobs/:id/rows/bulk-approve — approve all needs_review rows for a vendor at once
  fastify.post(
    '/jobs/:id/rows/bulk-approve',
    {
      preHandler: authenticate,
      schema: {
        tags: ['Review'],
        summary: 'Bulk approve all needs_review rows (optionally filtered by vendor)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', format: 'uuid' } },
        },
        body: {
          type: 'object',
          required: ['vendorCode', 'vendorNameMatched', 'glCode', 'glLabel'],
          properties: {
            vendorNameRaw: { type: 'string', description: 'If provided, only rows with this raw vendor name are updated' },
            vendorCode: { type: 'string', examples: ['VTLO10010330'] },
            vendorNameMatched: { type: 'string', examples: ['PEARLVISION OPTHALMIC LENS SDN. BHD.'] },
            glCode: { type: 'string', examples: ['6011/000'] },
            glLabel: { type: 'string', examples: ['Purchases - Other Supplies'] },
          },
        },
        response: {
          200: { type: 'object', properties: { updatedCount: { type: 'integer' } } },
          400: { $ref: 'ErrorResponse#' },
          404: { $ref: 'ErrorResponse#' },
          401: { $ref: 'ErrorResponse#' },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as {
        vendorNameRaw?: string;
        vendorCode: string;
        vendorNameMatched: string;
        glCode: string;
        glLabel: string;
      };
      const jwtUser = request.user as JwtPayload;

      if (!body.vendorCode || !body.vendorNameMatched || !body.glCode || !body.glLabel) {
        return reply.status(400).send({ error: 'vendorCode, vendorNameMatched, glCode, glLabel are required' });
      }

      const job = await prisma.job.findUnique({ where: { id } });
      if (!job) {
        return reply.status(404).send({ error: 'Job not found' });
      }

      const whereClause: Record<string, unknown> = { jobId: id, status: 'needs_review' };
      if (body.vendorNameRaw) {
        whereClause.vendorNameRaw = body.vendorNameRaw;
      }

      const updated = await prisma.transaction.updateMany({
        where: whereClause,
        data: {
          vendorCode: body.vendorCode,
          vendorNameMatched: body.vendorNameMatched,
          glCode: body.glCode,
          glLabel: body.glLabel,
          glMatchMethod: 'manual',
          status: 'reviewed',
          reviewedById: jwtUser.id,
          reviewedAt: new Date(),
        },
      });

      // If no more needs_review rows, run integrity guard then mark job complete
      const pendingCount = await prisma.transaction.count({
        where: { jobId: id, status: 'needs_review' },
      });

      if (pendingCount === 0) {
        // Integrity guard: ensure no reviewed non-PAYMENT row has null glCode
        const invalidCount = await prisma.transaction.count({
          where: { jobId: id, status: 'reviewed', glCode: null, documentCategory: { not: 'PAYMENT' } },
        });

        if (invalidCount > 0) {
          await prisma.transaction.updateMany({
            where: { jobId: id, status: 'reviewed', glCode: null, documentCategory: { not: 'PAYMENT' } },
            data: { status: 'needs_review', reviewReason: 'gl_unmatched' },
          });
          // Job stays pending_review
        } else {
          const reviewedCount = await prisma.transaction.count({ where: { jobId: id, status: 'reviewed' } });
          const approvedCount = await prisma.transaction.count({ where: { jobId: id, status: 'approved' } });

          await prisma.job.update({
            where: { id },
            data: {
              status: 'complete',
              approvedRows: approvedCount + reviewedCount,
              reviewRows: reviewedCount,
              completedAt: new Date(),
            },
          });
        }
      }

      return { updatedCount: updated.count };
    },
  );

  // GET /jobs/:id/review-summary — breakdown of needs_review rows by reason
  fastify.get(
    '/jobs/:id/review-summary',
    {
      preHandler: authenticate,
      schema: {
        tags: ['Review'],
        summary: 'Get a breakdown of needs_review rows grouped by review reason',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', format: 'uuid' } },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              total: { type: 'integer' },
              byReason: {
                type: 'object',
                properties: {
                  vendor_unmatched:    { type: 'integer' },
                  gl_unmatched:        { type: 'integer' },
                  low_confidence:      { type: 'integer' },
                  row_count_mismatch:  { type: 'integer' },
                  unknown:             { type: 'integer' },
                },
              },
            },
          },
          401: { $ref: 'ErrorResponse#' },
          404: { $ref: 'ErrorResponse#' },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };

      const job = await prisma.job.findUnique({ where: { id } });
      if (!job) {
        return reply.status(404).send({ error: 'Job not found' });
      }

      const rows = await prisma.transaction.findMany({
        where: { jobId: id, status: 'needs_review' },
        select: { reviewReason: true },
      });

      const byReason = {
        vendor_unmatched:   0,
        gl_unmatched:       0,
        low_confidence:     0,
        row_count_mismatch: 0,
        unknown:            0,
      };

      for (const row of rows) {
        const key = row.reviewReason ?? 'unknown';
        if (key in byReason) {
          (byReason as Record<string, number>)[key]++;
        } else {
          byReason.unknown++;
        }
      }

      return { total: rows.length, byReason };
    },
  );
}
