-- Migração 018 (ADR-036 Área do Cliente, fusão com os painéis da equipa): o catálogo das concessões pontuais
-- (Membership.grantedPermissions) volta a ser exactamente o do código (src/domain/identity/permissions.ts).
-- Os dois ramos acrescentaram permissões em paralelo: a 017 (salários) redefiniu a regra com as dos painéis; aqui
-- entram as 4 do portal (proposal:respond, review:respond, service_request:create, project_message:send).
-- São permissões do CLIENT (âmbito «own»); estar no catálogo só quer dizer que o valor é conhecido, não que alguém
-- da equipa as recebe. Só alarga a lista: nenhuma linha existente deixa de ser válida.
-- Rollback: docs/migrations/018-permissoes-portal.md.

ALTER TABLE "Membership" DROP CONSTRAINT "Membership_granted_permissions_known";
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
    'deliverable:publish', 'deliverable:delete', 'deliverable:release', 'file:upload', 'file:download', 'file:delete',
    'file:read', 'file:update', 'file:purge', 'file:release_unscanned', 'file_category:manage', 'content:read',
    'content:create', 'content:publish', 'content:delete', 'campaign:read', 'campaign:create', 'campaign:update',
    'campaign:launch', 'post:read', 'post:create', 'post:approve', 'post:publish', 'project:read',
    'project:create', 'project:update', 'project:deploy', 'domain:manage', 'audit:read', 'analytics:read',
    'analytics:financial', 'deletion:approve', 'finance:amounts', 'panel:supervise', 'task:read', 'task:assign',
    'task:update', 'activity:log', 'activity:read_team', 'report:create', 'report:read', 'approval:decide',
    'expense:create', 'expense:read', 'expense:approve', 'time:log', 'time:read', 'production:budget',
    'payable:manage', 'sales:target', 'content:request', 'payroll:manage',
    'proposal:respond', 'review:respond', 'service_request:create', 'project_message:send'
  ]::text[]
  AND array_position("grantedPermissions", NULL) IS NULL
);
