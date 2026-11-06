# syntax=docker/dockerfile:1.7
# Imagem de produção do VersaoStudio Enterprise (ADR-011). Etapas:
#   deps    → dependências exactas do package-lock.json
#   build   → prisma generate + next build (output: "standalone")
#   runtime → só o servidor standalone, utilizador sem privilégios, sem npm nem código-fonte
ARG NODE_IMAGE=node:24-bookworm-slim

# Base das etapas que correm a CLI do Prisma: o motor de esquema (migrações) precisa da libssl,
# que a imagem slim não traz. O runtime não usa motor nativo (driver adapter pg) e fica sem ela.
FROM ${NODE_IMAGE} AS prisma-base
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*
ENV NPM_CONFIG_UPDATE_NOTIFIER=false

FROM prisma-base AS deps
WORKDIR /app
ENV CI=true
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
# O postinstall corre `prisma generate`, que lê o schema mas não liga à base: basta um URL de forma válida.
RUN --mount=type=cache,target=/root/.npm \
    MIGRATION_DATABASE_URL=postgresql://build@localhost/build npm ci --no-audit --no-fund

FROM prisma-base AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
RUN MIGRATION_DATABASE_URL=postgresql://build@localhost/build npx prisma generate && npm run build

# Imagem só para migrações: tem a CLI do Prisma e o histórico de migrações. Corre uma vez por
# deploy, com a ligação do dono do esquema, e sai (deploy/deploy.sh).
FROM prisma-base AS migrate
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    TZ=Africa/Luanda
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
