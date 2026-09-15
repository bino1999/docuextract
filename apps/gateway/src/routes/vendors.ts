import { FastifyInstance } from 'fastify';
import { authenticate } from '../middleware/auth.js';
import { prisma } from '@docuextract/db';
import type { JwtPayload } from '@docuextract/types';
import ExcelJS from 'exceljs';

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
}

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[\s_]/g, '');
}

interface ParsedVendorRow {
  vendorCode: string;
  vendorName: string;
  creditorType: 'TRADE' | 'OTHERS';
  aliases: string[];
}

export async function vendorsRoutes(fastify: FastifyInstance) {
  // GET /clients/:clientId/vendors — list vendors for a client
  fastify.get('/clients/:clientId/vendors', {
    preHandler: authenticate,
    schema: {
      tags: ['Vendors'],
      summary: 'List vendor master rows for a client',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId'],
        properties: { clientId: { type: 'string' } },
      },
      response: {
        200: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              clientId: { type: 'string' },
              vendorCode: { type: 'string' },
              vendorName: { type: 'string' },
              creditorType: { type: 'string', enum: ['TRADE', 'OTHERS'] },
              aliases: { type: 'array', items: { type: 'string' } },
            },
          },
        },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const { clientId } = request.params as { clientId: string };
    const vendors = await prisma.vendorMaster.findMany({
      where: { clientId },
      orderBy: { vendorCode: 'asc' },
    });
    return vendors;
  });

  // POST /clients/:clientId/vendors — create a vendor
  fastify.post('/clients/:clientId/vendors', {
    preHandler: authenticate,
    schema: {
      tags: ['Vendors'],
      summary: 'Create a vendor master row',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId'],
        properties: { clientId: { type: 'string' } },
      },
      body: {
        type: 'object',
        required: ['vendorCode', 'vendorName'],
        properties: {
          vendorCode: { type: 'string', minLength: 1 },
          vendorName: { type: 'string', minLength: 1 },
          creditorType: { type: 'string', enum: ['TRADE', 'OTHERS'] },
          aliases: { type: 'array', items: { type: 'string' } },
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
      vendorCode: string;
      vendorName: string;
      creditorType?: 'TRADE' | 'OTHERS';
      aliases?: string[];
    };

    if (!body.vendorCode || !body.vendorName) {
      return reply.status(400).send({ error: 'vendorCode and vendorName are required' });
    }

    try {
      const vendor = await prisma.vendorMaster.create({
        data: {
          clientId,
          vendorCode: body.vendorCode,
          vendorName: body.vendorName,
          creditorType: body.creditorType ?? 'TRADE',
          aliases: body.aliases ?? [],
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: jwtUser.id,
          userEmail: jwtUser.email,
          action: 'create_vendor',
          detail: `${vendor.vendorCode} — ${vendor.vendorName}`,
        },
      });

      return reply.status(201).send(vendor);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return reply.status(409).send({ error: 'vendorCode already exists for this client' });
      }
      throw error;
    }
  });

  // PUT /clients/:clientId/vendors/:vendorId — replace a vendor
  fastify.put('/clients/:clientId/vendors/:vendorId', {
    preHandler: authenticate,
    schema: {
      tags: ['Vendors'],
      summary: 'Update a vendor master row',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId', 'vendorId'],
        properties: {
          clientId: { type: 'string' },
          vendorId: { type: 'string', format: 'uuid' },
        },
      },
      body: {
        type: 'object',
        required: ['vendorCode', 'vendorName'],
        properties: {
          vendorCode: { type: 'string', minLength: 1 },
          vendorName: { type: 'string', minLength: 1 },
          creditorType: { type: 'string', enum: ['TRADE', 'OTHERS'] },
          aliases: { type: 'array', items: { type: 'string' } },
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

    const { clientId, vendorId } = request.params as { clientId: string; vendorId: string };
    const body = request.body as {
      vendorCode: string;
      vendorName: string;
      creditorType?: 'TRADE' | 'OTHERS';
      aliases?: string[];
    };

    if (!body.vendorCode || !body.vendorName) {
      return reply.status(400).send({ error: 'vendorCode and vendorName are required' });
    }

    const existing = await prisma.vendorMaster.findFirst({ where: { id: vendorId, clientId } });
    if (!existing) {
      return reply.status(404).send({ error: 'Vendor not found' });
    }

    try {
      const vendor = await prisma.vendorMaster.update({
        where: { id: vendorId },
        data: {
          vendorCode: body.vendorCode,
          vendorName: body.vendorName,
          creditorType: body.creditorType ?? 'TRADE',
          aliases: body.aliases ?? [],
        },
      });

      await prisma.auditLog.create({
        data: {
          userId: jwtUser.id,
          userEmail: jwtUser.email,
          action: 'update_vendor',
          detail: `${vendor.vendorCode} — ${vendor.vendorName}`,
        },
      });

      return vendor;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return reply.status(409).send({ error: 'vendorCode already exists for this client' });
      }
      throw error;
    }
  });

  // DELETE /clients/:clientId/vendors/:vendorId — remove a vendor
  fastify.delete('/clients/:clientId/vendors/:vendorId', {
    preHandler: authenticate,
    schema: {
      tags: ['Vendors'],
      summary: 'Delete a vendor master row',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['clientId', 'vendorId'],
        properties: {
          clientId: { type: 'string' },
          vendorId: { type: 'string', format: 'uuid' },
        },
      },
      response: {
        200: { type: 'object', properties: { vendorId: { type: 'string' } } },
        403: { $ref: 'ErrorResponse#' },
        404: { $ref: 'ErrorResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const jwtUser = request.user as JwtPayload;

    const { clientId, vendorId } = request.params as { clientId: string; vendorId: string };
    const existing = await prisma.vendorMaster.findFirst({ where: { id: vendorId, clientId } });
    if (!existing) {
      return reply.status(404).send({ error: 'Vendor not found' });
    }

    await prisma.vendorMaster.delete({ where: { id: vendorId } });

    await prisma.auditLog.create({
      data: {
        userId: jwtUser.id,
        userEmail: jwtUser.email,
        action: 'delete_vendor',
        detail: `${existing.vendorCode} — ${existing.vendorName}`,
      },
    });

    return { vendorId };
  });

  // GET /clients/:clientId/vendors/export — download the vendor master list as .xlsx
  fastify.get('/clients/:clientId/vendors/export', {
    preHandler: authenticate,
    schema: {
      tags: ['Vendors'],
      summary: 'Download the vendor master list as an .xlsx file',
      description:
        'Columns mirror the bulk-upload template (vendorCode, vendorName, creditorType, aliases) ' +
        'so the downloaded file can be edited and re-imported via bulk-upload.',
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

    const vendors = await prisma.vendorMaster.findMany({
      where: { clientId },
      orderBy: { vendorCode: 'asc' },
    });

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Vendors');
    sheet.columns = [
      { header: 'vendorCode', key: 'vendorCode', width: 18 },
      { header: 'vendorName', key: 'vendorName', width: 40 },
      { header: 'creditorType', key: 'creditorType', width: 14 },
      { header: 'aliases', key: 'aliases', width: 40 },
    ];

    for (const vendor of vendors) {
      sheet.addRow({
        vendorCode: vendor.vendorCode,
        vendorName: vendor.vendorName,
        creditorType: vendor.creditorType,
        aliases: (vendor.aliases ?? []).join(', '),
      });
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const filename = `vendors_${clientId}_${new Date().toISOString().split('T')[0]}.xlsx`;

    await prisma.auditLog.create({
      data: {
        userId: jwtUser.id,
        userEmail: jwtUser.email,
        action: 'export_vendors',
        detail: `${vendors.length} rows`,
      },
    });

    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return reply.send(Buffer.from(buffer));
  });

  // POST /clients/:clientId/vendors/bulk-upload — bulk-create vendors from an .xlsx file
  fastify.post('/clients/:clientId/vendors/bulk-upload', {
    preHandler: authenticate,
    schema: {
      tags: ['Vendors'],
      summary: 'Bulk upload vendor master rows from an .xlsx file',
      description:
        'Send as `multipart/form-data`. The `file` field must be a `.xlsx` file with a header ' +
        'row and columns: vendorCode, vendorName, creditorType (optional, TRADE/OTHERS), ' +
        'aliases (optional, comma-separated).',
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

    const requiredHeaders = ['vendorcode', 'vendorname'];
    const missingHeaders = requiredHeaders.filter((h) => !(h in columnIndex));
    if (missingHeaders.length > 0) {
      return reply.status(400).send({ error: `Missing required column(s): ${missingHeaders.join(', ')}` });
    }

    const existingVendors = await prisma.vendorMaster.findMany({
      where: { clientId },
      select: { vendorCode: true },
    });
    const existingCodes = new Set(existingVendors.map((v) => v.vendorCode));
    const seenInFile = new Set<string>();

    const errors: { row: number; reason: string }[] = [];
    const validRows: ParsedVendorRow[] = [];

    const totalRows = sheet.rowCount - 1;
    for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber++) {
      const row = sheet.getRow(rowNumber);
      if (row.actualCellCount === 0) continue;

      const vendorCode = String(row.getCell(columnIndex.vendorcode).value ?? '').trim();
      const vendorName = String(row.getCell(columnIndex.vendorname).value ?? '').trim();
      const creditorTypeRaw = columnIndex.creditortype
        ? String(row.getCell(columnIndex.creditortype).value ?? '').trim().toUpperCase()
        : '';
      const aliasesRaw = columnIndex.aliases
        ? String(row.getCell(columnIndex.aliases).value ?? '').trim()
        : '';

      if (!vendorCode || !vendorName) {
        errors.push({ row: rowNumber, reason: 'missing vendorCode or vendorName' });
        continue;
      }
      if (seenInFile.has(vendorCode)) {
        errors.push({ row: rowNumber, reason: `duplicate vendorCode '${vendorCode}' within file` });
        continue;
      }
      if (existingCodes.has(vendorCode)) {
        errors.push({ row: rowNumber, reason: `vendorCode '${vendorCode}' already exists for this client` });
        continue;
      }

      seenInFile.add(vendorCode);
      validRows.push({
        vendorCode,
        vendorName,
        creditorType: creditorTypeRaw === 'OTHERS' ? 'OTHERS' : 'TRADE',
        aliases: aliasesRaw ? aliasesRaw.split(',').map((a) => a.trim()).filter(Boolean) : [],
      });
    }

    let insertedCount = 0;
    if (validRows.length > 0) {
      const result = await prisma.vendorMaster.createMany({
        data: validRows.map((row) => ({ ...row, clientId })),
        skipDuplicates: true,
      });
      insertedCount = result.count;
    }

    await prisma.auditLog.create({
      data: {
        userId: jwtUser.id,
        userEmail: jwtUser.email,
        action: 'bulk_upload_vendors',
        detail: `${insertedCount}/${totalRows} rows from ${data.filename}`,
      },
    });

    return { totalRows, insertedCount, errors };
  });
}
