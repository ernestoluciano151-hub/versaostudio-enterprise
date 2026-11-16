-- Etapa 6 — autenticação e RBAC (ADR-014). Só acrescenta: nenhuma instrução apaga dados.
-- A função app_user_memberships muda de assinatura (DROP + CREATE da função, sem dados).

-- ============================================================================================
-- 1. Concessões pontuais (docs/security/rbac.md §5): só acrescentam ao papel, nunca retiram.
--    Os valores têm de existir no catálogo (src/domain/identity/permissions.ts, 73 permissões).
-- ============================================================================================
ALTER TABLE "Membership" ADD COLUMN "grantedPermissions" text[] NOT NULL DEFAULT '{}';
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_granted_permissions_known" CHECK (
  "grantedPermissions" <@ ARRAY[
    'org:read', 'org:update', 'org:delete', 'user:read', 'user:invite', 'user:update',
    'user:change_role', 'user:deactivate', 'user:reset_mfa', 'session:revoke_any', 'lead:read', 'lead:create',
    'lead:update', 'lead:assign', 'lead:delete', 'client:read', 'client:create', 'client:update',
    'client:delete', 'proposal:read', 'proposal:create', 'proposal:send', 'proposal:delete', 'booking:read',
    'booking:create', 'booking:update', 'booking:confirm', 'booking:cancel', 'booking:reschedule', 'production:read',
    'production:update', 'production:assign', 'resource:read', 'resource:manage', 'availability:manage', 'invoice:read',
    'invoice:create', 'invoice:issue', 'invoice:void', 'payment:read', 'payment:refund', 'payment:override',
    'ledger:read', 'reconciliation:run', 'price:read', 'price:manage', 'deliverable:read', 'deliverable:create',
    'deliverable:publish', 'deliverable:delete', 'file:upload', 'file:download', 'file:delete', 'content:read',
    'content:create', 'content:publish', 'content:delete', 'campaign:read', 'campaign:create', 'campaign:update',
    'campaign:launch', 'post:read', 'post:create', 'post:approve', 'post:publish', 'project:read',
    'project:create', 'project:update', 'project:deploy', 'domain:manage', 'audit:read', 'analytics:read',
    'analytics:financial'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);

-- ============================================================================================
-- 2. Organização activa da sessão. O cookie leva só o token; a organização fica na linha da
--    sessão e o papel é resolvido a cada pedido (ADR-014 §2.6). Apagar a organização limpa-a.
-- ============================================================================================
ALTER TABLE "Session" ADD COLUMN "activeOrganizationId" text;
ALTER TABLE "Session" ADD CONSTRAINT "Session_activeOrganizationId_fkey"
  FOREIGN KEY ("activeOrganizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================================================================
-- 3. Convites: um resultado só, e só para papéis da equipa (o cliente entra pelo portal).
-- ============================================================================================
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_single_outcome" CHECK (NOT ("acceptedAt" IS NOT NULL AND "revokedAt" IS NOT NULL));
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_staff_role" CHECK ("role" <> 'CLIENT');
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_expiry_after_creation" CHECK ("expiresAt" > "createdAt");

-- ============================================================================================
-- 4. Funções que atravessam organizações (SECURITY DEFINER, search_path fixo; ADR-013 §2.2)
-- ============================================================================================
-- As organizações de um utilizador, antes de haver contexto: agora com o nome (escolha da
-- organização) e as concessões (resolução do actor a cada pedido).
DROP FUNCTION "app_user_memberships"(text);
CREATE FUNCTION "app_user_memberships"(p_user_id text)
  RETURNS TABLE ("organizationId" text, "organizationName" text, "role" "Role", "isActive" boolean, "grantedPermissions" text[])
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT m."organizationId", o."name", m."role", m."isActive", m."grantedPermissions"
          FROM "Membership" m JOIN "Organization" o ON o."id" = m."organizationId"
         WHERE m."userId" = p_user_id $$;

-- Um convite pelo hash do token (ADR-014 §2.8). Quem tem o token já tem o convite: a função
-- não revela nada a quem não o tem (o hash de 32 bytes aleatórios não se adivinha).
CREATE FUNCTION "app_find_invitation"(p_token_hash text)
  RETURNS TABLE ("id" text, "organizationId" text, "organizationName" text, "email" text, "role" "Role",
                 "expiresAt" timestamptz, "acceptedAt" timestamptz, "revokedAt" timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT i."id", i."organizationId", o."name", i."email", i."role", i."expiresAt", i."acceptedAt", i."revokedAt"
          FROM "Invitation" i JOIN "Organization" o ON o."id" = i."organizationId"
         WHERE i."tokenHash" = p_token_hash $$;

REVOKE ALL ON FUNCTION "app_user_memberships"(text), "app_find_invitation"(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "app_user_memberships"(text), "app_find_invitation"(text) TO versaostudio_app;
