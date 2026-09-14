import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { prisma } from '@docuextract/db';
import { authenticate } from '../middleware/auth.js';
import type { JwtPayload } from '@docuextract/types';

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
}

export async function usersRoutes(fastify: FastifyInstance) {
  // GET /users — list all user accounts (admin only)
  fastify.get('/users', {
    preHandler: authenticate,
    schema: {
      tags: ['Users'],
      summary: 'List all user accounts (admin only)',
      security: [{ bearerAuth: [] }],
      response: {
        200: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id:        { type: 'string' },
              email:     { type: 'string' },
              role:      { type: 'string' },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
        },
        403: { $ref: 'ErrorResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const jwtUser = request.user as JwtPayload;
    if (jwtUser.role !== 'admin') {
      return reply.status(403).send({ error: 'Forbidden — admin only' });
    }

    return prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, email: true, role: true, createdAt: true },
    });
  });

  // POST /users — create a new admin or reviewer account (admin only)
  fastify.post('/users', {
    preHandler: authenticate,
    schema: {
      tags: ['Users'],
      summary: 'Create a new user account (admin only)',
      security: [{ bearerAuth: [] }],
      body: {
        type: 'object',
        required: ['email', 'password', 'role'],
        properties: {
          email:    { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 6 },
          role:     { type: 'string', enum: ['admin', 'reviewer'] },
        },
      },
      response: {
        201: {
          type: 'object',
          properties: {
            id:        { type: 'string' },
            email:     { type: 'string' },
            role:      { type: 'string' },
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

    const { email, password, role } = request.body as {
      email: string;
      password: string;
      role: 'admin' | 'reviewer';
    };

    if (!email || !password) {
      return reply.status(400).send({ error: 'Email and password required' });
    }

    try {
      const hashed = await bcrypt.hash(password, 10);
      const user = await prisma.user.create({
        data: { email, passwordHash: hashed, role },
      });

      await prisma.auditLog.create({
        data: {
          userId: jwtUser.id,
          userEmail: jwtUser.email,
          action: 'create_user',
          detail: `${user.email} (${user.role})`,
        },
      });

      return reply.status(201).send({
        id: user.id,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return reply.status(409).send({ error: 'A user with this email already exists' });
      }
      throw error;
    }
  });
}
