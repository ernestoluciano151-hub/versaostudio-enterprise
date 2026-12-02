// Painéis da equipa, Fase 3 (ADR-034) no browser: «Início» leva cada membro ao seu painel; um colaborador real
// (convidado pelo titular, com palavra-passe e 2FA activados pelas páginas) só abre o seu e recebe 403 nos outros;
// o titular abre o dele em supervisão, com a faixa «A ver como», e fica no AuditLog. Fase 4: o colaborador regista
// o dia, muda o estado de uma tarefa e reporta ao titular; o titular recebe a notificação e vê o painel dele só de
// leitura. Fase 5: o titular decide uma aprovação e uma despesa no Centro de Comando; um administrador real cria
// e atribui uma tarefa, não vê valores e não abre o Centro de Comando. Fase 6: o produtor cria a folha de produção,
// o fotógrafo escalado avança-a, marca a shot list, regista um problema e as suas horas; o editor faz a V1, resolve
// o comentário e o produtor aprova e envia ao conteúdo. Fase 7: o gestor financeiro regista e paga uma conta, o
// comercial move um negócio e marca um follow-up, o titular define a meta e o gestor de conteúdo avança uma ideia.
// Fase 8: o comercial ganha um negócio e passa-o à produção; o produtor leva o projecto, fase a fase, até Entrega; o
// financeiro vê-o em «Prontos a facturar»; o titular segue-o no Mapa de Fluxo e o comercial não abre o mapa.
// Fase 9: o painel do titular actualiza-se sozinho quando a organização muda (sem recarregar a página), espera por
// quem está a preencher um formulário e pára ao fim de 15 min sem actividade (relógio do browser adiantado).
// Fase 10 (com o ADR-040): um utilizador real de cada um dos cinco papéis da equipa abre só o seu painel (403 nos outros e no Mapa de Fluxo,
// salvo a supervisão do administrador), lê o sinal, e só o gestor financeiro vê o valor de uma conta a pagar; o
// administrador em supervisão nunca vê valores.
// As palavras-passe são aleatórias, geradas aqui, e só existem nesta base descartável.
import { randomBytes } from "node:crypto";
import { type Browser, type Locator, type Page, type TestInfo, expect, test } from "@playwright/test";
import { mailboxAddress } from "../src/domain/content/contacts";
import { ROLE_MAILBOXES } from "../src/domain/panels/mailboxes";
import { env, resetSecondFactorLimit, resetSignInLimit, resetTokenUseLimit, totp, uid, withDb } from "./support/helpers";

/** Convida (pela página «Equipa» do titular) e põe a entrar um membro com este papel: palavra-passe e 2FA reais. */
async function joinTeam(page: Page, browser: Browser, info: TestInfo, role: string, name: string) {
  const email = `${uid(`e2e${role.toLowerCase()}`)}@exemplo.ao`;
  await page.goto("/admin/equipa");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  // A página tem também a lista do papel de cada membro: o do convite é o do formulário «Criar convite».
  await page.locator("form").filter({ has: page.getByRole("button", { name: "Criar convite" }) }).locator('select[name="role"]').selectOption(role);
  await page.getByRole("button", { name: "Criar convite" }).click();
  const invite = new URL(await page.getByLabel("Link de uso único").inputValue());
  const context = await browser.newContext({ baseURL: info.project.use.baseURL, locale: "pt-AO", timezoneId: "Africa/Luanda", storageState: { cookies: [], origins: [] } });
  const member = await context.newPage();
  const password = randomBytes(18).toString("base64url");
  await resetTokenUseLimit();
  await member.goto(invite.pathname + invite.search);
  await member.getByLabel("Nome", { exact: true }).fill(name);
  await member.locator('input[name="password"]').fill(password);
  await member.locator('input[name="confirm"]').fill(password);
  await member.getByRole("button", { name: "Aceitar convite" }).click();
  await expect(member.getByText(/^Convite aceite\./)).toBeVisible();
  // Todos os membros dos testes entram do mesmo 127.0.0.1. Numa máquina rápida, os testes seguidos passavam o
  // limite de entradas (10 por minuto) e o de códigos 2FA (3 em 10 segundos), e a entrada era recusada com
  // «Demasiados pedidos seguidos» (visto a 01/12). Os limites não mudam; os testes deles estão nos unitários.
  await resetSignInLimit();
  await member.goto("/admin/entrar");
  await member.getByLabel("E-mail").fill(email);
  await member.getByLabel("Palavra-passe").fill(password);
  await member.getByRole("button", { name: "Continuar" }).click();
  await expect(member).not.toHaveURL(/\/admin\/entrar$/);
  await member.goto("/admin");
  await expect(member).toHaveURL(/\/admin\/configurar-mfa$/);
  await resetSecondFactorLimit();
  await member.getByLabel("Palavra-passe").fill(password);
  await member.getByRole("button", { name: "Gerar chave" }).click();
  const secret = (await member.getByLabel("Chave manual").innerText()).replace(/\s+/g, "");
  await member.getByLabel("Código de 6 dígitos").fill(totp(secret));
  await member.getByRole("button", { name: "Activar" }).click();
  const userId = await withDb(async (db) => (await db.query<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [email])).rows[0]!.id);
  return { context, member, userId };
}

test("cada membro abre o seu painel; o titular supervisiona só de leitura", async ({ page, browser }, info) => {
  // O titular: /admin leva ao Centro de Comando.
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/painel\/titular$/);
  await expect(page.getByText("Centro de Comando").first()).toBeVisible();
  expect((await page.goto("/admin/painel/nao-existe"))?.status()).toBe(404);

  // Convite de um colaborador.
  const email = `${uid("e2epainel")}@exemplo.ao`;
  const name = `Colaborador ${info.project.name}`;
  await page.goto("/admin/equipa");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Criar convite" }).click();
  const invite = new URL(await page.getByLabel("Link de uso único").inputValue());

  // O colaborador, noutro contexto. O estado vazio é explícito: o browser.newContext herda o storageState do
  // projecto, que é a sessão do titular.
  const context = await browser.newContext({ baseURL: info.project.use.baseURL, locale: "pt-AO", timezoneId: "Africa/Luanda", storageState: { cookies: [], origins: [] } });
  const staff = await context.newPage();
  const password = randomBytes(18).toString("base64url");
  await resetTokenUseLimit();
  await staff.goto(invite.pathname + invite.search);
  await staff.getByLabel("Nome", { exact: true }).fill(name);
  // A dica da palavra-passe está dentro do rótulo (nome acessível mais longo): pelo nome do campo.
  await staff.locator('input[name="password"]').fill(password);
  await staff.locator('input[name="confirm"]').fill(password);
  await staff.getByRole("button", { name: "Aceitar convite" }).click();
  await expect(staff.getByText(/^Convite aceite\./)).toBeVisible();

  await staff.goto("/admin/entrar");
  await staff.getByLabel("E-mail").fill(email);
  await staff.getByLabel("Palavra-passe").fill(password);
  await staff.getByRole("button", { name: "Continuar" }).click();
  await expect(staff).not.toHaveURL(/\/admin\/entrar$/);
  await staff.goto("/admin");
  await expect(staff).toHaveURL(/\/admin\/configurar-mfa$/);
  await staff.getByLabel("Palavra-passe").fill(password);
  await staff.getByRole("button", { name: "Gerar chave" }).click();
  const secret = (await staff.getByLabel("Chave manual").innerText()).replace(/\s+/g, "");
  await staff.getByLabel("Código de 6 dígitos").fill(totp(secret));
  await staff.getByRole("button", { name: "Activar" }).click();

  // O colaborador (convidado com o papel por omissão, Fotografia e conteúdo, ADR-040) cai no seu painel; o «Início»
  // do menu aponta para lá.
  await expect(staff).toHaveURL(/\/admin\/painel\/conteudo$/);
  await expect(staff.getByRole("heading", { level: 1 })).toHaveText(`Olá, ${name.split(" ")[0]}`);
  // No tablet e no telemóvel o menu está na gaveta fechada (oculto): o atributo verifica-se pelo seletor.
  await expect(staff.locator("a", { hasText: "Início" }).first()).toHaveAttribute("href", "/admin/painel/conteudo");
  // O endereço antigo do colaborador leva ao painel novo.
  await staff.goto("/admin/painel/colaborador");
  await expect(staff).toHaveURL(/\/admin\/painel\/conteudo$/);

  // Fase 4: o trabalho do dia. Uma tarefa do sistema (sem sessão na base) atribuída ao colaborador, com prazo às 23:59
  // de hoje em Luanda: «agora + 2 h» caía em amanhã depois das 22:00 e a tarefa saía do separador «Hoje».
  const staffId = await withDb(async (db) => (await db.query<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [email])).rows[0]!.id);
  const taskTitle = `Tarefa ${uid("e2e")}`;
  const taskId = uid("task");
  await withDb((db) => db.query(
    `INSERT INTO "Task" (id, "organizationId", title, "assigneeId", "createdById", "dueAt", "updatedAt")
     SELECT $1, "organizationId", $2, $3, 'system',
            (date_trunc('day', now() AT TIME ZONE 'Africa/Luanda') + interval '23 hours 59 minutes') AT TIME ZONE 'Africa/Luanda', now()
       FROM "Membership" WHERE "userId" = $3`,
    [taskId, taskTitle, staffId]));
  await staff.goto("/admin/painel/conteudo?vista=trabalho");
  await expect(staff.getByText(taskTitle, { exact: true })).toBeVisible();
  await expect(staff.getByText("Atribuída pelo sistema")).toBeVisible();
  const statusSelect = staff.getByLabel(`Estado de «${taskTitle}»`);
  await statusSelect.selectOption("IN_PROGRESS");
  await staff.locator("form").filter({ has: statusSelect }).getByRole("button", { name: "Guardar" }).click();
  await expect(staff.getByText("Estado guardado.")).toBeVisible();
  expect(await withDb(async (db) => (await db.query<{ status: string }>(`SELECT status FROM "Task" WHERE id = $1`, [taskId])).rows[0]!.status)).toBe("IN_PROGRESS");

  const done = `Sessão de produto tratada ${uid("log")}`;
  await staff.getByLabel("O que fez", { exact: true }).fill(done);
  await staff.getByRole("button", { name: "Registar", exact: true }).click();
  await expect(staff.getByText(done)).toBeVisible();

  const blocker = `Falta a bateria da câmara B (${info.project.name})`;
  await staff.getByText("Reportar ao Titular", { exact: true }).click();
  await staff.getByLabel("Bloqueio").check();
  await staff.getByLabel("Mensagem", { exact: true }).fill(blocker);
  await staff.getByLabel("É urgente").check();
  await staff.getByRole("button", { name: "Enviar ao Titular" }).click();
  await expect(staff.getByText("Enviado ao Titular.")).toBeVisible();

  // Qualquer outro painel: 403, com ou sem membro no endereço.
  for (const path of ["/admin/painel/titular", "/admin/painel/admin", "/admin/painel/conteudo?membro=abcdefgh12345678", "/admin/painel/colaborador?membro=abcdefgh12345678"]) {
    const response = await staff.goto(path);
    expect(response?.status(), path).toBe(403);
    await expect(staff.getByRole("heading", { name: "Não tem acesso a esta página" })).toBeVisible();
  }
  await context.close();

  // O titular recebe o reporte nas notificações («O meu trabalho» do Centro de Comando) e marca-a como lida.
  await page.goto("/admin/painel/titular?vista=trabalho");
  const notice = page.getByRole("listitem").filter({ hasText: blocker });
  await expect(notice).toContainText(`Bloqueio urgente de ${name}`);
  await notice.getByRole("button", { name: "Marcar como lida" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: blocker }).getByRole("button", { name: "Marcar como lida" })).toHaveCount(0);
  // Fase 5: o reporte fica também nos «Reportes da equipa» da visão geral até o titular o marcar como lido.
  await page.goto("/admin/painel/titular");
  const report = page.getByRole("listitem").filter({ hasText: blocker });
  await expect(report).toContainText("Bloqueio · urgente");
  await report.getByRole("button", { name: "Marcar como lido" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: blocker })).toHaveCount(0);
  expect(await withDb(async (db) => (await db.query(`SELECT 1 FROM "TeamReport" WHERE message = $1 AND "readAt" IS NOT NULL`, [blocker])).rowCount)).toBe(1);

  // O titular abre o painel do colaborador a partir da Equipa: só leitura, com a faixa, e registado.
  await page.goto("/admin/equipa");
  await page.getByRole("link", { name: `Ver o painel de ${name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/painel/conteudo\\?membro=${staffId}$`));
  await expect(page.getByRole("status").filter({ hasText: `A ver como: ${name}` })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.getByRole("link", { name: "Voltar ao meu painel" })).toHaveAttribute("href", "/admin/painel/titular");
  const audit = await withDb((db) => db.query(`SELECT 1 FROM "AuditLog" WHERE action = 'panel.supervise' AND "entityId" = $1`, [staffId]));
  expect(audit.rowCount).toBe(1);
  // O dia e as tarefas da pessoa, sem formulários nem as notificações dela.
  await expect(page.getByText(done)).toBeVisible();
  await expect(page.getByText(taskTitle, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Registar" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Guardar" })).toHaveCount(0);
  await expect(page.getByText("Reportar ao Titular", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Notificações" })).toHaveCount(0);

  // Sem membro, um painel de outro papel mostra a escolha.
  await page.goto("/admin/painel/colaborador");
  await expect(page).toHaveURL(/\/admin\/painel\/conteudo$/);
  await expect(page.getByRole("link", { name: new RegExp(name) })).toHaveAttribute("href", `/admin/painel/conteudo?membro=${staffId}`);
});

test("Centro de Comando: o titular decide; o administrador atribui tarefas sem ver valores", async ({ page, browser }, info) => {
  const org = env("E2E_ORG_ID");
  const { context, member: admin, userId: adminId } = await joinTeam(page, browser, info, "ADMIN", `Administrador ${info.project.name}`);
  await expect(admin).toHaveURL(/\/admin\/painel\/admin$/);

  // Um pedido de aprovação e uma despesa do administrador, com a sessão dele (a base exige que seja o próprio).
  const summary = `Proposta ${uid("e2e")}`;
  const description = `Táxi ${uid("e2e")}`;
  const approvalId = uid("e2eapr");
  const expenseId = uid("e2eexp");
  await withDb(async (db) => {
    const proposalId = uid("e2eprop");
    await db.query(
      `INSERT INTO "Proposal" (id, "organizationId", number, title, "subtotalMinor", "totalMinor", "validUntil", content, "createdById", "updatedAt")
       VALUES ($1, $2, $3, 'Vídeo institucional', 100000000, 114000000, now() + interval '30 days', '{}', $4, now())`,
      [proposalId, org, `PR-${proposalId.slice(-6)}`, adminId]);
    await db.query("BEGIN");
    await db.query("SELECT app_set_tenant($1, $2)", [org, adminId]);
    await db.query(`INSERT INTO "Approval" (id, "organizationId", kind, "proposalId", summary, "requestedById") VALUES ($1, $2, 'PROPOSAL', $3, $4, $5)`,
      [approvalId, org, proposalId, summary, adminId]);
    await db.query(
      `INSERT INTO "Expense" (id, "organizationId", "submittedById", category, description, "amountMinor", currency, "spentOn")
       VALUES ($1, $2, $3, 'TRANSPORT', $4, 1500000, 'AOA', (now() AT TIME ZONE 'Africa/Luanda')::date)`,
      [expenseId, org, adminId, description]);
    await db.query("COMMIT");
  });

  // O titular: indicadores com valores e a fila de aprovações.
  await page.goto("/admin/painel/titular");
  await expect(page.getByText("Facturação do mês")).toBeVisible();
  const approval = page.getByRole("listitem").filter({ hasText: summary });
  await approval.getByLabel("Aprovar", { exact: true }).check();
  await approval.getByRole("button", { name: "Confirmar decisão" }).click();
  // O pedido sai da fila; a confirmação vem com o endereço (?feito=), não com o formulário que desapareceu.
  await expect(page).toHaveURL(/\/admin\/painel\/titular\?feito=aprovado$/);
  await expect(page.getByText("Aprovado. Quem pediu foi avisado.")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: summary })).toHaveCount(0);
  const decided = await withDb(async (db) => (await db.query<{ status: string }>(`SELECT status FROM "Approval" WHERE id = $1`, [approvalId])).rows[0]!.status);
  expect(decided).toBe("APPROVED");

  // Rejeitar uma despesa sem motivo não passa; com o motivo, fica e chega a quem a submeteu.
  const expense = page.getByRole("listitem").filter({ hasText: description });
  await expect(expense).toContainText("15 000,00");
  await expense.getByLabel("Rejeitar", { exact: true }).check();
  await expense.getByRole("button", { name: "Confirmar decisão" }).click();
  await expect(expense.getByText("Para rejeitar, diga porquê (fica com quem pediu).")).toBeVisible();
  await expense.getByLabel("Rejeitar", { exact: true }).check();
  await expense.getByLabel(/Comentário/).fill("Sem recibo anexado.");
  await expense.getByRole("button", { name: "Confirmar decisão" }).click();
  await expect(page).toHaveURL(/\?feito=despesa-rejeitada$/);
  await expect(page.getByText("Despesa rejeitada. Quem a submeteu recebeu o seu comentário.")).toBeVisible();
  const audit = await withDb((db) => db.query(`SELECT action FROM "AuditLog" WHERE "entityId" = ANY($1) ORDER BY at`, [[approvalId, expenseId]]));
  expect(audit.rows.map((r) => r.action)).toEqual(["approval.decide", "expense.decide"]);

  // No feed, a decisão em nome do titular.
  await page.goto("/admin/painel/titular?vista=feed");
  await expect(page.getByText(`Aprovado: ${summary}`)).toBeVisible();

  // O administrador: o quadro, sem valores; cria uma tarefa para o titular.
  const ownerId = await withDb(async (db) => (await db.query<{ userId: string }>(`SELECT "userId" FROM "Membership" WHERE "organizationId" = $1 AND role = 'OWNER' AND "isActive" ORDER BY "createdAt" LIMIT 1`, [org])).rows[0]!.userId);
  await admin.goto("/admin/painel/admin");
  await expect(admin.getByRole("heading", { name: "Tarefas da equipa" })).toBeVisible();
  await expect(admin.getByText(/AOA|Facturação/)).toHaveCount(0);
  const title = `Preparar o estúdio ${uid("e2e")}`;
  await admin.getByText("Nova tarefa", { exact: true }).click();
  await admin.getByLabel("Título", { exact: true }).fill(title);
  await admin.locator('form select[name="assigneeId"]').first().selectOption(ownerId);
  await admin.locator('select[name="priority"]').selectOption("HIGH");
  await admin.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(admin.getByText("Tarefa criada.")).toBeVisible();
  await expect(admin.getByText(title, { exact: true })).toBeVisible();
  const task = await withDb(async (db) => (await db.query<{ id: string; createdById: string; assigneeId: string }>(`SELECT id, "createdById", "assigneeId" FROM "Task" WHERE title = $1`, [title])).rows[0]!);
  expect(task).toMatchObject({ createdById: adminId, assigneeId: ownerId });
  const notified = await withDb((db) => db.query(`SELECT 1 FROM "TeamNotification" WHERE "entityId" = $1 AND "recipientId" = $2 AND kind = 'TASK_ASSIGNED'`, [task.id, ownerId]));
  expect(notified.rowCount).toBe(1);

  // A auditoria mostra a criação; o Centro de Comando é do titular.
  await admin.goto("/admin/painel/admin?vista=auditoria");
  // A tabela responsiva tem a tabela e a lista no DOM; no telemóvel só a lista se vê.
  await expect(admin.getByText("task.create").filter({ visible: true }).first()).toBeVisible();
  // Ninguém supervisiona o titular (ADR-039): o painel dele dá 403 ao administrador, e a página não mostra nada dele.
  const ownerPanel = await admin.request.get(`/admin/painel/titular?membro=${ownerId}`, { maxRedirects: 0 });
  expect(ownerPanel.status()).toBe(403);
  expect(await ownerPanel.text()).not.toMatch(/Aguardam a minha aprovação|Facturação do mês|Margem estimada|Confirmar decisão/);
  // A decisão do titular chegou às notificações do administrador.
  await admin.goto("/admin/painel/admin?vista=trabalho");
  await expect(admin.getByText(`Aprovado: ${summary}`).first()).toBeVisible();
  await context.close();
});

/** Abre o cartão (`details`) só se estiver fechado: depois de uma acção que redirecciona, o React mantém-no aberto. */
async function openCard(card: Locator) {
  if (!(await card.evaluate((d) => (d as HTMLDetailsElement).open))) await card.locator("summary").click();
}

test("produção: folha de produção, sessão, horas e a edição até ao conteúdo", async ({ page, browser }, info) => {
  const org = env("E2E_ORG_ID");
  const tag = info.project.name;
  const producer = await joinTeam(page, browser, info, "PRODUCER", `Produtor ${tag}`);
  // ADR-040: o fotógrafo é da Fotografia e conteúdo; o editor, da Produção e vídeo.
  const photographer = await joinTeam(page, browser, info, "CONTENT_MANAGER", `Fotógrafo ${tag}`);
  const editor = await joinTeam(page, browser, info, "PRODUCER", `Editor ${tag}`);
  const p = producer.member;
  const f = photographer.member;
  const e = editor.member;

  // Um projecto em produção, só deste teste.
  const projectId = uid("e2eprod");
  await withDb((db) => db.query(
    `INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, status, "updatedAt") VALUES ($1, $2, $3, $4, '[TESTE] Produção', 'PHOTOGRAPHY', 'PRODUCTION', now())`,
    [projectId, org, env("E2E_CLIENT_ID"), `E2E-${projectId.slice(-6).toUpperCase()}`]));

  // O produtor cria a folha de produção para amanhã (hora de Luanda) e escala o fotógrafo.
  const title = `Sessão ${uid("e2e")}`;
  const tomorrow = new Date(Date.now() + 86_400_000 + 3_600_000).toISOString().slice(0, 10);
  await p.goto("/admin/painel/produtor");
  await p.getByText("Nova folha de produção", { exact: true }).click();
  await p.locator('select[name="projectId"]').first().selectOption(projectId);
  await p.getByLabel("Título", { exact: true }).fill(title);
  await p.getByLabel("Início (hora de Luanda)").fill(`${tomorrow}T10:00`);
  await p.getByLabel("Fim", { exact: true }).fill(`${tomorrow}T12:00`);
  await p.getByLabel(/^Shot list/).fill("Plano geral\nDetalhe do produto");
  await p.getByLabel(`Fotógrafo ${tag} · Fotografia e conteúdo`).check();
  await p.getByRole("button", { name: "Criar folha de produção" }).click();
  await expect(p).toHaveURL(/\/admin\/painel\/produtor\?vista=producao&feito=sessao-criada$/);
  await expect(p.getByText("Folha de produção criada. A equipa foi avisada.")).toBeVisible();
  const shootId = await withDb(async (db) => (await db.query<{ id: string }>(`SELECT id FROM "Shoot" WHERE title = $1`, [title])).rows[0]!.id);
  const assigned = await withDb((db) => db.query(`SELECT 1 FROM "TeamNotification" WHERE "entityId" = $1 AND "recipientId" = $2 AND kind = 'SHOOT_ASSIGNED'`, [shootId, photographer.userId]));
  expect(assigned.rowCount).toBe(1);

  // O fotógrafo: não cria folhas; abre a sessão, marca-a como captada, risca um plano e regista um problema.
  await f.goto("/admin/painel/fotografo");
  await expect(f).toHaveURL(/\/admin\/painel\/conteudo$/);
  await f.goto("/admin/painel/conteudo?vista=sessoes");
  await expect(f.getByText("Nova folha de produção")).toHaveCount(0);
  const card = () => f.locator("details").filter({ hasText: title });
  await openCard(card());
  await card().getByRole("button", { name: "Marcar como captada" }).click();
  await expect(f).toHaveURL(/\?vista=sessoes&feito=sessao-avancada$/);
  await openCard(card());
  await card().getByRole("button", { name: "Plano geral" }).click();
  await expect(card().getByRole("button", { name: "Plano geral" })).toHaveAttribute("aria-pressed", "true");
  await card().getByLabel("Nota ou problema no local").fill("Falta um reflector.");
  await card().getByLabel("Tipo de nota").selectOption("PROBLEM");
  await card().getByRole("button", { name: "Registar" }).click();
  await expect(card().getByText("Falta um reflector.")).toBeVisible();
  const shoot = await withDb(async (db) => (await db.query<{ status: string; shotList: { done: boolean }[] }>(`SELECT status, "shotList" FROM "Shoot" WHERE id = $1`, [shootId])).rows[0]!);
  expect(shoot.status).toBe("CAPTURED");
  expect(shoot.shotList.map((i) => i.done)).toEqual([true, false]);
  const problem = await withDb((db) => db.query(`SELECT 1 FROM "TeamNotification" WHERE "recipientId" = $1 AND kind = 'PRODUCTION_NOTE'`, [producer.userId]));
  expect(problem.rowCount).toBe(1);

  // As horas do fotógrafo: a duração escrita como se fala.
  await f.goto("/admin/painel/conteudo?vista=trabalho");
  await f.getByLabel("Duração").fill("1h30");
  await f.getByLabel("Em quê (opcional)").fill(`Montagem ${tag}`);
  await f.getByRole("button", { name: "Registar horas" }).click();
  await expect(f.getByText("Horas registadas.")).toBeVisible();
  await expect(f.getByText(`Montagem ${tag}`)).toBeVisible();
  await expect(f.getByText("Esta semana: 1 h 30 min.")).toBeVisible();

  // O produtor põe uma edição na fila, para o editor.
  const jobTitle = `Edição ${uid("e2e")}`;
  await p.goto("/admin/painel/produtor?vista=edicao");
  await p.getByText("Novo trabalho de edição", { exact: true }).click();
  await p.locator('select[name="projectId"]').first().selectOption(projectId);
  await p.getByLabel("Título", { exact: true }).fill(jobTitle);
  await p.getByLabel("Formato").fill("Galeria web");
  await p.locator('select[name="editorId"]').first().selectOption(editor.userId);
  await p.getByRole("button", { name: "Pôr na fila" }).click();
  await expect(p).toHaveURL(/\?vista=edicao&feito=edicao-criada$/);
  await expect(p.getByText("Trabalho posto na fila de edição.")).toBeVisible();

  // O editor: um ficheiro seu, já enviado ao projecto, faz a V1; comenta com timecode, resolve e passa à revisão.
  await withDb(async (db) => {
    const fileId = uid("e2efile");
    await db.query(
      `INSERT INTO "FileObject" (id, "organizationId", "projectId", "clientId", bucket, "storageKey", "fileName", "mimeType", kind, "sizeBytes", "uploadedById")
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'image/jpeg', 'PHOTO', 2048, $8)`,
      [fileId, org, projectId, env("E2E_CLIENT_ID"), env("E2E_BUCKET"), `org/${org}/files/${fileId}`, `galeria-${tag}-v1.jpg`, editor.userId]);
    await db.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $3, "checksumSha256" = $2, "completedAt" = now() WHERE id = $1`,
      [fileId, "c".repeat(64), "9e107d9d372bb6826bd81d3542a419d6"]);
  });
  await e.goto("/admin/painel/editor");
  await expect(e).toHaveURL(/\/admin\/painel\/produtor$/);
  await e.goto("/admin/painel/produtor?vista=edicao");
  const job = (who: Page) => who.locator("details").filter({ hasText: jobTitle });
  await openCard(job(e));
  await job(e).getByRole("button", { name: "Passar a «Em edição»" }).click();
  // O endereço fica com `feito=edicao-avancada` desde o primeiro passo: espera-se pelo estado no cartão.
  await expect(e).toHaveURL(/\?vista=edicao&feito=edicao-avancada$/);
  await expect(job(e).locator("summary")).toContainText("Em edição");
  await openCard(job(e));
  await job(e).getByRole("button", { name: "Enviar versão" }).click();
  await expect(job(e).locator("p").filter({ hasText: `V1 · galeria-${tag}-v1.jpg` })).toBeVisible();
  await job(e).getByLabel("Timecode").fill("00:12");
  await job(e).getByLabel("Comentário à V1").fill("Escurecer o fundo.");
  await job(e).getByRole("button", { name: "Comentar" }).click();
  await expect(job(e).getByText("00:12")).toBeVisible();
  await job(e).getByRole("button", { name: "Resolver" }).click();
  await expect(job(e).getByText("Resolvido")).toBeVisible();
  await job(e).getByRole("button", { name: "Passar a «Revisão interna»" }).click();
  await expect(job(e).locator("summary")).toContainText("Revisão interna");

  // O produtor aprova (pela revisão do cliente) e envia a versão aprovada ao conteúdo.
  await p.goto("/admin/painel/produtor?vista=edicao");
  await openCard(job(p));
  await job(p).getByRole("button", { name: "Passar a «Revisão do cliente»" }).click();
  await expect(job(p).locator("summary")).toContainText("Revisão do cliente");
  await openCard(job(p));
  await job(p).getByRole("button", { name: "Passar a «Aprovado»" }).click();
  await expect(job(p).locator("summary")).toContainText("Aprovado");
  await openCard(job(p));
  await job(p).getByRole("button", { name: "Enviar versão aprovada ao conteúdo" }).click();
  await expect(p).toHaveURL(/feito=enviado-conteudo(-sem-gestor)?$/);
  const done = await withDb(async (db) => (await db.query<{ status: string; sent: boolean }>(
    `SELECT status, "sentToContentAt" IS NOT NULL AS sent FROM "EditJob" WHERE title = $1`, [jobTitle])).rows[0]!);
  expect(done).toEqual({ status: "APPROVED", sent: true });
  const audit = await withDb((db) => db.query<{ action: string }>(`SELECT action FROM "AuditLog" WHERE "entityId" = $1`, [shootId]));
  expect(audit.rows.map((r) => r.action)).toContain("shoot.create");

  await Promise.all([producer.context.close(), photographer.context.close(), editor.context.close()]);
});

test("negócio: o financeiro regista e paga; o comercial move e marca; o titular define a meta (sem comissão); o conteúdo avança uma ideia", async ({ page, browser }, info) => {
  const org = env("E2E_ORG_ID");
  const tag = info.project.name;
  const finance = await joinTeam(page, browser, info, "FINANCE_MANAGER", `Financeiro ${tag}`);
  // ADR-040: o comercial tem o papel Financeiro e comercial, com o painel do financeiro.
  const sales = await joinTeam(page, browser, info, "FINANCE_MANAGER", `Comercial ${tag}`);
  const content = await joinTeam(page, browser, info, "CONTENT_MANAGER", `Conteúdo ${tag}`);
  const f = finance.member;
  const s = sales.member;
  const c = content.member;
  await expect(f).toHaveURL(/\/admin\/painel\/financeiro$/);
  await expect(f.getByText("Saldo previsto a 90 dias")).toBeVisible();

  // Financeiro: uma conta a pagar, registada e paga; a base escreve quem pagou; nada no feed.
  const payee = `Gráfica ${uid("e2e")}`;
  await f.goto("/admin/painel/financeiro?vista=pagar");
  await f.getByText("Nova conta a pagar", { exact: true }).click();
  await f.getByLabel("A quem se paga").fill(payee);
  await f.getByLabel("Valor em Kz").fill("75 000");
  await f.getByRole("button", { name: "Registar" }).click();
  await expect(f).toHaveURL(/\/admin\/painel\/financeiro\?vista=pagar&feito=conta-registada$/);
  await expect(f.getByText("Conta a pagar registada. Entra no fluxo de caixa pelo vencimento.")).toBeVisible();
  await f.getByRole("button", { name: `Marcar como paga: ${payee}` }).click();
  await expect(f).toHaveURL(/\?vista=pagar&feito=conta-paga$/);
  const paid = await withDb(async (db) => (await db.query<{ id: string; status: string; paidById: string; amountMinor: string }>(
    `SELECT id, status, "paidById", "amountMinor"::text AS "amountMinor" FROM "Payable" WHERE payee = $1`, [payee])).rows[0]!);
  expect(paid).toMatchObject({ status: "PAID", paidById: finance.userId, amountMinor: "7500000" });
  const fed = await withDb((db) => db.query(`SELECT 1 FROM "TeamActivity" WHERE "entityId" = $1`, [paid.id]));
  expect(fed.rowCount).toBe(0);

  // Comercial: um negócio seu passa a «Em negociação» e ganha um follow-up para amanhã.
  await expect(s).toHaveURL(/\/admin\/painel\/financeiro$/);
  const leadName = `Negócio ${uid("e2e")}`;
  const leadId = uid("e2elead");
  await withDb((db) => db.query(`INSERT INTO "Lead" (id, "organizationId", name, status, "ownerId", "updatedAt") VALUES ($1, $2, $3, 'PROPOSAL_SENT', $4, now())`,
    [leadId, org, leadName, sales.userId]));
  // O endereço antigo do comercial leva ao painel do financeiro e comercial.
  await s.goto("/admin/painel/comercial");
  await expect(s).toHaveURL(/\/admin\/painel\/financeiro$/);
  await s.goto("/admin/painel/financeiro?vista=pipeline");
  const card = s.locator("article").filter({ hasText: leadName });
  await card.getByLabel("Mover para").selectOption("NEGOTIATION");
  await card.getByRole("button", { name: "Mover" }).click();
  await expect(s).toHaveURL(/\/admin\/painel\/financeiro\?vista=pipeline&feito=negocio-movido$/);
  await expect(s.getByText("Etapa do negócio guardada.")).toBeVisible();
  expect(await withDb(async (db) => (await db.query<{ status: string }>(`SELECT status FROM "Lead" WHERE id = $1`, [leadId])).rows[0]!.status)).toBe("NEGOTIATION");
  const tomorrow = new Date(Date.now() + 86_400_000 + 3_600_000).toISOString().slice(0, 10);
  await s.goto("/admin/painel/financeiro?vista=seguimento");
  await s.getByText("Marcar follow-up", { exact: true }).click();
  await s.locator('select[name="leadId"]').selectOption(leadId);
  await s.getByLabel("Assunto").fill(`Ligar ${tag}`);
  await s.getByLabel("Quando").fill(`${tomorrow}T10:00`);
  await s.getByRole("button", { name: "Marcar", exact: true }).click();
  await expect(s.getByText("Follow-up marcado.")).toBeVisible();
  const activity = await withDb((db) => db.query(`SELECT 1 FROM "Activity" WHERE "leadId" = $1 AND "userId" = $2 AND "doneAt" IS NULL`, [leadId, sales.userId]));
  expect(activity.rowCount).toBe(1);

  // O titular define a meta do mês para este comercial; o aviso vai só a ele.
  await page.goto("/admin/painel/titular?vista=metas");
  const seller = page.getByRole("listitem").filter({ hasText: `Comercial ${tag}` });
  await seller.getByLabel("Meta em Kz").fill("1 500 000");
  // Sem comissões (ADR-039): a meta não pede a %.
  await expect(seller.getByLabel("Comissão em %")).toHaveCount(0);
  await seller.getByRole("button", { name: "Guardar" }).click();
  await expect(seller.getByText("Meta guardada. O comercial foi avisado.")).toBeVisible();
  const target = await withDb(async (db) => (await db.query<{ id: string; targetMinor: string; commissionBps: number }>(
    `SELECT id, "targetMinor"::text AS "targetMinor", "commissionBps" FROM "SalesTarget" WHERE "userId" = $1`, [sales.userId])).rows[0]!);
  expect(target).toMatchObject({ targetMinor: "150000000", commissionBps: 0 });
  const told = await withDb((db) => db.query(`SELECT "recipientId" FROM "TeamNotification" WHERE "entityId" = $1 AND kind = 'SALES_TARGET'`, [target.id]));
  expect(told.rows).toEqual([{ recipientId: sales.userId }]);

  // Conteúdo: uma ideia nova passa a «Copy»; a auditoria regista os dois passos.
  await expect(c).toHaveURL(/\/admin\/painel\/conteudo$/);
  const caption = `Bastidores ${uid("e2e")}`;
  // As peças prontas a agendar (do teste de produção) têm os mesmos campos: tudo dentro do formulário «Nova ideia».
  const ideaForm = c.locator("details").filter({ has: c.getByText("Nova ideia", { exact: true }) });
  await ideaForm.getByText("Nova ideia", { exact: true }).click();
  await ideaForm.getByLabel("Texto", { exact: true }).fill(caption);
  await ideaForm.getByLabel(/^Hashtags/).fill("#luanda #estudio");
  await ideaForm.getByRole("button", { name: "Guardar ideia" }).click();
  await expect(c).toHaveURL(/\/admin\/painel\/conteudo\?vista=pipeline&feito=ideia-criada$/);
  const post = c.locator("article").filter({ hasText: caption });
  await post.getByRole("button", { name: "Passar a Copy" }).click();
  await expect(c).toHaveURL(/\?vista=pipeline&feito=publicacao-movida$/);
  await expect(c.locator("article").filter({ hasText: caption })).toContainText("Copy");
  const row = await withDb(async (db) => (await db.query<{ id: string; status: string; createdById: string }>(
    `SELECT id, status, "createdById" FROM "SocialMediaPost" WHERE caption = $1`, [caption])).rows[0]!);
  expect(row).toMatchObject({ status: "COPY", createdById: content.userId });
  const audit = await withDb((db) => db.query<{ action: string }>(`SELECT action FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at`, [row.id]));
  expect(audit.rows.map((r) => r.action)).toEqual(["post.create", "post.status"]);

  await Promise.all([finance.context.close(), sales.context.close(), content.context.close()]);
});

test("fluxo: negócio ganho → projecto em Briefing → fases à mão até Entrega → pronto a facturar → Mapa de Fluxo", async ({ page, browser }, info) => {
  const org = env("E2E_ORG_ID");
  const tag = info.project.name;
  const sales = await joinTeam(page, browser, info, "FINANCE_MANAGER", `Comercial ${tag}`);
  const producer = await joinTeam(page, browser, info, "PRODUCER", `Produtor ${tag}`);
  const finance = await joinTeam(page, browser, info, "FINANCE_MANAGER", `Financeiro ${tag}`);
  const s = sales.member;
  const p = producer.member;
  const f = finance.member;

  // Comercial: um negócio seu passa a Ganho e, daí, à produção. O cliente cria-se do pedido (e-mail só deste teste).
  const leadName = `Negócio ${uid("e2e")}`;
  const leadId = uid("e2elead");
  await withDb((db) => db.query(
    `INSERT INTO "Lead" (id, "organizationId", name, company, email, status, "ownerId", "updatedAt") VALUES ($1, $2, $3, $4, $5, 'NEGOTIATION', $6, now())`,
    [leadId, org, leadName, `Empresa Fluxo ${tag}`, `${uid("e2efluxo")}@exemplo.ao`, sales.userId]));
  await s.goto("/admin/painel/financeiro?vista=pipeline");
  const card = s.locator("article").filter({ hasText: leadName });
  await card.getByLabel("Mover para").selectOption("WON");
  await card.getByRole("button", { name: "Mover" }).click();
  await expect(s).toHaveURL(/\?vista=pipeline&feito=negocio-ganho$/);
  const won = s.locator("details").filter({ hasText: leadName });
  await openCard(won);
  const projectName = `Spot ${uid("e2e")}`;
  await won.getByLabel("Nome do projecto").fill(projectName);
  await won.getByLabel("Tipo").selectOption("PHOTOGRAPHY");
  await won.getByRole("button", { name: "Passar para Produção" }).click();
  await expect(s).toHaveURL(/\/admin\/painel\/financeiro\?vista=pipeline&feito=passado-producao$/);
  await expect(s.getByText("Projecto criado em Briefing. O Produtor e o Titular foram avisados.")).toBeVisible();
  const project = await withDb(async (db) => (await db.query<{ id: string; code: string; status: string; type: string }>(
    `SELECT id, code, status, type FROM "Project" WHERE "leadId" = $1`, [leadId])).rows[0]!);
  expect(project).toMatchObject({ status: "BRIEFING", type: "PHOTOGRAPHY" });
  expect(project.code).toMatch(/^EF[A-Z]*-\d{4}-\d+$/);
  const told = await withDb((db) => db.query(`SELECT 1 FROM "TeamNotification" WHERE "entityId" = $1 AND kind = 'NEW_PROJECT' AND "recipientId" = $2`, [project.id, producer.userId]));
  expect(told.rowCount).toBe(1);
  // O negócio já não aparece por passar.
  await expect(s.locator("details").filter({ hasText: leadName })).toHaveCount(0);

  // Produtor: um passo de cada vez, até Entrega; o histórico é da base, em nome dele.
  const steps = ["Pré-produção", "Captação", "Edição", "Revisão", "Entrega"];
  await p.goto("/admin/painel/produtor");
  for (const [i, to] of steps.entries()) {
    await p.getByRole("button", { name: `${project.code}: avançar para ${to}` }).click();
    await expect(p).toHaveURL(i < steps.length - 1 ? /\?vista=producao&feito=fase-mudada$/ : /\?vista=producao&feito=projecto-entregue$/);
  }
  await expect(p.getByText("Projecto em Entrega. O Gestor financeiro foi avisado: pronto a facturar.")).toBeVisible();
  const history = await withDb((db) => db.query<{ toStatus: string; cause: string; actorId: string }>(
    `SELECT "toStatus", cause, "actorId" FROM "ProjectStageTransition" WHERE "projectId" = $1 ORDER BY at`, [project.id]));
  expect(history.rows.map((r) => r.toStatus)).toEqual(["BRIEFING", "PRE_PRODUCTION", "PRODUCTION", "POST_PRODUCTION", "CLIENT_REVIEW", "DELIVERED"]);
  expect(history.rows[0]).toMatchObject({ cause: "LEAD_WON", actorId: sales.userId });
  expect(history.rows.slice(1).every((r) => r.cause === "MANUAL" && r.actorId === producer.userId)).toBe(true);

  // Financeiro: avisado e com o projecto em «Prontos a facturar».
  const ready = await withDb((db) => db.query(`SELECT 1 FROM "TeamNotification" WHERE "entityId" = $1 AND kind = 'READY_TO_INVOICE' AND "recipientId" = $2`, [project.id, finance.userId]));
  expect(ready.rowCount).toBe(1);
  await f.goto("/admin/painel/financeiro");
  // Tabela no desktop, lista no telemóvel: o que está visível.
  await expect(f.getByText(`${project.code} · ${projectName}`).filter({ visible: true }).first()).toBeVisible();

  // Titular: o Mapa de Fluxo deste projecto, sem valores. O comercial não o abre.
  await page.goto(`/admin/painel/fluxo?projecto=${project.id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Mapa de Fluxo" })).toBeVisible();
  await expect(page.getByRole("heading", { name: `${project.code} · ${projectName}` })).toBeVisible();
  await expect(page.getByText("Negócio ganho passado à produção", { exact: false }).first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Kz");
  const denied = await s.goto("/admin/painel/fluxo");
  expect(denied?.status()).toBe(403);

  await Promise.all([sales.context.close(), producer.context.close(), finance.context.close()]);
});

test("tempo real: o painel actualiza-se sozinho, espera pelo formulário e pára sem actividade", async ({ page, browser }, info) => {
  const org = env("E2E_ORG_ID");
  const owner = env("E2E_OWNER_ID");
  const tag = `${info.project.name}-${uid("")}`;
  const status = page.locator("[data-live-status]");
  const say = (sql: string, params: unknown[]) => withDb((db) => db.query(sql, params));
  const activity = (summary: string) => say(
    `INSERT INTO "TeamActivity" (id, "organizationId", kind, summary) VALUES ($1, $2, 'SYSTEM', $3)`, [uid("e2eact"), org, summary]);
  const notify = (title: string) => say(
    `INSERT INTO "TeamNotification" (id, "organizationId", "recipientId", kind, title) VALUES ($1, $2, $3, 'SYSTEM', $4)`, [uid("e2enot"), org, owner, title]);
  // O aviso da base chega à aplicação por um canal assíncrono (LISTEN/NOTIFY, ADR-038). Se o painel perguntar
  // antes de o aviso chegar, não vê mudança e só volta a perguntar 20 s depois, fora do tempo do teste: foi o que
  // falhou no CI a 01/12, numa máquina lenta. Por isso cada escrita espera que o sinal da organização já tenha
  // mudado no servidor, e só então se adianta o relógio. Perguntar pelo sinal não conta como actividade.
  const signal = async () => ((await (await page.request.get("/api/painel/sinal")).json()) as { v?: string }).v ?? "";
  const written = async (write: () => Promise<unknown>) => {
    const before = await signal();
    await write();
    await expect.poll(signal, { timeout: 15_000 }).not.toBe(before);
  };
  // O HTML do servidor já traz «live» e «Actualizado agora mesmo», antes de o React hidratar e armar as perguntas.
  // Adiantar o relógio antes disso não dispara nada, e a primeira pergunta fica a 20 s reais, fora do tempo do teste
  // (falhou assim no CI a 01/12, nos projectos tablet e telemovel; com o CPU 10x mais lento falha sempre). Depois de
  // cada página nova espera-se pela marca que o browser põe quando as perguntas ficam armadas.
  const armed = () => expect(status).toHaveAttribute("data-live-armed", "true");

  // O relógio do browser corre normalmente; adianta-se para não esperar 20 s (nem 15 min) a sério.
  await page.clock.install();

  // 1. O feed do Centro de Comando: uma escrita noutro lado aparece sem recarregar a página.
  await page.goto("/admin/painel/titular?vista=feed");
  await armed();
  await expect(status).toHaveAttribute("data-live-status", "live");
  await expect(status).toContainText("Actualizado agora mesmo");
  await page.evaluate(() => { (window as unknown as { liveMarker: number }).liveMarker = 1; });
  const first = `Tempo real ${tag} 1`;
  await written(() => activity(first));
  await expect(page.getByText(first)).toHaveCount(0);
  await page.clock.fastForward(21_000);
  await expect(page.getByText(first).first()).toBeVisible({ timeout: 10_000 });
  expect(await page.evaluate(() => (window as unknown as { liveMarker?: number }).liveMarker)).toBe(1);

  // 2. «Trabalho»: com «O que fez» a meio, as novidades esperam; o rascunho fica.
  await page.goto("/admin/painel/titular?vista=trabalho");
  await armed();
  const draft = page.getByLabel("O que fez", { exact: true });
  await draft.fill("Rascunho a meio");
  const second = `Aviso ${tag} 2`;
  await written(() => notify(second));
  await page.clock.fastForward(21_000);
  await expect(status).toHaveAttribute("data-live-status", "pending", { timeout: 10_000 });
  await expect(status).toContainText("Há novidades");
  await expect(page.getByText(second)).toHaveCount(0);
  await expect(draft).toHaveValue("Rascunho a meio");
  // Apagou o rascunho e saiu do campo: actualiza sem ser preciso carregar em nada.
  await draft.fill("");
  await draft.blur();
  await page.clock.fastForward(5_000);
  await expect(page.getByText(second).first()).toBeVisible({ timeout: 10_000 });
  await expect(status).toHaveAttribute("data-live-status", "live");

  // 3. 15 min sem ninguém mexer: deixa de perguntar (a sessão continua a contar a inactividade).
  await page.clock.fastForward(15 * 60_000);
  await expect(status).toHaveAttribute("data-live-status", "idle", { timeout: 10_000 });
  await expect(status).toContainText("Em pausa (sem actividade)");
  const third = `Aviso ${tag} 3`;
  await written(() => notify(third));
  await page.clock.fastForward(21_000);
  await expect(page.getByText(third)).toHaveCount(0);
  // Alguém mexe no painel: pergunta logo e actualiza.
  await page.mouse.wheel(0, 120);
  await expect(page.getByText(third).first()).toBeVisible({ timeout: 10_000 });
  await expect(status).toHaveAttribute("data-live-status", "live");

  // 4. O botão «Actualizar» recarrega à mão; o sinal sem sessão é recusado.
  await page.getByRole("button", { name: "Actualizar", exact: true }).click();
  await expect(status).toContainText("Actualizado agora mesmo");
  const nobody = await browser.newContext({ baseURL: info.project.use.baseURL, storageState: { cookies: [], origins: [] } });
  const anonymous = await nobody.request.get("/api/painel/sinal");
  expect(anonymous.status()).toBe(401);
  expect(anonymous.headers()["cache-control"]).toBe("no-store");
  await nobody.close();
});

test("um utilizador de cada papel: abre só o seu painel e só vê valores financeiros com permissão", async ({ page, browser }, info) => {
  // Quatro membros reais (mais o titular), cada um com palavra-passe e 2FA.
  test.setTimeout(720_000);
  const tag = info.project.name;
  // Os nove papéis além do titular, cada um com um membro real (convite, palavra-passe e 2FA pelas páginas).
  // ADR-040: cinco painéis da equipa; os endereços dos papéis retirados levam ao painel do papel unificado.
  const SLUG = { OWNER: "titular", ADMIN: "admin", FINANCE_MANAGER: "financeiro", PRODUCER: "produtor", CONTENT_MANAGER: "conteudo" } as const;
  const LEGACY = { fotografo: "conteudo", colaborador: "conteudo", videografo: "produtor", editor: "produtor", comercial: "financeiro" } as const;
  type Role = keyof typeof SLUG;
  const ROLES = ["ADMIN", "FINANCE_MANAGER", "PRODUCER", "CONTENT_MANAGER"] as const satisfies readonly Role[];
  // Sem `finance:amounts` nem `production:budget`: nenhum valor em dinheiro no próprio painel (D2 para o ADMIN).
  const NO_MONEY: readonly Role[] = ["ADMIN", "CONTENT_MANAGER"];
  const MONEY = /\d,\d{2} (AOA|USD|EUR)\b/;
  // O texto da página com os espaços normalizados (os valores podem vir com espaço fino ou não separável).
  const bodyText = async (p: Page) => (await p.locator("body").innerText()).replace(/[\s\u202f]+/g, " ");
  const members = new Map<Role, Awaited<ReturnType<typeof joinTeam>>>();
  for (const role of ROLES) {
    await resetSignInLimit();
    members.set(role, await joinTeam(page, browser, info, role, `${SLUG[role]} ${tag}`));
  }
  const get = (role: Role) => members.get(role)!;

  // Um valor que só este teste usa: uma conta a pagar registada pelo gestor financeiro.
  const amount = 100_000 + Math.floor(Math.random() * 899_999);
  const shown = `${amount.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")},00 AOA`;
  const payee = `Fornecedor ${uid("e2e")}`;
  const f = get("FINANCE_MANAGER").member;
  await f.goto("/admin/painel/financeiro?vista=pagar");
  await f.getByText("Nova conta a pagar", { exact: true }).click();
  await f.getByLabel("A quem se paga").fill(payee);
  await f.getByLabel("Valor em Kz").fill(String(amount));
  await f.getByRole("button", { name: "Registar" }).click();
  await expect(f).toHaveURL(/feito=conta-registada$/);
  // No telemóvel e no tablet a tabela passa a lista: lê-se o texto visível.
  await expect.poll(() => bodyText(f)).toContain(payee);
  expect(await bodyText(f)).toContain(shown);

  for (const role of ROLES) {
    const { member } = get(role);
    const own = `/admin/painel/${SLUG[role]}`;
    // «Início» leva ao painel do papel.
    await member.goto("/admin");
    await expect(member, role).toHaveURL(new RegExp(`${own}$`));
    const text = await bodyText(member);
    // Mais ninguém a vê no seu painel. (O gestor financeiro vê-a em «Contas a pagar», acima; o resumo dele mostra
    // totais, que dependem das outras contas da base dos testes.)
    if (role !== "FINANCE_MANAGER") expect(text.includes(shown), `${role}: a conta do financeiro no seu painel`).toBe(false);
    if (NO_MONEY.includes(role)) expect(text, `${role}: sem valores no seu painel`).not.toMatch(MONEY);
    // ADR-044 D7: as caixas da área no cabeçalho; a da direcção nunca aparece a outro papel.
    expect(text, role).toContain("Remetente sugerido:");
    for (const key of ROLE_MAILBOXES[role].senders) expect(text, `${role}: ${key}`).toContain(mailboxAddress(key));
    expect(text, role).toContain(`Contacto para o cliente: ${mailboxAddress(ROLE_MAILBOXES[role].clientFacing)}`);
    expect(text, role).not.toContain(mailboxAddress("direccao"));

    // Os outros painéis e o Mapa de Fluxo, pelo servidor: 403, salvo a escolha de membro de quem supervisiona. O do
    // titular dá sempre 403 (ADR-039: ninguém o supervisiona).
    const supervisor = role === "ADMIN";
    for (const [other, slug] of Object.entries(SLUG)) {
      const res = await member.request.get(`/admin/painel/${slug}`, { maxRedirects: 0 });
      expect(res.status(), `${role} → ${slug}`).toBe(other === role || (supervisor && other !== "OWNER") ? 200 : 403);
    }
    expect((await member.request.get("/admin/painel/fluxo", { maxRedirects: 0 })).status(), `${role} → fluxo`).toBe(supervisor ? 200 : 403);
    // Os endereços antigos redireccionam para o painel novo, com o membro tal como veio (ADR-040 D4).
    for (const [old, to] of Object.entries(LEGACY)) {
      const res = await member.request.get(`/admin/painel/${old}?membro=abcdefgh12345678`, { maxRedirects: 0 });
      expect([303, 307, 308], `${role} → ${old}`).toContain(res.status());
      expect(res.headers()["location"], `${role} → ${old}`).toMatch(new RegExp(`/admin/painel/${to}\\?membro=abcdefgh12345678$`));
    }
    // Pedir o painel de outro membro no endereço: 403 sem supervisão.
    if (!supervisor && role !== "FINANCE_MANAGER") {
      const res = await member.request.get(`/admin/painel/financeiro?membro=${get("FINANCE_MANAGER").userId}&vista=pagar`, { maxRedirects: 0 });
      expect(res.status(), `${role} → painel do financeiro`).toBe(403);
      expect(await res.text()).not.toContain(payee);
    }
    // O sinal da actualização automática responde a cada membro, sem dados.
    const signal = await member.request.get("/api/painel/sinal");
    expect(signal.status(), `${role} → sinal`).toBe(200);
    expect(Object.keys(await signal.json()).sort()).toEqual(["live", "v"]);
  }

  // O administrador supervisiona o financeiro e comercial: só leitura e sem valores (D2).
  const a = get("ADMIN").member;
  for (const [slug, id] of [["financeiro", get("FINANCE_MANAGER").userId]] as const) {
    await a.goto(`/admin/painel/${slug}?membro=${id}&vista=pagar`);
    await expect(a.getByRole("status").filter({ hasText: "A ver como" })).toContainText("Os valores financeiros não aparecem.");
    const text = await bodyText(a);
    expect(text, `ADMIN em supervisão de ${slug}`).not.toMatch(MONEY);
    expect(text.includes(payee)).toBe(false);
  }
  // O titular vê a sua caixa no próprio painel (ADR-044 D5), e o geral@ como contacto para o cliente.
  await page.goto("/admin/painel/titular");
  const ownerText = await bodyText(page);
  expect(ownerText).toContain(`Remetente sugerido: ${mailboxAddress("direccao")}`);
  expect(ownerText).toContain(`Contacto para o cliente: ${mailboxAddress("geral")}`);
  // O titular fica fora da supervisão (ADR-039): 403, com ou sem membro no endereço, e sem ligação na Equipa.
  for (const path of [`/admin/painel/titular?membro=${env("E2E_OWNER_ID")}`, "/admin/painel/titular"]) {
    expect((await a.request.get(path, { maxRedirects: 0 })).status(), path).toBe(403);
  }
  await a.goto("/admin/equipa");
  await expect(a.getByRole("link", { name: /^Ver o painel de / }).first()).toBeVisible();
  const ownerName = await withDb(async (db) => (await db.query<{ name: string }>(`SELECT name FROM "User" WHERE id = $1`, [env("E2E_OWNER_ID")])).rows[0]!.name);
  await expect(a.getByRole("link", { name: `Ver o painel de ${ownerName}`, exact: true })).toHaveCount(0);

  // Salários (ADR-039): o titular define o salário de dois membros e autoriza o mês; o gestor financeiro recebe a
  // tarefa (sem valores) e credita; mais ninguém vê o valor, nem o próprio colaborador nem o administrador.
  const salary = 300_000 + Math.floor(Math.random() * 699_999);
  const salaryShown = `${salary.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")},00 AOA`;
  const paidMembers = [["CONTENT_MANAGER", get("CONTENT_MANAGER")], ["FINANCE_MANAGER", get("FINANCE_MANAGER")]] as const;
  await page.goto("/admin/painel/titular?vista=salarios");
  for (const [role] of paidMembers) {
    // Com maiúsculas e minúsculas e acentos: outro teste cria «Conteúdo <projecto>» e «Financeiro <projecto>», e o
    // texto simples do filtro não as distingue.
    const row = page.getByRole("listitem").filter({ hasText: new RegExp(`^${SLUG[role]} ${tag} ·`), has: page.getByLabel("Salário em Kz") });
    await row.getByLabel("Salário em Kz").fill(String(salary));
    await row.getByRole("button", { name: "Guardar" }).click();
    await expect(row.getByText("Salário guardado.")).toBeVisible();
  }
  await page.goto("/admin/painel/titular?vista=salarios");
  await page.locator('select[name="assigneeId"]').selectOption(get("FINANCE_MANAGER").userId);
  await page.getByRole("button", { name: /^Autorizar 2 salários/ }).click();
  await expect(page).toHaveURL(/\?vista=salarios&mes=\d{4}-\d{2}&feito=salarios-autorizados$/);
  await expect(page.getByText("Salários autorizados. O gestor financeiro recebeu a tarefa de os creditar.")).toBeVisible();
  const salaries = await withDb(async (db) => (await db.query<{ payeeUserId: string; status: string; amountMinor: string }>(
    `SELECT "payeeUserId", status, "amountMinor"::text AS "amountMinor" FROM "Payable" WHERE kind = 'SALARY' AND "payeeUserId" = ANY($1) ORDER BY payee`,
    [paidMembers.map(([, m]) => m.userId)])).rows);
  expect(salaries).toHaveLength(2);
  for (const r of salaries) expect(r).toMatchObject({ status: "OPEN", amountMinor: String(salary * 100) });
  const payTask = await withDb(async (db) => (await db.query<{ title: string; description: string | null }>(
    `SELECT title, description FROM "Task" WHERE "assigneeId" = $1 AND title LIKE 'Creditar os salários de %'`, [get("FINANCE_MANAGER").userId])).rows);
  expect(payTask).toHaveLength(1);
  const taskText = `${payTask[0]!.title} ${payTask[0]!.description ?? ""}`;
  expect(taskText, "a tarefa não leva valores").not.toContain(String(salary));
  expect(taskText, "a tarefa não leva valores").not.toMatch(/AOA|Kz/);
  // O gestor financeiro credita o da fotografia e conteúdo em «Contas a pagar».
  await f.goto("/admin/painel/financeiro?vista=pagar");
  await expect.poll(() => bodyText(f)).toContain(salaryShown);
  await f.getByRole("button", { name: `Marcar como paga: ${SLUG.CONTENT_MANAGER} ${tag}`, exact: true }).click();
  await expect(f).toHaveURL(/\?vista=pagar&feito=conta-paga$/);
  expect(await withDb(async (db) => (await db.query<{ status: string }>(
    `SELECT status FROM "Payable" WHERE kind = 'SALARY' AND "payeeUserId" = $1`, [get("CONTENT_MANAGER").userId])).rows[0]!.status)).toBe("PAID");
  await page.goto("/admin/painel/titular?vista=salarios");
  await expect.poll(() => bodyText(page)).toMatch(new RegExp(`${SLUG.CONTENT_MANAGER} ${tag}[\\s\\S]{0,80}?Creditado a`));
  // Só o titular abre «Salários»; ninguém mais vê o valor no seu painel (o financeiro vê-o só em «Contas a pagar»).
  for (const role of ROLES) {
    const { member } = get(role);
    expect((await member.request.get("/admin/painel/titular?vista=salarios", { maxRedirects: 0 })).status(), `${role} → salários`).toBe(403);
    if (role === "FINANCE_MANAGER") continue;
    await member.goto("/admin");
    expect((await bodyText(member)).includes(salaryShown), `${role}: salário no seu painel`).toBe(false);
  }

  // 375 px (no projecto do telemóvel): o painel de cada papel, cada vista e o Mapa de Fluxo, com dados reais e sem
  // scroll horizontal da página (as tabelas largas deslizam dentro do seu cartão).
  if (tag === "telemovel") {
    const people: [string, Page][] = [["OWNER", page], ...ROLES.map((r): [string, Page] => [r, get(r).member])];
    for (const [role, p] of people) {
      await p.setViewportSize({ width: 375, height: 812 });
      await p.goto("/admin");
      const views = await p.getByRole("navigation", { name: "Vistas do painel" }).getByRole("link")
        .evaluateAll((links) => links.map((l) => l.getAttribute("href") ?? ""));
      const paths = [new URL(p.url()).pathname, ...views, ...(role === "OWNER" || role === "ADMIN" ? ["/admin/painel/fluxo"] : [])];
      for (const path of new Set(paths)) {
        if (path !== new URL(p.url()).pathname + new URL(p.url()).search) await p.goto(path);
        const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(over, `${role} ${path}: scroll horizontal a 375 px`).toBeLessThanOrEqual(0);
      }
    }
  }

  await Promise.all([...members.values()].map((m) => m.context.close()));
});
