FROM node:20-slim

RUN npm install -g pnpm@11

WORKDIR /repo

# Manifests first for better layer caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/gateway/package.json apps/gateway/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/types/package.json packages/types/package.json

RUN pnpm install --frozen-lockfile

COPY apps apps
COPY packages packages

# Generate the Prisma client before the gateway can import @docuextract/db
RUN pnpm --filter @docuextract/db run db:generate

# Build the SPA the gateway will serve
RUN pnpm --filter frontend run build

ENV NODE_ENV=production
EXPOSE 3000

CMD ["pnpm", "--filter", "gateway", "run", "start:prod"]
