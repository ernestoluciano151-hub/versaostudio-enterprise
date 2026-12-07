// Eventos da Área do Cliente para a equipa (ADR-042 §4, Fase 6): tipo fechado, os três destinatários lógicos e
// nenhum texto do cliente no evento.
import { describe, expect, it } from "vitest";
import {
  TEAM_EVENT_TYPES, TEAM_NOTICE_LIMITS, type TeamEvent, isTeamEventType, teamEventNotice, teamEventProject, teamEventRecord, teamNoticeRecipients,
} from "@/domain/portal/team-events";

const origin = { organizationId: "org1", clientId: "cA", actorId: "uA" };
const people = { accountManagerUserId: "mgr", projectTeamUserIds: ["prod2", "prod1", "prod2"] };

const EVENTS: TeamEvent[] = [
  { type: "approval.approved", proposalId: "prop1", responseId: "r1", number: "PROP-2026-014", version: 2, hasComment: false },
  { type: "approval.changes_requested", proposalId: "prop1", responseId: "r2", number: "PROP-2026-014", version: 2, hasComment: true },
  { type: "request.created", requestId: "req1", serviceKey: "drone", projectId: null },
  { type: "message.created", messageId: "m1", projectId: "p1" },
  { type: "deliverable.downloaded", fileId: "f1", deliverableId: "d1", projectId: "p1" },
];

describe("eventos para a equipa", () => {
  it("os cinco tipos da ADR, e só esses", () => {
    expect(TEAM_EVENT_TYPES).toEqual(["approval.approved", "approval.changes_requested", "request.created", "message.created", "deliverable.downloaded"]);
    expect(EVENTS.map((e) => e.type)).toEqual([...TEAM_EVENT_TYPES]);
    expect(isTeamEventType("message.created")).toBe(true);
    expect(isTeamEventType("message.deleted")).toBe(false);
    expect(isTeamEventType(undefined)).toBe(false);
  });

  it("registo do outbox: tipo com prefixo, agregado certo e os três destinatários lógicos", () => {
    expect(EVENTS.map((e) => {
      const r = teamEventRecord(e, origin, people);
      return [r.eventType, r.aggregateType, r.aggregateId, r.payload.projectId];
    })).toEqual([
      ["portal.approval.approved", "Proposal", "prop1", null],
      ["portal.approval.changes_requested", "Proposal", "prop1", null],
      ["portal.request.created", "ClientServiceRequest", "req1", null],
      ["portal.message.created", "ClientProjectMessage", "m1", "p1"],
      ["portal.deliverable.downloaded", "FileObject", "f1", "p1"],
    ]);
    const r = teamEventRecord(EVENTS[4]!, origin, people);
    expect(r.payload).toEqual({
      type: "deliverable.downloaded", clientId: "cA", actorId: "uA", projectId: "p1",
      recipients: ["ACCOUNT_MANAGER", "PRODUCER", "OWNER"], accountManagerUserId: "mgr", projectTeamUserIds: ["prod1", "prod2"],
      subject: { deliverableId: "d1" },
    });
  });

  it("sem gestor nem equipa: os destinatários lógicos continuam (o Titular vê sempre)", () => {
    const r = teamEventRecord(EVENTS[2]!, origin, { accountManagerUserId: null, projectTeamUserIds: [] });
    expect(r.payload.recipients).toEqual(["ACCOUNT_MANAGER", "PRODUCER", "OWNER"]);
    expect(r.payload.accountManagerUserId).toBeNull();
    expect(r.payload.projectTeamUserIds).toEqual([]);
    expect(r.payload.subject).toEqual({ serviceKey: "drone" });
  });

  it("o evento leva identificadores, nunca o texto do cliente", () => {
    // Um evento forjado com texto a mais (o tipo não o permite) não o deixa passar para o registo.
    const forged = { ...EVENTS[1]!, comment: "Reduzir para dois dias de filmagem.", body: "Olá equipa", description: "Imagens aéreas" } as unknown as TeamEvent;
    const text = JSON.stringify(teamEventRecord(forged, origin, people));
    for (const leak of ["dois dias", "Olá equipa", "Imagens aéreas"]) expect(text).not.toContain(leak);
    expect(teamEventRecord(forged, origin, people).payload.subject).toEqual({ responseId: "r2", number: "PROP-2026-014", version: 2, hasComment: true });
  });

  it("o projecto do evento", () => {
    expect(EVENTS.map(teamEventProject)).toEqual([null, null, null, "p1", "p1"]);
  });
});

// Migração 028 (07/12): o aviso a cada pessoa da equipa. Em produção, um pedido de teste não chegou ao comercial
// nem à produção, porque só ficava no outbox.
describe("aviso à equipa", () => {
  const ctx = { clientName: "Empresa Kianda, Lda.", project: { code: "VD-2026-007", name: "Lançamento" }, text: "Imagens aéreas da nova sede em Talatona." };

  it("novo pedido: serviço e empresa no título; projecto, data e descrição no texto", () => {
    const request = EVENTS.find((e) => e.type === "request.created")!;
    const n = teamEventNotice(request, { ...ctx, desiredBy: new Date("2026-12-20T00:00:00Z") })!;
    expect(n.kind).toBe("CLIENT_REQUEST");
    expect(n.title).toBe("Novo pedido: Imagens Aéreas com Drone · Empresa Kianda, Lda.");
    expect(n.body).toBe("Projecto VD-2026-007 · Lançamento.\nPara 20/12/2026.\n«Imagens aéreas da nova sede em Talatona.»");
    expect(n).toMatchObject({ entityType: "ClientServiceRequest" });
  });

  it("pedido sem projecto nem data", () => {
    const request = EVENTS.find((e) => e.type === "request.created")!;
    const n = teamEventNotice({ ...request, projectId: null } as TeamEvent, { clientName: "Empresa", project: null, text: "Fotografias." })!;
    expect(n.body).toBe("Serviço novo, sem projecto.\n«Fotografias.»");
  });

  it("mensagem: empresa e código do projecto no título, a mensagem no texto", () => {
    const message = EVENTS.find((e) => e.type === "message.created")!;
    const n = teamEventNotice(message, { ...ctx, text: "Podemos antecipar a filmagem para quinta?" })!;
    expect(n).toMatchObject({ kind: "CLIENT_MESSAGE", title: "Mensagem de Empresa Kianda, Lda. · VD-2026-007", entityType: "ClientProjectMessage" });
    expect(n.body).toBe("Projecto VD-2026-007 · Lançamento.\n«Podemos antecipar a filmagem para quinta?»");
  });

  it("proposta: aprovada sem comentário, alterações com o comentário", () => {
    const [approved, changes] = EVENTS.filter((e) => e.type.startsWith("approval."));
    const a = teamEventNotice(approved!, { ...ctx, project: null, text: null })!;
    const c = teamEventNotice(changes!, { ...ctx, project: null, text: "Reduzir para dois dias de filmagem." })!;
    expect(a).toMatchObject({ kind: "CLIENT_APPROVAL", body: null, entityType: "Proposal" });
    expect(a.title).toMatch(/^Aprovada: proposta .+ \(versão \d+\) · Empresa Kianda, Lda\.$/);
    expect(c.title).toMatch(/^Alterações pedidas: proposta /);
    expect(c.body).toBe("«Reduzir para dois dias de filmagem.»");
  });

  it("o download de uma entrega não avisa", () => {
    expect(teamEventNotice(EVENTS.find((e) => e.type === "deliverable.downloaded")!, ctx)).toBeNull();
  });

  it("textos longos cabem nos limites da base", () => {
    const request = EVENTS.find((e) => e.type === "request.created")!;
    const n = teamEventNotice(request, { clientName: "E".repeat(500), project: { code: "C".repeat(40), name: "N".repeat(400) }, text: "x ".repeat(3000) })!;
    expect(n.title.length).toBeLessThanOrEqual(TEAM_NOTICE_LIMITS.title);
    expect(n.body!.length).toBeLessThanOrEqual(TEAM_NOTICE_LIMITS.body);
    expect(n.body!.endsWith("…»")).toBe(true);
  });

  it("destinatários: gestor de conta, equipa do projecto e titulares, cada um uma vez", () => {
    expect(teamNoticeRecipients(people, { owners: ["own", "prod1"], commercial: ["sales"] })).toEqual(["mgr", "own", "prod1", "prod2"]);
  });

  it("sem gestor de conta: o comercial no lugar dele; sem ninguém, lista vazia", () => {
    expect(teamNoticeRecipients({ accountManagerUserId: null, projectTeamUserIds: [] }, { owners: ["own"], commercial: ["sales", "fin"] })).toEqual(["fin", "own", "sales"]);
    expect(teamNoticeRecipients({ accountManagerUserId: null, projectTeamUserIds: [] }, { owners: [], commercial: [] })).toEqual([]);
  });
});
