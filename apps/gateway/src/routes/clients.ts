import { FastifyInstance } from 'fastify';
import { authenticate } from '../middleware/auth.js';
import { prisma } from '@docuextract/db';
import type { JwtPayload } from '@docuextract/types';

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
}

export async function clientsRoutes(fastify: FastifyInstance) {
  // GET /clients — list all clients (used by the client-select screen and sidebar)
  fastify.get('/clients', {
    preHandler: authenticate,
    schema: {
      tags: ['Clients'],
      summary: 'List all clients',
      security: [{ bearerAuth: [] }],
      response: {
        200: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
        },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (_request, reply) => {
    const clients = await prisma.client.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, createdAt: true },
    });
    return clients;
  });

  // GET /clients/:id — fetch a single client (used to resolve the current client's name)
  fastify.get('/clients/:id', {
    preHandler: authenticate,
    schema: {
      tags: ['Clients'],
      summary: 'Get a single client by id',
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
            id: { type: 'string' },
            name: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        404: { $ref: 'ErrorResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const client = await prisma.client.findUnique({
      where: { id },
      select: { id: true, name: true, createdAt: true },
    });
    if (!client) {
      return reply.status(404).send({ error: 'Client not found' });
    }
    return client;
  });

  // POST /clients — create a new client (admin only)
  fastify.post('/clients', {
    preHandler: authenticate,
    schema: {
      tags: ['Clients'],
      summary: 'Create a new client (admin only)',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string', minLength: 1 } },
      },
      response: {
        201: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        400: { $ref: 'ErrorResponse#' },
        403: { $ref: 'ErrorResponse#' },
        409: { $ref: 'ErrorResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const jwtUser = request.user as JwtPayload;
    if (jwtUser.role !== 'admin') {
      return reply.status(403).send({ error: 'Forbidden — admin only' });
    }

    const { name } = request.body as { name: string };
    if (!name || !name.trim()) {
      return reply.status(400).send({ error: 'name is required' });
    }

    try {
      const client = await prisma.client.create({ data: { name: name.trim() } });

      await prisma.auditLog.create({
        data: {
          userId: jwtUser.id,
          userEmail: jwtUser.email,
          action: 'create_client',
          detail: client.name,
        },
      });

      return reply.status(201).send(client);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return reply.status(409).send({ error: 'A client with this name already exists' });
      }
      throw error;
    }
  });

  // PATCH /clients/:id — rename a client (admin only)
  fastify.patch('/clients/:id', {
    preHandler: authenticate,
    schema: {
      tags: ['Clients'],
      summary: 'Rename a client (admin only)',
      security: [{ bearerAuth: [] }],
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string', format: 'uuid' } },
      },
      body: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string', minLength: 1 } },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        400: { $ref: 'ErrorResponse#' },
        403: { $ref: 'ErrorResponse#' },
        404: { $ref: 'ErrorResponse#' },
        409: { $ref: 'ErrorResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const jwtUser = request.user as JwtPayload;
    if (jwtUser.role !== 'admin') {
      return reply.status(403).send({ error: 'Forbidden — admin only' });
    }

    const { id } = request.params as { id: string };
    const { name } = request.body as { name: string };
    if (!name || !name.trim()) {
      return reply.status(400).send({ error: 'name is required' });
    }

    const existing = await prisma.client.findUnique({ where: { id } });
    if (!existing) {
      return reply.status(404).send({ error: 'Client not found' });
    }

    try {
      const client = await prisma.client.update({ where: { id }, data: { name: name.trim() } });

      await prisma.auditLog.create({
        data: {
          userId: jwtUser.id,
          userEmail: jwtUser.email,
          action: 'update_client',
          detail: client.name,
        },
      });

      return client;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return reply.status(409).send({ error: 'A client with this name already exists' });
      }
      throw error;
    }
  });
}
