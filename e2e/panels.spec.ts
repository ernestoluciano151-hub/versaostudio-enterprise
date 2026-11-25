// Painéis da equipa, Fase 3 (ADR-034) no browser: «Início» leva cada membro ao seu painel; um colaborador real
// (convidado pelo titular, com palavra-passe e 2FA activados pelas páginas) só abre o seu e recebe 403 nos outros;
// o titular abre o dele em supervisão, com a faixa «A ver como», e fica no AuditLog. Fase 4: o colaborador regista
// o dia, muda o estado de uma tarefa e reporta ao titular; o titular recebe a notificação e vê o painel dele só de
// leitura. A palavra-passe do colaborador é aleatória, gerada aqui, e só existe nesta base descartável.
import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { totp, uid, withDb } from "./support/helpers";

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

  // O colaborador cai no seu painel; o «Início» do menu aponta para lá.
  await expect(staff).toHaveURL(/\/admin\/painel\/colaborador$/);
  await expect(staff.getByRole("heading", { level: 1 })).toHaveText(`Olá, ${name.split(" ")[0]}`);
  // No tablet e no telemóvel o menu está na gaveta fechada (oculto): o atributo verifica-se pelo seletor.
  await expect(staff.locator("a", { hasText: "Início" }).first()).toHaveAttribute("href", "/admin/painel/colaborador");

  // Fase 4: o trabalho do dia. Uma tarefa do sistema (sem sessão na base) atribuída ao colaborador.
  const staffId = await withDb(async (db) => (await db.query<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [email])).rows[0]!.id);
  const taskTitle = `Tarefa ${uid("e2e")}`;
  const taskId = uid("task");
  await withDb((db) => db.query(
    `INSERT INTO "Task" (id, "organizationId", title, "assigneeId", "createdById", "dueAt", "updatedAt")
     SELECT $1, "organizationId", $2, $3, 'system', now() + interval '2 hours', now() FROM "Membership" WHERE "userId" = $3`,
    [taskId, taskTitle, staffId]));
  await staff.reload();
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
  for (const path of ["/admin/painel/titular", "/admin/painel/admin", "/admin/painel/colaborador?membro=abcdefgh12345678"]) {
    const response = await staff.goto(path);
    expect(response?.status(), path).toBe(403);
    await expect(staff.getByRole("heading", { name: "Não tem acesso a esta página" })).toBeVisible();
  }
  await context.close();

  // O titular recebe o reporte nas notificações do seu painel e marca-o como lido.
  await page.goto("/admin/painel/titular");
  const notice = page.getByRole("listitem").filter({ hasText: blocker });
  await expect(notice).toContainText(`Bloqueio urgente de ${name}`);
  await notice.getByRole("button", { name: "Marcar como lida" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: blocker }).getByRole("button", { name: "Marcar como lida" })).toHaveCount(0);

  // O titular abre o painel do colaborador a partir da Equipa: só leitura, com a faixa, e registado.
  await page.goto("/admin/equipa");
  await page.getByRole("link", { name: `Ver o painel de ${name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/painel/colaborador\\?membro=${staffId}$`));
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
  await expect(page.getByRole("link", { name: new RegExp(name) })).toHaveAttribute("href", `/admin/painel/colaborador?membro=${staffId}`);
});
