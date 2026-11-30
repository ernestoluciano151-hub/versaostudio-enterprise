// Seed de DEMONSTRAÇÃO dos painéis da equipa (ADR-034, D4). Só para desenvolvimento local.
//
//   npm run seed:demo -- --titular <email do OWNER local> --confirmo-dados-demo
//
// Recusa em produção, contra uma base que não esteja nesta máquina e sem a confirmação explícita.
// Tudo o que cria leva «[DEMO]» no nome ou no texto e e-mails @demo.invalid (domínio reservado, nunca
// entrega). Os membros de demonstração não têm credenciais: não entram na aplicação; servem para
// os painéis do titular e da equipa terem pessoas, tarefas e registos para mostrar.
// Escreve pelo papel da aplicação, com o contexto da organização e do utilizador validado pela base
// (app_set_tenant), por isso passa por todas as guardas e pela RLS como a aplicação.
// Uma só transacção (o contexto de cada autor muda dentro dela): ou entra tudo, ou nada.
// Idempotente e retomável: cada parte reaproveita o que já existe (membros pelo e-mail, cliente,
// projectos e propostas pelo código; as listas pela marca [DEMO]) e só cria o que falta.
// O feed da equipa é só de acrescentar: o que o seed lá escreve fica até a base local ser recriada.
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import pg from "pg";

export const DEMO_CONFIRM_FLAG = "--confirmo-dados-demo";
export const DEMO_EMAIL_DOMAIN = "demo.invalid";
export const DEMO_MARK = "[DEMO]";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export interface DemoGuardInput {
  readonly nodeEnv: string | undefined;
  readonly databaseUrl: string | undefined;
  readonly argv: readonly string[];
}

/** Motivo da recusa, ou null quando pode correr. Nunca repete a ligação (tem a palavra-passe da base). */
export function demoSeedRefusal(input: DemoGuardInput): string | null {
  if (input.nodeEnv === "production") return "NODE_ENV=production: o seed de demonstração nunca corre em produção.";
  if (!input.argv.includes(DEMO_CONFIRM_FLAG)) return `falta ${DEMO_CONFIRM_FLAG}: os dados de demonstração só entram com confirmação explícita.`;
  if (!input.databaseUrl) return "DATABASE_URL em falta.";
  let host: string;
  try {
    const url = new URL(input.databaseUrl);
    if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") return "DATABASE_URL não é uma ligação Postgres.";
    host = url.hostname.toLowerCase();
  } catch {
    return "DATABASE_URL inválida.";
  }
  if (!LOCAL_HOSTS.has(host)) return "a base não está nesta máquina (só localhost, 127.0.0.1 ou ::1).";
  return null;
}

// ── Dados ───────────────────────────────────────────────────────────────────────────────────────

const TEAM = [
  { key: "admin", role: "ADMIN", name: "Marta Administração" },
  { key: "fin", role: "FINANCE_MANAGER", name: "Paulo Finanças" },
  { key: "prod", role: "PRODUCER", name: "Sofia Produção" },
  // ADR-040: cada pessoa com o papel unificado (Fotografia e conteúdo, Produção e vídeo, Financeiro e comercial).
  { key: "foto", role: "CONTENT_MANAGER", name: "Nelson Fotografia" },
  { key: "video", role: "PRODUCER", name: "Edna Vídeo" },
  { key: "edit", role: "PRODUCER", name: "Hélder Edição" },
  { key: "sales", role: "FINANCE_MANAGER", name: "Carla Comercial" },
  { key: "staff", role: "CONTENT_MANAGER", name: "João Apoio" },
] as const;
type Key = (typeof TEAM)[number]["key"] | "owner";

const DAY = 86_400_000;
const luandaDay = (offsetDays: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(new Date(Date.now() + offsetDays * DAY));
const at = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
const id = () => randomUUID();

function fail(message: string, code = 1): never {
  process.stderr.write(`ERRO: ${message}\n`);
  process.exit(code);
}

async function main(): Promise<void> {
  const refusal = demoSeedRefusal({ nodeEnv: process.env.NODE_ENV, databaseUrl: process.env.DATABASE_URL, argv: process.argv.slice(2) });
  if (refusal) fail(`seed de demonstração recusado: ${refusal}`, 2);

  let titular: string;
  try {
    const { values } = parseArgs({
      options: { titular: { type: "string" }, "confirmo-dados-demo": { type: "boolean" } },
      strict: true,
    });
    if (!values.titular) throw new Error();
    titular = values.titular.trim().toLowerCase();
  } catch {
    fail(`uso: npm run seed:demo -- --titular <email do OWNER local> ${DEMO_CONFIRM_FLAG}`, 2);
  }

  const c = new pg.Client({ connectionString: process.env.DATABASE_URL, options: "-c TimeZone=UTC" });
  await c.connect();
  try {
    // Identidade (User sem RLS) e as organizações do titular pela função da aplicação.
    const owner = (await c.query<{ id: string }>(`SELECT id FROM "User" WHERE lower(email) = $1 AND "deletedAt" IS NULL`, [titular])).rows[0];
    if (!owner) fail("não há nenhum utilizador activo com esse e-mail nesta base.");
    const orgs = (await c.query<{ organizationId: string }>(
      `SELECT "organizationId" FROM app_user_memberships($1) WHERE "role" = 'OWNER' AND "isActive"`, [owner.id])).rows;
    if (orgs.length !== 1) fail(`o titular tem de ser OWNER activo de exactamente uma organização (tem ${orgs.length}).`);
    const orgId = orgs[0]!.organizationId;
    const short = orgId.replaceAll("-", "").slice(0, 6);

    const created: string[] = [];
    /** Muda o autor dentro da transacção (set_config local: vale até ao COMMIT). */
    const as = (userId: string | null) => c.query("SELECT app_set_tenant($1, $2)", [orgId, userId]);
    const insert = (table: string, row: Record<string, unknown>) => {
      const cols = Object.keys(row);
      return c.query(`INSERT INTO "${table}" (${cols.map((k) => `"${k}"`).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(row));
    };
    const firstId = async (sql: string, params: unknown[]) => (await c.query<{ id: string }>(sql, params)).rows[0]?.id;
    /** Uma lista (tarefas, registos…) só se cria se ainda não houver nenhuma linha [DEMO] nela. */
    const hasDemo = async (table: string, column: string) =>
      Boolean((await c.query(`SELECT 1 FROM "${table}" WHERE "${column}" LIKE $1 LIMIT 1`, [`${DEMO_MARK}%`])).rowCount);
    const now = new Date().toISOString();

    await c.query("BEGIN");
    try {
      await as(owner.id);

      // 1. Equipa, cliente, projectos e propostas (pelo titular), reaproveitando o que já existe.
      const users = { owner: owner.id } as Record<Key, string>;
      for (const m of TEAM) {
        const email = `demo-${m.key}.${short}@${DEMO_EMAIL_DOMAIN}`;
        const existing = await firstId(`SELECT id FROM "User" WHERE email = $1`, [email]);
        users[m.key] = existing ?? id();
        if (!existing) {
          await insert("User", { id: users[m.key], name: `${DEMO_MARK} ${m.name}`, email, updatedAt: now });
          created.push(`membro ${m.role}`);
        }
        if (!(await firstId(`SELECT id FROM "Membership" WHERE "userId" = $1`, [users[m.key]]))) {
          await insert("Membership", { id: id(), organizationId: orgId, userId: users[m.key], role: m.role, isActive: true, updatedAt: now });
        }
      }
      const clientEmail = `cliente.${short}@${DEMO_EMAIL_DOMAIN}`;
      let clientId = await firstId(`SELECT id FROM "Client" WHERE email = $1`, [clientEmail]);
      if (!clientId) {
        clientId = id();
        await insert("Client", { id: clientId, organizationId: orgId, name: `${DEMO_MARK} Cliente Demonstração`, email: clientEmail, updatedAt: now });
        created.push("cliente");
      }
      const project = async (code: string, name: string, type: string, status: string) => {
        const found = await firstId(`SELECT id FROM "Project" WHERE code = $1`, [code]);
        if (found) return found;
        const pid = id();
        await insert("Project", { id: pid, organizationId: orgId, clientId, code, name: `${DEMO_MARK} ${name}`, type, status, updatedAt: now });
        created.push("projecto");
        return pid;
      };
      const video = await project(`DEMO-${short}-01`, "Vídeo institucional", "AUDIOVISUAL_PRODUCTION", "PRODUCTION");
      const photo = await project(`DEMO-${short}-02`, "Fotografia de produto", "PHOTOGRAPHY", "BRIEFING");
      const proposal = async (n: string, title: string, subtotal: bigint) => {
        const number = `DEMO-${short}-${n}`;
        const found = await firstId(`SELECT id FROM "Proposal" WHERE number = $1`, [number]);
        if (found) return found;
        const pid = id();
        const tax = (subtotal * 14n) / 100n;
        await insert("Proposal", {
          id: pid, organizationId: orgId, number, clientId, title: `${DEMO_MARK} ${title}`,
          subtotalMinor: subtotal.toString(), taxMinor: tax.toString(), totalMinor: (subtotal + tax).toString(),
          validUntil: at(30), content: JSON.stringify({ demo: true }), createdById: users.sales, updatedAt: now,
        });
        created.push("proposta");
        return pid;
      };
      const proposalId = await proposal("P1", "Proposta: vídeo institucional", 100_000_000n);
      const quoteId = await proposal("P2", "Orçamento: fotografia de produto", 35_000_000n);

      // 2. Tarefas (criadas pela produção e pelo titular).
      const tasks: { by: Key; to: Key; title: string; status: string; priority: string; due: number; project?: string }[] = [
        { by: "prod", to: "video", title: "Captação no escritório do cliente", status: "IN_PROGRESS", priority: "HIGH", due: 1, project: video },
        { by: "prod", to: "edit", title: "Primeira montagem (versão 1)", status: "TODO", priority: "NORMAL", due: 4, project: video },
        { by: "prod", to: "foto", title: "Sessão de produto: 20 referências", status: "TODO", priority: "NORMAL", due: 2, project: photo },
        { by: "prod", to: "staff", title: "Preparar o estúdio e a iluminação", status: "DONE", priority: "NORMAL", due: -1, project: photo },
        { by: "owner", to: "sales", title: "Ligar ao cliente sobre a proposta", status: "TODO", priority: "URGENT", due: -1 },
        { by: "owner", to: "fin", title: "Rever as despesas da semana", status: "IN_PROGRESS", priority: "NORMAL", due: 0 },
        { by: "prod", to: "edit", title: "Correcção de cor do teaser", status: "REVIEW", priority: "HIGH", due: 0, project: video },
        { by: "owner", to: "admin", title: "Actualizar a lista de equipamento", status: "TODO", priority: "LOW", due: 7 },
      ];
      if (!(await hasDemo("Task", "title"))) {
        for (const t of tasks) {
          await as(users[t.by]);
          await insert("Task", {
            id: id(), organizationId: orgId, title: `${DEMO_MARK} ${t.title}`, status: t.status, priority: t.priority,
            assigneeId: users[t.to], createdById: users[t.by], projectId: t.project ?? null, dueAt: at(t.due), updatedAt: now,
          });
        }
        created.push(`${tasks.length} tarefas`);
      }

      // 3. «O que fiz hoje» (cada um em seu nome).
      const logs: [Key, string][] = [
        ["video", "Gravei as entrevistas da administração (3 de 4)."],
        ["edit", "Organizei o material bruto e fiz a selecção de takes."],
        ["foto", "Testei a iluminação para a sessão de produto."],
        ["staff", "Montei o cenário e verifiquei as baterias."],
        ["sales", "Enviei a proposta revista ao cliente."],
        ["prod", "Fechei o plano de rodagem de amanhã."],
      ];
      if (!(await hasDemo("TeamActivity", "summary"))) {
        for (const [who, summary] of logs) {
          await as(users[who]);
          await insert("TeamActivity", { id: id(), organizationId: orgId, actorId: users[who], kind: "WORK_LOG", summary: `${DEMO_MARK} ${summary}` });
        }
        created.push(`${logs.length} registos de trabalho`);
      }

      // 4. Reportes ao titular.
      const reports: [Key, string, boolean, string][] = [
        ["staff", "BLOCKER", true, "Falta uma bateria V-mount para a câmara B."],
        ["edit", "UPDATE", false, "A primeira montagem fica pronta quinta-feira."],
        ["sales", "APPROVAL_REQUEST", true, "O cliente pede 10 % de desconto na proposta do vídeo."],
      ];
      if (!(await hasDemo("TeamReport", "message"))) {
        for (const [who, kind, urgent, message] of reports) {
          await as(users[who]);
          await insert("TeamReport", { id: id(), organizationId: orgId, authorId: users[who], kind, urgent, message: `${DEMO_MARK} ${message}` });
        }
        created.push(`${reports.length} reportes`);
      }

      // 5. Aprovações pendentes (o titular decide no painel).
      if (!(await hasDemo("Approval", "summary"))) {
        await as(users.sales);
        await insert("Approval", { id: id(), organizationId: orgId, kind: "PROPOSAL", proposalId, summary: `${DEMO_MARK} Proposta do vídeo institucional`, requestedById: users.sales });
        await as(users.prod);
        await insert("Approval", { id: id(), organizationId: orgId, kind: "QUOTE", proposalId: quoteId, summary: `${DEMO_MARK} Orçamento da fotografia de produto`, requestedById: users.prod });
        created.push("2 aprovações");
      }

      // 6. Despesas: duas por decidir, uma aprovada pelo financeiro, uma recusada pelo titular.
      const expenses: [Key, string, string, bigint, number][] = [
        ["staff", "TRANSPORT", "Táxi para a captação", 1_500_000n, -1],
        ["video", "EQUIPMENT", "Aluguer de microfone de lapela", 8_500_000n, -2],
        ["foto", "MEALS", "Almoço da equipa na sessão", 1_250_000n, -3],
        ["prod", "ACCOMMODATION", "Alojamento para rodagem em Benguela", 22_000_000n, -4],
      ];
      if (!(await hasDemo("Expense", "description"))) {
        const expenseIds: string[] = [];
        for (const [who, category, description, amount, day] of expenses) {
          const eid = id();
          expenseIds.push(eid);
          await as(users[who]);
          await insert("Expense", {
            id: eid, organizationId: orgId, submittedById: users[who], category, description: `${DEMO_MARK} ${description}`,
            amountMinor: amount.toString(), currency: "AOA", spentOn: luandaDay(day), projectId: video,
          });
        }
        await as(users.fin);
        await c.query(`UPDATE "Expense" SET status = 'APPROVED', "decidedById" = $2, "decidedAt" = now() WHERE id = $1`, [expenseIds[2], users.fin]);
        await as(owner.id);
        await c.query(`UPDATE "Expense" SET status = 'REJECTED', "decidedById" = $2, "decidedAt" = now(), "decisionNote" = $3 WHERE id = $1`,
          [expenseIds[3], owner.id, `${DEMO_MARK} A rodagem em Benguela foi adiada.`]);
        created.push(`${expenses.length} despesas`);
      }

      // 7. Horas dos últimos cinco dias.
      const hours: [Key, number, number][] = [
        ["video", -1, 420], ["video", -2, 360], ["edit", -1, 480], ["edit", -2, 300], ["foto", -1, 240],
        ["foto", -3, 390], ["staff", -1, 300], ["prod", -1, 450], ["prod", -4, 420], ["sales", -2, 180],
      ];
      if (!(await hasDemo("TimeEntry", "description"))) {
        for (const [who, day, minutes] of hours) {
          await as(users[who]);
          await insert("TimeEntry", {
            id: id(), organizationId: orgId, userId: users[who], workedOn: luandaDay(day), minutes,
            description: `${DEMO_MARK} Trabalho no projecto`, projectId: who === "foto" ? photo : video, updatedAt: now,
          });
        }
        created.push(`${hours.length} registos de horas`);
      }

      await c.query("COMMIT");
    } catch (error) {
      await c.query("ROLLBACK");
      throw error;
    }
    process.stdout.write(created.length
      ? `Dados de demonstração criados (membros sem credenciais): ${created.join(", ")}.\n`
      : "A organização já tem todos os dados de demonstração. Nada foi alterado.\n");
  } finally {
    await c.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error: unknown) => {
    // Só a mensagem do Postgres (nunca a ligação); o SQLSTATE ajuda a ver que guarda recusou.
    const code = error instanceof pg.DatabaseError ? ` [${error.code}]` : "";
    fail(`${error instanceof Error ? error.message : "falha desconhecida"}${code}`);
  });
}
