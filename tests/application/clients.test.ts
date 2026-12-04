// Casos de uso dos clientes e dos convites (ADR-041) com portas falsas: quem pode o quê (D2, D4), validação do
// «Novo cliente», o envio do e-mail (D3) e as respostas a cada falha. A base real está em tests/db.
import { beforeEach, describe, expect, it } from "vitest";
import {
  type ClientDetail, type ClientsDeps, type ClientsStore, type InvitationMail, type NewClientDraft,
  canBrowseClients, canCreateClients, canInviteClients, createClient, inviteClientContact, listClients, readClient, revokeClientInvitation,
} from "@/application/clients/manage-clients";
import type { ClientDirectory } from "@/application/client-auth/ports";
import type { Actor } from "@/domain/identity/authorization";
import { STAFF_ROLES, type Role } from "@/domain/identity/permissions";

const NOW = new Date("2026-12-01T10:00:00Z");
const request = { ip: "10.0.0.1", userAgent: "vitest", headers: new Headers() };
const actor = (role: Role, grants: Actor["grants"] = []): Actor => ({ userId: `u-${role}`, organizationId: "org-1", role, grants });

interface World {
  created: NewClientDraft[];
  invitations: { clientId: string; email: string; codeHash: string }[];
  revoked: string[];
  mails: { to: string; mail: InvitationMail }[];
  mailer: "ok" | "fails" | "off";
  emailsInUse: Set<string>;
  limited: boolean;
  busy: boolean;
  takenEmail: string | null;
}
let w: World;

const detail: ClientDetail = {
  id: "cli-a", name: "Capital", legalName: "Grupo Capital Luanda, Lda.", type: "COMPANY", taxId: null, email: "geral@capital.ao",
  phone: null, whatsapp: null, createdAt: NOW, accountManagerName: null, portalUsers: [],
  invitations: [
    { id: "i1", email: "a@capital.ao", createdAt: NOW, expiresAt: new Date(NOW.getTime() + 86_400_000), acceptedAt: null, revokedAt: null, createdByName: "Titular" },
    { id: "i2", email: "b@capital.ao", createdAt: NOW, expiresAt: new Date(NOW.getTime() - 1), acceptedAt: null, revokedAt: null, createdByName: null },
    { id: "i3", email: "c@capital.ao", createdAt: NOW, expiresAt: NOW, acceptedAt: NOW, revokedAt: null, createdByName: null },
  ],
};

function deps(): ClientsDeps {
  const store: ClientsStore = {
    list: async () => [],
    read: async (_a, id) => (id === "cli-a" ? detail : null),
    create: async (_a, draft) => {
      if (draft.email === w.takenEmail) return "email_taken";
      w.created.push(draft);
      return { id: "cli-new" };
    },
    revokeInvitation: async (_a, id) => (id === "i1" ? (w.revoked.push(id), "ok") : id === "i3" ? "not_open" : "not_found"),
  };
  const directory = {
    emailInUse: async (email: string) => w.emailsInUse.has(email),
    createInvitation: async (_a: Actor, input: { clientId: string; email: string; codeHash: string; expiresAt: Date }) => {
      if (input.clientId !== "cli-a" && input.clientId !== "cli-new") return null;
      if (w.busy) return "busy" as const;
      w.invitations.push(input);
      return { id: "inv-1", clientName: "Grupo Capital Luanda, Lda." };
    },
  } as unknown as ClientDirectory;
  return {
    store,
    limiter: { hit: async () => (w.limited ? { allowed: false, retryAfterSeconds: 30 } : { allowed: true, retryAfterSeconds: 0 }) },
    invitations: { codes: { create: () => ({ code: "K7PQM2XD9RTA", hash: "h".repeat(64) }), hash: () => "h".repeat(64) }, clock: { now: () => NOW }, directory },
    mailer: {
      get configured() { return w.mailer !== "off"; },
      send: async (to, mail) => {
        if (w.mailer === "fails") throw new Error("resend 500");
        w.mails.push({ to, mail });
      },
    },
    siteUrl: "https://versaodigitallda.com",
  };
}

beforeEach(() => {
  w = { created: [], invitations: [], revoked: [], mails: [], mailer: "ok", emailsInUse: new Set(), limited: false, busy: false, takenEmail: null };
});

describe("quem pode o quê (D2, D4)", () => {
  it("ver: só client:read de âmbito total; convidar: client:update total; criar: client:create", () => {
    const browse = STAFF_ROLES.filter((r) => canBrowseClients(actor(r)));
    const invite = STAFF_ROLES.filter((r) => canInviteClients(actor(r)));
    const create = STAFF_ROLES.filter((r) => canCreateClients(actor(r)));
    expect(browse).toEqual(["OWNER", "ADMIN", "FINANCE_MANAGER", "PRODUCER"]);
    expect(invite).toEqual(["OWNER", "ADMIN", "FINANCE_MANAGER"]);
    expect(create).toEqual(["OWNER", "ADMIN", "FINANCE_MANAGER"]);
    for (const can of [canBrowseClients, canInviteClients, canCreateClients]) expect(can(actor("CLIENT"))).toBe(false);
  });

  it("os casos de uso recusam quem não pode, antes de tocar na base", async () => {
    const d = deps();
    const content = actor("CONTENT_MANAGER");
    expect(await listClients(d, content, "")).toEqual({ ok: false, code: "forbidden" });
    expect(await readClient(d, content, "cli-a")).toEqual({ ok: false, code: "forbidden" });
    expect(await createClient(d, actor("PRODUCER"), { type: "COMPANY", name: "X", email: "x@y.ao" }, request)).toEqual({ ok: false, code: "forbidden" });
    expect(await inviteClientContact(d, actor("PRODUCER"), { clientId: "cli-a", email: "x@y.ao" }, request)).toEqual({ ok: false, code: "forbidden" });
    expect(await revokeClientInvitation(d, actor("CLIENT"), "i1", request)).toEqual({ ok: false, code: "forbidden" });
    expect(w.invitations).toHaveLength(0);
    expect(w.revoked).toHaveLength(0);
  });
});

describe("ler", () => {
  it("a pesquisa é limpa e cortada; a ficha calcula o estado de cada convite", async () => {
    const d = deps();
    const listed = await listClients(d, actor("FINANCE_MANAGER"), "  Capital\u0007  ");
    expect(listed).toMatchObject({ ok: true, query: "Capital" });
    const r = await readClient(d, actor("FINANCE_MANAGER"), "cli-a");
    if (!r.ok) throw new Error(r.code);
    expect(r.invitations.map((i) => i.status)).toEqual(["pending", "expired", "accepted"]);
    expect(await readClient(d, actor("OWNER"), "../outro")).toEqual({ ok: false, code: "not_found" });
    expect(await readClient(d, actor("OWNER"), "cli-de-outra-org")).toEqual({ ok: false, code: "not_found" });
  });
});

describe("criar cliente (D4)", () => {
  it("valida, normaliza o e-mail e o NIF, e um particular fica sem nome legal", async () => {
    const r = await createClient(deps(), actor("FINANCE_MANAGER"), {
      type: "INDIVIDUAL", name: "  Ana Ferreira ", legalName: "Não usar", taxId: "004.567.890-la042", email: " Ana@Exemplo.AO ", phone: "+244 923 000 000", whatsapp: "",
    }, request);
    expect(r).toEqual({ ok: true, id: "cli-new" });
    expect(w.created[0]).toEqual({ type: "INDIVIDUAL", name: "Ana Ferreira", legalName: null, taxId: "004567890LA042", email: "ana@exemplo.ao", phone: "+244 923 000 000", whatsapp: null });
  });

  it("explica cada campo errado, e o e-mail repetido na organização", async () => {
    const bad = await createClient(deps(), actor("OWNER"), { type: "OUTRO", name: "<b>", taxId: "123", email: "nao-e-email", phone: "abc" }, request);
    expect(bad.ok).toBe(false);
    if (bad.ok || bad.code !== "invalid") throw new Error("esperava invalid");
    expect(Object.keys(bad.fieldErrors).sort()).toEqual(["email", "name", "phone", "taxId", "type"]);
    w.takenEmail = "geral@capital.ao";
    expect(await createClient(deps(), actor("OWNER"), { type: "COMPANY", name: "Capital", email: "geral@capital.ao" }, request)).toMatchObject({ ok: false, code: "conflict" });
  });

  it("limite por utilizador", async () => {
    w.limited = true;
    expect(await createClient(deps(), actor("OWNER"), { type: "COMPANY", name: "Capital", email: "geral@capital.ao" }, request)).toEqual({ ok: false, code: "rate_limited", retryAfterSeconds: 30 });
  });
});

describe("criar cliente e convidar logo (ADR-047, D1)", () => {
  const novo = { type: "COMPANY", name: "Mukumbi Eventos", legalName: "Mukumbi Eventos, Lda.", email: " Geral@Mukumbi.AO ", invite: "on" };

  it("cria o cliente, cria o convite para o e-mail do cliente e envia-o com o código no link", async () => {
    const r = await createClient(deps(), actor("FINANCE_MANAGER"), novo, request);
    if (!r.ok) throw new Error(r.code);
    expect(r.id).toBe("cli-new");
    expect(r.invite).toMatchObject({ ok: true, code: "K7PQ-M2XD-9RTA", email: "geral@mukumbi.ao", emailOutcome: "sent" });
    expect(w.created).toHaveLength(1);
    expect(w.invitations).toEqual([expect.objectContaining({ clientId: "cli-new", email: "geral@mukumbi.ao" })]);
    expect(w.mails[0]?.mail.link).toBe("https://versaodigitallda.com/cliente/entrar?separador=convite#codigo=K7PQ-M2XD-9RTA");
  });

  it("sem a caixa, cria só o cliente, como antes", async () => {
    const r = await createClient(deps(), actor("OWNER"), { ...novo, invite: "" }, request);
    expect(r).toEqual({ ok: true, id: "cli-new" });
    expect(w.invitations).toHaveLength(0);
    expect(w.mails).toHaveLength(0);
  });

  it("o e-mail que falha não desfaz nada: o código e a mensagem voltam para o ecrã", async () => {
    w.mailer = "fails";
    const r = await createClient(deps(), actor("OWNER"), novo, request);
    if (!r.ok) throw new Error(r.code);
    expect(r.invite).toMatchObject({ ok: true, code: "K7PQ-M2XD-9RTA", emailOutcome: "failed" });
    if (!r.invite?.ok) throw new Error("esperava convite");
    expect(r.invite.message).toContain("K7PQ-M2XD-9RTA");
  });

  it("quem cria mas não pode convidar: o cliente fica criado e o convite é recusado, sem código", async () => {
    const creator = actor("PRODUCER", ["client:create"]);
    expect(canCreateClients(creator)).toBe(true);
    expect(canInviteClients(creator)).toBe(false);
    const r = await createClient(deps(), creator, novo, request);
    if (!r.ok) throw new Error(r.code);
    expect(r.invite).toEqual({ ok: false, code: "forbidden" });
    expect(w.created).toHaveLength(1);
    expect(w.invitations).toHaveLength(0);
  });

  it("o e-mail do cliente que já tem conta: o cliente fica, o convite diz porquê", async () => {
    w.emailsInUse.add("geral@mukumbi.ao");
    const r = await createClient(deps(), actor("OWNER"), novo, request);
    if (!r.ok) throw new Error(r.code);
    expect(r.invite).toMatchObject({ ok: false, code: "conflict" });
    expect(w.created).toHaveLength(1);
  });

  it("com o cliente recusado (dados errados), não há convite", async () => {
    const r = await createClient(deps(), actor("OWNER"), { ...novo, email: "nao-e-email" }, request);
    expect(r).toMatchObject({ ok: false, code: "invalid" });
    expect(w.invitations).toHaveLength(0);
  });
});

describe("convidar (D2, D3)", () => {
  it("devolve o código, a mensagem e o resultado do e-mail; o e-mail leva o mesmo texto", async () => {
    const r = await inviteClientContact(deps(), actor("FINANCE_MANAGER"), { clientId: "cli-a", email: "Rui@Capital.AO" }, request);
    if (!r.ok) throw new Error(r.code);
    expect(r).toMatchObject({ code: "K7PQ-M2XD-9RTA", email: "rui@capital.ao", emailOutcome: "sent" });
    expect(r.message).toContain("Grupo Capital Luanda, Lda.");
    expect(r.message).toContain("K7PQ-M2XD-9RTA");
    expect(w.mails).toEqual([{ to: "rui@capital.ao", mail: expect.objectContaining({ code: "K7PQ-M2XD-9RTA", text: r.message,
      // O botão leva o código no fragmento (ADR-047); o link para escrever à mão, não.
      link: "https://versaodigitallda.com/cliente/entrar?separador=convite#codigo=K7PQ-M2XD-9RTA",
      manualLink: "https://versaodigitallda.com/cliente/entrar?separador=convite",
    }) }]);
    expect(r.message).not.toContain("#codigo=");
    expect(w.invitations[0]).toMatchObject({ clientId: "cli-a", email: "rui@capital.ao", codeHash: "h".repeat(64) });
  });

  it("o e-mail que falha ou não está configurado não desfaz o convite: o código continua no ecrã", async () => {
    w.mailer = "fails";
    expect(await inviteClientContact(deps(), actor("OWNER"), { clientId: "cli-a", email: "a@capital.ao" }, request)).toMatchObject({ ok: true, emailOutcome: "failed" });
    w.mailer = "off";
    expect(await inviteClientContact(deps(), actor("OWNER"), { clientId: "cli-a", email: "b@capital.ao" }, request)).toMatchObject({ ok: true, emailOutcome: "not_configured" });
    expect(w.invitations).toHaveLength(2);
  });

  it("e-mail inválido, já com conta, empresa inexistente ou convite em paralelo: cada um com a sua resposta", async () => {
    const d = deps();
    expect(await inviteClientContact(d, actor("OWNER"), { clientId: "cli-a", email: "sem-arroba" }, request)).toMatchObject({ ok: false, code: "invalid" });
    w.emailsInUse.add("equipa@versaodigital.ao");
    expect(await inviteClientContact(d, actor("OWNER"), { clientId: "cli-a", email: "equipa@versaodigital.ao" }, request)).toMatchObject({ ok: false, code: "conflict" });
    expect(await inviteClientContact(d, actor("OWNER"), { clientId: "cli-b", email: "x@y.ao" }, request)).toEqual({ ok: false, code: "not_found" });
    w.busy = true;
    expect(await inviteClientContact(d, actor("OWNER"), { clientId: "cli-a", email: "x@y.ao" }, request)).toMatchObject({ ok: false, code: "conflict" });
    expect(w.mails).toHaveLength(0);
  });

  it("limite por utilizador antes de gerar o código", async () => {
    w.limited = true;
    expect(await inviteClientContact(deps(), actor("OWNER"), { clientId: "cli-a", email: "a@capital.ao" }, request)).toMatchObject({ ok: false, code: "rate_limited" });
    expect(w.invitations).toHaveLength(0);
  });
});

describe("revogar", () => {
  it("só um em aberto; um activado ou desconhecido tem a sua resposta", async () => {
    const d = deps();
    expect(await revokeClientInvitation(d, actor("ADMIN"), "i1", request)).toEqual({ ok: true });
    expect(await revokeClientInvitation(d, actor("ADMIN"), "i3", request)).toEqual({ ok: false, code: "not_open" });
    expect(await revokeClientInvitation(d, actor("ADMIN"), "nao-existe", request)).toEqual({ ok: false, code: "not_found" });
    expect(await revokeClientInvitation(d, actor("ADMIN"), "'; DROP", request)).toEqual({ ok: false, code: "not_found" });
    expect(w.revoked).toEqual(["i1"]);
  });
});
