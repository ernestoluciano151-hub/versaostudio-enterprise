// Seed da Área do Cliente, SÓ PARA DESENVOLVIMENTO (ADR-036 Fase 4). Todos os dados são fictícios.
// Recusa-se a correr em produção ou contra uma base que não seja local (127.0.0.1/localhost).
//
// Cria, numa transacção (as regras financeiras da base verificam-se no COMMIT):
//   - equipa: Mauro Silveira (comercial, gestor de conta) e Joana Mendes (produtora), sem palavra-passe;
//   - «Grupo Capital Luanda» (cliente A) com Manuel dos Santos (manuel.santos@empresa.ao), que entra no portal com
//     a palavra-passe escrita no terminal: 5 projectos (um cancelado, que o portal esconde), propostas, 3 facturas
//     (paga, por pagar com referência Multicaixa, vencida), um entregável com ficheiros, um pedido de serviço,
//     mensagens e publicações nas redes de dois meses;
//   - «Construtora Horizonte» (cliente B), da mesma organização, com Ana Ferreira: um projecto, uma factura e
//     uma mensagem, para ver que A e B nunca se cruzam.
// Os ficheiros do entregável não existem no armazenamento local: aparecem na lista, mas o download falha.
// Se o cliente A já existir, não faz nada.
//
//   npx esbuild scripts/dev/seed-portal.ts --bundle --platform=node --target=node24 --format=esm \
//     --packages=external --alias:server-only=./scripts/ops/server-only.ts --outfile=dist/dev/seed-portal.mjs
//   node --env-file=.env.local dist/dev/seed-portal.mjs
import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { hashPassword } from "@/infra/auth/password-hash";
import { bootstrapOwner } from "@/infra/ops/bootstrap-owner";

function fail(message: string): never {
  process.stderr.write(`ERRO: ${message}\n`);
  process.exit(1);
}

if (process.env.NODE_ENV === "production") fail("só em desenvolvimento.");
const url = process.env.MIGRATION_DATABASE_URL;
if (!url || !/@(127\.0\.0\.1|localhost):\d+\//.test(url)) fail("MIGRATION_DATABASE_URL tem de apontar para a base local de desenvolvimento.");

const CLIENT_A_EMAIL = "geral@empresa.ao";
const DAY = 86_400_000;
const now = Date.now();
const at = (days: number, hour = 10) => {
  const d = new Date(now + days * DAY);
  d.setUTCHours(hour - 1, 0, 0, 0); // hora de Luanda (UTC+1)
  return d.toISOString();
};
const nid = (prefix: string) => `seed${prefix}${randomUUID().replaceAll("-", "").slice(0, 16)}`;

const db = new pg.Client({ connectionString: url });
await db.connect();

async function insert(table: string, row: Record<string, unknown>): Promise<void> {
  const cols = Object.keys(row);
  await db.query(
    `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row).map((v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}

try {
  let org = (await db.query<{ id: string }>(`SELECT id FROM "Organization" ORDER BY "createdAt" LIMIT 1`)).rows[0]?.id;
  if (!org) {
    ({ organizationId: org } = await bootstrapOwner(
      db,
      { name: "Titular [EXEMPLO]", email: `titular-${randomBytes(3).toString("hex")}@exemplo.test`, organization: "Versão Digital [EXEMPLO]", slug: "versao-digital-exemplo", password: randomBytes(24).toString("base64url") },
      { osUser: "dev", host: "localhost" },
      hashPassword,
    ));
  }
  const exists = await db.query(`SELECT 1 FROM "Client" WHERE "organizationId" = $1 AND email = $2`, [org, CLIENT_A_EMAIL]);
  if (exists.rowCount) {
    process.stdout.write(`O cliente de exemplo (${CLIENT_A_EMAIL}) já existe nesta base. Nada a fazer.\n`);
    process.exit(0);
  }

  const password = `${randomBytes(9).toString("base64url")}-capital`;
  const passwordHash = await hashPassword(password);
  const bucket = process.env.R2_FILES_BUCKET ?? "vd-dev-files";

  await db.query("BEGIN");

  // ── Equipa ──────────────────────────────────────────────────────────────────────────────────────
  async function teamMember(name: string, email: string, role: string): Promise<string> {
    const found = (await db.query<{ id: string }>(`SELECT id FROM "User" WHERE email = $1`, [email])).rows[0]?.id;
    const userId = found ?? nid("usr");
    if (!found) await insert("User", { id: userId, name, email, emailVerified: true, updatedAt: at(0) });
    await db.query(
      `INSERT INTO "Membership" (id, "organizationId", "userId", role, "updatedAt") VALUES ($1, $2, $3, $4::"Role", now())
       ON CONFLICT ("organizationId", "userId") DO NOTHING`,
      [nid("mem"), org, userId, role],
    );
    return userId;
  }
  const mauro = await teamMember("Mauro Silveira", "mauro.silveira@exemplo.test", "FINANCE_MANAGER");
  const joana = await teamMember("Joana Mendes", "joana.mendes@exemplo.test", "PRODUCER");

  // ── Clientes e contas do portal ─────────────────────────────────────────────────────────────────
  async function client(name: string, email: string, phone: string): Promise<string> {
    const clientId = nid("cli");
    await insert("Client", { id: clientId, organizationId: org, type: "COMPANY", name, email, phone, whatsapp: phone, updatedAt: at(0) });
    return clientId;
  }
  async function portalUser(clientId: string, name: string, email: string): Promise<string> {
    const userId = nid("usr");
    await insert("User", { id: userId, name, email, emailVerified: true, updatedAt: at(0) });
    await insert("Account", { id: nid("acc"), userId, accountId: userId, providerId: "credential", password: passwordHash, updatedAt: at(0) });
    await insert("ClientUser", { id: nid("cu"), organizationId: org, clientId, userId, isPrimary: true });
    return userId;
  }
  const clientA = await client("Grupo Capital Luanda", CLIENT_A_EMAIL, "+244 923 000 101");
  const manuel = await portalUser(clientA, "Manuel dos Santos", "manuel.santos@empresa.ao");
  const clientB = await client("Construtora Horizonte", "geral@horizonte-exemplo.ao", "+244 923 000 202");
  const ana = await portalUser(clientB, "Ana Ferreira", "ana.ferreira@horizonte-exemplo.ao");

  await insert("ClientAccountManager", { id: nid("acm"), organizationId: org, clientId: clientA, userId: mauro, assignedById: mauro, updatedAt: at(0) });

  // ── Projectos ───────────────────────────────────────────────────────────────────────────────────
  async function project(clientId: string, p: { code: string; name: string; type: string; status: string; start: number; target: number | null; milestones?: [string, number, boolean][] }): Promise<string> {
    const projectId = nid("prj");
    await insert("Project", {
      id: projectId, organizationId: org, clientId, code: p.code, name: p.name, type: p.type, status: p.status,
      startDate: at(p.start), targetDate: p.target === null ? null : at(p.target), updatedAt: at(0),
      // Valores internos (não chegam ao portal): estão aqui para provar que o portal não os mostra.
      contractValueMinor: 650_000_000n, balanceMinor: 325_000_000n, description: "Nota interna da equipa: margem apertada.",
    });
    for (const [i, [title, due, done]] of (p.milestones ?? []).entries()) {
      await insert("Milestone", { id: nid("mil"), organizationId: org, projectId, title, dueAt: at(due), completedAt: done ? at(due) : null, sortOrder: i });
    }
    await insert("ProjectAssignment", { id: nid("pa"), organizationId: org, projectId, userId: joana, role: "produção", assignedById: mauro });
    return projectId;
  }
  const institucional = await project(clientA, {
    code: "GCL-INST-2026", name: "Campanha Institucional 2026", type: "AUDIOVISUAL_PRODUCTION", status: "CLIENT_REVIEW", start: -40, target: 9,
    milestones: [["Briefing aprovado", -38, true], ["Guião e storyboard", -30, true], ["Filmagem", -18, true], ["Montagem V1", -8, true], ["Montagem V2 para aprovação", 2, false], ["Entrega final", 9, false]],
  });
  const redes = await project(clientA, { code: "GCL-REDES-2026", name: "Gestão de Redes Sociais 2026", type: "MARKETING_CAMPAIGN", status: "PRODUCTION", start: -120, target: 35 });
  const fotos = await project(clientA, {
    code: "GCL-FOTO-2026", name: "Sessão Fotográfica da Administração", type: "PHOTOGRAPHY", status: "DELIVERED", start: -60, target: -35,
    milestones: [["Sessão em estúdio", -45, true], ["Selecção e edição", -38, true]],
  });
  await project(clientA, { code: "GCL-POD-2026", name: "Videocast Capital Talks", type: "PODCAST", status: "BRIEFING", start: -3, target: 30 });
  await project(clientA, { code: "GCL-RADIO-2026", name: "Spot de rádio (cancelado)", type: "AUDIOVISUAL_PRODUCTION", status: "CANCELLED", start: -90, target: -60 });
  const obra = await project(clientB, { code: "CH-OBRA-2026", name: "Vídeo da Obra Talatona", type: "AUDIOVISUAL_PRODUCTION", status: "PRODUCTION", start: -10, target: 20 });

  // ── Propostas ───────────────────────────────────────────────────────────────────────────────────
  async function proposal(clientId: string, number: string, version: number, title: string, status: string, subtotal: bigint, validDays: number, sentDays: number): Promise<void> {
    const tax = (subtotal * 1400n + 5000n) / 10000n;
    await insert("Proposal", {
      id: nid("prp"), organizationId: org, number, clientId, title, status, version, subtotalMinor: subtotal, taxMinor: tax, totalMinor: subtotal + tax,
      validUntil: at(validDays), content: JSON.stringify({ items: [{ description: title, amountMinor: subtotal.toString() }] }),
      sentAt: at(sentDays), respondedAt: status === "ACCEPTED" ? at(sentDays + 2) : null, createdById: mauro, updatedAt: at(0),
    });
  }
  await proposal(clientA, "PROP-2026-014", 1, "Cobertura do Evento Anual 2026", "SENT", 5_000_000_00n, 5, -9);
  await proposal(clientA, "PROP-2026-014", 2, "Cobertura do Evento Anual 2026", "SENT", 5_701_754_39n, 12, -2);
  await proposal(clientA, "PROP-2026-009", 1, "Sessão Fotográfica da Administração", "ACCEPTED", 1_000_000_00n, -40, -62);
  await proposal(clientA, "PROP-2026-016", 1, "Rascunho que o cliente não vê", "DRAFT", 900_000_00n, 30, 0);

  // ── Facturas (rascunho → linha → emitida → movimento; IVA 14 %) ─────────────────────────────────
  let seq = 90;
  async function invoice(clientId: string, projectId: string, subtotal: bigint, issuedDays: number, dueDays: number, end: "ISSUED" | "OVERDUE" | "PAID"): Promise<string> {
    const invoiceId = nid("inv");
    const tax = (subtotal * 1400n + 5000n) / 10000n;
    const total = subtotal + tax;
    await insert("Invoice", { id: invoiceId, organizationId: org, clientId, projectId, subtotalMinor: subtotal, taxMinor: tax, totalMinor: total, notes: "Nota interna: cliente paga sempre atrasado.", updatedAt: at(0) });
    await insert("InvoiceLine", { id: nid("inl"), organizationId: org, invoiceId, description: "Serviços de produção", quantity: 1, unitAmountMinor: subtotal, taxRate: 1400, totalMinor: subtotal });
    await db.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = $3, "dueAt" = $4, "dueMinor" = "totalMinor" WHERE id = $1`,
      [invoiceId, `FT VD2026/${String(++seq).padStart(6, "0")}`, at(issuedDays), at(dueDays)]);
    await insert("LedgerEntry", { id: nid("led"), organizationId: org, entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: total, invoiceId, projectId, description: "Factura emitida" });
    if (end === "PAID") {
      const paymentId = nid("pay");
      await insert("Payment", { id: paymentId, organizationId: org, invoiceId, clientId, provider: "EMIS", method: "MULTICAIXA_EXPRESS", status: "CAPTURED", amountMinor: total, netMinor: total, capturedAt: at(issuedDays + 4), updatedAt: at(0) });
      await insert("LedgerEntry", { id: nid("led"), organizationId: org, entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: total, invoiceId, paymentId, projectId, description: "Pagamento recebido" });
      await db.query(`UPDATE "Invoice" SET "dueMinor" = 0, "paidMinor" = "totalMinor", status = 'PAID', "paidAt" = $2 WHERE id = $1`, [invoiceId, at(issuedDays + 4)]);
    } else if (end === "OVERDUE") {
      await db.query(`UPDATE "Invoice" SET status = 'OVERDUE' WHERE id = $1`, [invoiceId]);
    } else {
      // Referência Multicaixa ainda válida (gerada pela equipa; o portal só a mostra, sem pagamento online).
      const paymentId = nid("pay");
      await insert("Payment", { id: paymentId, organizationId: org, invoiceId, clientId, provider: "EMIS", method: "MULTICAIXA_REFERENCE", status: "PENDING", amountMinor: total, expiresAt: at(10), updatedAt: at(0) });
      await insert("EMISPaymentReference", { id: nid("ref"), organizationId: org, paymentId, reference: `9${randomBytes(4).readUInt32BE(0).toString().padStart(10, "0").slice(0, 8)}`, entityCode: "00999", expiresAt: at(10) });
    }
    return invoiceId;
  }
  await invoice(clientA, fotos, 1_000_000_00n, -35, -20, "PAID");
  await invoice(clientA, institucional, 2_850_000_00n, -3, 12, "ISSUED");
  await invoice(clientA, redes, 400_000_00n, -25, -5, "OVERDUE");
  await invoice(clientB, obra, 1_500_000_00n, -4, 11, "ISSUED");

  // ── Entregável publicado com ficheiros (os objectos não existem no armazenamento local) ─────────
  const deliverableId = nid("dlv");
  await insert("Deliverable", { id: deliverableId, organizationId: org, projectId: fotos, title: "Fotografias finais da Administração", description: "12 retratos editados em alta resolução e versões para a web.", status: "PUBLISHED", publishedAt: at(-34), updatedAt: at(0) });
  for (const [name, mime, kind, size] of [
    ["Retratos da Administração (alta resolução).zip", "application/zip", "ARCHIVE", 1_284_000_000],
    ["Retratos para a web.zip", "application/zip", "ARCHIVE", 96_500_000],
    ["Guia de utilização das fotografias.pdf", "application/pdf", "DOCUMENT", 2_400_000],
  ] as const) {
    const fileId = nid("fil");
    await insert("FileObject", {
      id: fileId, organizationId: org, projectId: fotos, clientId: clientA, deliverableId, bucket, storageKey: `org/${org}/files/${fileId}`,
      fileName: name, mimeType: mime, kind, sizeBytes: size, uploadedById: joana,
    });
    await db.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $2, "checksumSha256" = $3, "completedAt" = $4 WHERE id = $1`,
      [fileId, createHash("md5").update(fileId).digest("hex"), createHash("sha256").update(fileId).digest("hex"), at(-34)]);
    await db.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN', "scannedAt" = now(), "sha256VerifiedAt" = now() WHERE id = $1`, [fileId]);
  }
  // Um ficheiro interno do mesmo projecto, fora de qualquer entregável: o portal nunca o mostra.
  const internalFile = nid("fil");
  await insert("FileObject", {
    id: internalFile, organizationId: org, projectId: fotos, clientId: clientA, bucket, storageKey: `org/${org}/files/${internalFile}`,
    fileName: "BRUTOS_nao_enviar.zip", mimeType: "application/zip", kind: "ARCHIVE", sizeBytes: 3_200_000_000, uploadedById: joana,
  });

  // ── Pedido de serviço, mensagens, redes ─────────────────────────────────────────────────────────
  await insert("ClientServiceRequest", {
    id: nid("req"), organizationId: org, clientId: clientA, serviceKey: "drone", description: "Precisamos de imagens aéreas da nova sede em Talatona para o relatório anual.",
    desiredBy: at(25).slice(0, 10), createdById: manuel, updatedAt: at(0),
  });
  const message = async (projectId: string, clientId: string, authorId: string, body: string, days: number) =>
    insert("ClientProjectMessage", { id: nid("msg"), organizationId: org, clientId, projectId, authorId, body, createdAt: at(days, 11) });
  await message(institucional, clientA, mauro, "Bom dia, Manuel. A V2 do spot já está disponível para aprovação no portal.", -1);
  await message(institucional, clientA, manuel, "Obrigado, Mauro. Vamos ver hoje com a administração.", -1);
  await message(institucional, clientA, joana, "Deixámos duas notas na V2 sobre a abertura e a música.", 0);
  await message(obra, clientB, mauro, "Ana, a filmagem de quinta-feira está confirmada para as 7h.", -2);
  await message(obra, clientB, ana, "Perfeito, estaremos lá à hora combinada.", -1);
  // As mensagens antigas da equipa já foram lidas pelo cliente (a hora da base, depois da criação).
  await db.query(`UPDATE "ClientProjectMessage" SET "readAt" = now() WHERE "clientId" = $1 AND NOT "fromClient" AND "createdAt" < now() - interval '12 hours'`, [clientA]);

  // Histórico de publicações já publicadas, com métricas e datas no passado. A guarda dos painéis (migração negocio,
  // post_guard) só deixa nascer ideias de um membro com sessão; aqui os triggers param só durante estes INSERT
  // (session_replication_role volta a «origin» logo a seguir), e as regras verificadas no COMMIT continuam activas.
  await db.query("SET LOCAL session_replication_role = replica");
  const platforms = ["INSTAGRAM", "FACEBOOK", "TIKTOK", "LINKEDIN"] as const;
  for (let i = 0; i < 16; i++) {
    const platform = platforms[i % platforms.length]!;
    const reach = 4_000 + ((i * 1_733) % 9_000);
    await insert("SocialMediaPost", {
      id: nid("pst"), organizationId: org, clientId: clientA, platform, caption: `Publicação ${i + 1} da campanha institucional`, status: "PUBLISHED",
      publishedAt: at(-3 - i * 3), impressions: reach * 2, reach, engagements: Math.round(reach * 0.06), clicks: Math.round(reach * 0.01),
      saves: 20 + i, shares: 10 + i, createdById: mauro, updatedAt: at(0),
    });
  }
  await db.query("SET LOCAL session_replication_role = origin");

  await db.query("COMMIT");
  process.stdout.write([
    "Seed da Área do Cliente criado (dados fictícios).",
    "",
    "  Cliente A: Grupo Capital Luanda",
    "    entrar em /cliente/entrar com manuel.santos@empresa.ao",
    "  Cliente B: Construtora Horizonte",
    "    entrar com ana.ferreira@horizonte-exemplo.ao",
    "",
    `  Palavra-passe das duas contas (só nesta base, mostrada uma vez): ${password}`,
    "",
  ].join("\n"));
} catch (error) {
  await db.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  await db.end();
}
