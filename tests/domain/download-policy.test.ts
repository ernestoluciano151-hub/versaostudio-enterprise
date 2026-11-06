import { describe, expect, it } from "vitest";
import { decideDownload, type DownloadRequest, type FinancialStatus } from "@/domain/delivery/download-policy";
import { money } from "@/domain/shared/money";

function request(overrides: {
  status?: FinancialStatus;
  balance?: bigint;
  permission?: boolean;
  actorOrg?: string;
  projectOrg?: string;
  isProtected?: boolean;
  deliverable?: null;
  project?: null;
} = {}): DownloadRequest {
  return {
    actor: { userId: "u1", organizationId: overrides.actorOrg ?? "org-a", hasDownloadPermission: overrides.permission ?? true },
    deliverable: overrides.deliverable === null ? null : { id: "d1", projectId: "p1", isProtected: overrides.isProtected ?? true },
    project: overrides.project === null ? null : {
      id: "p1",
      organizationId: overrides.projectOrg ?? "org-a",
      financialStatus: overrides.status ?? "PAGO",
      balance: money(overrides.balance ?? 0n, "AOA"),
    },
  };
}

describe("regra de fecho de caixa", () => {
  it("autoriza um projecto PAGO com saldo zero", () => {
    expect(decideDownload(request())).toEqual({ allowed: true });
  });

  it.each<FinancialStatus>(["PARCIAL", "PENDENTE", "BLOQUEADO"])("recusa um projecto %s mesmo com saldo zero", (status) => {
    expect(decideDownload(request({ status }))).toEqual({ allowed: false, reason: "PAYMENT_REQUIRED" });
  });

  it("recusa PAGO com um cêntimo em aberto: as duas condições, não uma", () => {
    expect(decideDownload(request({ balance: 1n }))).toEqual({ allowed: false, reason: "PAYMENT_REQUIRED" });
  });

  it("recusa saldo negativo (crédito) como não liquidado por igualdade estrita", () => {
    expect(decideDownload(request({ balance: -100n }))).toEqual({ allowed: false, reason: "PAYMENT_REQUIRED" });
  });

  it("deixa descarregar um entregável não protegido (ex.: pré-visualização) com saldo em aberto", () => {
    expect(decideDownload(request({ status: "PENDENTE", balance: 500n, isProtected: false }))).toEqual({ allowed: true });
  });
});

describe("identidade e posse", () => {
  it("recusa quem não tem a permissão de download", () => {
    expect(decideDownload(request({ permission: false }))).toEqual({ allowed: false, reason: "FORBIDDEN" });
  });

  it("responde NOT_FOUND a outra organização, não FORBIDDEN (não confirma que existe)", () => {
    expect(decideDownload(request({ actorOrg: "org-b" }))).toEqual({ allowed: false, reason: "NOT_FOUND" });
  });

  it("verifica a posse antes do estado financeiro (outra organização com saldo em aberto)", () => {
    expect(decideDownload(request({ actorOrg: "org-b", status: "PENDENTE" }))).toEqual({ allowed: false, reason: "NOT_FOUND" });
  });

  it("responde NOT_FOUND sem entregável ou sem projecto", () => {
    expect(decideDownload(request({ deliverable: null }))).toEqual({ allowed: false, reason: "NOT_FOUND" });
    expect(decideDownload(request({ project: null }))).toEqual({ allowed: false, reason: "NOT_FOUND" });
  });

  it("responde NOT_FOUND quando o entregável não pertence ao projecto indicado", () => {
    const r = request();
    const mismatch: DownloadRequest = { ...r, deliverable: { id: "d1", projectId: "outro", isProtected: true } };
    expect(decideDownload(mismatch)).toEqual({ allowed: false, reason: "NOT_FOUND" });
  });
});
