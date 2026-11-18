# syntax=docker/dockerfile:1.7
# Imagem de produção do VersaoStudio Enterprise (ADR-011). Etapas:
#   deps    → dependências exactas do package-lock.json
#   test    → lint + typecheck + testes unitários (obrigatórios: sem eles não há build)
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

# Testes obrigatórios (política de deploy, docs/adr/ADR-015): lint, tipos e testes unitários.
# A etapa build depende do ficheiro que esta etapa só cria se tudo passar, por isso nenhuma imagem
# da aplicação — e portanto nenhum deploy — existe sem os testes aprovados. Os testes de base de
# dados (npm run test:db) precisam de Docker e correm no CI do GitHub.
FROM prisma-base AS test
WORKDIR /app
ENV CI=true NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN MIGRATION_DATABASE_URL=postgresql://build@localhost/build npx prisma generate \
 && npm run lint \
 && npm run typecheck \
 && npm test \
 && date -u +%FT%TZ > /tmp/tests-passed

FROM prisma-base AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=test /tmp/tests-passed /tmp/tests-passed
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
RUN MIGRATION_DATABASE_URL=postgresql://build@localhost/build npx prisma generate && npm run build && npm run build:ops

# Imagem das ferramentas: a CLI do Prisma e o histórico de migrações (uma vez por deploy, com a
# ligação do dono do esquema), e os comandos de operação empacotados em dist/ops, que vêm da
# etapa build (só existem com os testes aprovados): bootstrap do primeiro OWNER e recifra dos 2FA.
FROM prisma-base AS migrate
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
COPY --from=build /app/dist/ops ./dist/ops
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

FROM ${NODE_IMAGE} AS runtime
# A imagem base traz npm, npx, corepack e yarn; o servidor só precisa do node. Sem eles, a imagem
# não leva as dependências do npm (tinyglobby e picomatch, alerta GHSA-fc5q-39xc-vjpf) e
# deploy/checks/runtime-image-deps.sh confirma-o no CI (docs/security/dependency-audit.md).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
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
