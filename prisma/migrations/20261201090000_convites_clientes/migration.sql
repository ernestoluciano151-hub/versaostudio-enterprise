-- Migração 019 (convites de clientes no backoffice, docs/roadmap/convites-clientes-proposta.md, D6): regras do
-- ClientInvitation agora que a equipa os cria e revoga num ecrã.
--   1. Um só convite em aberto (nem aceite nem revogado) por empresa e e-mail. Gerar um código novo revoga o
--      anterior na mesma transacção; o índice garante que dois pedidos em paralelo não deixam dois em aberto.
--   2. Depois de criado, um convite só muda para aceite ou para revogado, uma vez: o e-mail, o código, a empresa, a
--      validade e o autor ficam como nasceram, e um desfecho não se desfaz nem se reescreve.
-- Só acrescenta: 1 índice único parcial, 1 função e 1 trigger. Antes do índice, revoga os convites em aberto
-- repetidos, mantendo o mais recente de cada empresa e e-mail (em produção não há nenhum: o portal ainda não está no
-- ar; nas bases de desenvolvimento, os seeds criam um por empresa).
-- Rollback: docs/migrations/019-convites-clientes.md.

-- ============================================================================================
-- 1. Um convite em aberto por empresa e e-mail
-- ============================================================================================
UPDATE "ClientInvitation" i SET "revokedAt" = now()
 WHERE i."acceptedAt" IS NULL AND i."revokedAt" IS NULL
   AND EXISTS (SELECT 1 FROM "ClientInvitation" n
                WHERE n."organizationId" = i."organizationId" AND n."clientId" = i."clientId" AND n."email" = i."email"
                  AND n."acceptedAt" IS NULL AND n."revokedAt" IS NULL
                  AND (n."createdAt", n."id") > (i."createdAt", i."id"));

CREATE UNIQUE INDEX "ClientInvitation_one_open" ON "ClientInvitation"("organizationId", "clientId", "email")
  WHERE "acceptedAt" IS NULL AND "revokedAt" IS NULL;

-- ============================================================================================
-- 2. Um convite só muda para aceite ou revogado
-- ============================================================================================
CREATE FUNCTION "client_invitation_guard"() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
  AS $$
BEGIN
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organizationId" IS DISTINCT FROM OLD."organizationId"
     OR NEW."clientId" IS DISTINCT FROM OLD."clientId" OR NEW."email" IS DISTINCT FROM OLD."email"
     OR NEW."codeHash" IS DISTINCT FROM OLD."codeHash" OR NEW."expiresAt" IS DISTINCT FROM OLD."expiresAt"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'ClientInvitation %: depois de criado, só se aceita ou revoga', OLD."id"
      USING ERRCODE = 'check_violation';
  END IF;
  -- Um desfecho fica: o aceite com quem aceitou e as versões, a revogação com a sua data.
  IF OLD."acceptedAt" IS NOT NULL AND (NEW."acceptedAt" IS DISTINCT FROM OLD."acceptedAt"
     OR NEW."acceptedUserId" IS DISTINCT FROM OLD."acceptedUserId" OR NEW."termsVersion" IS DISTINCT FROM OLD."termsVersion"
     OR NEW."privacyVersion" IS DISTINCT FROM OLD."privacyVersion") THEN
    RAISE EXCEPTION 'ClientInvitation %: um convite aceite não muda', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."revokedAt" IS NOT NULL AND NEW."revokedAt" IS DISTINCT FROM OLD."revokedAt" THEN
    RAISE EXCEPTION 'ClientInvitation %: um convite revogado não muda', OLD."id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "ClientInvitation_guard" BEFORE UPDATE ON "ClientInvitation" FOR EACH ROW EXECUTE FUNCTION "client_invitation_guard"();

-- A função só corre pelo trigger: ninguém a executa directamente (verify.sh conta as funções da aplicação).
REVOKE ALL ON FUNCTION "client_invitation_guard"() FROM PUBLIC;
