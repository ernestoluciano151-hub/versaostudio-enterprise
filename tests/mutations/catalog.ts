// Catálogo de mutações das regras críticas (fase 9, D3). Cada entrada troca um texto exacto do código
// por uma versão errada da regra e diz que testes a têm de apanhar. `node scripts/qa/mutate.ts` aplica
// uma de cada vez, corre os testes, exige a falha e repõe o ficheiro. Uma entrada cujo texto já não
// existe no ficheiro falha o catálogo: actualiza-se a entrada, nunca se apaga para passar.
//
// kind "unit": corre com `npm test` (CI, a cada push). kind "db": precisa do Docker do test:db; corre
// antes de cada pedido de aprovação (`node scripts/qa/mutate.ts --kind db`).

export interface Mutation {
  /** Identificador estável, para --id. */
  readonly id: string;
  /** A regra, com o ADR ou a tarefa de onde vem. */
  readonly rule: string;
  readonly kind: "unit" | "db";
  /** Ficheiro mutado, a partir da raiz do repositório. */
  readonly file: string;
  /** Texto original: tem de aparecer exactamente uma vez no ficheiro. */
  readonly from: string;
  readonly to: string;
  /** Ficheiros de teste que têm de falhar com a mutação. */
  readonly tests: readonly string[];
}

const DOWNLOAD_POLICY = "src/domain/delivery/download-policy.ts";
const PAY_VERIFY = "src/domain/billing/payment-verification.ts";
const PAY_REQUEST = "src/domain/billing/payment-request.ts";
const PAY_VERIFIER = "src/application/billing/verify-payment.ts";
const PAY_UC = "src/application/billing/payment-requests.ts";
const PEDIDO_SQL = "prisma/migrations/20261203091000_pedido_pagamento/migration.sql";
const PAY_QUERIES_SQL = "prisma/migrations/20261204090000_pagamentos_consultas/migration.sql";
const PAY_STORE = "src/infra/payments/store.ts";
const PAY_APPYPAY = "src/infra/payments/appypay.ts";
const PAY_GATEWAY_DATE = "src/domain/billing/gateway-date.ts";
const PAY_CONTAINER = "src/infra/payments/container.ts";
const PAY_ENV = "src/infra/config/env.ts";
const PAY_SECRETS = "src/infra/config/secrets.ts";
const PAY_CONFIGURE = "deploy/configure-payments.sh";
const PAY_TOKEN_LIB = "deploy/lib/appypay-token.sh";
const PAY_DEPLOY = "deploy/deploy.sh";
const PAY_NOTICE = "src/application/billing/receive-gateway-notice.ts";
const PAY_PAGE_VIEW = "src/app/pagar/[codigo]/pay-view.tsx";
const PAY_PAGE_POLL = "src/app/pagar/[codigo]/poll.ts";
const PAY_STATUS_ROUTE = "src/app/api/pagar/[codigo]/estado/route.ts";
const PAY_NGINX = "deploy/nginx/templates/default.conf.template";
const ADMIN_NAV = "src/app/admin/_lib/nav.ts";
const PORTAL_DTO = "src/application/portal/dto.ts";
const PORTAL_READ = "src/application/portal/read-portal.ts";
const PORTAL_STORE = "src/infra/portal/store.ts";
const PAY_NOTICES = "src/infra/payments/notices.ts";
const PAY_NOTICE_ROUTE = "src/app/api/payments/appypay/webhook/route.ts";
const PAY_RECONCILE_OPS = "scripts/ops/payments-reconcile.ts";
const PAY_RECONCILE_SH = "deploy/payments-reconcile.sh";
const PAY_COMPOSE = "docker-compose.yml";
const PAY_CRON = "deploy/system/apply.sh";
const PAY_FEE_SQL = "prisma/migrations/20261204150000_pagamentos_comissao_comprovativo/migration.sql";
const PAY_RECEIPT = "src/domain/billing/payment-receipt.ts";
const PAY_MANUAL_UC = "src/application/billing/manual-payments.ts";
const PAY_MANUAL_SQL = "prisma/migrations/20261217091000_pagamento_cash_tpa/migration.sql";
const PAY_RECEIPTS_UC = "src/application/billing/payment-receipts.ts";
const PAY_RECEIPTS_INFRA = "src/infra/payments/receipts.ts";
const PAY_DEV_ROUTE = "src/app/api/dev/gateway-falso/pagar/route.ts";
const PORTAL_BLOCKS = "src/app/cliente/(area)/_components/blocks.tsx";
const SCAN = "src/domain/storage/scan.ts";
const ADMIN = "src/domain/delivery/deliverable-admin.ts";
const ADMIN_UC = "src/application/delivery/deliverables.ts";
const DELIVERABLE_STORE = "src/infra/storage/deliverable-store.ts";
const DOWNLOAD_STORE = "src/infra/storage/download-store.ts";
const RATE_LIMITER = "src/infra/cache/rate-limiter.ts";
const CLAMD = "src/infra/storage/clamd.ts";
const LEGACY = "src/domain/content/legacy-redirects.ts";
const NGINX = "deploy/nginx/templates/default.conf.template";
const SEO = "src/domain/content/seo.ts";
const SITE_FILE = "src/domain/content/site.ts";
const CONTACTS = "src/domain/content/contacts.ts";
const ROLE_MAILBOXES = "src/domain/panels/mailboxes.ts";
const OBFUSCATED = "src/components/contact/ObfuscatedEmail.tsx";
const RESEND = "src/infra/email/resend.ts";
const LEAD_NOTIFIER = "src/infra/leads/notifier.ts";
const PRICES = "src/domain/content/prices.ts";
const SERVICES_FILE = "src/domain/content/services.ts";
const SECTIONS = "src/app/(public)/_components/sections.tsx";
const INDEXNOW = "src/domain/content/indexnow.ts";
const NOTIFY = "src/application/seo/notify-search-engines.ts";
const ANALYTICS = "src/domain/content/analytics.ts";
const MEDIA = "src/domain/content/media.ts";
const MEDIA_PLAYBACK = "src/domain/content/media-playback.ts";
const SITE_VIDEO = "src/app/(public)/_components/media/SiteVideo.tsx";
const MEDIA_PREPARE = "scripts/site-media/prepare.ts";
const SUBMIT_LEAD = "src/application/leads/submit-public-lead.ts";
const LEAD_STORE = "src/infra/leads/lead-store.ts";
const TURNSTILE = "src/infra/leads/turnstile.ts";

const T = {
  downloadPolicy: "tests/domain/download-policy.test.ts",
  scan: "tests/domain/scan.test.ts",
  library: "tests/domain/library.test.ts",
  admin: "tests/domain/deliverable-admin.test.ts",
  adminDb: "tests/db/deliverables-admin.test.ts",
  uploadsDb: "tests/db/uploads.test.ts",
  downloadsDb: "tests/db/downloads.test.ts",
  clamd: "tests/infra/clamd.test.ts",
  site: "tests/domain/site-content.test.ts",
  payments: "tests/domain/payments.test.ts",
  paymentsApp: "tests/application/payments.test.ts",
  fakeGateway: "tests/infra/fake-gateway.test.ts",
  paymentsDb: "tests/db/payment-requests.test.ts",
  paymentsStoreDb: "tests/db/payments-store.test.ts",
  appypay: "tests/infra/appypay.test.ts",
  paymentsConfig: "tests/infra/payments-config.test.ts",
  paymentsTooling: "tests/tooling/payments-config.test.ts",
  paymentNotice: "tests/application/payment-notice.test.ts",
  payPage: "tests/ui/pay-page.test.ts",
  paymentsUi: "tests/ui/payments-ui.test.ts",
  paymentDisplay: "tests/domain/payment-request-display.test.ts",
  portalRead: "tests/application/portal-read.test.ts",
  paymentsReconcileTooling: "tests/tooling/payments-reconcile.test.ts",
  paymentFeeReceipt: "tests/domain/payment-fee-receipt.test.ts",
  paymentReceipts: "tests/application/payment-receipts.test.ts",
  receiptEmail: "tests/infra/payment-receipt-email.test.ts",
  devGatewayRoute: "tests/ui/dev-gateway-route.test.ts",
  portalDataDb: "tests/db/portal-data.test.ts",
  portalDeliverablesUi: "tests/ui/portal-deliverables.test.ts",
  contacts: "tests/domain/contacts.test.ts",
  contactsUi: "tests/ui/contacts-ui.test.ts",
  resend: "tests/infra/resend.test.ts",
  prices: "tests/domain/prices.test.ts",
  packagesUi: "tests/ui/packages-view.test.ts",
  indexnow: "tests/domain/indexnow.test.ts",
  analytics: "tests/domain/web-analytics.test.ts",
  media: "tests/domain/site-media.test.ts",
  leads: "tests/domain/leads.test.ts",
  turnstile: "tests/domain/turnstile.test.ts",
  leadsDb: "tests/db/leads.test.ts",
  deletion: "tests/domain/deletion.test.ts",
  deletionDb: "tests/db/deletions.test.ts",
  panelShell: "tests/ui/panel-shell.test.ts",
  panelsDb: "tests/db/panels.test.ts",
  panelAccess: "tests/domain/panel-access.test.ts",
  panelWork: "tests/domain/panel-work.test.ts",
  panelMemberUi: "tests/ui/panel-member.test.ts",
  panelCommand: "tests/domain/panel-command.test.ts",
  panelCommandUi: "tests/ui/panel-command.test.ts",
  panelCommandDb: "tests/db/panel-command.test.ts",
  panelProduction: "tests/domain/panel-production.test.ts",
  panelProductionUi: "tests/ui/panel-production.test.ts",
  panelProductionDb: "tests/db/production.test.ts",
  panelBusiness: "tests/domain/panel-business.test.ts",
  panelBusinessUi: "tests/ui/panel-business.test.ts",
  panelBusinessDb: "tests/db/business.test.ts",
  panelFlow: "tests/domain/panel-flow.test.ts",
  panelFlowDb: "tests/db/flow.test.ts",
  panelLive: "tests/domain/panel-live.test.ts",
  panelLiveUi: "tests/ui/panel-live.test.ts",
  panelLiveDb: "tests/db/live.test.ts",
  clientLiveDb: "tests/db/client-live.test.ts",
  panelPayroll: "tests/domain/panel-payroll.test.ts",
  panelPayrollUi: "tests/ui/panel-payroll.test.ts",
  panelPayrollDb: "tests/db/payroll.test.ts",
};

const PANELS_SQL = "prisma/migrations/20261125180000_paineis_equipa/migration.sql";
const NOTIFICATIONS_SQL = "prisma/migrations/20261125210000_notificacoes_equipa/migration.sql";
const COMMAND_UC = "src/application/panels/command-center.ts";
const ADMIN_PANEL_UC = "src/application/panels/admin-panel.ts";
const COMMAND_STORE = "src/infra/panels/command-store.ts";
const PRODUCTION_UC = "src/application/panels/production.ts";
const PRODUCTION_UI = "src/app/admin/_components/panel/production.tsx";
const PRODUCTION_STORE = "src/infra/panels/production-store.ts";
const NEGOCIO_SQL = "prisma/migrations/20261126150000_negocio/migration.sql";
const SALARIOS_SQL = "prisma/migrations/20261129090000_salarios/migration.sql";
const PAYROLL_UC = "src/application/panels/payroll.ts";
const PAYROLL_STORE = "src/infra/panels/payroll-store.ts";
const FLOW_DOMAIN = "src/domain/panels/flow.ts";
const FLOW_UC = "src/application/panels/flow.ts";
const FLOW_STORE = "src/infra/panels/flow-store.ts";
const LIVE_DOMAIN = "src/domain/panels/live.ts";
const LIVE_UC = "src/application/panels/live.ts";
const LIVE_HUB = "src/infra/realtime/panel-signal.ts";
const TEMPO_REAL_SQL = "prisma/migrations/20261128090000_tempo_real/migration.sql";

const DELETIONS = "src/application/governance/deletions.ts";
const DELETION_SQL = "prisma/migrations/20261125090000_eliminacao_autorizada/migration.sql";
// ADR-040: a migração 018 volta a definir project_guard() e sales_target_guard() (CREATE OR REPLACE). Vale a
// última definição, por isso as mutações dessas duas funções aplicam-se aqui e não nas migrações 014 e 015.
const PAPEIS_SQL = "prisma/migrations/20261130090000_papeis_unificados/migration.sql";

const CLIENTS_UC = "src/application/clients/manage-clients.ts";
const CLIENTS_STORE = "src/infra/clients/store.ts";
const CONVITES_SQL = "prisma/migrations/20261201090000_convites_clientes/migration.sql";
const CLIENTS_T = { unit: "tests/application/clients.test.ts", auth: "tests/application/client-auth.test.ts", db: "tests/db/client-invitations.test.ts" } as const;

export const MUTATIONS: readonly Mutation[] = [
  // ── Fecho de caixa e download do cliente (ADR-016 §2.8, ADR-019) ──
  {
    id: "download.invoice-not-required", rule: "ADR-046 D10: o cliente só descarrega com saldo liquidado E pelo menos uma cobrança registada", kind: "unit", file: DOWNLOAD_POLICY,
    from: "return f.isProtected && !f.released && !(isSettled(f.balances) && f.hasRegisteredCharge);",
    to: "return f.isProtected && !f.released && !isSettled(f.balances);",
    tests: [T.downloadPolicy, T.admin],
  },
  {
    id: "download.release-ignored", rule: "ST-6.3: um entregável libertado descarrega sem o saldo", kind: "unit", file: DOWNLOAD_POLICY,
    from: "return f.isProtected && !f.released && !(isSettled(f.balances) && f.hasRegisteredCharge);",
    to: "return f.isProtected && !(isSettled(f.balances) && f.hasRegisteredCharge);",
    tests: [T.downloadPolicy, T.admin],
  },
  {
    id: "download.settled-threshold", rule: "ADR-019: saldo ≤ 0 em todas as moedas; um cêntimo em dívida bloqueia", kind: "unit", file: DOWNLOAD_POLICY,
    from: "return balances.every((b) => b.balanceMinor <= 0n);", to: "return balances.every((b) => b.balanceMinor <= 1n);",
    tests: [T.downloadPolicy],
  },
  {
    id: "download.expiry-inclusive", rule: "ADR-016: no instante do prazo o link já expirou", kind: "unit", file: DOWNLOAD_POLICY,
    from: "d.expiresAt.getTime() <= facts.now.getTime()", to: "d.expiresAt.getTime() < facts.now.getTime()",
    tests: [T.downloadPolicy, T.admin],
  },
  {
    id: "download.limit-inclusive", rule: "ADR-016: atingido o limite de downloads, recusa", kind: "unit", file: DOWNLOAD_POLICY,
    from: "d.downloadCount >= d.downloadLimit", to: "d.downloadCount > d.downloadLimit",
    tests: [T.downloadPolicy, T.admin],
  },
  {
    id: "download.unpublished-visible", rule: "ADR-016: fora de um entregável publicado, o ficheiro não existe para o cliente", kind: "unit", file: DOWNLOAD_POLICY,
    from: "if (!d || !d.published || d.purged || d.accessType !== \"CLIENT_ONLY\") return deny(\"NOT_FOUND\");",
    to: "if (!d || d.purged || d.accessType !== \"CLIENT_ONLY\") return deny(\"NOT_FOUND\");",
    tests: [T.downloadPolicy, T.admin],
  },

  // ── Verificação antivírus e partilha (ADR-022, ADR-024, ADR-025) ──
  {
    id: "scan.share-without-confirmation", rule: "ADR-025: um «não analisado» da equipa só chega ao cliente com a partilha confirmada", kind: "unit", file: SCAN,
    from: "return audience === \"team\" || f.clientShareConfirmedAt !== null ? \"allowed\" : \"not_confirmed\";", to: "return \"allowed\";",
    tests: [T.scan],
  },
  {
    id: "scan.client-upload-unreleased", rule: "ADR-024: um «não analisado» enviado pelo cliente fica bloqueado até um OWNER o libertar", kind: "unit", file: SCAN,
    from: "if (f.uploadedByClient) return f.scanReleasedAt !== null ? \"allowed\" : \"not_released\";", to: "if (f.uploadedByClient) return \"allowed\";",
    tests: [T.scan],
  },
  {
    id: "scan.size-not-checked", rule: "ADR-022: o SHA-256 só vale se o tamanho lido for o declarado", kind: "unit", file: SCAN,
    from: "const shaOk = f.bytesRead === f.sizeBytes && f.computedSha256", to: "const shaOk = f.computedSha256",
    tests: [T.scan],
  },
  {
    id: "scan.restore-mismatch", rule: "ADR-022: um ficheiro com SHA-256 diferente não se restaura", kind: "unit", file: SCAN,
    from: "return status !== \"BLOCKED\" && status !== \"CHECKSUM_MISMATCH\";", to: "return status !== \"BLOCKED\";",
    tests: [T.scan],
  },
  {
    id: "scan.client-size-cap", rule: "ADR-024: o cliente envia no máximo o limite próprio, abaixo do da equipa", kind: "unit", file: SCAN,
    from: "return audience === \"client\" && policyMaxBytes > CLIENT_MAX_FILE_BYTES ? CLIENT_MAX_FILE_BYTES : policyMaxBytes;", to: "return policyMaxBytes;",
    tests: [T.scan],
  },

  // ── Biblioteca (ADR-021) ──
  {
    id: "library.restore-window", rule: "ADR-021: 30 dias de restauro depois de eliminar", kind: "unit", file: "src/domain/storage/library.ts",
    from: "return new Date(deletedAt.getTime() + RESTORE_DAYS * DAY_MS);", to: "return new Date(deletedAt.getTime() + (RESTORE_DAYS - 1) * DAY_MS);",
    tests: [T.library],
  },

  // ── Entregáveis no backoffice (ADR-027) ──
  {
    id: "deliverables.detach-while-published", rule: "ADR-027: só se tira um ficheiro com o entregável fora do cliente", kind: "unit", file: ADMIN,
    from: "return !isClientFacing(d) && d.status !== \"PURGED\";", to: "return d.status !== \"PURGED\";",
    tests: [T.admin],
  },
  {
    id: "deliverables.hard-delete-with-logs", rule: "ADR-027 D2: com registos de acesso, nunca se apaga a linha", kind: "unit", file: ADMIN,
    from: "return d.publishedAt === null && !hasAccessLogs ? \"hard\" : \"purge\";", to: "return d.publishedAt === null ? \"hard\" : \"purge\";",
    tests: [T.admin],
  },
  {
    id: "deliverables.empty-confirmation", rule: "ADR-027 D2: um título vazio nunca confirma a eliminação", kind: "unit", file: ADMIN,
    from: "return typed.trim() !== \"\" && typed.trim() === title.trim();", to: "return typed.trim() === title.trim();",
    tests: [T.admin],
  },
  {
    id: "deliverables.finance-to-everyone", rule: "ADR-027 D3: o saldo e a factura só saem com ledger:read", kind: "unit", file: ADMIN_UC,
    from: "finance: canSeeFinance ? finance : null,", to: "finance,",
    tests: [T.admin],
  },
  {
    id: "deliverables.payment-label", rule: "ADR-027 D3: a equipa vê «Bloqueado: pagamento pendente», sem valores", kind: "unit", file: ADMIN,
    from: "\"Bloqueado: pagamento pendente\"", to: "\"Bloqueado\"",
    tests: [T.admin],
  },
  {
    id: "deliverables.withdraw-clears-published", rule: "ADR-027 D1: retirar do cliente guarda a data de publicação", kind: "db", file: DELIVERABLE_STORE,
    from: "data: { status: \"ARCHIVED\" },", to: "data: { status: \"ARCHIVED\", publishedAt: null },",
    tests: [T.adminDb],
  },
  {
    id: "deliverables.list-without-own", rule: "ADR-027: no âmbito own, só os projectos atribuídos", kind: "db", file: DELIVERABLE_STORE,
    from: "...(scope === \"own\" ? { assignments: { some: { organizationId: org, userId: actor.userId } } } : {}),\n      };\n      const where",
    to: "\n      };\n      const where",
    tests: [T.adminDb],
  },
  {
    id: "deliverables.detach-log-counts-as-access", rule: "ADR-027: o registo de «tirar ficheiro» não conta como acesso ao entregável", kind: "db", file: DELIVERABLE_STORE,
    from: "action: \"MOVED\", reason: `retirado do entregável", to: "deliverableId: id, action: \"MOVED\", reason: `retirado do entregável",
    tests: [T.adminDb],
  },

  // ── Libertação e retenção na página (ADR-028) ──
  {
    id: "release.unprotected", rule: "ADR-028: só um entregável protegido se liberta", kind: "unit", file: ADMIN,
    from: "return d.isProtected && d.status !== \"PURGED\" && d.releasedAt === null;", to: "return d.status !== \"PURGED\" && d.releasedAt === null;",
    tests: [T.admin],
  },
  {
    id: "release.revoke-purged", rule: "ADR-028: não se revoga num entregável eliminado", kind: "unit", file: ADMIN,
    from: "return d.status !== \"PURGED\" && d.releasedAt !== null;", to: "return d.releasedAt !== null;",
    tests: [T.admin],
  },
  // A permissão da libertação é verificada duas vezes: na página (releaseFromDeliverablePage) e no caso
  // de uso da ST-6.3 (releaseDeliverable). Mudar só a da página é equivalente (o ADMIN continua
  // recusado); a entrada muta a de dentro, que tests/db/downloads.test.ts chama directamente.
  {
    id: "release.permission", rule: "ST-6.3/ADR-028: libertar exige deliverable:release (o ADMIN não tem)", kind: "db", file: "src/application/storage/download.ts",
    from: "requirePermission(actor, \"deliverable:release\");", to: "requirePermission(actor, \"deliverable:publish\");",
    tests: ["tests/db/downloads.test.ts"],
  },
  {
    id: "release.revoke-unconfirmed", rule: "ADR-028: revogar exige a caixa marcada", kind: "unit", file: ADMIN_UC,
    from: "if (!confirmed) return { ok: false, code: \"confirmation_required\" };\n  const d = await deps.store.find(actor, scope, id);\n  if (!d) return { ok: false, code: \"not_found\" };\n  if (d.status === \"PURGED\") return { ok: false, code: \"already_purged\" };\n  if (!canRevokeRelease(d))",
    to: "const d = await deps.store.find(actor, scope, id);\n  if (!d) return { ok: false, code: \"not_found\" };\n  if (d.status === \"PURGED\") return { ok: false, code: \"already_purged\" };\n  if (!canRevokeRelease(d))",
    tests: [T.admin],
  },
  {
    id: "release.reason-length", rule: "ST-6.3: a justificação tem pelo menos 10 caracteres", kind: "unit", file: "src/application/storage/download.ts",
    from: "RELEASE_REASON = { min: 10, max: 500 }", to: "RELEASE_REASON = { min: 1, max: 500 }",
    tests: [T.admin],
  },
  {
    id: "release.store-purged", rule: "ADR-028: o store nunca liberta um entregável eliminado (regressão)", kind: "db", file: DOWNLOAD_STORE,
    from: "isProtected: true, status: { not: \"PURGED\" }, releasedAt: release", to: "isProtected: true, releasedAt: release",
    tests: [T.adminDb],
  },
  {
    id: "retention.invalid-day", rule: "ADR-028: um dia que não existe (30 de Fevereiro) é recusado", kind: "unit", file: ADMIN,
    from: "if (Number.isNaN(time) || luandaDay(new Date(time)) !== value)", to: "if (Number.isNaN(time))",
    tests: [T.admin],
  },
  {
    id: "retention.today-allowed", rule: "ADR-028: a data de retenção é depois de hoje", kind: "unit", file: ADMIN,
    from: "if (value <= luandaDay(now)) return", to: "if (value < luandaDay(now)) return",
    tests: [T.admin],
  },
  {
    id: "retention.utc-day", rule: "ADR-028: o dia é o de Luanda (UTC+1)", kind: "unit", file: ADMIN,
    from: "return new Date(at.getTime() + 3_600_000).toISOString().slice(0, 10);", to: "return at.toISOString().slice(0, 10);",
    tests: [T.admin],
  },
  {
    id: "retention.permission", rule: "ADR-028: marcar a retenção exige deliverable:delete", kind: "unit", file: ADMIN_UC,
    from: "const scope = await allowedChange(deps, actor, \"deliverable:delete\");\n  if (denied(scope)) return scope;\n  const parsed",
    to: "const scope = await allowedChange(deps, actor, \"deliverable:publish\");\n  if (denied(scope)) return scope;\n  const parsed",
    tests: [T.admin],
  },
  {
    id: "retention.audit-severity", rule: "ADR-028: a retenção fica no AuditLog como WARNING", kind: "db", file: DELIVERABLE_STORE,
    from: "\"deliverable.retention.set\", \"WARNING\"", to: "\"deliverable.retention.set\", \"INFO\"",
    tests: [T.adminDb],
  },
  {
    id: "retention.filter-ignored", rule: "ADR-028: o filtro «Retenção vencida» só mostra os vencidos", kind: "db", file: DELIVERABLE_STORE,
    from: "...(filters.retention === \"due\" ? { purgeAt: { lte: new Date() } } : {}),", to: "",
    tests: [T.adminDb],
  },

  // ── Limites de frequência (ADR-016 §2.2, ADR-019 §2.2; mapa das regras, fase 9) ──
  {
    id: "ratelimit.fail-open", rule: "Com o Redis em baixo, os limites falham fechados (o pedido não continua)", kind: "db", file: RATE_LIMITER,
    from: "(await this.redis.eval(HIT, 1, PREFIX + key, String(windowSeconds))) as [number, number];",
    to: "(await this.redis.eval(HIT, 1, PREFIX + key, String(windowSeconds)).catch(() => [0, 0])) as [number, number];",
    tests: [T.uploadsDb, T.downloadsDb],
  },

  // ── Espera pela resposta do clamd (falha de 22/11/2026, fase 9, D4) ──
  {
    id: "clamd.reply-timeout-idle-only", rule: "Depois do fim do envio, a espera pela resposta do clamd cresce com o tamanho enviado", kind: "unit", file: CLAMD,
    from: "socket.setTimeout(clamdReplyTimeoutMs(sent, this.config));", to: "socket.setTimeout(this.config.idleTimeoutMs ?? IDLE_TIMEOUT_MS);",
    tests: [T.clamd],
  },
  {
    id: "clamd.reply-timeout-size-ignored", rule: "A espera conta os bytes enviados ao clamd", kind: "unit", file: CLAMD,
    from: "sent += part.byteLength;", to: "sent += 0;",
    tests: [T.clamd],
  },
  {
    id: "clamd.reply-margin", rule: "1 GB tem pelo menos o dobro dos 127 s medidos em produção", kind: "unit", file: CLAMD,
    from: "const REPLY_MS_PER_MIB = 250;", to: "const REPLY_MS_PER_MIB = 100;",
    tests: [T.clamd],
  },

  // ── Site público, SP-1 (ADR-029) ──
  {
    id: "site.legacy-target", rule: "ADR-029 §2.1: /fotografia.html vai para /servicos/fotografia", kind: "unit", file: LEGACY,
    from: '{ from: "/fotografia.html", to: "/servicos/fotografia" },', to: '{ from: "/fotografia.html", to: "/fotografia" },',
    tests: [T.site],
  },
  {
    id: "site.nginx-map-missing", rule: "ADR-029 §2.1: o Nginx redirecciona os mesmos endereços que o Next", kind: "unit", file: NGINX,
    from: "    /design.html /servicos/design-branding;\n", to: "",
    tests: [T.site],
  },
  {
    id: "site.robots-admin", rule: "ADR-029 §2.2: o robots.txt bloqueia o backoffice", kind: "unit", file: SEO,
    from: 'export const ROBOTS_DISALLOW: readonly string[] = ["/admin", "/api", "/cliente", "/dev", "/pagar"];', to: 'export const ROBOTS_DISALLOW: readonly string[] = ["/api", "/cliente", "/dev", "/pagar"];',
    tests: [T.site],
  },
  {
    id: "site.robots-cliente", rule: "ADR-042: o robots.txt bloqueia a Área do Cliente", kind: "unit", file: SEO,
    from: 'export const ROBOTS_DISALLOW: readonly string[] = ["/admin", "/api", "/cliente", "/dev", "/pagar"];', to: 'export const ROBOTS_DISALLOW: readonly string[] = ["/admin", "/api", "/dev", "/pagar"];',
    tests: [T.site],
  },
  {
    id: "site.title-limit", rule: "copywriting §7: título até 60 caracteres", kind: "unit", file: SEO,
    from: "if (p.title.length > TITLE_MAX) errors.push(", to: "if (p.title.length > TITLE_MAX * 2) errors.push(",
    tests: [T.site],
  },
  {
    id: "site.jsonld-escape", rule: "ADR-029 §2.6: o JSON-LD não fecha a tag <script>", kind: "unit", file: SEO,
    from: 'return JSON.stringify(data).replace(/</g, "\\\\u003c");', to: "return JSON.stringify(data);",
    tests: [T.site],
  },
  {
    id: "site.canonical-www", rule: "ADR-029 §2.3 (D3): canónico sem www", kind: "unit", file: SITE_FILE,
    from: 'export const SITE_URL = "https://versaodigitallda.com";', to: 'export const SITE_URL = "https://www.versaodigitallda.com";',
    tests: [T.site],
  },
  // Contactos da empresa (ADR-044).
  {
    id: "contacts.mailto-subject", rule: "ADR-044 D2: o assunto do mailto vai codificado (%20, não espaços)", kind: "unit", file: CONTACTS,
    from: "options.subject ? `subject=${encodeURIComponent(options.subject)}` : \"\",", to: "options.subject ? `subject=${options.subject}` : \"\",",
    tests: [T.contacts],
  },
  {
    id: "contacts.spelled-out", rule: "ADR-044 D4: o texto de antes do JavaScript não é um endereço", kind: "unit", file: CONTACTS,
    from: "return `${MAILBOXES[key].user} (arroba) ${EMAIL_DOMAIN}`;", to: "return `${MAILBOXES[key].user}@${EMAIL_DOMAIN}`;",
    tests: [T.contacts, T.contactsUi],
  },
  {
    id: "contacts.server-html", rule: "ADR-044 D4: o servidor nunca envia o endereço montado", kind: "unit", file: OBFUSCATED,
    from: "useSyncExternalStore(subscribe, () => true, () => false)", to: "useSyncExternalStore(subscribe, () => true, () => true)",
    tests: [T.contactsUi],
  },
  {
    id: "contacts.pending-state", rule: "ADR-044 D4: antes do JavaScript não há ligação mailto", kind: "unit", file: OBFUSCATED,
    from: "  if (!ready) {", to: "  if (false) {",
    tests: [T.contactsUi],
  },
  {
    id: "contacts.owner-supervised", rule: "ADR-044 D5: a caixa da direcção só aparece ao próprio Titular", kind: "unit", file: ROLE_MAILBOXES,
    from: "  if (viewer.own) return entry;", to: "  if (viewer.own || entry.senders.length > 0) return entry;",
    tests: [T.contacts, T.contactsUi],
  },
  {
    id: "contacts.owner-client-facing", rule: "ADR-044 D5: a caixa da direcção nunca é o contacto dado ao cliente", kind: "unit", file: ROLE_MAILBOXES,
    from: '  OWNER: { senders: ["direccao"], clientFacing: "geral" },', to: '  OWNER: { senders: ["direccao"], clientFacing: "direccao" as "geral" },',
    tests: [T.contacts],
  },
  {
    id: "contacts.jsonld-area", rule: "ADR-044 D6: cada contactPoint diz que serve Angola", kind: "unit", file: SEO,
    from: "      areaServed: SITE.address.country,\n", to: "",
    tests: [T.contacts],
  },
  {
    id: "contacts.privacy-address", rule: "ADR-044 D3: a morada nova não muda o texto da política de privacidade", kind: "unit", file: SITE_FILE,
    from: "street: `${ADDRESS_LINE}, ${NEIGHBOURHOOD}`,", to: "street: `${ADDRESS_LINE}, ${NEIGHBOURHOOD}, Maianga`,",
    tests: [T.contacts],
  },
  {
    id: "contacts.quote-copy", rule: "ADR-044 D8: o aviso do pedido de orçamento leva cópia para o comercial", kind: "unit", file: CONTACTS,
    from: 'export const QUOTE_COPY_TO: readonly PublicMailboxKey[] = ["comercial"];', to: "export const QUOTE_COPY_TO: readonly PublicMailboxKey[] = [];",
    tests: [T.contacts, T.leads],
  },
  {
    id: "contacts.cc-sent", rule: "ADR-044 D8: a cópia chega ao pedido feito ao Resend", kind: "unit", file: RESEND,
    from: "          ...(cc.length > 0 ? { cc } : {}),\n", to: "",
    tests: [T.resend],
  },
  {
    id: "contacts.cc-dedupe", rule: "ADR-044 D8: o destinatário não se repete na cópia", kind: "unit", file: RESEND,
    from: ".filter((address) => address.toLowerCase() !== to.toLowerCase())", to: "",
    tests: [T.resend],
  },
  {
    id: "contacts.reply-to", rule: "ADR-044 D8: responde-se a quem fez o pedido", kind: "unit", file: LEAD_NOTIFIER,
    from: "...(lead.email ? { replyTo: lead.email } : {})", to: "",
    tests: [T.leads],
  },
  {
    id: "prices.minor-unit", rule: "ADR-045 / regra 1: o valor guarda-se em cêntimos de kwanza", kind: "unit", file: PRICES,
    from: "return { amountMinor: BigInt(units) * 100n, currency: \"AOA\" };", to: "return { amountMinor: BigInt(units), currency: \"AOA\" };",
    tests: [T.prices, T.packagesUi],
  },
  {
    id: "prices.invalid-accepted", rule: "ADR-045: um preço que não é um inteiro positivo é recusado", kind: "unit", file: PRICES,
    from: "if (!Number.isSafeInteger(units) || units <= 0) throw", to: "if (!Number.isSafeInteger(units)) throw",
    tests: [T.prices],
  },
  {
    id: "prices.vat-included", rule: "ADR-045 (responsável, 02/12): os valores do site não incluem IVA", kind: "unit", file: PRICES,
    from: "export const PRICES_INCLUDE_VAT = false;", to: "export const PRICES_INCLUDE_VAT = true;",
    tests: [T.prices, T.packagesUi],
  },
  {
    id: "prices.request-without-group", rule: "ADR-045: o pedido diz de que bloco é o pacote («Estúdio Mini»)", kind: "unit", file: PRICES,
    from: "return packages.label ? `${packages.label} ${pkg.name}` : pkg.name;", to: "return pkg.name;",
    tests: [T.prices, T.packagesUi, T.site],
  },
  {
    id: "prices.events-mini", rule: "ADR-045 (responsável, 02/12): Eventos Mini custa Kz 120.000", kind: "unit", file: SERVICES_FILE,
    from: "price: kz(120_000)", to: "price: kz(190_000)",
    tests: [T.prices, T.packagesUi],
  },
  {
    id: "prices.studio-urgent-fee", rule: "ADR-045 (responsável, 02/12): a taxa de urgência do estúdio é de Kz 3.000", kind: "unit", file: SERVICES_FILE,
    from: "notes: [`Entrega urgente: taxa de ${priceText(kz(3_000))}.`, VAT_NOTE],", to: "notes: [`Entrega urgente: taxa de ${priceText(kz(5_000))}.`, VAT_NOTE],",
    tests: [T.prices, T.packagesUi],
  },
  {
    id: "prices.jsonld-all-services", rule: "ADR-045: só os pacotes com preço têm oferta no JSON-LD", kind: "unit", file: SEO,
    from: "      if (!p.price) return [];\n      const price = schemaPrice(p.price);", to: "      const price = p.price ? schemaPrice(p.price) : \"0\";\n      if (!p.price) return [{ \"@type\": \"Offer\", name: p.name, price }];",
    tests: [T.prices, T.site],
  },
  {
    id: "prices.view-ignores-price", rule: "ADR-045: a página mostra o preço do conteúdo, não «A Negociar»", kind: "unit", file: SECTIONS,
    from: "{p.price ? priceText(p.price) : packages.priceLabel}", to: "{packages.priceLabel}",
    tests: [T.packagesUi],
  },
  {
    id: "indexnow.www", rule: "ADR-030 §2.3: só URLs de https://versaodigitallda.com (sem www)", kind: "unit", file: INDEXNOW,
    // As duas condições recusam o www sozinhas (origem e prefixo); a mutação troca a regra inteira.
    from: "return url.origin === SITE.origin && url.protocol === \"https:\" && !url.username && !url.password && !url.port && !url.hash && value.startsWith(`${SITE.origin}/`);",
    to: "return url.hostname.endsWith(SITE.hostname);",
    tests: [T.indexnow],
  },
  {
    id: "indexnow.accept-rejected", rule: "ADR-030 §2.3: só 200 e 202 são aceitação", kind: "unit", file: NOTIFY,
    from: "const ACCEPTED = new Set([200, 202]);", to: "const ACCEPTED = new Set([200, 202, 403, 422]);",
    tests: [T.indexnow],
  },
  {
    id: "indexnow.key-file-any", rule: "ADR-030 §2.2: o ficheiro só responde à chave configurada", kind: "unit", file: INDEXNOW,
    from: "if (!configured || !isIndexNowKey(configured) || requested !== configured)", to: "if (!configured || !isIndexNowKey(configured))",
    tests: [T.indexnow],
  },
  // ── Medição de visitas (ADR-031) ──
  {
    id: "analytics.any-env", rule: "ADR-031 §2.1: o script só em produção (o next dev e os testes não contam visitas)", kind: "unit", file: ANALYTICS,
    from: "if (nodeEnv !== \"production\") return null;", to: "if (nodeEnv === \"\") return null;",
    tests: [T.analytics],
  },
  {
    id: "analytics.token-unchecked", rule: "ADR-031 §2.2: token fora do formato parte o build", kind: "unit", file: ANALYTICS,
    from: "if (!TOKEN_PATTERN.test(token))", to: "if (token.length === 0)",
    tests: [T.analytics],
  },
  // ── Pedidos de orçamento (SP-3, ADR-032) ──
  {
    id: "leads.ip-limit-off", rule: "ADR-032 §2.3: limite de pedidos por IP antes de ler o pedido", kind: "unit", file: SUBMIT_LEAD,
    from: "if (!rate.allowed) {", to: "if (rate.allowed && !rate.allowed) {",
    tests: [T.leads],
  },
  {
    id: "leads.trap-ignored", rule: "ADR-032 §2.3: o campo-armadilha preenchido não grava nada", kind: "unit", file: SUBMIT_LEAD,
    from: "if ((raw.website ?? \"\") !== \"\" || !Number.isFinite(started)", to: "if (!Number.isFinite(started)",
    tests: [T.leads],
  },
  {
    id: "leads.no-consent", rule: "Lei n.º 22/11 (proposta §3): sem consentimento não há lead", kind: "unit", file: SUBMIT_LEAD,
    from: "consent: z.literal(\"sim\", { error: \"Precisamos da sua autorização para responder ao pedido.\" }),", to: "consent: z.string().optional(),",
    tests: [T.leads],
  },
  {
    id: "leads.store-without-org", rule: "ADR-032 §2.1: lead sem organização configurada não é escrito", kind: "db", file: LEAD_STORE,
    from: "if (!organizationId) throw new Error(\"lead: organização do site não configurada\");", to: "if (organizationId === undefined) throw new Error(\"x\");",
    tests: [T.leadsDb],
  },
  {
    id: "leads.list-cross-org", rule: "CLAUDE.md regra 8: a lista do backoffice filtra pela organização do actor", kind: "db", file: LEAD_STORE,
    from: "withTenant({ organizationId: actor.organizationId, userId: actor.userId }, (tx) =>", to: "withTenant({ organizationId: this.siteOrganizationId ?? actor.organizationId, userId: null }, (tx) =>",
    tests: [T.leadsDb],
  },
  {
    id: "turnstile.fail-open", rule: "ADR-032 §2.3: sem resposta da Cloudflare, o pedido não entra (falha fechada)", kind: "unit", file: TURNSTILE,
    from: "      log(\"lead.challenge_unreachable\", { status: error instanceof Error ? error.name : \"erro\" });\n      return false;",
    to: "      log(\"lead.challenge_unreachable\", { status: error instanceof Error ? error.name : \"erro\" });\n      return true;",
    tests: [T.turnstile],
  },
  {
    id: "turnstile.any-hostname", rule: "ADR-032 §2.3: uma resposta emitida noutro site não serve", kind: "unit", file: TURNSTILE,
    from: "if (!data.hostname || !TURNSTILE_HOSTNAMES.includes(data.hostname)) {", to: "if (!data.hostname) {",
    tests: [T.turnstile],
  },
  {
    id: "turnstile.any-action", rule: "ADR-032 §2.3: só respostas emitidas para o formulário de orçamento", kind: "unit", file: TURNSTILE,
    from: "if (data.action !== TURNSTILE_ACTION) {", to: "if (data.action === \"\") {",
    tests: [T.turnstile],
  },
  {
    id: "turnstile.secret-without-site-key", rule: "ADR-032 §2.3: o segredo sem a chave do site no código não liga a verificação", kind: "unit", file: "src/infra/leads/container.ts",
    from: "return secret && siteKey ? new CloudflareTurnstileVerifier", to: "return secret ? new CloudflareTurnstileVerifier",
    tests: [T.turnstile],
  },
  // ── Eliminação com autorização prévia e pedidos no backoffice (ADR-033) ──
  {
    id: "deletion.admin-direct", rule: "ADR-033 D2: só quem tem deletion:approve (OWNER) elimina já; os outros pedem", kind: "unit", file: DELETIONS,
    from: "return scopeOf(actor, \"deletion:approve\") ? \"direct\" : \"request\";", to: "return \"direct\";",
    tests: [T.deletion, T.admin],
  },
  {
    id: "deletion.self-approve", rule: "ADR-033 D2: ninguém aprova o próprio pedido", kind: "unit", file: DELETIONS,
    from: "  if (row.requestedById === actor.userId) return { ok: false, code: \"own_request\" };\n  const r = await deps.executors",
    to: "  const r = await deps.executors",
    tests: [T.deletion],
  },
  {
    id: "leads.manual-without-privacy-box", rule: "ADR-033 D1: um pedido registado no backoffice exige a pessoa informada da política", kind: "unit", file: "src/application/leads/manage-leads.ts",
    from: "informed: z.literal(\"sim\", { error: \"Confirme que a pessoa foi informada de como tratamos os dados.\" }),", to: "informed: z.string().optional(),",
    tests: [T.deletion],
  },
  {
    id: "deletion.db-self-approve", rule: "ADR-033: a base recusa que alguém decida o próprio pedido", kind: "db", file: DELETION_SQL,
    from: "      IF v_user = OLD.\"requestedById\" THEN", to: "      IF false THEN",
    tests: [T.deletionDb],
  },
  {
    id: "deletion.db-lead-unguarded", rule: "ADR-033: com sessão, um lead só se apaga com a autorização do OWNER na mesma transacção", kind: "db", file: DELETION_SQL,
    from: "  IF NOT deletion_authorized(OLD.\"organizationId\", 'LEAD', OLD.\"id\", false) THEN", to: "  IF false THEN",
    tests: [T.deletionDb],
  },
  // ── Painéis da equipa (ADR-034) ──
  {
    id: "nav.leads-ungated", rule: "ADR-034 Fase 1: o menu lateral só mostra «Pedidos» a quem tem lead:read", kind: "unit", file: "src/app/admin/_lib/nav.ts",
    from: "...(can(\"lead:read\") ? [", to: "...(true ? [",
    tests: [T.panelShell],
  },
  {
    id: "nav.badge-always", rule: "ADR-034 Fase 1: o número de autorizações só aparece quando há pedidos pendentes", kind: "unit", file: "src/app/admin/_lib/nav.ts",
    from: "...(ctx.pendingDeletions > 0 ? {", to: "...(ctx.pendingDeletions >= 0 ? {",
    tests: [T.panelShell],
  },
  {
    id: "panels.db-task-impersonate", rule: "ADR-034: uma tarefa é criada em nome de quem está na sessão", kind: "db", file: PANELS_SQL,
    from: "(NEW.\"createdById\" IS DISTINCT FROM v_user OR team_member_role", to: "(false OR team_member_role",
    tests: [T.panelsDb],
  },
  {
    id: "panels.db-report-read-twice", rule: "ADR-034: um reporte ao titular marca-se como lido uma vez", kind: "db", file: PANELS_SQL,
    from: "  IF OLD.\"readAt\" IS NOT NULL OR NEW.\"readAt\" IS NULL THEN", to: "  IF NEW.\"readAt\" IS NULL THEN",
    tests: [T.panelsDb],
  },
  {
    id: "panels.db-approval-self-decide", rule: "ADR-034: ninguém decide o próprio pedido de aprovação", kind: "db", file: PANELS_SQL,
    from: "    IF v_user = OLD.\"requestedById\" THEN", to: "    IF false THEN",
    tests: [T.panelsDb],
  },
  {
    id: "panels.db-expense-any-approver", rule: "ADR-034 (D2): só o OWNER e o FINANCE_MANAGER aprovam despesas", kind: "db", file: PANELS_SQL,
    from: "v_role NOT IN ('OWNER', 'FINANCE_MANAGER')", to: "v_role NOT IN ('OWNER', 'FINANCE_MANAGER', 'ADMIN', 'PRODUCER')",
    tests: [T.panelsDb],
  },
  {
    id: "panels.db-expense-self-approve", rule: "ADR-034: ninguém aprova a própria despesa", kind: "db", file: PANELS_SQL,
    from: "    IF v_user = OLD.\"submittedById\" THEN", to: "    IF false THEN",
    tests: [T.panelsDb],
  },
  {
    id: "panels.db-time-day-cap", rule: "ADR-034: no máximo 24 h registadas por pessoa e por dia", kind: "db", file: PANELS_SQL,
    from: "  IF v_total + NEW.\"minutes\" > 1440 THEN", to: "  IF v_total + NEW.\"minutes\" > 100000 THEN",
    tests: [T.panelsDb],
  },
  {
    id: "panels.open-others", rule: "ADR-034 Fase 3: sem panel:supervise, um membro só abre o seu painel (403)", kind: "unit", file: "src/domain/panels/access.ts",
    from: "  if (!supervisor) return { kind: \"forbidden\" };", to: "  if (false) return { kind: \"forbidden\" };",
    tests: [T.panelAccess],
  },
  {
    id: "panels.choose-without-supervise", rule: "ADR-034 Fase 3: o painel de outro papel só abre para quem supervisiona", kind: "unit", file: "src/domain/panels/access.ts",
    from: "return supervisor && isSupervisable(role) ? { kind: \"choose\", role } : { kind: \"forbidden\" };", to: "return isSupervisable(role) ? { kind: \"choose\", role } : { kind: \"forbidden\" };",
    tests: [T.panelAccess],
  },
  {
    id: "panels.admin-sees-finance", rule: "ADR-034 D2: em supervisão, os valores só para quem os vê todos (o ADMIN não)", kind: "unit", file: "src/domain/panels/access.ts",
    from: "showFinance: finance === \"all\" };", to: "showFinance: finance !== null || supervisor };",
    tests: [T.panelAccess],
  },
  {
    id: "panels.supervision-unaudited", rule: "ADR-034 §4: a supervisão fica no AuditLog", kind: "unit", file: "src/application/panels/open-panel.ts",
    from: "      await deps.panels.recordSupervision(actor, subject, slug, since, request);\n", to: "",
    tests: [T.panelAccess],
  },
  // ── Painéis, Fase 4 (ADR-034): trabalho do membro e notificações ──
  {
    id: "panels.db-notification-read-others", rule: "ADR-034 Fase 4: cada notificação só a lê o destinatário", kind: "db", file: NOTIFICATIONS_SQL,
    from: "CREATE POLICY \"TeamNotification_recipient_read\" ON \"TeamNotification\" AS RESTRICTIVE FOR SELECT TO versaostudio_app\n  USING (\"recipientId\" = NULLIF(current_setting('app.user_id', true), ''));\n", to: "",
    tests: [T.panelsDb],
  },
  {
    id: "panels.db-notification-impersonate", rule: "ADR-034 Fase 4: notifica-se em nome próprio", kind: "db", file: NOTIFICATIONS_SQL,
    from: "(NEW.\"actorId\" IS DISTINCT FROM v_user OR team_member_role", to: "(team_member_role",
    tests: [T.panelsDb],
  },
  {
    id: "panels.db-report-foreign-attachment", rule: "ADR-034 Fase 4: o anexo do reporte é um ficheiro do autor", kind: "db", file: NOTIFICATIONS_SQL,
    from: "          AND f.\"uploadedById\" = NEW.\"authorId\" AND f.\"deletedAt\" IS NULL", to: "          AND f.\"deletedAt\" IS NULL",
    tests: [T.panelsDb],
  },
  {
    id: "panels.work-cancel-without-assign", rule: "ADR-034 Fase 4: cancelar uma tarefa é de quem distribui o trabalho", kind: "unit", file: "src/domain/panels/work.ts",
    from: "  if ((from === \"CANCELLED\" || to === \"CANCELLED\") && !canCancel) return \"forbidden\";\n", to: "",
    tests: [T.panelWork],
  },
  {
    id: "panels.work-others-task", rule: "ADR-034 Fase 4: com âmbito «own», só as tarefas de que é responsável", kind: "unit", file: "src/application/panels/work.ts",
    from: "  if (scope === \"own\" && task.assigneeId !== actor.userId) return { ok: false, code: \"not_found\" };\n", to: "",
    tests: [T.panelWork],
  },
  {
    id: "panels.work-supervise-writes", rule: "ADR-034 §4: em supervisão não se age pela pessoa", kind: "unit", file: "src/application/panels/work.ts",
    from: "      updateTasks: own && canTasks && scope(\"task:update\") !== null,", to: "      updateTasks: canTasks && scope(\"task:update\") !== null,",
    tests: [T.panelWork],
  },
  {
    id: "panels.work-supervise-inbox", rule: "ADR-034 §4: as notificações de cada um não aparecem em supervisão", kind: "unit", file: "src/application/panels/work.ts",
    from: "  const notifications = own ? await deps.store.listNotifications(actor, 20) : null;", to: "  const notifications = await deps.store.listNotifications(actor, 20);",
    tests: [T.panelWork],
  },
  {
    id: "panels.work-owner-reports", rule: "ADR-034 Fase 4: o titular não reporta a si próprio", kind: "unit", file: "src/application/panels/work.ts",
    from: "  if (actor.role === \"OWNER\" || !scopeOf(actor, \"report:create\")) return FORBIDDEN;", to: "  if (!scopeOf(actor, \"report:create\")) return FORBIDDEN;",
    tests: [T.panelWork],
  },
  {
    id: "panels.ui-supervise-task-form", rule: "ADR-034 §4: em supervisão a lista de tarefas não tem formulário", kind: "unit", file: "src/app/admin/_components/panel/member.tsx",
    from: "      {update ? (\n        <ActionForm action={update.action}", to: "      {true ? (\n        <ActionForm action={update?.action ?? (async () => ({}))}",
    tests: [T.panelMemberUi],
  },
  // ── Painéis, Fase 5 (ADR-034): Centro de Comando e painel do Administrador ──
  {
    id: "panels.command-finance-leak", rule: "ADR-034 D2: sem finance:amounts não há valores no Centro de Comando", kind: "unit", file: COMMAND_UC,
    from: "  const finance = all(actor, \"finance:amounts\");\n", to: "  const finance = true;\n",
    tests: [T.panelCommand],
  },
  {
    id: "panels.command-approvals-open", rule: "ADR-034 Fase 5: a fila de aprovações é de quem decide", kind: "unit", file: COMMAND_UC,
    from: "  const approvals = all(actor, \"approval:decide\") ? await deps.store.pendingApprovals(actor) : null;", to: "  const approvals = await deps.store.pendingApprovals(actor);",
    tests: [T.panelCommand],
  },
  {
    id: "panels.command-revenue-leak", rule: "ADR-034 D2: receita vs custos só com analytics:financial e finance:amounts", kind: "unit", file: COMMAND_UC,
    from: "  if (all(actor, \"analytics:financial\") && all(actor, \"finance:amounts\")) {", to: "  if (true) {",
    tests: [T.panelCommand],
  },
  {
    id: "panels.command-reject-without-note", rule: "ADR-034 Fase 5: rejeitar exige o motivo", kind: "unit", file: COMMAND_UC,
    from: "}).refine((d) => d.decision === \"approve\" || d.note !== null,", to: "}).refine(() => true,",
    tests: [T.panelCommand],
  },
  {
    id: "panels.command-approve-keeps-note", rule: "ADR-034 Fase 5: aprovar não leva nota", kind: "unit", file: COMMAND_UC,
    from: "  const note = parsed.data.decision === \"reject\" ? parsed.data.note : null;", to: "  const note = parsed.data.note;",
    tests: [T.panelCommand],
  },
  {
    id: "panels.command-comment-self", rule: "ADR-034 Fase 5: ninguém comenta a si próprio", kind: "unit", file: COMMAND_UC,
    from: "  if (!ID.test(memberId) || memberId === actor.userId) return { ok: false, code: \"not_found\" };", to: "  if (!ID.test(memberId)) return { ok: false, code: \"not_found\" };",
    tests: [T.panelCommand],
  },
  {
    id: "panels.command-margin-rounding", rule: "ADR-034 Fase 5: margem em bigint, arredondada a meio para longe do zero", kind: "unit", file: "src/domain/panels/command.ts",
    from: "  const rounded = q >= 0n ? (q + 1n) / 2n : (q - 1n) / 2n;", to: "  const rounded = q / 2n;",
    tests: [T.panelCommand],
  },
  {
    id: "panels.admin-task-without-assign", rule: "ADR-034 Fase 5: criar tarefas para a equipa exige task:assign", kind: "unit", file: ADMIN_PANEL_UC,
    from: "  if (!all(actor, \"task:assign\")) return FORBIDDEN;\n  const parsed = newTaskSchema.safeParse(raw);", to: "  const parsed = newTaskSchema.safeParse(raw);",
    tests: [T.panelCommand],
  },
  {
    id: "panels.admin-task-past-due", rule: "ADR-034 Fase 5: o prazo de uma tarefa nova não é no passado", kind: "unit", file: ADMIN_PANEL_UC,
    from: "  if (dueAt && dueAt < luandaDay(deps.clock.now()).start) return { ok: false, code: \"invalid\", message: \"O prazo não pode ser no passado.\" };\n", to: "",
    tests: [T.panelCommand],
  },
  {
    id: "panels.ui-own-request-form", rule: "ADR-034 Fase 5: o próprio pedido não tem formulário de decisão", kind: "unit", file: "src/app/admin/_components/panel/command.tsx",
    from: "              {a.requestedById === actorId ? (", to: "              {false ? (",
    tests: [T.panelCommandUi],
  },
  {
    id: "panels.ui-decision-notice", rule: "ADR-034 Fase 5: depois de decidir, a confirmação aparece (o formulário sai da fila)", kind: "unit", file: "src/app/admin/(painel)/painel/[papel]/page.tsx",
    from: "      const notice = doneNotice(query.feito);", to: "      const notice = null;",
    tests: [T.panelCommandUi],
  },
  {
    id: "panels.db-invoiced-receipts", rule: "ADR-034 Fase 5: os recibos não contam como facturação (seriam contados duas vezes)", kind: "db", file: COMMAND_STORE,
    from: "type: { in: [\"INVOICE\", \"CREDIT_NOTE\"] }", to: "type: { in: [\"INVOICE\", \"CREDIT_NOTE\", \"RECEIPT\"] }",
    tests: [T.panelCommandDb],
  },
  {
    id: "panels.db-credit-notes-added", rule: "ADR-034 Fase 5: as notas de crédito subtraem", kind: "db", file: COMMAND_STORE,
    from: "(r.type === \"CREDIT_NOTE\" ? -r.totalMinor : r.totalMinor)", to: "r.totalMinor",
    tests: [T.panelCommandDb],
  },
  {
    id: "panels.db-decide-own", rule: "ADR-034 Fase 5: ninguém decide o próprio pedido (resposta clara antes da base)", kind: "db", file: COMMAND_STORE,
    from: "      if (a.requestedById === actor.userId) return \"own\";\n", to: "",
    tests: [T.panelCommandDb],
  },
  {
    id: "panels.db-decide-no-audit", rule: "CLAUDE.md regra 16: a decisão fica na auditoria", kind: "db", file: COMMAND_STORE,
    from: "action: \"approval.decide\"", to: "action: \"approval.decided\"",
    tests: [T.panelCommandDb],
  },
  {
    id: "panels.db-live-team-owner", rule: "ADR-034 Fase 5: a equipa ao vivo é a equipa, sem o titular", kind: "db", file: COMMAND_STORE,
    from: "        where: { organizationId: org, isActive: true, role: { notIn: [\"CLIENT\", \"OWNER\"] }, user: { deletedAt: null } },\n        select: { role: true,", to: "        where: { organizationId: org, isActive: true, role: { notIn: [\"CLIENT\"] }, user: { deletedAt: null } },\n        select: { role: true,",
    tests: [T.panelCommandDb],
  },
  {
    id: "db.transaction-max-wait-default", rule: "Espera por uma transacção: 10 s, não os 2 s por omissão do Prisma (P2028 com a máquina ocupada)", kind: "db", file: "src/infra/db/prisma.ts",
    from: "    transactionOptions: { maxWait: TRANSACTION_MAX_WAIT_MS },\n", to: "",
    tests: ["tests/db/tenant-wait.test.ts"],
  },
  // ── Fase 6: produção (ADR-035) ──
  {
    id: "panels.production-budget-without-amounts", rule: "ADR-035: definir o orçamento exige production:budget e finance:amounts (o produtor só o vê)", kind: "unit", file: PRODUCTION_UC,
    from: "  if (!all(actor, \"production:budget\") || !all(actor, \"finance:amounts\")) return FORBIDDEN;", to: "  if (!all(actor, \"production:budget\")) return FORBIDDEN;",
    tests: [T.panelProduction],
  },
  {
    id: "panels.production-budget-leak", rule: "ADR-034 D2 / ADR-035: o orçamento só com production:budget", kind: "unit", file: PRODUCTION_UC,
    from: "  const canSeeBudget = all(actor, \"production:budget\");", to: "  const canSeeBudget = true;",
    tests: [T.panelProduction],
  },
  {
    id: "panels.production-crew-only", rule: "ADR-035: com âmbito «own», só as sessões em que a pessoa está escalada", kind: "unit", file: PRODUCTION_UC,
    from: "(scopeOf(actor, p) === \"own\" && shoot.crewIds.includes(actor.userId))", to: "scopeOf(actor, p) === \"own\"",
    tests: [T.panelProduction],
  },
  {
    id: "panels.production-editor-only", rule: "ADR-035: com âmbito «own», só as edições de que a pessoa é o editor", kind: "unit", file: PRODUCTION_UC,
    from: "(scopeOf(actor, p) === \"own\" && job.editorId === actor.userId)", to: "scopeOf(actor, p) === \"own\"",
    tests: [T.panelProduction],
  },
  {
    id: "panels.production-cancel-shoot-without-assign", rule: "ADR-035: cancelar uma sessão é de quem cria folhas (production:assign)", kind: "unit", file: PRODUCTION_UC,
    from: "    if (!all(actor, \"production:assign\")) return FORBIDDEN;\n    if (!shootIsOpen(", to: "    if (!shootIsOpen(",
    tests: [T.panelProduction],
  },
  {
    id: "panels.production-cancel-edit-without-assign", rule: "ADR-035: cancelar uma edição é de quem distribui o trabalho (production:assign)", kind: "unit", file: PRODUCTION_UC,
    from: "    if (!all(actor, \"production:assign\")) return FORBIDDEN;\n    if (!editIsOpen(", to: "    if (!editIsOpen(",
    tests: [T.panelProduction],
  },
  {
    id: "panels.production-decide-own", rule: "ADR-035: ninguém decide o próprio pedido de equipamento", kind: "unit", file: PRODUCTION_UC,
    from: "  if (req.requesterId === actor.userId) return { ok: false, code: \"own\" };\n", to: "",
    tests: [T.panelProduction],
  },
  {
    id: "panels.production-reject-without-note", rule: "ADR-035: recusar um pedido de equipamento exige o motivo", kind: "unit", file: PRODUCTION_UC,
    from: "d.decision === \"approve\" || d.note !== null", to: "true",
    tests: [T.panelProduction],
  },
  {
    id: "panels.work-time-over-day", rule: "ADR-035: uma entrada de horas não passa das 24 h", kind: "unit", file: "src/domain/panels/work.ts",
    from: "minutes > TIME_LIMITS.dayMinutes", to: "minutes > 100_000",
    tests: [T.panelProduction],
  },
  {
    id: "panels.work-time-back-days", rule: "ADR-035: horas só de hoje até 31 dias para trás", kind: "unit", file: "src/domain/panels/work.ts",
    from: "today.getTime() - date.getTime() > TIME_LIMITS.backDays * DAY_MS", to: "false",
    tests: [T.panelProduction],
  },
  {
    id: "panels.ui-budget-column", rule: "ADR-034 D2: sem production:budget não há coluna de orçamento", kind: "unit", file: PRODUCTION_UI,
    from: "...(canSeeBudget ? [", to: "...(true ? [",
    tests: [T.panelProductionUi],
  },
  {
    id: "panels.ui-own-equipment-request", rule: "ADR-035: o próprio pedido de equipamento não aparece para decidir", kind: "unit", file: PRODUCTION_UI,
    from: "rows.filter((r) => r.requesterId !== actorId)", to: "rows.filter(() => true)",
    tests: [T.panelProductionUi],
  },
  {
    id: "panels.ui-brand-empty-state", rule: "ADR-034 D4: estado vazio honesto quando o projecto não tem assets da marca", kind: "unit", file: PRODUCTION_UI,
    from: "props.brand ? (props.brand.get(j.project.id) ?? []) : null", to: "props.brand?.get(j.project.id) ?? null",
    tests: [T.panelProductionUi],
  },
  {
    id: "panels.db-edit-once-per-shoot", rule: "ADR-035: uma sessão vai uma vez para a edição (salvo se a anterior foi cancelada)", kind: "db", file: PRODUCTION_STORE,
    from: "      if (open > 0) throw new Refused(\"conflict\");\n", to: "",
    tests: [T.panelProductionDb],
  },
  {
    id: "panels.db-approve-reserves", rule: "ADR-035: aprovar um pedido para uma sessão reserva o equipamento nela", kind: "db", file: PRODUCTION_STORE,
    from: "if (decision === \"approve\" && r.shootId && r.resourceId) {", to: "if (false) {",
    tests: [T.panelProductionDb],
  },
  {
    id: "panels.db-budget-no-audit", rule: "CLAUDE.md regra 16 / ADR-035: definir o orçamento fica na auditoria", kind: "db", file: PRODUCTION_STORE,
    from: "\"project.production_budget\"", to: "\"project.budget\"",
    tests: [T.panelProductionDb],
  },
  // ── Fase 7: painéis de negócio (ADR-036) ──
  {
    id: "panels.lead-closed-to-closed", rule: "ADR-036 N1: de ganho ou perdido só se reabre (não se passa de um fechado a outro)", kind: "unit", file: "src/domain/panels/business.ts",
    from: "leadIsOpen(from) || leadIsOpen(s)", to: "true",
    tests: [T.panelBusiness],
  },
  {
    id: "panels.finance-overview-access", rule: "ADR-034 D2: sem finance:amounts (all) não há visão financeira", kind: "unit", file: "src/application/panels/finance.ts",
    from: "if (!seesFinance(actor)) return null;\n  const now = deps.clock.now();", to: "const now = deps.clock.now();",
    tests: [T.panelBusiness],
  },
  {
    id: "panels.target-past-month", rule: "ADR-036 N4: a meta de um mês passado não muda (o desempenho do mês já foi medido com ela)", kind: "unit", file: "src/application/panels/sales.ts",
    from: "if (month < monthDateOf(deps.clock.now())) return invalid", to: "if (false) return invalid",
    tests: [T.panelBusiness],
  },
  {
    id: "panels.db-payable-role", rule: "ADR-036 N7: a base recusa contas a pagar a quem não tem payable:manage", kind: "db", file: NEGOCIO_SQL,
    from: "'payable:manage', ARRAY['OWNER', 'FINANCE_MANAGER']", to: "'payable:manage', ARRAY['OWNER', 'FINANCE_MANAGER', 'ADMIN']",
    tests: [T.panelBusinessDb],
  },
  {
    id: "panels.db-target-owner", rule: "ADR-036 N7: a base recusa metas a quem não tem sales:target", kind: "db", file: PAPEIS_SQL,
    from: "'sales:target', ARRAY['OWNER']", to: "'sales:target', ARRAY['OWNER', 'FINANCE_MANAGER']",
    tests: [T.panelBusinessDb],
  },
  {
    id: "panels.db-published-at-rounding", rule: "ADR-036 N6: publicar não falha pelo arredondamento ao milissegundo", kind: "db", file: NEGOCIO_SQL,
    from: "IF NEW.\"publishedAt\" > now()::timestamptz(3) THEN", to: "IF NEW.\"publishedAt\" > now() THEN",
    tests: [T.panelBusinessDb],
  },
  {
    id: "panels.db-claim-once", rule: "ADR-036 N5: dois a assumir o mesmo pedido, fica um só responsável", kind: "db", file: "src/infra/panels/sales-store.ts",
    from: "ownerId: null, deletedAt: null }, data: { ownerId: actor.userId }", to: "deletedAt: null }, data: { ownerId: actor.userId }",
    tests: [T.panelBusinessDb],
  },
  {
    id: "panels.db-piece-request-audit", rule: "CLAUDE.md regra 16 / ADR-036 N8: o pedido de peça fica na auditoria", kind: "db", file: "src/infra/panels/content-store.ts",
    from: "\"task.content_request\"", to: "\"task.create\"",
    tests: [T.panelBusinessDb],
  },

  // ── Fluxo entre painéis e Mapa de Fluxo (ADR-037, Fase 8) ──
  {
    id: "flow.stage-step", rule: "ADR-037 F3: a fase muda um passo de cada vez", kind: "unit", file: FLOW_DOMAIN,
    from: "PIPELINE_STAGES[direction === \"next\" ? i + 1 : i - 1]", to: "PIPELINE_STAGES[direction === \"next\" ? i + 2 : i - 1]",
    tests: [T.panelFlow],
  },
  {
    id: "flow.code-next", rule: "ADR-037 F1: o código seguinte é o maior já usado + 1 (não o último da lista)", kind: "unit", file: FLOW_DOMAIN,
    from: "if (Number.isSafeInteger(n) && n > max) max = n;", to: "if (Number.isSafeInteger(n) && n > 0) max = n;",
    tests: [T.panelFlow],
  },
  {
    id: "flow.code-stop-words", rule: "ADR-037 F1: a base do código ignora «de», «Lda»…", kind: "unit", file: FLOW_DOMAIN,
    from: "w.length > 0 && !STOP_WORDS.has(w)", to: "w.length > 0",
    tests: [T.panelFlow],
  },
  {
    id: "flow.start-own-lead", rule: "ADR-037 F1: no painel pessoal só se passa à produção um negócio seu", kind: "unit", file: FLOW_UC,
    from: "if (!lead || lead.ownerId !== actor.userId) return NOT_FOUND;", to: "if (!lead) return NOT_FOUND;",
    tests: [T.panelFlow],
  },
  {
    id: "flow.start-past-target", rule: "ADR-037 F1: o prazo não pode ser no passado", kind: "unit", file: FLOW_UC,
    from: "if (targetDate && targetDate < luandaDay(now).start)", to: "if (false)",
    tests: [T.panelFlow],
  },
  {
    id: "flow.start-email-required", rule: "ADR-037 F2: sem cliente e sem e-mail, o formulário pede o e-mail", kind: "unit", file: FLOW_UC,
    from: "if (!clientEmail) return invalid(", to: "if (false) return invalid(",
    tests: [T.panelFlow],
  },
  {
    id: "flow.moves-stages-role", rule: "ADR-037 F3: só project:update em toda a organização muda fases", kind: "unit", file: FLOW_UC,
    from: "all(actor, \"project:update\") && can(actor, \"production:read\")", to: "can(actor, \"production:read\")",
    tests: [T.panelFlow],
  },
  {
    id: "flow.ready-access", rule: "ADR-034 D2 / ADR-037 F5: «Prontos a facturar» só a quem lê as facturas de toda a organização", kind: "unit", file: FLOW_UC,
    from: "if (!all(actor, \"invoice:read\")) return null;", to: "",
    tests: [T.panelFlow],
  },
  {
    id: "flow.map-access", rule: "ADR-037 F6: o Mapa de Fluxo só a quem supervisiona", kind: "unit", file: FLOW_UC,
    from: "if (!all(actor, \"panel:supervise\")) return null;", to: "",
    tests: [T.panelFlow],
  },
  {
    id: "flow.db-stage-step", rule: "ADR-037 F3: a base recusa saltos de fase", kind: "db", file: PAPEIS_SQL,
    from: "abs(v_new - v_old) <> 1", to: "abs(v_new - v_old) > 5",
    tests: [T.panelFlowDb],
  },
  {
    id: "flow.db-stage-permission", rule: "ADR-037 F3: a base recusa mudar a fase sem project:update", kind: "db", file: PAPEIS_SQL,
    from: "'project:update', ARRAY['OWNER', 'ADMIN', 'PRODUCER']", to: "'project:update', ARRAY['OWNER', 'ADMIN', 'PRODUCER', 'CONTENT_MANAGER']",
    tests: [T.panelFlowDb],
  },
  {
    id: "flow.db-auto-never-back", rule: "ADR-037 F3: a passagem automática a Edição nunca recua", kind: "db", file: PAPEIS_SQL,
    from: "OR v_old IS NULL OR v_old > 3 OR NOT EXISTS (", to: "OR v_old IS NULL OR NOT EXISTS (",
    tests: [T.panelFlowDb],
  },
  {
    id: "flow.db-from-won-lead", rule: "ADR-037 F1: a base só aceita projecto de um negócio ganho", kind: "db", file: PAPEIS_SQL,
    from: "AND l.\"status\"::text = 'WON'", to: "AND l.\"status\"::text <> 'LOST'",
    tests: [T.panelFlowDb],
  },
  {
    id: "flow.db-ready-to-invoice-filter", rule: "ADR-037 F5: com factura, o projecto sai de «Prontos a facturar»", kind: "db", file: FLOW_STORE,
    from: "where: { organizationId: actor.organizationId, status: \"DELIVERED\", invoices: { none: { status: { not: \"VOID\" } } } },",
    to: "where: { organizationId: actor.organizationId, status: \"DELIVERED\" },",
    tests: [T.panelFlowDb],
  },
  {
    id: "flow.db-finance-fallback", rule: "ADR-037 F5: sem gestor financeiro, o aviso vai aos titulares", kind: "db", file: FLOW_STORE,
    from: "if (to2.length === 0) to2 = await membersWith(tx, actor, [\"OWNER\"]);", to: "",
    tests: [T.panelFlowDb],
  },
  // ── Fase 9: actualização automática (ADR-038) ──
  {
    id: "live.backoff", rule: "ADR-038 §2.4: depois de falhas, a espera dobra (40, 80, 160 s)", kind: "unit", file: LIVE_DOMAIN,
    from: "pace.retryFirstMs * 2 ** Math.min(failures - 1, 8)", to: "pace.retryFirstMs * Math.min(failures - 1, 8)",
    tests: [T.panelLive],
  },
  {
    id: "live.idle-pause", rule: "ADR-038 §2.5: aos 15 min sem actividade deixa de perguntar (a sessão continua a expirar)", kind: "unit", file: LIVE_DOMAIN,
    from: "if (s.idleMs >= LIVE_IDLE_PAUSE_MS) return \"idle\";", to: "if (s.idleMs > LIVE_IDLE_PAUSE_MS * 4) return \"idle\";",
    tests: [T.panelLive],
  },
  {
    id: "live.wait-editing", rule: "ADR-038 §2.3 («Esperar»): com um formulário a meio, as novidades esperam", kind: "unit", file: LIVE_DOMAIN,
    from: "return s.editing ? \"wait\" : \"refresh\";", to: "return \"refresh\";",
    tests: [T.panelLive],
  },
  {
    id: "live.select-default", rule: "ADR-038 §2.3: uma lista sem opção marcada não conta como alterada", kind: "unit", file: LIVE_DOMAIN,
    from: "!f.multiple && i === 0", to: "false",
    tests: [T.panelLive],
  },
  {
    id: "live.typing-checkbox", rule: "ADR-038 §2.3: o foco numa caixa de escolha não é «a escrever»", kind: "unit", file: LIVE_DOMAIN,
    from: "\"time\", \"week\"]);", to: "\"time\", \"week\", \"checkbox\"]);",
    tests: [T.panelLive],
  },
  {
    id: "live.signal-own-org", rule: "ADR-038 §2.1: o sinal é o da organização de quem pergunta", kind: "unit", file: LIVE_UC,
    from: "deps.signals.signal(actor.organizationId)", to: "deps.signals.signal(actor.userId)",
    tests: [T.panelLive],
  },
  {
    id: "live.route-no-refresh", rule: "ADR-038 §2.5: perguntar pelo sinal não prolonga a sessão", kind: "unit", file: "src/app/api/painel/sinal/route.ts",
    from: "resolveActor(identity(), request.headers, { refresh: false })", to: "resolveActor(identity(), request.headers)",
    tests: [T.panelLiveUi],
  },
  {
    // ADR-040: nenhum papel activo tem finance:amounts 🔒, por isso trocar por `withValues` passou a ser
    // equivalente. A mutação passa a ser a de dar valores a quem assume pedidos (o ADMIN, sem valores, D2).
    id: "sales.unassigned-values", rule: "rbac.md: valores nos pedidos sem responsável só com finance:amounts em toda a organização; o ADMIN assume pedidos sem os ver (D2)", kind: "unit", file: "src/application/panels/sales.ts",
    from: 'const unassignedWithValues = all(actor, "finance:amounts");', to: "const unassignedWithValues = canClaim;",
    tests: [T.panelBusiness],
  },
  {
    id: "sales.unassigned-column", rule: "rbac.md: sem valores nos pedidos sem responsável, a tabela não tem a coluna do valor", kind: "unit", file: "src/app/admin/_components/panel/sales.tsx",
    from: "...(pipeline.unassignedWithValues ? [{", to: "...(pipeline.withValues ? [{",
    tests: [T.panelBusinessUi],
  },
  {
    id: "live.db-table-missing", rule: "ADR-038 §2.2: todas as tabelas que os painéis lêem avisam", kind: "db", file: TEMPO_REAL_SQL,
    from: "'TeamActivity', 'TeamNotification',", to: "'TeamActivity',",
    tests: [T.panelLiveDb],
  },
  {
    id: "live.db-delete", rule: "ADR-038 §2.2: apagar também avisa", kind: "db", file: TEMPO_REAL_SQL,
    from: "AFTER INSERT OR UPDATE OR DELETE ON %I", to: "AFTER INSERT OR UPDATE ON %I",
    tests: [T.panelLiveDb],
  },
  {
    id: "live.db-payload-org", rule: "ADR-038 §2.2: o aviso leva o id da organização (e só ele)", kind: "db", file: TEMPO_REAL_SQL,
    from: "PERFORM pg_notify('panel_change', org);", to: "PERFORM pg_notify('panel_change', TG_TABLE_NAME);",
    tests: [T.panelLiveDb],
  },
  {
    id: "live.db-hub-org", rule: "ADR-038 §2.1: o sinal de uma organização só muda com escritas nela", kind: "db", file: LIVE_HUB,
    from: "this.counts.set(key, (this.counts.get(key) ?? 0) + 1);", to: "for (const k of [key, ...this.counts.keys()]) this.counts.set(k, (this.counts.get(k) ?? 0) + 1);",
    tests: [T.panelLiveDb],
  },
  {
    id: "live.db-hub-epoch", rule: "ADR-038 §2.4: ao voltar a ligar, todos os sinais mudam (recarrega o que se perdeu)", kind: "db", file: LIVE_HUB,
    from: "    this.counts.clear();\n    this.epoch = randomBytes(6).toString(\"base64url\");\n    this.attempt = 0;", to: "    this.attempt = 0;",
    tests: [T.panelLiveDb],
  },
  {
    id: "live.db-session-refresh", rule: "ADR-038 §2.5: a sessão lida com refresh: false não se prolonga", kind: "db", file: "src/infra/identity/auth-gateway.ts",
    from: "options.refresh === false ? { disableRefresh: true } : undefined", to: "undefined",
    tests: [T.panelLiveDb],
  },
  // ── ADR-048 Etapa 3: o tempo real da conversa e o sinal da Área do Cliente (migração 031) ──
  {
    id: "live.conversation-pace", rule: "ADR-048 §3.5: com a conversa aberta, pergunta de 5 em 5 s", kind: "unit", file: LIVE_DOMAIN,
    from: "intervalMs: 5_000, retryFirstMs: 10_000", to: "intervalMs: 20_000, retryFirstMs: 10_000",
    tests: [T.panelLive],
  },
  {
    id: "live.reconnect-cap", rule: "ADR-048 §3.5: sem rede, no máximo 60 s entre tentativas", kind: "unit", file: LIVE_DOMAIN,
    from: "return Math.min(pace.retryFirstMs * 2 ** Math.min(failures - 1, 8), pace.retryMaxMs);", to: "return pace.retryFirstMs * 2 ** Math.min(failures - 1, 8);",
    tests: [T.panelLive],
  },
  {
    id: "live.recovered-refresh", rule: "ADR-048 §3.5: ao voltar a ligação, pede os dados uma vez", kind: "unit", file: LIVE_DOMAIN,
    from: "if (s.received === s.known && !s.recovered) return \"none\";", to: "if (s.received === s.known) return \"none\";",
    tests: [T.panelLive],
  },
  {
    id: "live.client-own-company", rule: "ADR-048 §3.5: o sinal do cliente é o da sua empresa, não o da organização", kind: "unit", file: "src/application/portal/live.ts",
    from: "deps.signals.clientSignal(actor.organizationId, actor.clientId)", to: "deps.signals.clientSignal(actor.organizationId, actor.organizationId)",
    tests: [T.panelLive],
  },
  {
    id: "live.client-route-no-refresh", rule: "ADR-048 §3.5: perguntar pelo sinal do cliente não prolonga a sessão", kind: "unit", file: "src/app/api/cliente/sinal/route.ts",
    from: "resolveClientActor(clientAuth(), request.headers, { refresh: false })", to: "resolveClientActor(clientAuth(), request.headers)",
    tests: [T.panelLiveUi],
  },
  {
    id: "live.db-client-payload", rule: "ADR-048 §5 (031): o aviso do cliente leva a organização e a empresa (e só elas)", kind: "db", file: "prisma/migrations/20261214090000_sinal_do_cliente/migration.sql",
    from: "PERFORM pg_notify('client_conversation_change', NEW.\"organizationId\" || ':' || NEW.\"clientId\");", to: "PERFORM pg_notify('client_conversation_change', NEW.\"organizationId\" || ':' || NEW.\"body\");",
    tests: [T.clientLiveDb],
  },
  {
    id: "live.db-client-hub-company", rule: "ADR-048 §3.5: o sinal de uma empresa não muda com a escrita de outra da mesma organização", kind: "db", file: LIVE_HUB,
    from: "else if (m.channel === CLIENT_CHANNEL && CLIENT_KEY.test(m.payload)) this.bump(`c:${m.payload}`);", to: "else if (m.channel === CLIENT_CHANNEL && CLIENT_KEY.test(m.payload)) for (const k of this.counts.keys()) this.bump(k.startsWith(\"c:\") ? k : `c:${m.payload}`);",
    tests: [T.clientLiveDb],
  },
  // ── ADR-039: o titular fora da supervisão; salários sem comissões ──
  {
    id: "panels.owner-not-supervised", rule: "ADR-039: ninguém supervisiona o painel do titular", kind: "unit", file: "src/domain/panels/access.ts",
    from: "  if (!isSupervisable(member.role)) return { kind: \"forbidden\" };\n", to: "",
    tests: [T.panelAccess],
  },
  {
    id: "panels.owner-not-chosen", rule: "ADR-039: o painel do titular não aparece para escolher um membro a supervisionar", kind: "unit", file: "src/domain/panels/access.ts",
    from: "supervisor && isSupervisable(role) ? { kind: \"choose\", role }", to: "supervisor ? { kind: \"choose\", role }",
    tests: [T.panelAccess],
  },
  {
    id: "panels.owner-no-comment", rule: "ADR-039: ninguém comenta ao titular a partir da supervisão", kind: "unit", file: COMMAND_UC,
    from: "  if (!isSupervisable(member.role)) return FORBIDDEN;\n", to: "",
    tests: [T.panelCommand],
  },
  {
    id: "payroll.owner-only", rule: "ADR-039: só o titular (payroll:manage e finance:amounts) lê e decide salários", kind: "unit", file: PAYROLL_UC,
    from: "const managesPayroll = (actor: Actor) => all(actor, \"payroll:manage\") && all(actor, \"finance:amounts\");",
    to: "const managesPayroll = (actor: Actor) => all(actor, \"payroll:manage\") || all(actor, \"finance:amounts\");",
    tests: [T.panelPayroll],
  },
  {
    id: "payroll.salary-latest", rule: "ADR-039: vale o salário mais recente com início até ao mês", kind: "unit", file: "src/domain/panels/payroll.ts",
    from: "s.effectiveFrom.getTime() <= month.getTime()", to: "true",
    tests: [T.panelPayroll],
  },
  {
    id: "payroll.cancelled-pending", rule: "ADR-039: um salário cancelado volta a «Por autorizar»", kind: "unit", file: "src/domain/panels/payroll.ts",
    from: "payables.filter((p) => p.status !== \"CANCELLED\")", to: "payables",
    tests: [T.panelPayroll],
  },
  {
    id: "payroll.only-pending", rule: "ADR-039: autorizar não duplica os já autorizados", kind: "unit", file: PAYROLL_UC,
    from: ".filter((l) => l.status === \"pending\" && l.salary);", to: ".filter((l) => l.salary);",
    tests: [T.panelPayroll],
  },
  {
    id: "payroll.past-salary", rule: "ADR-039: um salário novo não muda meses passados", kind: "unit", file: PAYROLL_UC,
    from: "if (from < current) return invalid", to: "if (false) return invalid",
    tests: [T.panelPayroll],
  },
  {
    id: "payroll.no-manual-salary", rule: "ADR-039: o gestor financeiro não regista salários à mão", kind: "unit", file: "src/domain/panels/business.ts",
    from: "export const MANUAL_PAYABLE_KINDS = [\"SUPPLIER\", \"FREELANCER\"] as const", to: "export const MANUAL_PAYABLE_KINDS = [\"SUPPLIER\", \"FREELANCER\", \"SALARY\"] as const",
    tests: [T.panelBusinessUi],
  },
  {
    id: "payroll.ui-no-commission", rule: "ADR-039: a meta não pede comissão", kind: "unit", file: "src/app/admin/_components/panel/sales.tsx",
    from: "                    Meta em Kz\n", to: "                    Meta em Kz\n                    <input name=\"commission\" />\n",
    tests: [T.panelBusinessUi],
  },
  {
    id: "payroll.db-owner-only", rule: "ADR-039: a base recusa salários autorizados por quem não é titular", kind: "db", file: SALARIOS_SQL,
    from: "IF v_user IS NULL OR NOT business_can(NEW.\"organizationId\", v_user, 'payroll:manage', ARRAY['OWNER']) THEN",
    to: "IF v_user IS NULL OR NOT business_can(NEW.\"organizationId\", v_user, 'payroll:manage', ARRAY['OWNER', 'FINANCE_MANAGER']) THEN",
    tests: [T.panelPayrollDb],
  },
  {
    id: "payroll.db-amount", rule: "ADR-039: a base recusa um salário com outro valor que não o em vigor", kind: "db", file: SALARIOS_SQL,
    from: "IF v_amount IS NULL OR v_amount <> NEW.\"amountMinor\" OR v_currency <> NEW.\"currency\" THEN", to: "IF v_amount IS NULL THEN",
    tests: [T.panelPayrollDb],
  },
  {
    id: "payroll.db-task-no-values", rule: "ADR-034 D2 / ADR-039: a tarefa do financeiro não leva valores (o administrador lê tarefas)", kind: "db", file: PAYROLL_STORE,
    from: "const title = `Creditar os salários de ${label}`;", to: "const title = `Creditar os salários de ${label} (${formatMinor(a.lines.reduce((n, l) => n + l.amountMinor, 0n), \"AOA\")})`;",
    tests: [T.panelPayrollDb],
  },
  // ── Clientes e convites para a Área do Cliente (ADR-041) ──
  {
    id: "clients.browse-all", rule: "ADR-041 D2: a lista de clientes é só para client:read de âmbito total", kind: "unit", file: CLIENTS_UC,
    from: "return scopeOf(actor, \"client:read\") === \"all\";", to: "return scopeOf(actor, \"client:read\") !== null;",
    tests: [CLIENTS_T.unit],
  },
  {
    id: "clients.invite-all", rule: "ADR-041 D2: convidar e revogar exige client:update de âmbito total", kind: "unit", file: CLIENTS_UC,
    from: "return scopeOf(actor, \"client:update\") === \"all\";", to: "return scopeOf(actor, \"client:update\") !== null;",
    tests: [CLIENTS_T.unit],
  },
  {
    id: "clients.invite-email-in-use", rule: "ADR-041: não se convida um e-mail que já tem conta (da equipa ou de outra empresa)", kind: "unit", file: "src/application/client-auth/invitation.ts",
    from: "  if (await deps.directory.emailInUse(email)) {", to: "  if (false) {",
    tests: [CLIENTS_T.auth],
  },
  {
    id: "clients.db-one-open", rule: "ADR-041 D6: a base aceita um só convite em aberto por cliente e e-mail", kind: "db", file: CONVITES_SQL,
    from: "CREATE UNIQUE INDEX \"ClientInvitation_one_open\"", to: "CREATE INDEX \"ClientInvitation_one_open\"",
    tests: [CLIENTS_T.db],
  },
  {
    id: "clients.db-reissue-revokes", rule: "ADR-041: um convite novo para o mesmo e-mail revoga o anterior", kind: "db", file: "src/infra/client-auth/directory.ts",
    from: "for (const previous of open) {", to: "for (const previous of open.slice(open.length)) {",
    tests: [CLIENTS_T.db],
  },
  {
    id: "clients.db-revoke-only-open", rule: "ADR-041: só se revoga um convite em aberto; activado ou revogado é final", kind: "db", file: CLIENTS_STORE,
    from: "where: { id: invitation.id, organizationId: actor.organizationId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() },",
    to: "where: { id: invitation.id, organizationId: actor.organizationId }, data: { revokedAt: new Date() },",
    tests: [CLIENTS_T.db],
  },
  {
    id: "clients.db-audit-no-pii", rule: "ADR-041 / regra 16: o AuditLog do cliente criado não leva dados pessoais", kind: "db", file: CLIENTS_STORE,
    from: "after: { origin: \"backoffice\", type: draft.type, hasTaxId: draft.taxId !== null }",
    to: "after: { origin: \"backoffice\", type: draft.type, hasTaxId: draft.taxId !== null, email: draft.email }",
    tests: [CLIENTS_T.db],
  },
  // ── Convite ao criar o cliente, com o código no fragmento do link (ADR-047). A permissão de convidar ao criar
  // não tem mutação própria: é verificada duas vezes (inviteClientContact e requirePermission no
  // createClientInvitation), e tirar uma só é equivalente; o teste «quem cria mas não pode convidar» cobre-a. ──
  {
    id: "clients.fragment-not-query", rule: "ADR-047 D2: o código vai no fragmento do link (#), nunca na parte que chega ao servidor", kind: "unit", file: "src/domain/clients/clients.ts",
    from: "return `${activationLink(siteUrl)}#${INVITE_CODE_FRAGMENT_KEY}=${formatInviteCode(canonical)}`;",
    to: "return `${activationLink(siteUrl)}&${INVITE_CODE_FRAGMENT_KEY}=${formatInviteCode(canonical)}`;",
    tests: ["tests/domain/clients.test.ts", CLIENTS_T.unit],
  },
  {
    id: "clients.fragment-erased", rule: "ADR-047 D2: a página de activação tira o código da barra de endereço antes de o validar", kind: "unit", file: "src/domain/clients/clients.ts",
    from: "  replace(`${location.pathname}${location.search}`);\n  return code;",
    to: "  return code;",
    tests: ["tests/domain/clients.test.ts"],
  },
  {
    id: "clients.create-invite-only-when-checked", rule: "ADR-047 D1: sem a caixa marcada, criar o cliente não cria convite nem envia e-mail", kind: "unit", file: CLIENTS_UC,
    from: "if (!invite) return { ok: true, id: created.id };",
    to: "if (invite === null) return { ok: true, id: created.id };",
    tests: [CLIENTS_T.unit],
  },
  // Média do site público (ADR-043).
  {
    id: "media.client-authorization", rule: "ADR-043 D2: trabalho de cliente só com a referência da autorização escrita", kind: "unit", file: MEDIA,
    from: 'if (item.origin === "client-work" && !item.authorization?.trim()) {', to: 'if (item.origin === "studio" && !item.authorization?.trim()) {',
    tests: [T.media],
  },
  {
    id: "media.clip-seconds", rule: "ADR-043 D4: o excerto que toca sozinho tem até 30 segundos", kind: "unit", file: MEDIA,
    from: "clipSeconds: 30,", to: "clipSeconds: 300,",
    tests: [T.media],
  },
  {
    id: "media.alt-required", rule: "ADR-043 D3: texto alternativo obrigatório em todas as peças", kind: "unit", file: MEDIA,
    from: "if (alt.length < MEDIA_LIMITS.altMin || alt.length > MEDIA_LIMITS.altMax) {", to: "if (alt.length > MEDIA_LIMITS.altMax) {",
    tests: [T.media],
  },
  {
    id: "media.file-own-folder", rule: "ADR-043 D2: cada ficheiro vive na pasta da sua peça, com o nome da variante e o hash", kind: "unit", file: MEDIA,
    from: "return new RegExp(`^site/${id}/${variant}-${HASH}\\\\.${ext}$`);", to: "return new RegExp(`^site/[a-z0-9-]+/${variant}-${HASH}\\\\.${ext}$`);",
    tests: [T.media],
  },
  {
    id: "media.csp-site-media", rule: "ADR-043 D7: a CSP do site aceita os vídeos do subdomínio da média", kind: "unit", file: NGINX,
    from: "media-src 'self' https://media.versaodigitallda.com;", to: "media-src 'self';",
    tests: [T.media],
  },
  {
    id: "media.csp-admin-closed", rule: "ADR-043 D7: a CSP do backoffice e da API não muda", kind: "unit", file: NGINX,
    from: "media-src 'self'; object-src", to: "media-src 'self' https://media.versaodigitallda.com; object-src",
    tests: [T.media],
  },
  {
    id: "media.play-half-visible", rule: "ADR-043 D6: o vídeo só toca com pelo menos metade visível", kind: "unit", file: MEDIA_PLAYBACK,
    from: "export const VIDEO_VISIBLE_RATIO = 0.5;", to: "export const VIDEO_VISIBLE_RATIO = 0;",
    tests: [T.media],
  },
  {
    id: "media.play-user-paused", rule: "ADR-043 D6 (WCAG 2.2.2): um vídeo pausado pela pessoa não volta a tocar sozinho", kind: "unit", file: MEDIA_PLAYBACK,
    from: "if (!chosen || chosen.userPaused) return null;", to: "if (!chosen) return null;",
    tests: [T.media],
  },
  {
    id: "media.play-needs-tap", rule: "ADR-043 D6: um vídeo que não pode arrancar sozinho só toca com um toque", kind: "unit", file: MEDIA_PLAYBACK,
    from: "if (!chosen.auto && chosen.key !== preferred) return null;", to: "if (!chosen.auto && chosen.key === preferred) return null;",
    tests: [T.media],
  },
  {
    id: "media.reduced-motion", rule: "ADR-043 D6: com «reduzir animações» nada toca sozinho", kind: "unit", file: MEDIA_PLAYBACK,
    from: "return !prefs.reducedMotion && !prefs.saveData;", to: "return !prefs.saveData;",
    tests: [T.media],
  },
  {
    id: "media.save-data", rule: "ADR-043 D6: com poupança de dados nada toca sozinho", kind: "unit", file: MEDIA_PLAYBACK,
    from: "return !prefs.reducedMotion && !prefs.saveData;", to: "return !prefs.reducedMotion;",
    tests: [T.media],
  },
  {
    id: "media.video-no-preload", rule: "ADR-043 D6: o vídeo não descarrega nada antes de tocar", kind: "unit", file: SITE_VIDEO,
    from: 'preload="none"', to: 'preload="auto"',
    tests: [T.media],
  },
  {
    id: "media.video-mobile-first", rule: "ADR-043 D4: a versão de telemóvel vem primeiro; quem ignora a regra de ecrã fica com a leve", kind: "unit", file: SITE_VIDEO,
    from: "<source src={mediaUrl(video.mobile.file, base)} media={VIDEO_MOBILE_QUERY} />\n        <source src={mediaUrl(video.desktop.file, base)} />",
    to: "<source src={mediaUrl(video.desktop.file, base)} />\n        <source src={mediaUrl(video.mobile.file, base)} media={VIDEO_MOBILE_QUERY} />",
    tests: [T.media],
  },
  {
    id: "media.prepare-strip-metadata", rule: "ADR-043 D2: os ficheiros saem sem EXIF nem GPS", kind: "unit", file: MEDIA_PREPARE,
    from: 'const STRIP = ["-map_metadata", "-1", "-map_chapters", "-1"];', to: "const STRIP: string[] = [];",
    tests: [T.media],
  },
  {
    id: "media.prepare-no-upscale", rule: "ADR-043 D3: a preparação nunca aumenta uma fotografia", kind: "unit", file: MEDIA_PREPARE,
    from: "return LIMITS.photoWidths.filter((w) => w <= sourceWidth);", to: "return [...LIMITS.photoWidths];",
    tests: [T.media],
  },
  // Termos da Área do Cliente (ADR-042): publicados só com o texto aprovado pelo responsável (02/12/2026).
  {
    id: "terms.approved-flag", rule: "ADR-042: os Termos aprovados a 02/12 estão publicados; um texto novo volta a rascunho", kind: "unit", file: "src/domain/content/terms.ts",
    from: "export const TERMS_APPROVED = true;", to: "export const TERMS_APPROVED = false;",
    tests: ["tests/domain/client-access.test.ts"],
  },
  {
    id: "terms.footer-gated", rule: "ADR-042: o rodapé só liga aos Termos com o texto aprovado", kind: "unit", file: "src/app/(public)/_components/site-chrome.tsx",
    from: "{TERMS_APPROVED ? (", to: "{true ? (",
    tests: ["tests/ui/site-nav.test.ts"],
  },
  // ── Pagamentos por referência (ADR-046): uma mutação por regra de dinheiro ──
  {
    id: "payments.amount-not-compared", rule: "ADR-046 §3: o montante confirmado tem de ser o guardado no servidor", kind: "unit", file: PAY_VERIFY,
    from: "return charge.amountMinor === payment.amountMinor && charge.currency === payment.currency", to: "return charge.currency === payment.currency",
    tests: [T.payments],
  },
  {
    id: "payments.reference-not-checked", rule: "ADR-046 D9: uma cobrança de outro identificador não muda nada", kind: "unit", file: PAY_VERIFY,
    from: 'if (charge.merchantRef !== payment.merchantRef) return { action: "keep", alert: "REFERENCE_MISMATCH" };',
    to: 'if (charge.merchantRef === "") return { action: "keep", alert: "REFERENCE_MISMATCH" };',
    tests: [T.payments],
  },
  {
    id: "payments.unknown-status-captures", rule: "ADR-046 §3: um estado do gateway que não se conhece nunca é pago", kind: "unit", file: PAY_VERIFY,
    from: 'return "UNKNOWN";', to: 'return "CAPTURED";',
    tests: [T.payments],
  },
  {
    id: "payments.closed-payment-reopened", rule: "payments-strategy §2: um pagamento fechado não volta a ser confirmado", kind: "unit", file: PAY_VERIFY,
    from: "if (!isAwaitingConfirmation(payment.status)) {", to: 'if (payment.status === "REFUNDED") {',
    tests: [T.payments],
  },
  {
    id: "payments.expiry-without-grace", rule: "ADR-046 D4: a referência só é dada por expirada depois da tolerância", kind: "unit", file: PAY_VERIFY,
    from: "now.getTime() >= expiresAt.getTime() + EXPIRY_GRACE_MS;", to: "now.getTime() >= expiresAt.getTime();",
    tests: [T.payments],
  },
  {
    id: "payments.state-failed-to-captured", rule: "payments-strategy §2: um pagamento falhado nunca passa a pago", kind: "unit", file: "src/domain/billing/payment-state.ts",
    from: "FAILED: [],", to: 'FAILED: ["CAPTURED"],',
    tests: [T.payments],
  },
  {
    id: "payments.decimal-cents", rule: "CLAUDE.md regra 1: o decimal do gateway converte-se para cêntimos sem perda", kind: "unit", file: "src/domain/billing/gateway-amount.ts",
    from: 'const cents = BigInt((match[2] ?? "").padEnd(DECIMALS, "0"));', to: 'const cents = BigInt(match[2] ?? "0");',
    tests: [T.payments],
  },
  {
    id: "payments.ref-prefix", rule: "ADR-046 D9: o identificador do site nunca começa por «VN»", kind: "unit", file: "src/domain/billing/merchant-ref.ts",
    from: 'export const SITE_REF_PREFIX = "VD";', to: 'export const SITE_REF_PREFIX = "VN";',
    tests: [T.payments],
  },
  {
    id: "payments.second-reference-while-pending", rule: "ADR-046 D11: um só pagamento em curso por pedido", kind: "unit", file: PAY_REQUEST,
    from: 'return !payments.some((p) => isAwaitingConfirmation(p) || p === "CAPTURED");', to: 'return !payments.some((p) => p === "CAPTURED");',
    tests: [T.payments],
  },
  {
    id: "payments.cancel-paid-request", rule: "ADR-046 D11: só se cancela um pedido por pagar", kind: "unit", file: PAY_REQUEST,
    from: 'export function canCancelRequest(status: PaymentRequestStatus): boolean {\n  return status === "OPEN";',
    to: 'export function canCancelRequest(status: PaymentRequestStatus): boolean {\n  return status !== "CANCELLED";',
    tests: [T.payments],
  },
  {
    id: "payments.credit-other-amount", rule: "ADR-046 §3: o crédito do pedido é o montante exacto do pedido", kind: "unit", file: PAY_REQUEST,
    from: "if (payment.amountMinor !== request.amountMinor || payment.currency !== request.currency) {", to: "if (payment.currency !== request.currency) {",
    tests: [T.payments],
  },
  // ── Pagamentos por referência: camada de aplicação e gateway falso (ADR-046 §3) ──
  {
    id: "payments.initiated-never-fails", rule: "ADR-046 D11: um pagamento iniciado sem cobrança no gateway não fica preso", kind: "unit", file: PAY_VERIFY,
    from: 'return now.getTime() >= payment.initiatedAt.getTime() + INITIATED_GRACE_MS ? { action: "fail" } : { action: "keep" };', to: 'return { action: "keep" };',
    tests: [T.payments, T.paymentsApp],
  },
  {
    id: "payments.amount-input-dot-decimal", rule: "CLAUDE.md regra 1: um montante que não se lê com certeza não cria um pedido", kind: "unit", file: PAY_REQUEST,
    from: "const match = /^(\\d{1,13})(?:,(\\d{1,2}))?$/.exec(text);", to: "const match = /^(\\d{1,13})(?:[.,](\\d{1,2}))?$/.exec(text);",
    tests: [T.payments, T.paymentsApp],
  },
  {
    id: "payments.public-full-name", rule: "ADR-046 §3: a página pública mostra só o primeiro nome do cliente", kind: "unit", file: PAY_REQUEST,
    from: 'return name.trim().split(/\\s+/)[0] ?? "";', to: "return name.trim();",
    tests: [T.payments, T.paymentsApp],
  },
  {
    id: "payments.app-anyone-requests", rule: "rbac.md: criar, cancelar e gerar referência exige payment:request", kind: "unit", file: PAY_UC,
    from: 'return scopeOf(actor, "payment:request") === "all";', to: 'return scopeOf(actor, "payment:read") !== null;',
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-client-browses", rule: "rbac.md: a lista do backoffice exige payment:read com âmbito total", kind: "unit", file: PAY_UC,
    from: 'return scopeOf(actor, "payment:read") === "all";', to: 'return scopeOf(actor, "payment:read") !== null;',
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-link-on-replay", rule: "CLAUDE.md regra 5: um pedido repetido não devolve um link cujo código não ficou guardado", kind: "unit", file: PAY_UC,
    from: "link: replayed ? null : payLink(deps.siteUrl, code.code),", to: "link: payLink(deps.siteUrl, code.code),",
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-new-reference-unverified", rule: "ADR-046 D11: antes de outra referência, o pagamento em curso é verificado no gateway", kind: "unit", file: PAY_UC,
    from: "if (watch !== null) await verifyPayment(deps, watch, { throttle: false });", to: "if (watch === null) await Promise.resolve();",
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-public-reference-after-expiry", rule: "ADR-046 D4: só se mostram dados para pagar com a referência dentro da validade", kind: "unit", file: PAY_UC,
    from: 'reference: referenceState === "active" ? record.lastPayment?.reference ?? null : null,', to: "reference: record.lastPayment?.reference ?? null,",
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-public-trigger-unthrottled", rule: "ADR-046 §3: a página aberta consulta o gateway no máximo uma vez de 10 em 10 segundos por pagamento", kind: "unit", file: PAY_VERIFIER,
    from: "export const VERIFY_THROTTLE = { max: 1, windowSeconds: 10 } as const;", to: "export const VERIFY_THROTTLE = { max: 1000, windowSeconds: 10 } as const;",
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-foreign-ref-consulted", rule: "ADR-046 D9: um aviso com identificador de outro sistema é ignorado", kind: "unit", file: PAY_VERIFIER,
    from: 'if (!isSiteMerchantRef(merchantRef)) return { outcome: "ignored" };', to: 'if (merchantRef === "") return { outcome: "ignored" };',
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-wrong-amount-not-closed", rule: "ADR-046 §3: uma cobrança de outro montante fecha o pagamento e alerta", kind: "unit", file: PAY_VERIFIER,
    from: 'if (wrongAmount && charge.status !== "CAPTURED") {', to: 'if (wrongAmount && charge.status === "CAPTURED") {',
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-wrong-amount-reference-kept", rule: "ADR-046 §3: uma referência de outro montante nunca é guardada nem mostrada", kind: "unit", file: PAY_VERIFIER,
    from: "if (!wrongAmount && charge.reference !== null) {", to: "if (charge.reference !== null) {",
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-charge-without-consulting", rule: "proposta §3: antes de repetir um pedido ao gateway, consulta-se pelo identificador", kind: "unit", file: PAY_VERIFIER,
    from: "if (options.consultFirst) {", to: 'if (options.consultFirst && payment.status !== "INITIATED") {',
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-alert-silent", rule: "ADR-046 §3: uma divergência de dinheiro gera sempre alerta", kind: "unit", file: PAY_VERIFIER,
    from: "if (decision.alert !== undefined) await raise(deps, payment, decision.alert);", to: "if (decision.alert === undefined) await Promise.resolve();",
    tests: [T.paymentsApp],
  },
  {
    id: "payments.app-reconcile-hammers-gateway", rule: "ADR-046 §3: com o gateway em baixo, a tarefa pára à terceira falha seguida", kind: "unit", file: PAY_VERIFIER,
    from: "export const RECONCILE_MAX_UNAVAILABLE = 3;", to: "export const RECONCILE_MAX_UNAVAILABLE = 1000;",
    tests: [T.paymentsApp],
  },
  {
    id: "payments.fake-gateway-in-production", rule: "ADR-046 §3: o gateway falso é recusado em produção", kind: "unit", file: "src/infra/payments/fake-gateway.ts",
    from: 'if (options.environment === "production") throw new FakeGatewayInProductionError();', to: 'if (options.environment === "prod") throw new FakeGatewayInProductionError();',
    tests: [T.fakeGateway],
  },
  {
    id: "download.request-not-a-charge", rule: "ADR-046 D10: um pedido de pagamento conta como cobrança registada", kind: "db", file: DOWNLOAD_STORE,
    from: "return requests > 0;", to: "return false;",
    tests: [T.downloadsDb],
  },
  {
    id: "download.cancelled-request-counts", rule: "ADR-046 D10: um pedido cancelado não conta como cobrança", kind: "db", file: DOWNLOAD_STORE,
    from: 'where: { organizationId, projectId, status: { not: "CANCELLED" } }', to: "where: { organizationId, projectId }",
    tests: [T.downloadsDb],
  },
  {
    id: "payments.sql-paid-without-payment", rule: "ADR-046: um pedido só fica pago com um pagamento confirmado do próprio pedido", kind: "db", file: PEDIDO_SQL,
    from: `IF NOT EXISTS (SELECT 1 FROM "Payment" p WHERE p."organizationId" = NEW."organizationId" AND p."paymentRequestId" = NEW.id AND p."status" = 'CAPTURED') THEN`,
    to: "IF false THEN",
    tests: [T.paymentsDb],
  },
  {
    id: "payments.sql-two-open-payments", rule: "ADR-046 D11: um só pagamento em curso por pedido", kind: "db", file: PEDIDO_SQL,
    from: `WHERE "paymentRequestId" IS NOT NULL AND "status" IN ('INITIATED', 'PENDING');`, to: `WHERE "paymentRequestId" IS NOT NULL AND "status" IN ('INITIATED');`,
    tests: [T.paymentsDb],
  },
  {
    id: "payments.sql-credit-twice", rule: "ADR-046 §3: um aviso repetido não lança o crédito outra vez", kind: "db", file: PEDIDO_SQL,
    from: 'CREATE UNIQUE INDEX "LedgerEntry_one_request_credit"', to: 'CREATE INDEX "LedgerEntry_one_request_credit"',
    tests: [T.paymentsDb],
  },
  {
    id: "payments.sql-payment-other-amount", rule: "ADR-046: o pagamento de um pedido tem o montante, a moeda e o cliente do pedido", kind: "db", file: PEDIDO_SQL,
    from: `IF NEW."amountMinor" <> req."amountMinor" OR NEW."currency" <> req."currency" OR NEW."clientId" IS DISTINCT FROM req."clientId" OR NEW."invoiceId" IS NOT NULL THEN`,
    to: `IF NEW."currency" <> req."currency" OR NEW."clientId" IS DISTINCT FROM req."clientId" OR NEW."invoiceId" IS NOT NULL THEN`,
    tests: [T.paymentsDb],
  },
  {
    id: "payments.sql-request-rewritten", rule: "ADR-046: depois de criado, um pedido só muda de estado", kind: "db", file: PEDIDO_SQL,
    from: `OR NEW."amountMinor" IS DISTINCT FROM OLD."amountMinor" OR NEW."currency" IS DISTINCT FROM OLD."currency"`, to: `OR NEW."currency" IS DISTINCT FROM OLD."currency"`,
    tests: [T.paymentsDb],
  },
  {
    id: "payments.app-rejected-closes-existing-charge", rule: "ADR-046 §3: uma recusa do gateway não fecha um pagamento cuja cobrança existe (dois pedidos iguais ao mesmo tempo)", kind: "unit", file: PAY_VERIFIER,
    from: "if (existing.outcome === \"found\") return chargeOutcome(await applyCharge(deps, payment, existing.charge));",
    to: "if (existing.outcome === \"found\" && payment.merchantRef === \"\") return chargeOutcome(await applyCharge(deps, payment, existing.charge));",
    tests: [T.paymentsApp],
  },
  {
    id: "payments.store-close-stale", rule: "ADR-046 §3: um pagamento só se fecha no estado em que foi visto", kind: "db", file: PAY_STORE,
    from: "status: ref.status, paymentRequestId: { not: null } },",
    to: "status: { in: [\"INITIATED\", \"PENDING\"] }, paymentRequestId: { not: null } },",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.store-capture-closed", rule: "payments-strategy §2: só um pagamento por confirmar passa a pago, e uma só vez", kind: "db", file: PAY_STORE,
    from: "AND \"status\" IN ('INITIATED', 'PENDING') AND \"paymentRequestId\" IS NOT NULL",
    to: "AND \"paymentRequestId\" IS NOT NULL",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.store-key-reused-as-replay", rule: "CLAUDE.md regra 5: a mesma chave com outros dados é recusada, não devolve o pedido antigo", kind: "db", file: PAY_STORE,
    from: "if (!same || requestId === null) return { outcome: \"key_reused\" as const };",
    to: "if (requestId === null) return { outcome: \"key_reused\" as const };",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.store-cancel-without-reversal", rule: "ADR-046 D11: cancelar um pedido estorna a dívida no livro-razão", kind: "db", file: PAY_STORE,
    from: "await tx.ledgerEntry.create({ data: ledgerData(org, reversal, \"Pedido de pagamento cancelado\", actor.userId) });",
    to: "void reversal;",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.store-foreign-client", rule: "CLAUDE.md regra 8: o cliente do pedido tem de ser da organização de quem pede", kind: "db", file: PAY_STORE,
    from: "where: { id: draft.clientId, organizationId: org, deletedAt: null }, select: { id: true } });\n      if (!client) return { outcome: \"client_not_found\" as const };",
    to: "where: { id: draft.clientId, organizationId: org, deletedAt: null }, select: { id: true } }) ?? { id: draft.clientId };\n      if (!client) return { outcome: \"client_not_found\" as const };",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.sql-status-guard-open", rule: "payments-strategy §2: um pagamento falhado, expirado ou cancelado nunca passa a pago", kind: "db", file: PAY_QUERIES_SQL,
    from: "    ELSE false\n  END;",
    to: "    ELSE true\n  END;",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.sql-public-full-name", rule: "ADR-046 §3: a consulta da página pública devolve só o primeiro nome do cliente", kind: "db", file: PAY_QUERIES_SQL,
    from: "coalesce((regexp_split_to_array(btrim(c.\"name\"), '\\s+'))[1], '')",
    to: "c.\"name\"",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.sql-awaiting-includes-closed", rule: "ADR-046 §3: a tarefa de reconciliação só percorre pagamentos por confirmar", kind: "db", file: PAY_QUERIES_SQL,
    from: "WHERE p.\"provider\" = 'APPYPAY' AND p.\"status\" IN ('INITIATED', 'PENDING')",
    to: "WHERE p.\"provider\" = 'APPYPAY'",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.store-reference-without-audit", rule: "CLAUDE.md regra 16: guardar a referência de um pagamento deixa registo de auditoria", kind: "db", file: PAY_STORE,
    from: 'action: "payment.reference_attached", entityType: "Payment"',
    to: 'action: "payment.touched", entityType: "Payment"',
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.appypay-create-confirms", rule: "ADR-046 §3: a resposta de criação nunca dá um pagamento por pago; só a consulta confirma", kind: "unit", file: PAY_APPYPAY,
    from: "status: \"PENDING\",",
    to: "status: translateGatewayStatus(status.status),",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-create-amount-assumed", rule: "CLAUDE.md regra 3: o montante confirmado vem da consulta ao gateway, nunca do que o site enviou", kind: "unit", file: PAY_APPYPAY,
    from: "amountMinor: null,",
    to: "amountMinor: input.amountMinor,",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-lookup-other-ref", rule: "ADR-046 §3: a consulta só aceita a cobrança com o identificador exacto do pagamento", kind: "unit", file: PAY_APPYPAY,
    from: "item.success && item.data.merchantTransactionId === merchantRef ? [item.data] : []",
    to: "item.success ? [item.data] : []",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-filter-ignored-not-found", rule: "ADR-046 §3: se a consulta devolve só cobranças de outros, não se sabe se a nossa existe: nunca «não existe»", kind: "unit", file: PAY_APPYPAY,
    from: "if (matches.length === 0) return this.#unavailable(\"filter_ignored\", 200);",
    to: "if (matches.length === 0) return { outcome: \"not_found\" };",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-404-any-not-found", rule: "ADR-046 §3: um 404 que não é do gateway não quer dizer que a cobrança não existe", kind: "unit", file: PAY_APPYPAY,
    from: "return told.success && told.data.responseStatus?.successful === false ? { outcome: \"not_found\" } : this.#unavailable(\"bad_body\", 404);",
    to: "return { outcome: \"not_found\" };",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-5xx-rejected", rule: "ADR-046 §3: um erro do gateway ao criar fica por confirmar, não é uma recusa", kind: "unit", file: PAY_APPYPAY,
    from: "reply.status === 429 || reply.status >= 500) return this.#unconfirmed(\"http\", reply.status);",
    to: "reply.status === 429) return this.#unconfirmed(\"http\", reply.status);",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-read-not-retried", rule: "ADR-046 §3: uma leitura que falha repete-se uma vez", kind: "unit", file: PAY_APPYPAY,
    from: "if (reply.kind === \"http\" && reply.status < 500) return reply;",
    to: "return reply;",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-by-id-other-ref", rule: "ADR-046 §3: a leitura pelo identificador da cobrança só aceita a cobrança com o identificador nosso", kind: "unit", file: PAY_APPYPAY,
    from: "if (payment.merchantTransactionId !== merchantRef || (payment.id !== null && payment.id !== undefined && payment.id !== providerRef)) {",
    to: "if (payment.merchantTransactionId === null) {",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-by-id-down-searches", rule: "ADR-046 §3: com o gateway em baixo a consulta fica indisponível, sem multiplicar pedidos", kind: "unit", file: PAY_APPYPAY,
    from: "if (reply.status >= 500) return this.#unavailable(\"http\", reply.status);\n    if (reply.status !== 200) return this.#fallback(",
    to: "if (reply.status !== 200) return this.#fallback(",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-due-date-sent", rule: "ADR-046 D4: a validade é a do portal; o site não a pede ao gateway por omissão", kind: "unit", file: PAY_APPYPAY,
    from: "this.#requestDueDate = config.requestDueDate ?? false;",
    to: "this.#requestDueDate = config.requestDueDate ?? true;",
    tests: [T.appypay],
  },
  {
    id: "payments.verify-without-provider-ref", rule: "ADR-046 §3: um pagamento com a referência criada consulta-se pelo identificador da cobrança", kind: "unit", file: PAY_VERIFIER,
    from: "const providerRef = payment.status === \"PENDING\" ? await deps.store.findProviderRef(payment) : null;",
    to: "const providerRef = null;",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-token-never-renewed", rule: "ADR-046 §3: o token em cache é renovado antes de acabar", kind: "unit", file: PAY_APPYPAY,
    from: "if (this.#token !== null && this.#now().getTime() < this.#token.until) return this.#token.value;",
    to: "if (this.#token !== null) return this.#token.value;",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-token-not-cached", rule: "ADR-046 §3: o token fica em cache, não se pede um por chamada", kind: "unit", file: PAY_APPYPAY,
    from: "this.#token = { value: parsed.data.access_token, until: this.#now().getTime() + Math.max(lifetime - TOKEN_MARGIN_MS, 0) };",
    to: "this.#token = { value: parsed.data.access_token, until: 0 };",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-401-keeps-token", rule: "ADR-046 §3: um token recusado pela API deita-se fora antes de repetir", kind: "unit", file: PAY_APPYPAY,
    from: "if (this.#token?.value === token) this.#token = null;",
    to: "",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-timing-silent", rule: "Medição da referência: cada pedido ao gateway que responde deixa no registo o tempo que levou", kind: "unit", file: PAY_APPYPAY,
    from: "this.#timing({ op, ms: took(), httpStatus: response.status, ...extra });",
    to: "",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-warm-not-ahead", rule: "Token sempre pronto: a renovação vem antes de o token guardado deixar de se usar, não depois", kind: "unit", file: PAY_APPYPAY,
    from: "Math.max(this.#token.until - this.#now().getTime() - TOKEN_AHEAD_MS, TOKEN_WARM_MIN_MS)",
    to: "Math.max(this.#token.until - this.#now().getTime(), TOKEN_WARM_MIN_MS)",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-warm-uses-cached", rule: "Token sempre pronto: a renovação pede um token novo mesmo com o guardado ainda válido", kind: "unit", file: PAY_APPYPAY,
    from: "const token = await this.#newToken(true);",
    to: "const token = await this.#accessToken();",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-warm-no-retry", rule: "Token sempre pronto: sem token, tenta outra vez daqui a um minuto", kind: "unit", file: PAY_APPYPAY,
    from: "      : TOKEN_WARM_RETRY_MS;",
    to: "      : TOKEN_AHEAD_MS;",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-warm-twice", rule: "Token sempre pronto: chamar duas vezes não abre outra renovação", kind: "unit", file: PAY_APPYPAY,
    from: "    if (this.#warm) return;\n    this.#warm = true;",
    to: "    this.#warm = true;",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-amount-float", rule: "CLAUDE.md regra 1: o montante vai para o gateway sem contas em vírgula flutuante", kind: "unit", file: PAY_APPYPAY,
    from: "const body = `{\"amount\":${minorToGatewayDecimal(input.amountMinor)},${JSON.stringify(rest).slice(1)}`;",
    to: "const body = JSON.stringify({ amount: Number(input.amountMinor) / 100, ...rest });",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-redirect-followed", rule: "CLAUDE.md regra 13: o token não segue um redireccionamento para outro endereço", kind: "unit", file: PAY_APPYPAY,
    from: "{ ...init, redirect: \"error\", signal:",
    to: "{ ...init, redirect: \"follow\", signal:",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-plain-http", rule: "CLAUDE.md regra 13: fora da máquina local, o token e as chaves só viajam em HTTPS", kind: "unit", file: PAY_APPYPAY,
    from: "if (!isHttps(url) && !isLoopback(url)) throw new AppyPayConfigError(field);",
    to: "",
    tests: [T.appypay],
  },
  {
    id: "payments.appypay-default-log-body", rule: "ADR-046 §3: os registos do adaptador não levam segredos nem o texto do gateway", kind: "unit", file: PAY_APPYPAY,
    from: "if (status?.successful === false) return this.#rejected(`appypay_${safeCode(status.code) ?? safeCode(status.status) ?? \"refused\"}`, reply.status);",
    to: "if (status?.successful === false) return this.#rejected(`appypay_${JSON.stringify(reply.json)}`, reply.status);",
    tests: [T.appypay],
  },
  {
    id: "payments.gateway-date-local-zone", rule: "ADR-046 D4: uma data do gateway sem fuso lê-se como UTC, para nunca fechar uma referência que ainda se paga", kind: "unit", file: PAY_GATEWAY_DATE,
    from: "const zone = match[4] ?? \"Z\";",
    to: "const zone = match[4] ?? \"+01:00\";",
    tests: [T.payments],
  },
  {
    id: "payments.gateway-expired-ignores-validity", rule: "ADR-046 §3: «expirado» no gateway só fecha o pagamento depois da validade guardada e da tolerância", kind: "unit", file: PAY_VERIFY,
    from: "return payment.expiresAt === null || pastExpiry(payment.expiresAt, now) ? { action: \"expire\" } : { action: \"keep\" };",
    to: "return { action: \"expire\" };",
    tests: [T.payments],
  },
  {
    id: "payments.gateway-cancelled-unknown", rule: "ADR-046 §3: «Cancelled» no gateway é um pagamento não pago, não um estado desconhecido", kind: "unit", file: PAY_VERIFY,
    from: "case \"cancelled\":",
    to: "case \"cancelled-x\":",
    tests: [T.payments],
  },
  {
    id: "payments.config-test-gateways-in-production", rule: "ADR-046 §3: em produção nunca o gateway falso nem o ambiente de testes: dinheiro de teste não paga dívidas verdadeiras", kind: "unit", file: PAY_ENV,
    from: "if (production && (gateway === \"fake\" || gateway === \"appypay-test\")) {",
    to: "if (production && gateway === \"none\") {",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.config-real-gateway-outside-production", rule: "ADR-046 §3: a AppyPay verdadeira só corre em produção", kind: "unit", file: PAY_ENV,
    from: "if (!production && gateway === \"appypay\") {",
    to: "if (!production && gateway === \"none\") {",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.config-partial-values", rule: "ADR-046 §3: os quatro valores da AppyPay vão juntos, ou a aplicação não arranca", kind: "unit", file: PAY_ENV,
    from: "if (set !== 0 && set !== values.length) {",
    to: "if (set < 0) {",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.config-gateway-without-values", rule: "ADR-046 §3: a AppyPay sem os valores não arranca, em vez de falhar no primeiro pagamento", kind: "unit", file: PAY_ENV,
    from: "if (real && set === 0) {",
    to: "if (real && set < 0) {",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.config-values-without-gateway", rule: "ADR-046 §3: valores da AppyPay que nada usa não passam em silêncio", kind: "unit", file: PAY_ENV,
    from: "if (!real && set !== 0) {",
    to: "if (!real && set < 0) {",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.secret-in-environment", rule: "CLAUDE.md regra 13 e ADR-018: em produção o segredo da API só chega por ficheiro", kind: "unit", file: PAY_SECRETS,
    from: "\"APPYPAY_CLIENT_ID\", \"APPYPAY_CLIENT_SECRET\", \"APPYPAY_REFERENCE_KEY\", \"APPYPAY_WEBHOOK_SECRET\",",
    to: "\"APPYPAY_CLIENT_ID\", \"APPYPAY_REFERENCE_KEY\", \"APPYPAY_WEBHOOK_SECRET\",",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.container-test-gateways-in-production", rule: "ADR-046 §3: a composição recusa outra vez o gateway falso e o de testes em produção", kind: "unit", file: PAY_CONTAINER,
    from: "if (production && choice !== \"appypay\") throw new PaymentsConfigError(\"em produção só a AppyPay verdadeira\");",
    to: "",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.container-real-gateway-outside-production", rule: "ADR-046 §3: a composição recusa outra vez a AppyPay verdadeira fora de produção", kind: "unit", file: PAY_CONTAINER,
    from: "if (!production && choice === \"appypay\") throw new PaymentsConfigError(\"a AppyPay verdadeira só em produção\");",
    to: "",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.container-test-talks-to-production", rule: "ADR-046 §3: «appypay-test» fala com o ambiente de testes, nunca com a produção", kind: "unit", file: PAY_CONTAINER,
    from: "APPYPAY_ENVIRONMENTS[choice === \"appypay\" ? \"production\" : \"test\"]",
    to: "APPYPAY_ENVIRONMENTS.production",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.container-off-gets-fake", rule: "ADR-046 §3: sem PAYMENTS_GATEWAY não há gateway; nunca um gateway falso por omissão", kind: "unit", file: PAY_CONTAINER,
    from: "if (choice === undefined) return null;",
    to: "if (choice === undefined) return new FakePaymentGateway({ environment: \"test\" });",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.script-secret-on-command-line", rule: "«Nunca aceitar a palavra-passe como argumento visível na linha de comando»: o curl lê o segredo de um ficheiro", kind: "unit", file: PAY_TOKEN_LIB,
    from: "--data-urlencode \"client_secret@$secret_file\"",
    to: "--data-urlencode \"client_secret=$(cat \"$secret_file\")\"",
    tests: [T.paymentsTooling],
  },
  {
    id: "payments.script-prints-error-description", rule: "ADR-046 §3: o script mostra só o código do erro, nunca a descrição (traz identificadores)", kind: "unit", file: PAY_TOKEN_LIB,
    from: "print(\"recusado:\" + (found.group(0) if found else re.sub(r\"[^a-z_]\", \"\", body[\"error\"])[:40]))",
    to: "print(\"recusado:\" + str(body.get(\"error_description\", \"\")))",
    tests: [T.paymentsTooling],
  },
  {
    id: "payments.script-200-without-token", rule: "ADR-046 §3: só um token devolvido prova que as credenciais valem", kind: "unit", file: PAY_TOKEN_LIB,
    from: "if code == \"200\" and isinstance(body, dict) and isinstance(body.get(\"access_token\"), str) and body[\"access_token\"]:",
    to: "if code == \"200\":",
    tests: [T.paymentsTooling],
  },
  {
    id: "payments.script-writes-before-check", rule: "ADR-046 §3: credenciais recusadas pela AppyPay não mexem nos ficheiros nem na app", kind: "unit", file: PAY_CONFIGURE,
    from: "    check_credentials\n\n    log \"Cópia do estado anterior",
    to: "    log \"Cópia do estado anterior",
    tests: [T.paymentsTooling],
  },
  {
    id: "payments.script-no-rollback", rule: "ADR-046 §3: se a app não arrancar com os valores novos, os anteriores são repostos", kind: "unit", file: PAY_CONFIGURE,
    from: "for f in \"${FILES[@]}\"; do sudo mv \"$OLD_DIR/$f\" \"$SECRETS_DIR/$f\"; done",
    to: "",
    tests: [T.paymentsTooling],
  },
  {
    id: "payments.script-test-environment", rule: "ADR-046 §3: o script do servidor liga só a AppyPay de produção", kind: "unit", file: PAY_CONFIGURE,
    from: "write_gateway appypay\n",
    to: "write_gateway appypay-test\n",
    tests: [T.paymentsTooling],
  },
  {
    id: "payments.deploy-values-in-app-env", rule: "ADR-018: o deploy recusa valores da AppyPay no app.env", kind: "unit", file: PAY_DEPLOY,
    from: "RESEND_API_KEY|TURNSTILE_SECRET_KEY|APPYPAY_[A-Z_]+)=' \"$SHARED_DIR/app.env\"; then",
    to: "RESEND_API_KEY|TURNSTILE_SECRET_KEY)=' \"$SHARED_DIR/app.env\"; then",
    tests: [T.paymentsTooling],
  },
  {
    id: "payments.notice-without-header", rule: "ADR-046 §3: sem o cabeçalho secreto o aviso é recusado e nada é lido nem guardado", kind: "unit", file: PAY_NOTICE,
    from: "if (incoming.secret === null || !deps.secret.matches(incoming.secret)) return { outcome: \"refused\" };",
    to: "if (incoming.secret !== null && !deps.secret.matches(incoming.secret)) return { outcome: \"refused\" };",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-header-not-compared", rule: "ADR-046 §3: o valor do cabeçalho tem de ser o combinado, não basta vir um", kind: "unit", file: PAY_NOTICE,
    from: "if (incoming.secret === null || !deps.secret.matches(incoming.secret)) return { outcome: \"refused\" };",
    to: "if (incoming.secret === null) return { outcome: \"refused\" };",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-no-rate-limit", rule: "Proposta §10: o aviso tem limite de pedidos por endereço, antes de tudo", kind: "unit", file: PAY_NOTICE,
    from: "if (!hit.allowed) return { outcome: \"limited\", retryAfterSeconds: hit.retryAfterSeconds };",
    to: "",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-size-in-characters", rule: "ADR-046 §3: o limite do corpo do aviso conta bytes", kind: "unit", file: PAY_NOTICE,
    from: "if (new TextEncoder().encode(body).length > NOTICE_MAX_BYTES) return { outcome: \"too_large\" };",
    to: "if (body.length > NOTICE_MAX_BYTES) return { outcome: \"too_large\" };",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-other-system", rule: "ADR-046 D9: identificadores de outro sistema da mesma aplicação são ignorados", kind: "unit", file: PAY_NOTICE,
    from: "if (!isSiteMerchantRef(notice.merchantRef)) return { outcome: \"ignored\", reason: \"other_system\" };",
    to: "",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-id-per-payment", rule: "ADR-046 §3: dois avisos diferentes do mesmo pagamento são dois avisos (o «Pending» da criação não tapa o de pagamento)", kind: "unit", file: PAY_NOTICE,
    from: "const eventId = createHash(\"sha256\").update(body, \"utf8\").digest(\"hex\");",
    to: "const eventId = notice.merchantRef;",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-repeat-consults-again", rule: "ADR-046 §3: um aviso repetido já tratado não volta a consultar o gateway", kind: "unit", file: PAY_NOTICE,
    from: "if (receipt.repeated && receipt.processed) return { outcome: \"repeated\" };",
    to: "",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-repeat-never-retries", rule: "ADR-046 §3: um aviso repetido que ficou por verificar volta a pedir a verificação", kind: "unit", file: PAY_NOTICE,
    from: "if (receipt.repeated && receipt.processed) return { outcome: \"repeated\" };",
    to: "if (receipt.repeated) return { outcome: \"repeated\" };",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-unverified-marked-done", rule: "ADR-046 §3: com o gateway em baixo o aviso fica por tratar, não como tratado", kind: "unit", file: PAY_NOTICE,
    from: "result.outcome === \"checked\" ? { processed: true } : { processed: false, error: result.outcome }",
    to: "{ processed: true }",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-refused-answers-200", rule: "ADR-046 §3: sem o cabeçalho secreto a resposta é 401", kind: "unit", file: PAY_NOTICE,
    from: "case \"refused\": return 401;",
    to: "case \"refused\": return 200;",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-secret-always-matches", rule: "ADR-046 §3: só o valor inteiro do cabeçalho é aceite", kind: "unit", file: PAY_NOTICES,
    from: "return timingSafeEqual(sha256(candidate), this.#digest);",
    to: "return true;",
    tests: [T.paymentNotice],
  },
  {
    id: "payments.notice-duplicate-row", rule: "ADR-046 §3: um aviso igual não cria segunda linha nem rebenta: conta a chegada", kind: "db", file: PAY_NOTICES,
    from: "skipDuplicates: true,",
    to: "skipDuplicates: false,",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.notice-repeat-reported-done", rule: "ADR-046 §3: um aviso repetido só conta como tratado se a verificação foi feita", kind: "db", file: PAY_NOTICES,
    from: "return { repeated: true, processed: existing.processedAt !== null };",
    to: "return { repeated: true, processed: true };",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.alert-repeated-in-audit", rule: "ADR-046 §3: um alerta por pagamento e por tipo; a tarefa de 5 em 5 minutos não enche a auditoria", kind: "db", file: PAY_STORE,
    from: "if (already !== null) return false;",
    to: "",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.route-off-accepts", rule: "ADR-046 §3: com os pagamentos desligados a rota do aviso recusa tudo", kind: "unit", file: PAY_NOTICE_ROUTE,
    from: "if (deps === null) return reply(401);",
    to: "if (deps === null) return reply(200);",
    tests: [T.paymentsReconcileTooling],
  },
  {
    id: "payments.route-ip-from-client", rule: "ADR-046 §3: o endereço de quem avisa vem só do Nginx", kind: "unit", file: PAY_NOTICE_ROUTE,
    from: "const ip = request.headers.get(\"x-real-ip\");",
    to: "const ip = request.headers.get(\"x-forwarded-for\");",
    tests: [T.paymentsReconcileTooling],
  },
  {
    id: "payments.task-needs-notice-secret", rule: "ADR-046 §3: a tarefa de reconciliação não recebe o valor do cabeçalho do aviso", kind: "unit", file: PAY_CONTAINER,
    from: "return build(env, deps, false);",
    to: "return build(env, deps, true);",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.app-without-notice-secret", rule: "ADR-046 §3: a app não liga a AppyPay sem o valor do cabeçalho do aviso", kind: "unit", file: PAY_CONTAINER,
    from: "return build(env, deps, true);",
    to: "return build(env, deps, false);",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.task-partial-values", rule: "ADR-046 §3: a tarefa não corre com um valor da AppyPay em falta", kind: "unit", file: PAY_ENV,
    from: "if (set !== 0 && set !== 3) ctx.addIssue",
    to: "if (false) ctx.addIssue",
    tests: [T.paymentsConfig],
  },
  {
    id: "payments.task-always-succeeds", rule: "ADR-046 §3: gateway sem resposta, alertas e erros não contam como verificação concluída", kind: "unit", file: PAY_RECONCILE_OPS,
    from: "process.exit(gatewayDown ? 4 : summary.alerts + summary.errors + summary.unavailable + receiptTrouble > 0 ? 1 : 0);",
    to: "process.exit(0);",
    tests: [T.paymentsReconcileTooling],
  },
  {
    id: "payments.task-runs-when-off", rule: "ADR-046 §3: com os pagamentos desligados a tarefa do cron sai sem arrancar nada", kind: "unit", file: PAY_RECONCILE_SH,
    from: "grep -qx 'PAYMENTS_GATEWAY=appypay' \"$SHARED_DIR/app.env\" 2>/dev/null || exit 0\n",
    to: "",
    tests: [T.paymentsReconcileTooling],
  },
  {
    id: "payments.task-overlaps", rule: "ADR-046 §3: a tarefa nunca corre duas vezes ao mesmo tempo", kind: "unit", file: PAY_RECONCILE_SH,
    from: "flock -n 9 || {",
    to: "true || {",
    tests: [T.paymentsReconcileTooling],
  },
  {
    id: "payments.task-down-counts-as-done", rule: "ADR-046 §3: com o gateway em baixo a data da última verificação fica parada, para o monitor avisar", kind: "unit", file: PAY_RECONCILE_SH,
    from: "  4) echo \"$(now) o gateway não respondeu",
    to: "  4) now > \"$SHARED_DIR/last_payments_reconcile\"; echo \"$(now) o gateway não respondeu",
    tests: [T.paymentsReconcileTooling],
  },
  {
    id: "payments.task-mounts-notice-secret", rule: "ADR-018: a tarefa de reconciliação monta só os segredos de que precisa", kind: "unit", file: PAY_COMPOSE,
    from: "secrets: [database_url_app, appypay_client_id, appypay_client_secret, appypay_reference_key, resend_api_key]",
    to: "secrets: [database_url_app, appypay_client_id, appypay_client_secret, appypay_reference_key, resend_api_key, appypay_webhook_secret]",
    tests: [T.paymentsReconcileTooling],
  },
  {
    id: "payments.task-not-scheduled", rule: "ADR-046 §3: a verificação dos pagamentos por confirmar corre de 5 em 5 minutos", kind: "unit", file: PAY_CRON,
    from: "*/5 * * * * $APP_DIR/deploy/payments-reconcile.sh >> /opt/versaostudio/monitoring/payments-reconcile.log 2>&1\n",
    to: "",
    tests: [T.paymentsReconcileTooling],
  },
  {
    id: "payments.script-webhook-regenerated", rule: "Proposta §8: ligar outra vez mantém o valor do cabeçalho do aviso que o portal já tem", kind: "unit", file: PAY_CONFIGURE,
    from: "[ \"$(sudo stat -c %s \"$SECRETS_DIR/appypay_webhook_secret\")\" -gt 0 ] || new_webhook_value",
    to: "new_webhook_value",
    tests: [T.paymentsTooling],
  },
  {
    id: "payments.script-webhook-to-file", rule: "«Não apresentar nem registar segredos»: o valor do cabeçalho só aparece num terminal, nunca vai para um ficheiro", kind: "unit", file: PAY_CONFIGURE,
    from: "  [ -t 1 ] || die \"corre num terminal: o valor do cabeçalho do aviso aparece uma vez no ecrã e não pode ir para um ficheiro.\"\n",
    to: "",
    tests: [T.paymentsTooling],
  },
  {
    id: "payments.script-webhook-shown-on-failure", rule: "Proposta §8: o valor do cabeçalho só é mostrado depois de a app arrancar com ele", kind: "unit", file: PAY_CONFIGURE,
    from: "      log \"A app não ficou saudável: a repor o valor anterior\"\n",
    to: "      log \"A app não ficou saudável: a repor o valor anterior\"\n      show_webhook\n",
    tests: [T.paymentsTooling],
  },
  // ── Etapa 8: páginas (/pagar, backoffice, Área do Cliente) ──
  {
    id: "payments.page-reference-when-closed", rule: "ADR-046 §3: os dados para pagar só aparecem num pedido por pagar", kind: "unit", file: PAY_PAGE_VIEW,
    from: '{view.state === "open" && ref !== null ? (', to: "{ref !== null ? (",
    tests: [T.payPage],
  },
  {
    id: "payments.status-route-extra-fields", rule: "ADR-046 §3: a rota do estado responde o mínimo (estado do pedido e da referência)", kind: "unit", file: PAY_STATUS_ROUTE,
    from: "return reply(200, { state: result.state, referenceState: result.referenceState });", to: "return reply(200, result);",
    tests: [T.payPage],
  },
  {
    id: "payments.status-route-off-not-404", rule: "ADR-046 §9: com os pagamentos desligados, o mesmo 404 de um código desconhecido", kind: "unit", file: PAY_STATUS_ROUTE,
    from: 'if (deps === null) return reply(404, { error: "not_found" });', to: 'if (deps === null) return reply(503, { error: "unavailable" });',
    tests: [T.payPage],
  },
  {
    id: "payments.status-route-logs-code", rule: "ADR-046 §3: o código do link nunca vai para os registos", kind: "unit", file: PAY_STATUS_ROUTE,
    from: 'error: error instanceof Error ? error.name : "erro", ip }', to: 'error: error instanceof Error ? error.message : "erro", ip }',
    tests: [T.payPage],
  },
  {
    id: "payments.poll-never-stops", rule: "ADR-046 §3: pago ou cancelado, a página deixa de perguntar o estado", kind: "unit", file: PAY_PAGE_POLL,
    from: 'return shown.state === "open" ? { kind: "wait", ms: POLL_MS } : { kind: "stop" };', to: 'return { kind: "wait", ms: POLL_MS };',
    tests: [T.payPage],
  },
  {
    id: "payments.poll-ignores-retry-after", rule: "Proposta §10: acima do limite, a página espera o Retry-After", kind: "unit", file: PAY_PAGE_POLL,
    from: "if (response.status === 429 || response.status === 503) return { kind: \"wait\", ms: retryAfterMs(response.retryAfter) };",
    to: "if (response.status === 429 || response.status === 503) return { kind: \"wait\", ms: POLL_MS };",
    tests: [T.payPage],
  },
  {
    id: "payments.message-full-name", rule: "ADR-046 §3: a mensagem para o cliente leva só o primeiro nome", kind: "unit", file: PAY_REQUEST,
    from: "const firstName = publicFirstName(input.clientName);", to: "const firstName = input.clientName.trim();",
    tests: [T.paymentDisplay],
  },
  {
    id: "payments.nginx-logs-code", rule: "ADR-046 §3: o código do link não fica nos registos do Nginx", kind: "unit", file: PAY_NGINX,
    from: "\"$request_method $log_uri $server_protocol\"", to: "\"$request_method $uri $server_protocol\"",
    tests: [T.payPage],
  },
  {
    id: "payments.nav-for-everyone", rule: "ADR-046 / rbac.md: «Pagamentos» no menu só com payment:read de âmbito total", kind: "unit", file: ADMIN_NAV,
    from: '...(scopeOf(actor, "payment:read") === "all" ? [{ href: "/admin/pagamentos", label: "Pagamentos", icon: "wallet" as const }] : []),',
    to: '...[{ href: "/admin/pagamentos", label: "Pagamentos", icon: "wallet" as const }],',
    tests: [T.panelShell],
  },
  {
    id: "payments.targets-any-role", rule: "rbac.md: o formulário do pedido só para quem cria pedidos (titular e Financeiro e comercial)", kind: "unit", file: PAY_UC,
    from: "  if (!canRequestPayments(actor)) return FORBIDDEN;\n  const raw = text(rawClientId).trim();\n", to: "  const raw = text(rawClientId).trim();\n",
    tests: [T.paymentsUi],
  },
  {
    id: "payments.targets-foreign-client", rule: "CLAUDE.md regra 8: um cliente que não é da lista da organização não abre projectos", kind: "unit", file: PAY_UC,
    from: "const clientId = wanted !== null && targets.clients.some((c) => c.id === wanted) ? wanted : null;", to: "const clientId = wanted;",
    tests: [T.paymentsUi],
  },
  {
    id: "payments.portal-reference-when-expired", rule: "ADR-046 requisito 8: no portal, a referência expirada não se mostra como se pudesse ser paga", kind: "unit", file: PORTAL_DTO,
    from: 'reference: referenceState === "active" && ref !== null ? {', to: "reference: ref !== null ? {",
    tests: [T.portalRead],
  },
  {
    id: "payments.portal-without-permission", rule: "rbac.md: o cliente vê os pedidos com payment:read (âmbito «own»)", kind: "unit", file: PORTAL_READ,
    from: '  requirePermission(actor, "payment:read");\n', to: "",
    tests: [T.portalRead],
  },
  {
    id: "payments.portal-other-client", rule: "CLAUDE.md regra 8: no portal, só os pedidos da empresa do cliente", kind: "db", file: PORTAL_STORE,
    from: 'where: { organizationId: scope.organizationId, clientId: scope.clientId, status: { in: ["OPEN", "PAID"] } },',
    to: 'where: { organizationId: scope.organizationId, status: { in: ["OPEN", "PAID"] } },',
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.portal-shows-cancelled", rule: "ADR-046 D11: um pedido cancelado deixa de aparecer ao cliente como dívida", kind: "db", file: PORTAL_STORE,
    from: 'where: { organizationId: scope.organizationId, clientId: scope.clientId, status: { in: ["OPEN", "PAID"] } },',
    to: "where: { organizationId: scope.organizationId, clientId: scope.clientId },",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.targets-deleted-clients", rule: "ADR-041: um cliente apagado não aparece no formulário do pedido", kind: "db", file: PAY_STORE,
    from: 'where: { organizationId: actor.organizationId, deletedAt: null }, orderBy: [{ name: "asc" }, { id: "asc" }], take: limit,',
    to: 'where: { organizationId: actor.organizationId }, orderBy: [{ name: "asc" }, { id: "asc" }], take: limit,',
    tests: [T.paymentsStoreDb],
  },
  // ── Etapa 9 do ADR-046: comissão do gateway, aviso ao Financeiro e comprovativo (migração 027) ──
  {
    id: "payments.fee-out-of-range-accepted", rule: "ADR-046 §5: uma comissão maior do que o pagamento não entra; fica 0 e alerta", kind: "unit", file: PAY_VERIFY,
    from: "if (feeMinor < 0n || feeMinor > amountMinor) return",
    to: "if (feeMinor < 0n) return",
    tests: [T.paymentFeeReceipt, T.paymentsApp],
  },
  {
    id: "payments.fee-on-project", rule: "ADR-046 §5: a comissão é um custo da empresa, fora do saldo do projecto que decide o download", kind: "unit", file: PAY_REQUEST,
    from: "paymentRequestId: request.id, projectId: null, paymentId: payment.id, reversalOfId: null,",
    to: "paymentRequestId: request.id, projectId: request.id, paymentId: payment.id, reversalOfId: null,",
    tests: [T.paymentFeeReceipt],
  },
  {
    id: "payments.fee-over-payment", rule: "ADR-046 §5: o lançamento da comissão nunca passa do pagamento", kind: "unit", file: PAY_REQUEST,
    from: "if (feeMinor > payment.amountMinor) throw",
    to: "if (feeMinor > payment.amountMinor * 2n) throw",
    tests: [T.paymentFeeReceipt],
  },
  {
    id: "payments.fee-alert-without-capture", rule: "ADR-046 §5: o alerta da comissão sai uma vez, só quando a confirmação se aplicou", kind: "unit", file: PAY_VERIFIER,
    from: "const feeAlert = captured.applied ? decision.alert ?? null : null;",
    to: "const feeAlert = decision.alert ?? null;",
    tests: [T.paymentsApp],
  },
  {
    id: "payments.appypay-fee-ignored", rule: "ADR-046 §5: a comissão vem da consulta ao gateway", kind: "unit", file: PAY_APPYPAY,
    from: "feeMinor: readAmount(payment.applicationFeeAmount),",
    to: "feeMinor: null,",
    tests: [T.appypay],
  },
  {
    id: "payments.receipt-any-address", rule: "ADR-046 D6: o comprovativo só sai para um endereço com forma de e-mail, numa só linha", kind: "unit", file: PAY_RECEIPT,
    from: String.raw`/^[^\s<>@,;"]+@[^\s<>@,;"]+\.[A-Za-z]{2,}$/`,
    to: String.raw`/^[^\s]+@[^\s]+$/`,
    tests: [T.paymentFeeReceipt],
  },
  {
    id: "payments.receipt-address-length", rule: "ADR-046 D6: um endereço com mais de 320 caracteres não se envia", kind: "unit", file: PAY_RECEIPT,
    from: "return value.length <= 320 && /",
    to: "return /",
    tests: [T.paymentFeeReceipt],
  },
  {
    id: "payments.receipt-retries-forever", rule: "ADR-046 D6: o comprovativo desiste à tentativa máxima, com alerta", kind: "unit", file: PAY_RECEIPTS_UC,
    from: "const final = receipt.attempts >= RECEIPT_MAX_ATTEMPTS;",
    to: "const final = false;",
    tests: [T.paymentReceipts],
  },
  {
    id: "payments.receipt-bad-address-sent", rule: "ADR-046 D6: um endereço sem forma de e-mail fica suprimido, não se envia", kind: "unit", file: PAY_RECEIPTS_UC,
    from: "if (!isSendableEmail(recipient)) {",
    to: "if (recipient === \"\") {",
    tests: [T.paymentReceipts],
  },
  {
    id: "payments.receipt-claims-without-email", rule: "ADR-046 D6: sem envio de e-mail configurado, nada se reserva nem conta tentativas", kind: "unit", file: PAY_RECEIPTS_UC,
    from: "if (!deps.mailer.configured) return { sent: 0, retrying: 0, failed: 0, waitingForEmail: due.length };",
    to: "",
    tests: [T.paymentReceipts],
  },
  {
    id: "payments.receipt-html-unescaped", rule: "CLAUDE.md regra 14: o HTML do comprovativo escapa o que vem da base", kind: "unit", file: PAY_RECEIPTS_INFRA,
    from: "`<p>${escapeHtml(c.greeting)}</p>`,",
    to: "`<p>${c.greeting}</p>`,",
    tests: [T.receiptEmail],
  },
  {
    id: "payments.dev-route-in-production", rule: "ADR-046 etapa 9: o controlo do gateway falso não existe em produção", kind: "unit", file: PAY_DEV_ROUTE,
    from: 'if (process.env.NODE_ENV === "production") return notFound();',
    to: "",
    tests: [T.devGatewayRoute],
  },
  {
    id: "payments.dev-route-any-gateway", rule: "ADR-046 etapa 9: o controlo só funciona com o gateway falso", kind: "unit", file: PAY_DEV_ROUTE,
    from: "if (!isFakeGateway(gateway)) return notFound();",
    to: "if (gateway === undefined) return notFound();",
    tests: [T.devGatewayRoute],
  },
  {
    id: "payments.reconcile-ignores-receipts", rule: "ADR-046 D6: um comprovativo por enviar ou falhado faz a tarefa sair com 1", kind: "unit", file: PAY_RECONCILE_OPS,
    from: "summary.alerts + summary.errors + summary.unavailable + receiptTrouble > 0",
    to: "summary.alerts + summary.errors + summary.unavailable > 0",
    tests: [T.paymentsReconcileTooling],
  },
  {
    id: "payments.fee-entry-skipped", rule: "ADR-046 §5: a comissão de cada pagamento confirmado entra no livro-razão", kind: "db", file: PAY_STORE,
    from: "if (fee > 0n) {",
    to: "if (fee < 0n) {",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.notice-owner-first", rule: "ADR-046 D6: o aviso «pago, por facturar» vai ao Financeiro; só sem nenhum, aos titulares", kind: "db", file: PAY_STORE,
    from: 'let recipients = others(await activeMembers(tx, org, "FINANCE_MANAGER"));',
    to: 'let recipients = others(await activeMembers(tx, org, "OWNER"));',
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.fee-guard-project", rule: "ADR-046 §5 (migração 027): a base recusa uma comissão com projecto", kind: "db", file: PAY_FEE_SQL,
    from: 'IF fee_row AND NEW."projectId" IS NOT NULL THEN',
    to: "IF false THEN",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.fee-reversal-inherits-project", rule: "ADR-046 §5 (migração 027): o estorno de uma comissão também fica sem projecto", kind: "db", file: PAY_FEE_SQL,
    from: `SELECT "entryType" = 'FEE_CHARGED' INTO fee_row FROM "LedgerEntry"`,
    to: `SELECT false INTO fee_row FROM "LedgerEntry"`,
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.fee-amount-unchecked", rule: "ADR-046 §5 (migração 027): a comissão no livro-razão é a guardada no pagamento", kind: "db", file: PAY_FEE_SQL,
    from: 'IF fee_amount IS DISTINCT FROM NEW."amountMinor" THEN',
    to: "IF false THEN",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "payments.fee-as-credit", rule: "ADR-046 §5 (migração 027): a comissão é sempre um débito", kind: "db", file: PAY_FEE_SQL,
    from: `AND "reversalOfId" IS NULL AND "direction" = 'DEBIT')`,
    to: `AND "reversalOfId" IS NULL)`,
    tests: [T.paymentsStoreDb],
  },
  // ── ADR-046 D10 na Área do Cliente: o cartão do entregável diz o mesmo que o download ──
  {
    id: "portal.deliverable-label-ignores-payment", rule: "ADR-046 D10: um protegido por pagar diz «A aguardar pagamento», não «Disponível»", kind: "unit", file: PORTAL_DTO,
    from: 'statusLabel: record.awaitingPayment ? "A aguardar pagamento" : DELIVERABLE_STATUS_LABELS[record.status], publishedAt: record.publishedAt,',
    to: "statusLabel: DELIVERABLE_STATUS_LABELS[record.status], publishedAt: record.publishedAt,",
    tests: [T.portalRead],
  },
  {
    id: "portal.deliverable-download-button-when-locked", rule: "ADR-046 D10: por pagar, o cartão não mostra «Descarregar» (daria 402)", kind: "unit", file: PORTAL_BLOCKS,
    from: "{f.deliverable.awaitingPayment ? (",
    to: "{false ? (",
    tests: [T.portalDeliverablesUi],
  },
  {
    id: "portal.deliverable-lock-not-computed", rule: "ADR-046 D10: o store aplica ao cartão o mesmo fecho de caixa do download", kind: "db", file: PORTAL_STORE,
    from: "awaitingPayment: r.isProtected && r.releasedAt === null && awaitingPayment(locked.get(r.projectId)!),",
    to: "awaitingPayment: false,",
    tests: [T.portalDataDb],
  },
  // ── Cash e TPA ao balcão (ADR-049, migração 032) ──
  {
    id: "manual.app-without-override", rule: "ADR-049 D3: cash e TPA exigem payment:override (titular e Financeiro)", kind: "unit", file: PAY_MANUAL_UC,
    from: "return canRequestPayments(actor) && canOverridePayments(actor);", to: "return canRequestPayments(actor);",
    tests: [T.paymentsApp],
  },
  {
    id: "manual.app-override-scope", rule: "rbac.md: payment:override é de titular e Financeiro", kind: "unit", file: PAY_UC,
    from: 'return scopeOf(actor, "payment:override") === "all";', to: 'return scopeOf(actor, "payment:request") === "all";',
    tests: [T.paymentsApp, T.paymentsUi],
  },
  {
    id: "manual.app-slip-optional", rule: "ADR-049 D4: o TPA exige o n.º do talão", kind: "unit", file: PAY_MANUAL_UC,
    from: "return slip === null ? { ok: false, fieldErrors: { slip: SLIP_ERROR } } : { ok: true, value: { kind: \"POS_TERMINAL\", slip } };",
    to: "return { ok: true, value: { kind: \"POS_TERMINAL\", slip: slip ?? \"SEM\" } };",
    tests: [T.paymentsApp],
  },
  {
    id: "manual.slip-not-normalised", rule: "ADR-049 D4: o talão fica sem espaços e em maiúsculas, com a forma que a base aceita", kind: "unit", file: PAY_REQUEST,
    from: 'const slip = raw.normalize("NFKC").replace(/\\s+/g, "").toUpperCase();', to: "const slip = raw.trim();",
    tests: [T.paymentFeeReceipt, T.paymentsApp],
  },
  {
    id: "manual.record-on-closed-request", rule: "ADR-049 D2: só um pedido por pagar se dá por pago ao balcão", kind: "unit", file: PAY_REQUEST,
    from: "export function canRecordManualPayment(status: PaymentRequestStatus): boolean {\n  return status === \"OPEN\";", to: "export function canRecordManualPayment(status: PaymentRequestStatus): boolean {\n  return status !== \"CANCELLED\";",
    tests: [T.paymentFeeReceipt, T.paymentsApp],
  },
  {
    id: "manual.receipt-says-reference", rule: "ADR-049 D4: o comprovativo diz a forma de pagamento certa", kind: "unit", file: PAY_RECEIPT,
    from: "const method = methodLine(facts);", to: "const method = \"Pagamento por referência\";",
    tests: [T.paymentFeeReceipt],
  },
  {
    id: "manual.sql-anyone-confirms", rule: "ADR-049 D3: a base só aceita cash e TPA de quem tem payment:override", kind: "db", file: PAY_MANUAL_SQL,
    from: "OR NOT business_can(NEW.\"organizationId\", v_user, 'payment:override', ARRAY['OWNER', 'FINANCE_MANAGER']) THEN",
    to: "OR NOT business_can(NEW.\"organizationId\", v_user, 'payment:read', ARRAY['OWNER', 'FINANCE_MANAGER', 'ADMIN', 'PRODUCER']) THEN",
    tests: [T.paymentsDb],
  },
  {
    id: "manual.sql-confirmed-by-other", rule: "ADR-049 D4: quem confirmou é o utilizador da sessão", kind: "db", file: PAY_MANUAL_SQL,
    from: "IF NEW.\"confirmedById\" IS DISTINCT FROM v_user\n     OR NOT business_can", to: "IF false\n     OR NOT business_can",
    tests: [T.paymentsDb],
  },
  {
    id: "manual.sql-born-pending", rule: "ADR-049: cash e TPA entram já confirmados, sem comissão", kind: "db", file: PAY_MANUAL_SQL,
    from: "IF NEW.\"status\" <> 'CAPTURED' OR NEW.\"merchantRef\" IS NULL OR NEW.\"feeMinor\" <> 0", to: "IF NEW.\"merchantRef\" IS NULL",
    tests: [T.paymentsDb],
  },
  {
    id: "manual.sql-tpa-without-slip", rule: "ADR-049 D4: o TPA leva o n.º do talão, o cash não", kind: "db", file: PAY_MANUAL_SQL,
    from: "OR (NEW.\"provider\" = 'POS_TERMINAL' AND (NEW.\"method\" <> 'CARD_LOCAL' OR NEW.\"providerRef\" IS NULL OR NEW.\"providerRef\" !~ '^[0-9A-Z/-]{3,30}$')) THEN",
    to: "OR (NEW.\"provider\" = 'POS_TERMINAL' AND NEW.\"method\" <> 'CARD_LOCAL') THEN",
    tests: [T.paymentsDb],
  },
  {
    id: "manual.sql-reference-born-paid", rule: "CLAUDE.md regra 3: uma referência de um pedido nasce iniciada; só o verificador a confirma", kind: "db", file: PAY_MANUAL_SQL,
    from: "IF NEW.\"method\" <> 'MULTICAIXA_REFERENCE' OR NEW.\"status\" <> 'INITIATED' OR NEW.\"confirmedById\" IS NOT NULL THEN",
    to: "IF NEW.\"method\" <> 'MULTICAIXA_REFERENCE' THEN",
    tests: [T.paymentsDb],
  },
  {
    id: "manual.sql-other-provider", rule: "ADR-049 D1: um pedido paga-se por referência, em cash ou por TPA", kind: "db", file: PAY_MANUAL_SQL,
    from: "IF NEW.\"provider\" NOT IN ('CASH', 'POS_TERMINAL') THEN", to: "IF false THEN",
    tests: [T.paymentsDb],
  },
  {
    id: "manual.sql-slip-rewritten", rule: "ADR-049 §3: depois de criado, a forma, quem confirmou e o talão não mudam", kind: "db", file: PAY_MANUAL_SQL,
    from: "       OR NEW.\"confirmedById\" IS DISTINCT FROM OLD.\"confirmedById\"\n       OR (OLD.\"provider\" IN ('CASH', 'POS_TERMINAL') AND NEW.\"providerRef\" IS DISTINCT FROM OLD.\"providerRef\")) THEN",
    to: "       ) THEN",
    tests: [T.paymentsDb],
  },
  {
    id: "manual.store-reference-left-open", rule: "ADR-049 D6: dar por pago ao balcão não mexe na referência já dada", kind: "db", file: PAY_STORE,
    from: "if (!canRecordManualPayment(current.status)) return { outcome: \"not_open\" };",
    to: "if (!canRecordManualPayment(current.status)) return { outcome: \"not_open\" };\n      await tx.payment.updateMany({ where: { organizationId: org, paymentRequestId: requestId, status: \"PENDING\" }, data: { status: \"CANCELLED\" } });",
    tests: [T.paymentsStoreDb],
  },
  {
    id: "manual.store-request-not-locked", rule: "ADR-049 D7: dois registos ao mesmo tempo deixam um só pagamento", kind: "db", file: PAY_STORE,
    from: "WHERE \"id\" = ${requestId} AND \"organizationId\" = ${org} FOR UPDATE`;\n      const current = locked[0];\n      if (current === undefined) return { outcome: \"not_found\" };\n      if (!canRecordManualPayment",
    to: "WHERE \"id\" = ${requestId} AND \"organizationId\" = ${org}`;\n      const current = locked[0];\n      if (current === undefined) return { outcome: \"not_found\" };\n      if (!canRecordManualPayment",
    tests: [T.paymentsStoreDb],
  },
];
