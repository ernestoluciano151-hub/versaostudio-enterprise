// Eventos da Área do Cliente para a equipa (ADR-042 §4, Fase 6): tipo fechado, os três destinatários lógicos e
// nenhum texto do cliente no evento.
import { describe, expect, it } from "vitest";
import { TEAM_EVENT_TYPES, type TeamEvent, isTeamEventType, teamEventProject, teamEventRecord } from "@/domain/portal/team-events";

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
