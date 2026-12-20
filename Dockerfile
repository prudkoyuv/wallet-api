# syntax=docker/dockerfile:1

FROM node:24-alpine AS base
WORKDIR /app

# Install all dependencies in a separate layer. Install scripts are skipped:
# the Prisma client is committed under src/generated and copied into the build
# stage, so the image never regenerates it.
FROM base AS deps
COPY package.json package-lock.json ./
COPY prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci --ignore-scripts

# Compile the NestJS application, then keep only production dependencies.
# --legacy-peer-deps stops optional peer packages (notably the Prisma CLI and
# TypeScript) from being kept in the runtime node_modules.
FROM deps AS build
ENV NODE_ENV=development
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build \
  && npm prune --omit=dev --legacy-peer-deps --ignore-scripts

# One-shot migration image. It contains the Prisma CLI, the schema migrations
# and the platform schema-engine binary, not the application source.
FROM base AS migrate
ENV NODE_ENV=production
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
COPY --from=deps /app/node_modules ./node_modules
RUN node node_modules/@prisma/engines/scripts/postinstall.js
CMD ["npx", "prisma", "migrate", "deploy"]

# Minimal runtime image: compiled output and production dependencies only.
FROM base AS production
ENV NODE_ENV=production
COPY package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3917
CMD ["node", "dist/main.js"]
