// Pedido de orçamento (SP-3, ADR-032): botões, validação, protecções contra robôs, idempotência, aviso por e-mail.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { LEAD_RATE, type LeadDraft, type SubmitLeadDeps, leadSchema, submitPublicLead } from "@/application/leads/submit-public-lead";
import { listLeads } from "@/application/leads/list-leads";
import { CONTACT_PAGE, PRIVACY_PAGE } from "@/domain/content/pages";
import {
  BACKOFFICE_SERVICES, BUDGET_RANGES, HOME_QUOTE_HREF, MIN_FILL_MS, PRIVACY_VERSION, QUOTE_SERVICES, SERVICE_BY_SLUG, budgetLabel, homeQuoteHref, isPhone, isTaxId, quoteHref,
  serviceLabel, urgentHref, urgentText,
} from "@/domain/content/quote";
import { CORE_SERVICES } from "@/domain/content/core-services";
import { SERVICES } from "@/domain/content/services";
import { QUOTE_COPY_TO, mailboxAddress } from "@/domain/content/contacts";
import type { ResendEmailSender } from "@/infra/email/resend";
import { EmailLeadNotifier, leadMessage } from "@/infra/leads/notifier";
import { parseServerEnv } from "@/infra/config/env";

const NOW = 1_800_000_000_000;

const valid = (over: Record<string, string> = {}): Record<string, string> => ({
  name: "Ana Mbala",
  phone: "+244 923 456 789",
  email: "Ana@Exemplo.ao",
  company: "",
  service: "fotografia",
  package: "Meia Jornada",
  message: "Casamento a 12 de Dezembro, em Luanda.",
  consent: "sim",
  website: "",
  started: String(NOW - 60_000),
  formKey: "f".repeat(24),
  utm_source: "instagram",
  landing: "/servicos/fotografia?utm_source=instagram",
  ...over,
});

function fakes(opts: { limited?: boolean; notifyFails?: boolean; noStore?: boolean; challenge?: boolean; notifyCap?: boolean } = {}) {
  const created: { draft: LeadDraft; meta: unknown }[] = [];
  const notified: string[] = [];
  const events: string[] = [];
  const claimed = new Set<string>();
  const deps: SubmitLeadDeps = {
    store: opts.noStore ? null : { create: async (draft, meta) => { created.push({ draft, meta }); return { id: `lead-${created.length}` }; } },
    limiter: { hit: async (key) => ({ allowed: key === "lead:notify" ? !opts.notifyCap : !opts.limited, retryAfterSeconds: 600 }) },
    once: { claim: async (key) => (claimed.has(key) ? false : (claimed.add(key), true)) },
    challenge: { enabled: Boolean(opts.challenge), verify: async (token) => token === "bom" },
    notifier: { notify: async (lead) => { if (opts.notifyFails) throw new Error("resend_500"); notified.push(lead.id); } },
    now: () => NOW,
    log: (event) => events.push(event),
  };
  return { deps, created, notified, events };
}

const meta = { ip: "102.0.0.1", userAgent: "Teste" };

describe("botões de orçamento", () => {
  it("«Pedir orçamento» leva ao formulário com o serviço e o pacote", () => {
    expect(HOME_QUOTE_HREF).toBe("/#orcamento");
    expect(homeQuoteHref("drone")).toBe("/?servico=drone#orcamento");
    expect(homeQuoteHref()).toBe("/#orcamento");
    expect(quoteHref()).toBe("/contacto#pedido");
    expect(quoteHref("fotografia", "Meia Jornada")).toBe("/contacto?servico=fotografia&pacote=Meia+Jornada#pedido");
  });

  it("«Orçamento urgente» abre o WhatsApp com a mensagem escrita", () => {
    expect(urgentText()).toBe("Olá Versão Digital! Preciso de um orçamento urgente.");
    expect(urgentText("producao", "Video Clip / Comercial")).toBe("Olá Versão Digital! Preciso de um orçamento urgente para produção audiovisual, pacote Video Clip / Comercial.");
    expect(urgentHref("fotografia")).toMatch(/^https:\/\/wa\.me\/244939183513\?text=Ol%C3%A1%20Vers%C3%A3o%20Digital!%20Preciso%20de%20um%20or%C3%A7amento%20urgente%20para%20fotografia%20profissional\.$/);
  });

  it("o formulário tem os 6 serviços de ADR-042 D3; o backoffice tem também «outro»", () => {
    expect(QUOTE_SERVICES.map((s) => s.label)).toEqual(CORE_SERVICES.map((s) => s.name));
    expect(BACKOFFICE_SERVICES.map((s) => s.key)).toEqual([...CORE_SERVICES.map((s) => s.key), "outro"]);
  });

  it("cada página de serviço leva ao seu serviço, menos o design, que deixou de ser anunciado", () => {
    for (const s of SERVICES) {
      if (s.slug === "design-branding") expect(SERVICE_BY_SLUG[s.slug]).toBeUndefined();
      else expect(SERVICE_BY_SLUG[s.slug], s.slug).toBeDefined();
    }
  });

  it("os pedidos antigos continuam a mostrar o serviço", () => {
    expect(serviceLabel("edicao")).toBe("Edição de vídeo");
    expect(serviceLabel("design")).toBe("Design e branding");
    expect(serviceLabel("outro")).toBe("Outro / ainda não sabe");
    expect(serviceLabel("inexistente")).toBeUndefined();
  });

  it("os botões estão no cabeçalho, nos heróis, em cada pacote e no bloco final", () => {
    const sections = readFileSync("src/app/(public)/_components/sections.tsx", "utf8");
    // ADR-045: o pacote vai com o nome do bloco («Estúdio Mini»), para não se confundir com o de outro bloco.
    expect(sections).toMatch(/<QuoteButtons service=\{service\} pkg=\{packageRequestName\(packages, p\)\}/);
    expect(sections).toMatch(/<QuoteButtons service=\{service\} \/>/);
    expect(readFileSync("src/app/(public)/servicos/[slug]/page.tsx", "utf8")).toContain("<QuoteButtons service={quote} />");
    // ADR-042: o cabeçalho (computador e telemóvel) e o herói levam ao formulário da Página Inicial.
    expect(readFileSync("src/app/(public)/_components/site-chrome.tsx", "utf8").match(/href=\{HOME_QUOTE_HREF\}/g)).toHaveLength(3);
    expect(readFileSync("src/app/(public)/page.tsx", "utf8")).toContain("href={HOME_QUOTE_HREF}");
    expect(readFileSync("src/app/(public)/page.tsx", "utf8")).toContain("<QuoteForm />");
  });
});

describe("NIF e orçamento (ADR-042 D5)", () => {
  it("NIF de empresa (10 dígitos) ou do bilhete; aceita espaços e pontos, recusa o resto", () => {
    for (const ok of ["5002174308", "500 217 4308", "004567890LA042", "004567890la042", "004.567.890-LA-042"]) expect(isTaxId(ok), ok).toBe(true);
    for (const bad of ["", "12345", "50021743081", "ABCDEFGHIJ", "004567890L042", "5002174308; DROP"]) expect(isTaxId(bad), bad).toBe(false);
  });

  it("o NIF é opcional e fica normalizado", () => {
    expect(leadSchema.safeParse(valid()).data?.taxId).toBeNull();
    expect(leadSchema.safeParse(valid({ taxId: " 004 567 890 la 042 " })).data?.taxId).toBe("004567890LA042");
    expect(leadSchema.safeParse(valid({ taxId: "123" })).error?.issues.map((i) => i.path[0])).toEqual(["taxId"]);
  });

  it("o orçamento é uma faixa em Kz, opcional; nunca um valor livre", () => {
    expect(BUDGET_RANGES.map((b) => b.label)).toEqual([
      "Até Kz 5.000.000", "Kz 5.000.000 a Kz 15.000.000", "Kz 15.000.000 a Kz 35.000.000", "Acima de Kz 35.000.000", "A definir consigo",
    ]);
    expect(leadSchema.safeParse(valid()).data?.budget).toBeNull();
    expect(leadSchema.safeParse(valid({ budget: "" })).data?.budget).toBeNull();
    expect(leadSchema.safeParse(valid({ budget: "5m-15m" })).data?.budget).toBe("5m-15m");
    expect(leadSchema.safeParse(valid({ budget: "7500000" })).error?.issues.map((i) => i.path[0])).toEqual(["budget"]);
    expect(budgetLabel("acima-35m")).toBe("Acima de Kz 35.000.000");
    expect(budgetLabel(null)).toBeUndefined();
  });

  it("a política de privacidade diz que recolhemos o NIF e a faixa de orçamento, numa versão nova", () => {
    expect(PRIVACY_VERSION >= "2026-11-27.1").toBe(true); // revisões seguintes: ADR-043 (site-media.test.ts)
    expect(JSON.stringify(PRIVACY_PAGE)).toContain("a empresa e o NIF (se os indicar), o serviço que procura, a faixa de orçamento (se a escolher)");
  });

  // ADR-042 Fase 7 (27/11): linguagem simples, sem jargão técnico, mas sem esconder quem trata os dados, onde ficam
  // nem a base legal (o titular tem de saber os destinatários e a transferência para fora de Angola).
  it("a política de privacidade diz quem trata os dados, onde e com que lei, sem jargão técnico", () => {
    const text = JSON.stringify(PRIVACY_PAGE);
    for (const must of ["Hetzner", "na Alemanha", "Resend", "Cloudflare", "Lei n.º 22/11"]) expect(text).toContain(must);
    expect(text).not.toMatch(/\b(servidor|sistema|sinais técnicos|robô)\b/i);
  });

  it("a base aceita as mesmas faixas e o mesmo formato de NIF (migração 020)", () => {
    const sql = readFileSync("prisma/migrations/20261126120000_lead_nif_orcamento/migration.sql", "utf8");
    for (const b of BUDGET_RANGES) expect(sql).toContain(`'${b.key}'`);
    expect(sql).toContain("^([0-9]{10}|[0-9]{9}[A-Z]{2}[0-9]{3})$");
  });
});

describe("validação do pedido", () => {
  it("telefones angolanos e internacionais; recusa letras e números curtos", () => {
    for (const ok of ["+244 923 456 789", "923456789", "+351 912 345 678", "(+244) 923-456-789"]) expect(isPhone(ok), ok).toBe(true);
    for (const bad of ["12345", "abc923456789", "+244 9234567890123456", ""]) expect(isPhone(bad), bad).toBe(false);
  });

  it("aceita o pedido completo e normaliza o e-mail", () => {
    const r = leadSchema.safeParse(valid());
    expect(r.success).toBe(true);
    expect(r.data?.email).toBe("ana@exemplo.ao");
    expect(r.data?.company).toBeNull();
  });

  it("recusa sem consentimento, sem serviço conhecido, com HTML e com texto a mais", () => {
    const errs = (o: Record<string, string>) => leadSchema.safeParse(valid(o)).error?.issues.map((i) => i.path[0]);
    expect(errs({ consent: "" })).toEqual(["consent"]);
    expect(errs({ service: "desenvolvimento-web" })).toEqual(["service"]);
    expect(errs({ message: "<script>alert(1)</script> olá" })).toEqual(["message"]);
    expect(errs({ name: "x".repeat(121) })).toEqual(["name"]);
    expect(errs({ message: "curto" })).toEqual(["message"]);
    expect(errs({ email: "não-é-email" })).toEqual(["email"]);
  });
});

describe("submitPublicLead", () => {
  it("grava, avisa a equipa e guarda a versão da política aceite", async () => {
    const f = fakes();
    expect(await submitPublicLead(f.deps, valid(), meta)).toEqual({ status: "ok" });
    expect(f.created).toHaveLength(1);
    expect(f.created[0]!.draft).toMatchObject({ name: "Ana Mbala", serviceKey: "fotografia", serviceLabel: "Fotografia Profissional", package: "Meia Jornada", taxId: null, budget: null, utmSource: "instagram" });
    expect(f.created[0]!.meta).toEqual({ ...meta, privacyVersion: PRIVACY_VERSION });
    expect(f.notified).toEqual(["lead-1"]);
  });

  it("sem organização configurada: indisponível, nada gravado", async () => {
    expect(await submitPublicLead(fakes({ noStore: true }).deps, valid(), meta)).toEqual({ status: "unavailable" });
  });

  it("acima do limite por IP: recusa antes de ler o pedido", async () => {
    const f = fakes({ limited: true });
    expect(await submitPublicLead(f.deps, valid(), meta)).toEqual({ status: "limited", retryAfterSeconds: 600 });
    expect(f.created).toHaveLength(0);
    expect(LEAD_RATE.perIp).toEqual({ max: 5, windowSeconds: 3600 });
  });

  it("armadilha preenchida ou envio rápido demais: responde «ok» e não grava", async () => {
    const cases: Record<string, string>[] = [{ website: "https://spam.example" }, { started: String(NOW - MIN_FILL_MS + 1) }, { started: "" }, { started: String(NOW - 2 * 86_400_000) }];
    for (const over of cases) {
      const f = fakes();
      expect(await submitPublicLead(f.deps, valid(over), meta), JSON.stringify(over)).toEqual({ status: "ok" });
      expect(f.created).toHaveLength(0);
      expect(f.notified).toHaveLength(0);
    }
  });

  it("erros por campo, em português", async () => {
    const r = await submitPublicLead(fakes().deps, valid({ phone: "123", consent: "" }), meta);
    expect(r.status).toBe("invalid");
    if (r.status === "invalid") {
      expect(Object.keys(r.fieldErrors).sort()).toEqual(["consent", "phone"]);
      expect(r.fieldErrors.consent).toMatch(/autorização/);
    }
  });

  it("o mesmo formulário enviado duas vezes dá um só lead", async () => {
    const f = fakes();
    await submitPublicLead(f.deps, valid(), meta);
    expect(await submitPublicLead(f.deps, valid(), meta)).toEqual({ status: "ok" });
    expect(f.created).toHaveLength(1);
  });

  it("com o Turnstile ligado: sem token ou token recusado não grava", async () => {
    for (const token of [undefined, "mau"]) {
      const f = fakes({ challenge: true });
      const raw = token ? valid({ "cf-turnstile-response": token }) : valid();
      expect(await submitPublicLead(f.deps, raw, meta)).toEqual({ status: "challenge" });
      expect(f.created).toHaveLength(0);
    }
    const f = fakes({ challenge: true });
    expect(await submitPublicLead(f.deps, valid({ "cf-turnstile-response": "bom" }), meta)).toEqual({ status: "ok" });
    expect(f.created).toHaveLength(1);
  });

  it("o e-mail a falhar ou no limite por hora não perde o pedido", async () => {
    const failing = fakes({ notifyFails: true });
    expect(await submitPublicLead(failing.deps, valid(), meta)).toEqual({ status: "ok" });
    expect(failing.created).toHaveLength(1);
    expect(failing.events).toContain("lead.notify_failed");
    const capped = fakes({ notifyCap: true });
    expect(await submitPublicLead(capped.deps, valid(), meta)).toEqual({ status: "ok" });
    expect(capped.notified).toHaveLength(0);
    expect(capped.events).toContain("lead.notify_capped");
  });
});

describe("aviso por e-mail", () => {
  it("escapa o que o cliente escreveu e aponta para o backoffice", () => {
    const m = leadMessage({ id: "l1", name: "Ana <b>", phone: "+244 923 456 789", email: null, company: null, taxId: "5417000000", serviceKey: "fotografia", serviceLabel: "Fotografia", package: "Meia Jornada", budget: "5m-15m", message: "Olá & <img src=x>", utmSource: null, utmMedium: null, utmCampaign: null, utmTerm: null, utmContent: null, referrer: null, landingPage: null }, "https://versaodigitallda.com/");
    expect(m.text).toContain("NIF: 5417000000");
    expect(m.text).toContain("Orçamento: Kz 5.000.000 a Kz 15.000.000");
    expect(m.subject).toBe("Novo pedido de orçamento: Fotografia · Meia Jornada");
    expect(m.html).not.toContain("<img");
    expect(m.html).toContain("Ana &lt;b&gt;");
    expect(m.html).toContain("Olá &amp; &lt;img src=x&gt;");
    expect(m.text).toContain("Ver no backoffice: https://versaodigitallda.com/admin/leads");
  });
});

describe("destinatários do aviso (ADR-044 D8)", () => {
  const lead = (email: string | null) => ({
    id: "l1", name: "Ana Mbala", phone: "+244 923 456 789", email, company: null, taxId: null, serviceKey: "fotografia", serviceLabel: "Fotografia",
    package: null, budget: null, message: "Casamento a 12 de Dezembro.", utmSource: null, utmMedium: null, utmCampaign: null, utmTerm: null,
    utmContent: null, referrer: null, landingPage: null,
  });
  const notifier = () => {
    const send = vi.fn(async () => {});
    const copies = QUOTE_COPY_TO.map(mailboxAddress);
    return { send, notifier: new EmailLeadNotifier({ send } as unknown as ResendEmailSender, "pedidos@exemplo.ao", "https://versaodigitallda.com", copies) };
  };

  it("vai para o endereço configurado, com cópia para o comercial e resposta para quem pediu", async () => {
    const { send, notifier: n } = notifier();
    await n.notify(lead("ana@exemplo.ao"));
    expect(send).toHaveBeenCalledTimes(1);
    const [to, message, options] = send.mock.calls[0] as unknown as [string, { subject: string }, { cc: string[]; replyTo?: string }];
    expect(to).toBe("pedidos@exemplo.ao");
    expect(message.subject).toBe("Novo pedido de orçamento: Fotografia");
    expect(options.cc).toEqual([mailboxAddress("comercial")]);
    expect(options.replyTo).toBe("ana@exemplo.ao");
  });

  it("sem e-mail no pedido, não há endereço de resposta", async () => {
    const { send, notifier: n } = notifier();
    await n.notify(lead(null));
    const options = (send.mock.calls[0] as unknown as [string, unknown, Record<string, unknown>])[2];
    expect(options).toEqual({ cc: [mailboxAddress("comercial")] });
  });
});

describe("configuração", () => {
  const base = { NODE_ENV: "test", APP_URL: "http://localhost:3000", DATABASE_URL: "postgresql://a@b/c", REDIS_URL: "redis://r", BETTER_AUTH_SECRET: randomBytes(32).toString("base64url") };

  it("organização do site e destinatário do aviso são opcionais", () => {
    expect(parseServerEnv(base).SITE_ORGANIZATION_ID).toBeUndefined();
    expect(parseServerEnv({ ...base, SITE_ORGANIZATION_ID: "0b9d6f7e-3c1a-4f2b-9e8d-7a6b5c4d3e2f" }).SITE_ORGANIZATION_ID).toBe("0b9d6f7e-3c1a-4f2b-9e8d-7a6b5c4d3e2f");
  });

  it("um destinatário sem o envio de e-mail configurado não arranca", () => {
    expect(() => parseServerEnv({ ...base, LEADS_NOTIFY_TO: "geral@versaodigitallda.com" })).toThrow(/LEADS_NOTIFY_TO/);
    expect(() => parseServerEnv({ ...base, SITE_ORGANIZATION_ID: "' OR 1=1 --" })).toThrow(/SITE_ORGANIZATION_ID/);
  });
});

describe("lista no backoffice", () => {
  it("só para quem tem lead:read", async () => {
    const reader = { latest: async () => [] };
    expect(await listLeads(reader, { userId: "u", organizationId: "o", role: "FINANCE_MANAGER", grants: [] })).toEqual({ ok: true, rows: [] });
    expect(await listLeads(reader, { userId: "u", organizationId: "o", role: "PRODUCER", grants: [] })).toEqual({ ok: false });
  });
});

describe("páginas de contacto e privacidade", () => {
  it("a política cobre o que a Lei n.º 22/11 pede e tem a versão aceite no formulário", () => {
    const all = JSON.stringify(PRIVACY_PAGE);
    expect(PRIVACY_PAGE.version).toBe(PRIVACY_VERSION);
    for (const h of ["Quem somos", "Que dados recolhemos", "Para que usamos os dados", "Onde ficam e quem tem acesso", "Durante quanto tempo", "Os seus direitos"]) {
      expect(PRIVACY_PAGE.sections.map((s) => s.heading)).toContain(h);
    }
    expect(all).toMatch(/Lei n\.º 22\/11/);
    expect(all).not.toMatch(/[—–]/);
    expect(JSON.stringify(CONTACT_PAGE)).not.toMatch(/[—–]/);
  });
});
