# ADR-027: Entregáveis no backoffice: retirar do cliente, tirar ficheiros, eliminar

**Data:** 2026-11-21 · **Estado:** aceite. O responsável decidiu a 21/11: «Aprovo D1 e D2. D3 com ajuste:
quem pode ver entregáveis vê só «Bloqueado: pagamento pendente»; o saldo e a factura só aparecem a quem
tem permissão financeira (OWNER, ADMIN ou papel financeiro).» A implementação espera aprovação.

**Origem:** [proposta](../roadmap/entregaveis-backoffice-proposta.md) feita depois da validação da
interface de 20–21/11. O PDF de teste num entregável publicado não se eliminava, e não havia onde
despublicar o entregável.

**Complementa:**
- [ADR-016](ADR-016-armazenamento-r2.md) §2.8 (fecho de caixa);
- [ADR-019](ADR-019-download-livro-razao-e-csp.md) (saldo do livro-razão, URL de 5 min);
- [ADR-021](ADR-021-biblioteca-versoes-e-eliminacao-definitiva.md) (eliminação com 30 dias de restauro).

**Sem migração** e sem mudanças na matriz de permissões. Testes e evidência:
[QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md), secção «ADR-027».

---

## 1. Decisão

### 1.1 Ecrãs

| Ecrã | Permissão |
|---|---|
| `/admin/entregaveis`: lista com filtros no URL (estado, cliente, projecto). Os eliminados só aparecem quando se filtra pelo estado «Eliminado». | `deliverable:read`; no âmbito `own`, só os projectos atribuídos |
| `/admin/entregaveis/{id}`: estado, datas, acesso, protecção, o que o cliente vê agora, e os ficheiros com a etiqueta da verificação | `deliverable:read` |
| Menu «Entregáveis», entre «Ficheiros» e «Armazenamento» | `deliverable:read` |
| Na página de um ficheiro, «No entregável «…»» é um link para o entregável e diz o estado e se é protegido | `file:read`; o link só com `deliverable:read` |

### 1.2 D1: «Retirar do cliente»

- Só se retira um entregável que está com o cliente: estado `PUBLISHED`, `CLIENT_REVIEW`,
  `REVISION_REQUESTED` ou `APPROVED`, com `publishedAt` preenchido.
- Passa a `ARCHIVED`. A data de publicação fica.
- O cliente perde o acesso logo a seguir. Um URL já emitido vale no máximo 5 minutos.
- Pede confirmação explícita. Fica no `AuditLog` (WARNING).
- Permissão: `deliverable:publish`.

### 1.3 «Tirar um ficheiro do entregável»

- Só com o entregável fora do cliente (`DRAFT` ou `ARCHIVED`).
- O ficheiro fica na biblioteca. A partir daí elimina-se ou move-se como qualquer outro.
- Fica no histórico do ficheiro («Movido · retirado do entregável «…»») e no `AuditLog` (WARNING).
- Permissão: `deliverable:publish`.

### 1.4 D2: «Eliminar»

Permissão: `deliverable:delete` (só OWNER e ADMIN). Pede o título escrito. Fica no `AuditLog` (CRITICAL).

| O entregável | Fica |
|---|---|
| Nunca foi publicado e não tem registos de acesso | A linha apaga-se. Os ficheiros saem dele e ficam na biblioteca, como estavam |
| Já foi publicado, ou tem registos em `FileAccessLog` | `PURGED`, com `purgedAt`. Os ficheiros saem dele e ficam eliminados na biblioteca, com 30 dias de restauro (ADR-021) |

O segundo caso não pode ser apagado: o `FileAccessLog` é só de acrescentar e a sua chave para o
entregável é RESTRICT. Um envio feito directamente para o entregável deixa um `UPLOAD_STARTED`, por isso
um rascunho com ficheiros enviados para ele também passa a `PURGED`.

### 1.5 D3 (ajustado): o que se vê do bloqueio por pagamento

- **Toda a equipa com `deliverable:read`** vê o que o cliente vê agora, sem valores. Os textos são:
  - «Disponível ao cliente»;
  - «O cliente não o vê»;
  - «Prazo terminado»;
  - «Limite de downloads atingido»;
  - «Bloqueado: pagamento pendente».

  O texto vem da mesma decisão do download do cliente (`decideDownload`).
- **Só quem tem `ledger:read`** vê o saldo por moeda e se há factura emitida. Hoje são o OWNER, o ADMIN
  e o FINANCE_MANAGER.
  - Os valores vêm de `app_project_balance` (livro-razão), nunca de `Project.balanceMinor`.
  - Quem decide é o caso de uso: sem `ledger:read`, não devolve os valores à página.
- O FINANCE_MANAGER não tem `deliverable:read` e por isso não vê o ecrã. Hoje, na prática, o saldo
  aparece ao OWNER e ao ADMIN. Mudar a matriz é uma decisão à parte.

### 1.6 Como

As regras puras estão em `domain/delivery/deliverable-admin.ts` e os casos de uso em
`application/delivery/deliverables.ts`. O store Prisma (`infra/storage/deliverable-store.ts`) faz o
seguinte:
- usa `withTenant`;
- põe o filtro da organização e do âmbito `own` em cada query;
- bloqueia a linha (`FOR UPDATE`) e decide a partir dela;
- faz updates condicionais ao estado lido;
- grava o `AuditLog` e o `FileAccessLog` na mesma transacção. Num conflito, desfaz tudo.

As alterações têm limite por utilizador: 30 por minuto, no Redis, e falha fechada.

## 2. Alternativas consideradas

- **Voltar a `DRAFT` ao despublicar.** Rejeitada (D1): perdia-se o facto «esteve publicado» fora do
  `AuditLog`.
- **`Deliverable.deletedAt` com restauro (migração 010).** Rejeitada (D2): o `PURGED` e o restauro dos
  ficheiros chegam, sem migração.
- **Mostrar o saldo a toda a equipa com `deliverable:read`.** Rejeitada (D3 ajustado).

## 3. Riscos que ficam

| Risco | Estado |
|---|---|
| Retirar um entregável durante um download do cliente | O download em curso termina; um URL já emitido vale no máximo 5 minutos; fica no `AuditLog` |
| Eliminar por engano | Só OWNER e ADMIN, com o título escrito. Os ficheiros restauram-se durante 30 dias. Um `PURGED` não volta: criar e publicar é da fase do portal |
| O FINANCE_MANAGER não vê o ecrã | Pela matriz de hoje. Dar-lhe `deliverable:read` é uma decisão do responsável |
| Criar e publicar entregáveis | Fora deste ADR: fase do portal. Hoje só se cria por SQL |
