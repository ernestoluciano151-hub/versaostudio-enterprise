// Área do Cliente no browser (ADR-042 Fase 5): o painel e as páginas, responder a uma proposta (pedir alterações
// exige comentário), a separação entre duas empresas da mesma organização (A nunca vê B) e o cliente fora das
// rotas da equipa. Corre nos três tamanhos (desktop, tablet, telemóvel) do playwright.config.ts.
//
// Os dados são fictícios e nascem na base descartável do global-setup, como a equipa os deixaria: empresa, conta
// com palavra-passe (hash argon2id com os parâmetros da aplicação), projecto, propostas enviadas e uma factura.
import { randomBytes } from "node:crypto";
import { hash } from "@node-rs/argon2";
import { type Page, expect, test } from "@playwright/test";
import { PORTAL_CONTACTS, mailboxAddress, mailtoHref, portalSupportBody } from "../src/domain/content/contacts";
import { env, uid, withDb } from "./support/helpers";

const ANONYMOUS = { cookies: [], origins: [] };
// Os mesmos parâmetros de src/infra/auth/password-hash.ts (que não se importa aqui por ser «server-only»).
const ARGON2ID = { algorithm: 2, memoryCost: 19 * 1024, timeCost: 2, parallelism: 1, outputLen: 32 } as const;
const PASSWORD = `portal ${randomBytes(9).toString("base64url")} kinaxixi`;
const deviceIp = (project: string, offset: number) => `198.51.100.${["desktop", "tablet", "telemovel"].indexOf(project) + offset}`;

interface Company { name: string; email: string; userName: string; clientId: string; projectId: string; projectName: string; proposals: string[]; invoiceId: string }

/** Uma empresa com um utilizador do portal, um projecto em produção, duas propostas enviadas e uma factura emitida. */
async function seedCompany(label: string): Promise<Company> {
  const org = env("E2E_ORG_ID");
  const owner = env("E2E_OWNER_ID");
  const tag = randomBytes(3).toString("hex");
  const c: Company = {
    name: `Empresa ${label} ${tag}`, email: `${uid("portal")}@exemplo.ao`, userName: `Utilizador ${label}`,
    clientId: uid("e2ecli"), projectId: uid("e2eprj"), projectName: `Campanha ${label} ${tag}`, proposals: [uid("e2eprp"), uid("e2eprp")], invoiceId: uid("e2einv"),
  };
  const passwordHash = await hash(PASSWORD, ARGON2ID);
  await withDb(async (db) => {
    const userId = uid("e2eusr");
    await db.query("BEGIN");
    await db.query(`INSERT INTO "Client" (id, "organizationId", type, name, email, "updatedAt") VALUES ($1, $2, 'COMPANY', $3, $4, now())`, [c.clientId, org, c.name, `geral-${tag}@exemplo.ao`]);
    await db.query(`INSERT INTO "User" (id, name, email, "emailVerified", "updatedAt") VALUES ($1, $2, $3, true, now())`, [userId, c.userName, c.email]);
    await db.query(`INSERT INTO "Account" (id, "userId", "accountId", "providerId", password, "updatedAt") VALUES ($1, $2, $2, 'credential', $3, now())`, [uid("e2eacc"), userId, passwordHash]);
    await db.query(`INSERT INTO "ClientUser" (id, "organizationId", "clientId", "userId", "isPrimary") VALUES ($1, $2, $3, $4, true)`, [uid("e2ecu"), org, c.clientId, userId]);
    await db.query(
      `INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, status, "startDate", "targetDate", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, 'AUDIOVISUAL_PRODUCTION', 'PRODUCTION', now() - interval '10 days', now() + interval '20 days', now())`,
      [c.projectId, org, c.clientId, `E2E-${tag}`, c.projectName],
    );
    for (const [i, proposalId] of c.proposals.entries()) {
      await db.query(
        `INSERT INTO "Proposal" (id, "organizationId", number, "clientId", title, status, version, "subtotalMinor", "taxMinor", "totalMinor", "validUntil", content, "pdfKey", "sentAt", "createdById", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, 'SENT', 1, 100000000, 14000000, 114000000, now() + interval '10 days', '{"items":[]}', $6, now() - interval '1 day', $7, now())`,
        [proposalId, org, `PROP-E2E-${tag}-${i}`, c.clientId, `Proposta ${i + 1} ${label} ${tag}`, `org/${org}/files/${uid("pdf")}`, owner],
      );
    }
    await db.query(
      `INSERT INTO "Invoice" (id, "organizationId", "clientId", "projectId", "subtotalMinor", "taxMinor", "totalMinor", "updatedAt") VALUES ($1, $2, $3, $4, 100000000, 14000000, 114000000, now())`,
      [c.invoiceId, org, c.clientId, c.projectId],
    );
    await db.query(
      `INSERT INTO "InvoiceLine" (id, "organizationId", "invoiceId", description, quantity, "unitAmountMinor", "taxRate", "totalMinor") VALUES ($1, $2, $3, 'Produção', 1, 100000000, 1400, 100000000)`,
      [uid("e2einl"), org, c.invoiceId],
    );
    await db.query(
      `UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now(), "dueAt" = now() + interval '15 days', "dueMinor" = "totalMinor", "pdfKey" = $3 WHERE id = $1`,
      [c.invoiceId, `FT E2E${tag}/000001`, `org/${org}/files/${uid("pdf")}`],
    );
    await db.query(
      `INSERT INTO "LedgerEntry" (id, "organizationId", "entryType", direction, "amountMinor", "invoiceId", "projectId", description) VALUES ($1, $2, 'INVOICE_ISSUED', 'DEBIT', 114000000, $3, $4, 'Factura emitida')`,
      [uid("e2eled"), org, c.invoiceId, c.projectId],
    );
    await db.query("COMMIT");
  });
  return c;
}

async function signIn(page: Page, company: Company, ip: string): Promise<void> {
  await page.setExtraHTTPHeaders({ "X-Real-IP": ip });
  await page.goto("/cliente/entrar");
  await page.getByLabel("E-mail").fill(company.email);
  await page.getByLabel("Palavra-passe", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/cliente$/);
}

/** O cartão de uma proposta, pelo título. */
const proposalCard = (page: Page, title: string) =>
  page.getByRole("heading", { name: title }).locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");

const isNarrow = (page: Page) => (page.viewportSize()?.width ?? 1366) < 1024;
// Compara com a largura do ecrã configurada e não com window.innerWidth: num telemóvel emulado, o conteúdo largo
// alarga a própria janela de layout (innerWidth passa de 412 para 505) e a comparação passaria sempre.
const noHorizontalScroll = async (page: Page) => {
  const width = page.viewportSize()?.width ?? 0;
  return page.evaluate((w) => document.documentElement.scrollWidth <= w && window.innerWidth <= w, width);
};

/** Vai a uma página pelo menu (no telemóvel e no tablet, pelo menu que abre). */
async function viaMenu(page: Page, name: string): Promise<void> {
  if (isNarrow(page)) await page.locator("summary[aria-label=Menu]").click();
  const nav = page.getByRole("navigation", { name: "Menu da Área do Cliente" }).filter({ visible: true });
  await nav.getByRole("link", { name: new RegExp(`^${name}`) }).click();
}

test.use({ storageState: ANONYMOUS });

test("o painel e as páginas da Área do Cliente, sem deslocação horizontal", async ({ page }, info) => {
  const a = await seedCompany(`A ${info.project.name}`);
  await signIn(page, a, deviceIp(info.project.name, 70));

  await expect(page.getByRole("heading", { level: 1 })).toContainText("Utilizador");
  await expect(page.getByRole("main").getByText(a.name).first()).toBeVisible();
  await expect(page.getByRole("main").getByText(a.projectName).first()).toBeVisible();
  expect(await noHorizontalScroll(page)).toBe(true);

  const pages: [string, RegExp, string][] = [
    ["Os meus projectos", /\/cliente\/projectos$/, a.projectName],
    ["Aprovações", /\/cliente\/aprovacoes$/, `Proposta 1 A ${info.project.name}`],
    ["Facturas", /\/cliente\/facturas$/, "FT E2E"],
    ["Pedidos", /\/cliente\/pedidos$/, "Novo pedido"],
    ["Mensagens", /\/cliente\/mensagens$/, "Mensagens"],
    ["Definições", /\/cliente\/definicoes$/, a.email],
  ];
  // ADR-044: «Ajuda / Suporte» em todas as páginas, com a empresa de quem pede; e a caixa de cada assunto.
  const support = mailtoHref(PORTAL_CONTACTS.support.mailbox, { subject: PORTAL_CONTACTS.support.subject, body: portalSupportBody(a.name) });
  const topic: Record<string, keyof typeof PORTAL_CONTACTS> = { "Os meus projectos": "projects", Facturas: "billing", Pedidos: "requests" };
  for (const [name, url, text] of pages) {
    await viaMenu(page, name);
    await expect(page, name).toHaveURL(url);
    await expect(page.getByRole("main").getByText(text).first(), name).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Ajuda / Suporte" }), name).toHaveAttribute("href", support);
    const contact = topic[name] ? PORTAL_CONTACTS[topic[name]] : null;
    if (contact) {
      await expect(page.getByRole("main").getByRole("link", { name: mailboxAddress(contact.mailbox) }), name)
        .toHaveAttribute("href", mailtoHref(contact.mailbox, { subject: contact.subject }));
    }
    expect(await noHorizontalScroll(page), name).toBe(true);
  }

  await page.goto(`/cliente/projectos/${a.projectId}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(a.projectName);
  await expect(page.getByRole("main").getByRole("link", { name: mailboxAddress("operacoes") })).toHaveAttribute("href", /subject=Projecto%20em%20curso%20-%20%C3%81rea%20do%20Cliente%3A%20/);
  expect(await noHorizontalScroll(page)).toBe(true);

  // Os PDFs da própria empresa: link temporário (302), nunca o ficheiro servido pela app.
  for (const path of [`/cliente/documentos/proposta/${a.proposals[0]}`, `/cliente/documentos/factura/${a.invoiceId}`]) {
    const r = await page.request.get(path, { maxRedirects: 0 });
    expect(r.status(), path).toBe(302);
    expect(r.headers()["cache-control"], path).toBe("no-store");
  }
});

test("pedir alterações exige comentário; aprovar fecha a proposta", async ({ page }, info) => {
  const a = await seedCompany(`R ${info.project.name}`);
  await signIn(page, a, deviceIp(info.project.name, 80));
  await page.goto("/cliente/aprovacoes");

  const first = proposalCard(page, `Proposta 1 R ${info.project.name}`);
  await first.getByRole("button", { name: "Pedir alterações" }).click();
  // Só espaços: o browser aceita o campo, o servidor recusa.
  await first.getByLabel("Que alterações pretende?").fill("   ");
  await first.getByRole("button", { name: "Enviar pedido de alterações" }).click();
  await expect(first.getByText("Diga que alterações pretende. O comentário é obrigatório.")).toBeVisible();
  await first.getByLabel("Que alterações pretende?").fill("Reduzir para dois dias de filmagem e incluir legendas em inglês.");
  await first.getByRole("button", { name: "Enviar pedido de alterações" }).click();
  await expect(page).toHaveURL(/\/cliente\/aprovacoes\?resposta=alteracoes$/);
  await expect(page.getByRole("status").filter({ hasText: "Pedido de alterações enviado. A equipa vai preparar uma nova versão." })).toBeVisible();

  const second = proposalCard(page, `Proposta 2 R ${info.project.name}`);
  await second.getByRole("button", { name: /^Aprovar proposta/ }).click();
  await expect(page).toHaveURL(/\/cliente\/aprovacoes\?resposta=aprovada$/);
  await expect(page.getByRole("status").filter({ hasText: "Proposta aprovada. A equipa vai preparar os próximos passos." })).toBeVisible();

  const rows = await withDb(async (db) => (await db.query<{ proposalId: string; decision: string; comment: string | null; status: string }>(
    `SELECT r."proposalId", r.decision::text, r.comment, p.status::text FROM "ClientProposalResponse" r JOIN "Proposal" p ON p.id = r."proposalId"
     WHERE r."clientId" = $1 ORDER BY r."createdAt"`, [a.clientId])).rows);
  expect(rows).toEqual([
    { proposalId: a.proposals[0], decision: "CHANGES_REQUESTED", comment: "Reduzir para dois dias de filmagem e incluir legendas em inglês.", status: "SENT" },
    { proposalId: a.proposals[1], decision: "APPROVED", comment: null, status: "ACCEPTED" },
  ]);

  // Depois de respondidas, saem de «Propostas por responder» e aparecem com a resposta.
  await expect(page.getByText("Nenhuma proposta por responder")).toBeVisible();
  await expect(page.getByText("Alterações pedidas").first()).toBeVisible();
  await expect(page.getByText("Aprovada").first()).toBeVisible();
});

test("duas empresas: B nunca vê nem abre o que é de A", async ({ page }, info) => {
  const a = await seedCompany(`A2 ${info.project.name}`);
  const b = await seedCompany(`B ${info.project.name}`);
  await signIn(page, b, deviceIp(info.project.name, 90));

  await expect(page.getByRole("main").getByText(b.name).first()).toBeVisible();
  for (const path of ["/cliente", "/cliente/projectos", "/cliente/aprovacoes", "/cliente/facturas"]) {
    await page.goto(path);
    await expect(page.getByRole("main").getByText(a.name), path).toHaveCount(0);
    await expect(page.getByRole("main").getByText(a.projectName), path).toHaveCount(0);
  }
  // Um id de A no endereço dá «não encontrado», igual a um que não existe.
  expect((await page.goto(`/cliente/projectos/${a.projectId}`))?.status()).toBe(404);
  expect((await page.goto(`/cliente/mensagens/${a.projectId}`))?.status()).toBe(404);
  for (const path of [`/cliente/documentos/proposta/${a.proposals[0]}`, `/cliente/documentos/factura/${a.invoiceId}`]) {
    expect((await page.request.get(path, { maxRedirects: 0 })).status(), path).toBe(404);
  }
  // O próprio, sim.
  expect((await page.goto(`/cliente/projectos/${b.projectId}`))?.status()).toBe(200);
});

test("o cliente não entra nas rotas da equipa", async ({ page }, info) => {
  const a = await seedCompany(`E ${info.project.name}`);
  await signIn(page, a, deviceIp(info.project.name, 100));
  for (const path of ["/admin", "/admin/ficheiros", "/admin/entregaveis", "/admin/leads"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/admin\/sem-acesso$/);
  }
});

test("descarregar uma entrega avisa a equipa (evento no outbox) e fica no registo de acessos", async ({ page }, info) => {
  const a = await seedCompany(`D ${info.project.name}`);
  const org = env("E2E_ORG_ID");
  const deliverableId = uid("e2edlv");
  const fileId = uid("e2efil");
  await withDb(async (db) => {
    // Entrega publicada sem protecção financeira, com um ficheiro concluído e verificado (como o verificador o deixa).
    await db.query(`INSERT INTO "Deliverable" (id, "organizationId", "projectId", title, status, "isProtected", "publishedAt", "updatedAt") VALUES ($1, $2, $3, 'Entrega final', 'PUBLISHED', false, now(), now())`,
      [deliverableId, org, a.projectId]);
    await db.query(
      `INSERT INTO "FileObject" (id, "organizationId", "projectId", "clientId", "deliverableId", bucket, "storageKey", "fileName", "mimeType", kind, "sizeBytes", "uploadedById")
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'Filme final.mp4', 'video/mp4', 'VIDEO', 2048, $8)`,
      [fileId, org, a.projectId, a.clientId, deliverableId, env("E2E_BUCKET"), `org/${org}/files/${fileId}`, env("E2E_OWNER_ID")],
    );
    await db.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $3, "checksumSha256" = $2, "completedAt" = now() WHERE id = $1`, [fileId, "0".repeat(64), "0".repeat(32)]);
    await db.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN', "scannedAt" = now(), "sha256VerifiedAt" = now() WHERE id = $1`, [fileId]);
  });
  await signIn(page, a, deviceIp(info.project.name, 110));

  const r = await page.request.get(`/cliente/ficheiros/${fileId}`, { maxRedirects: 0 });
  expect(r.status()).toBe(302);
  const rows = await withDb(async (db) => ({
    events: (await db.query<{ eventType: string; clientId: string }>(`SELECT "eventType", payload->>'clientId' AS "clientId" FROM "DomainEvent" WHERE "aggregateId" = $1`, [fileId])).rows,
    access: (await db.query<{ action: string }>(`SELECT action::text FROM "FileAccessLog" WHERE "fileId" = $1`, [fileId])).rows,
  }));
  expect(rows.events).toEqual([{ eventType: "portal.deliverable.downloaded", clientId: a.clientId }]);
  expect(rows.access).toEqual([{ action: "DOWNLOAD" }]);
});
