import { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { prisma } from '@docuextract/db';

export async function authRoutes(fastify: FastifyInstance) {
  // Register a new user — public self-registration always creates a Reviewer
  // account. Admin accounts can only be created by an existing admin via
  // POST /users (routes/users.ts); the `role` field is intentionally not
  // accepted here so a direct API call can't self-elevate to admin.
  fastify.post('/auth/register', {
    schema: {
      tags: ['Auth'],
      summary: 'Register a new user (always created as reviewer)',
      body: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', examples: ['admin@mct.com'] },
          password: { type: 'string', minLength: 6, examples: ['secret123'] },
        },
      },
      response: {
        200: { $ref: 'AuthResponse#' },
        400: { $ref: 'ErrorResponse#' },
        409: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const { email, password } = request.body as {
      email: string;
      password: string;
    };

    if (!email || !password) {
      return reply.status(400).send({ error: 'Email and password required' });
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return reply.status(409).send({ error: 'User already exists' });
    }

    const hashed = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: hashed,
        role: 'reviewer',
      },
    });

    const token = fastify.jwt.sign({ id: user.id, email: user.email, role: user.role });
    return { token, user: { id: user.id, email: user.email, role: user.role } };
  });

  // Login
  fastify.post('/auth/login', {
    schema: {
      tags: ['Auth'],
      summary: 'Login — returns a JWT token',
      description: 'Copy the returned `token` and click **Authorize 🔒** in Swagger UI to authenticate all subsequent requests.',
      body: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', examples: ['admin@mct.com'] },
          password: { type: 'string', examples: ['secret123'] },
        },
      },
      response: {
        200: { $ref: 'AuthResponse#' },
        401: { $ref: 'ErrorResponse#' },
      },
    },
  }, async (request, reply) => {
    const { email, password } = request.body as { email: string; password: string };

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return reply.status(401).send({ error: 'Invalid credentials' });
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      return reply.status(401).send({ error: 'Invalid credentials' });
    }

    const token = fastify.jwt.sign({ id: user.id, email: user.email, role: user.role });
    return { token, user: { id: user.id, email: user.email, role: user.role } };
  });
}