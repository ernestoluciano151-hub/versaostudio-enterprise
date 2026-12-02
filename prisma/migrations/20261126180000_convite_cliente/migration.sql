-- Migração 015 (ADR-036 Fase 3, 26/11): convites de acesso à Área do Cliente.
--   1. Tabela ClientInvitation: um código curto gerado pela equipa para um contacto de uma Client; só o hash
--   2. Regras (CHECK): um só desfecho, validade, formato do hash e do e-mail, aceitação com as versões
--   3. Row-Level Security, como nas outras tabelas de negócio (ADR-013)
--   4. Duas funções de consulta antes de haver contexto (SECURITY DEFINER, search_path fixo):
--      o convite pelo hash do código e as empresas a que um utilizador tem acesso no portal
-- Só acrescenta. A versão anterior da aplicação continua a funcionar (não conhece a tabela nem as funções).
-- Numeração provisória: o ramo feature/paineis-equipa usa 011 a 013; renumerar na fusão se for preciso.
-- Privilégios: deploy/postgres/app-privileges.sql (sem DELETE na tabela; EXECUTE nas duas funções).

-- ============================================================================================
-- 1. Tabela
-- ============================================================================================
CREATE TABLE "ClientInvitation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "acceptedAt" TIMESTAMPTZ(3),
    "acceptedUserId" TEXT,
    "termsVersion" TEXT,
    "privacyVersion" TEXT,
    "revokedAt" TIMESTAMPTZ(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClientInvitation_codeHash_key" ON "ClientInvitation"("codeHash");
CREATE INDEX "ClientInvitation_organizationId_clientId_idx" ON "ClientInvitation"("organizationId", "clientId");
CREATE INDEX "ClientInvitation_organizationId_email_idx" ON "ClientInvitation"("organizationId", "email");

ALTER TABLE "ClientInvitation" ADD CONSTRAINT "ClientInvitation_organizationId_clientId_fkey"
  FOREIGN KEY ("organizationId", "clientId") REFERENCES "Client"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ============================================================================================
-- 2. Regras
-- ============================================================================================
ALTER TABLE "ClientInvitation" ADD CONSTRAINT "ClientInvitation_single_outcome"
  CHECK (NOT ("acceptedAt" IS NOT NULL AND "revokedAt" IS NOT NULL));
ALTER TABLE "ClientInvitation" ADD CONSTRAINT "ClientInvitation_expiry_after_creation"
  CHECK ("expiresAt" > "createdAt");
-- SHA-256 em hexadecimal: o código em claro nunca chega à base.
ALTER TABLE "ClientInvitation" ADD CONSTRAINT "ClientInvitation_code_hash_format"
  CHECK ("codeHash" ~ '^[0-9a-f]{64}$');
-- O e-mail fica na forma canónica (normalizeEmail): minúsculas, sem espaços.
ALTER TABLE "ClientInvitation" ADD CONSTRAINT "ClientInvitation_email_canonical"
  CHECK ("email" = lower("email") AND "email" !~ '\s' AND "email" LIKE '%_@_%' AND char_length("email") <= 254);
-- Aceite = quem activou e as versões dos termos e da política que aceitou.
ALTER TABLE "ClientInvitation" ADD CONSTRAINT "ClientInvitation_acceptance_recorded"
  CHECK ("acceptedAt" IS NULL OR ("acceptedUserId" IS NOT NULL AND "termsVersion" IS NOT NULL AND "privacyVersion" IS NOT NULL));

-- ============================================================================================
-- 3. Row-Level Security
-- ============================================================================================
ALTER TABLE "ClientInvitation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClientInvitation" FORCE ROW LEVEL SECURITY;
CREATE POLICY "ClientInvitation_tenant_isolation" ON "ClientInvitation" FOR ALL TO versaostudio_app
  USING ("organizationId" = app_current_org()) WITH CHECK ("organizationId" = app_current_org());

-- ============================================================================================
-- 4. Consultas antes de haver contexto
-- ============================================================================================
-- O convite pelo hash do código (como app_find_invitation para a equipa). Quem não tem o código não chega
-- ao hash; devolve só o que o ecrã de activação mostra e o que o caso de uso precisa para decidir.
CREATE FUNCTION "app_find_client_invitation"(p_code_hash text)
  RETURNS TABLE ("id" text, "organizationId" text, "clientId" text, "clientName" text, "clientHasTaxId" boolean,
                 "clientActive" boolean, "email" text, "expiresAt" timestamptz, "acceptedAt" timestamptz,
                 "revokedAt" timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT i."id", i."organizationId", i."clientId", coalesce(c."legalName", c."name"), c."taxId" IS NOT NULL,
               c."deletedAt" IS NULL, i."email", i."expiresAt", i."acceptedAt", i."revokedAt"
          FROM "ClientInvitation" i JOIN "Client" c ON c."organizationId" = i."organizationId" AND c."id" = i."clientId"
         WHERE i."codeHash" = p_code_hash $$;

-- As empresas a que o utilizador tem acesso no portal, só as que não foram apagadas. Primeiro a principal,
-- depois a mais antiga: o actor do portal escolhe a primeira (ADR-036 Fase 3).
CREATE FUNCTION "app_client_portal_links"(p_user_id text)
  RETURNS TABLE ("organizationId" text, "clientId" text, "clientName" text, "isPrimary" boolean)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT cu."organizationId", cu."clientId", coalesce(c."legalName", c."name"), cu."isPrimary"
          FROM "ClientUser" cu JOIN "Client" c ON c."organizationId" = cu."organizationId" AND c."id" = cu."clientId"
         WHERE cu."userId" = p_user_id AND c."deletedAt" IS NULL
         ORDER BY cu."isPrimary" DESC, cu."createdAt" ASC, cu."id" ASC $$;

REVOKE ALL ON FUNCTION "app_find_client_invitation"(text), "app_client_portal_links"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app_find_client_invitation"(text), "app_client_portal_links"(text) TO versaostudio_app;

-- O histórico dos convites fica: a aplicação revoga, nunca apaga.
REVOKE DELETE, TRUNCATE ON "ClientInvitation" FROM versaostudio_app;
