import type { ClientReviewSource, ClientScope, ProjectRecord, RespondOutcome, ReviewItem } from "@/application/portal/ports";

// Versões para aprovação com DADOS DE EXEMPLO (ADR-036 D2 e D4).
// TODO(ADR-036 D2): ligar às entidades de feature/paineis-equipa (Approval, EditVersion, ReviewComment) depois da
// fusão, e apagar este ficheiro. Até lá:
//   - em produção não há exemplos (`enabled` = false): o portal mostra o estado vazio;
//   - fora de produção, cada projecto de produção audiovisual ou fotografia da empresa em edição ou revisão
//     recebe uma versão de exemplo. Os exemplos nascem dos projectos que a camada de acesso já filtrou pela
//     empresa do cliente, por isso um cliente nunca vê exemplos de outro.

type ProjectLike = Pick<ProjectRecord, "id" | "name" | "type" | "status">;

const HOUR = 60 * 60 * 1000;

function exampleFor(project: ProjectLike, now: Date): ReviewItem | null {
  const inReview = project.status === "CLIENT_REVIEW" || project.status === "POST_PRODUCTION";
  if (!inReview) return null;
  if (project.type === "AUDIOVISUAL_PRODUCTION" || project.type === "PODCAST") {
    const submittedAt = new Date(now.getTime() - 20 * HOUR);
    return {
      id: `exemplo-${project.id}-v2`, projectId: project.id, projectName: project.name,
      title: `${project.name}: montagem para aprovação`, versionLabel: "V2", kind: "video", durationSec: 92,
      status: "pending", submittedAt, example: true,
      comments: [
        { id: `exemplo-${project.id}-c1`, timecodeMs: 12_000, authorName: "Equipa Versão Digital", fromClient: false, text: "Nova abertura com o logótipo animado, como pediram na V1.", createdAt: submittedAt },
        { id: `exemplo-${project.id}-c2`, timecodeMs: 47_500, authorName: "Equipa Versão Digital", fromClient: false, text: "Música trocada pela versão instrumental.", createdAt: submittedAt },
      ],
    };
  }
  if (project.type === "PHOTOGRAPHY") {
    return {
      id: `exemplo-${project.id}-g1`, projectId: project.id, projectName: project.name,
      title: `${project.name}: selecção de fotografias`, versionLabel: "V1", kind: "photos", durationSec: null,
      status: "pending", submittedAt: new Date(now.getTime() - 6 * HOUR), example: true, comments: [],
    };
  }
  return null;
}

export class ExampleClientReviewSource implements ClientReviewSource {
  constructor(
    private readonly enabled: boolean,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async pending(_scope: ClientScope, projects: readonly ProjectLike[]): Promise<ReviewItem[]> {
    if (!this.enabled) return [];
    const now = this.clock();
    return projects.map((p) => exampleFor(p, now)).filter((r): r is ReviewItem => r !== null);
  }

  /** Um exemplo não guarda nada: a resposta é validada e o ecrã diz que é um exemplo. */
  async respond(scope: ClientScope, projects: readonly ProjectLike[], reviewId: string): Promise<RespondOutcome | "example"> {
    return (await this.isExample(scope, projects, reviewId)) ? "example" : "not_found";
  }

  async addNote(scope: ClientScope, projects: readonly ProjectLike[], reviewId: string): Promise<RespondOutcome | "example"> {
    return (await this.isExample(scope, projects, reviewId)) ? "example" : "not_found";
  }

  /** Só um exemplo dos projectos recebidos (já filtrados pela empresa) existe; o resto é 404. */
  private async isExample(scope: ClientScope, projects: readonly ProjectLike[], reviewId: string): Promise<boolean> {
    return (await this.pending(scope, projects)).some((r) => r.id === reviewId);
  }
}
