# Entregáveis no backoffice: proposta

> **Estado:** **aprovada a 21/11** («Aprovo D1 e D2. D3 com ajuste: quem pode ver entregáveis vê só
> «Bloqueado: pagamento pendente»; o saldo e a factura só aparecem a quem tem permissão financeira»).
> Decisão final e implementação em [ADR-027](../adr/ADR-027-entregaveis-no-backoffice.md); a implementação
> espera aprovação.
> Origem: validação da interface de 20–21/11/2026. O PDF de teste num entregável publicado não se
> eliminava (a regra é correcta), e o backoffice não tinha onde despublicar o entregável. A limpeza foi
> feita por SQL ([QA](../QUALITY-ASSURANCE.md)).
> Base: [ADR-016](../adr/ADR-016-armazenamento-r2.md) §2.8, [ADR-019](../adr/ADR-019-download-livro-razao-e-csp.md),
> [ADR-021](../adr/ADR-021-biblioteca-versoes-e-eliminacao-definitiva.md), [ADR-025](../adr/ADR-025-partilha-nao-analisado-e-rollback.md),
> [rbac.md](../security/rbac.md) («Ficheiros e entregas»).

## 1. Pedido do responsável (21/11)

1. Um ecrã de entregáveis no backoffice: listar, ver os ficheiros, despublicar e eliminar.
2. Na página de cada ficheiro, o aviso «No entregável …» com link para o entregável.

## 2. O que existe hoje

- O modelo `Deliverable` tem estado (`DRAFT`, `PUBLISHED`, `CLIENT_REVIEW`, `REVISION_REQUESTED`,
  `APPROVED`, `ARCHIVED`, `PURGED`), acesso, protecção, prazo, limite de downloads e libertação
  administrativa. **Não tem `deletedAt`.**
- As permissões `deliverable:read`, `create`, `publish`, `delete` e `release` já estão na matriz e
  em `permissions.ts`, mas nenhum ecrã as usa.
- A base recusa publicar ou associar ficheiros por verificar, e «não analisados» sem a partilha
  confirmada (migrações 007 e 009).
- **Não há ecrãs de clientes, projectos nem entregáveis.** Hoje só se cria um entregável por SQL.
  Este pedido cobre gerir os que existem; criar e publicar fica para a fase do portal (§6).

## 3. Proposta

| Ecrã ou acção | O que faz | Permissão |
|---|---|---|
| `/admin/entregaveis` | Lista com filtros no URL (estado, cliente, projecto). Cada linha mostra o título, o projecto, o cliente, o estado, «Protegido» e o número de ficheiros | `deliverable:read` (`own` = projectos atribuídos) |
| `/admin/entregaveis/{id}` | Detalhe: estado, datas, acesso, protecção. Mostra o que o cliente vê agora, por exemplo «Protegido: o cliente não descarrega (sem factura emitida)», com o saldo de `app_project_balance` e a existência de factura. Lista os ficheiros com a etiqueta da verificação e link para cada um | `deliverable:read` |
| **Retirar do cliente** | Passa um entregável publicado a `ARCHIVED`. O cliente deixa de o ver e de descarregar logo a seguir; um URL já emitido vale no máximo 5 min. Confirmação explícita; `AuditLog` WARNING | `deliverable:publish` |
| **Tirar um ficheiro do entregável** | Só com o entregável fora do cliente (`DRAFT` ou `ARCHIVED`). Depois disso, o ficheiro elimina-se ou move-se na biblioteca como qualquer outro | `deliverable:publish` |
| **Eliminar** | Ver D2 | `deliverable:delete` (OWNER, ADMIN) |
| Ligação no ficheiro | «No entregável «…»» passa a ser um link para o detalhe, e diz também se o entregável é protegido | `file:read` + `deliverable:read` |
| Menu | «Entregáveis», entre «Ficheiros» e «Armazenamento», só para quem tem `deliverable:read` | — |

## 4. Decisões para o responsável

- **D1. «Despublicar» = `ARCHIVED`** (proposto), e não voltar a `DRAFT`. A data de publicação fica,
  o histórico fica legível, e voltar a publicar será uma acção explícita da fase do portal.
  Alternativa: voltar a `DRAFT` e limpar `publishedAt`. Mais simples de republicar, mas perde-se o
  facto «esteve publicado» fora do `AuditLog`.
- **D2. «Eliminar»** (proposto): um entregável que nunca foi publicado e não tem registos de acesso
  apaga-se mesmo. Um que já foi publicado ou tem registos não se pode apagar, porque o `FileAccessLog`
  é append-only e a chave estrangeira é RESTRICT. Esse passa a `PURGED`: os ficheiros saem do
  entregável e ficam eliminados na biblioteca, com 30 dias de restauro (as regras do ADR-021). Exige
  o título escrito para confirmar e `AuditLog` CRITICAL. Sem migração.
  Alternativa: acrescentar `Deliverable.deletedAt` (migração 010), com restauro de 30 dias também
  para o entregável.
- **D3.** O detalhe mostra o motivo do bloqueio por saldo (saldo por moeda e factura sim/não) a
  quem tem `deliverable:read`. Os valores vêm do livro-razão e nunca de `Project.balanceMinor`.
  Alternativa: mostrar só «Bloqueado por pagamento», sem valores, a quem não tem `payment:read`.

## 5. Testes previstos

- Domínio: transições permitidas (publicado → `ARCHIVED`; tirar ficheiro só fora do cliente;
  eliminar = apagar ou `PURGED`, conforme o histórico).
- Base (`test:db`): um cliente perde o download logo a seguir a «Retirar do cliente»; tirar um
  ficheiro de um entregável publicado é recusado; nada apaga linhas append-only; RLS entre
  organizações; `own` só vê projectos atribuídos.
- Matriz: cada acção recusada sem a permissão (rbac.md ↔ `permissions.ts`).
- UI: renderização do link no ficheiro e da etiqueta «Protegido»; mutações registadas no QA.

## 6. Fora desta proposta

- Criar entregáveis e publicá-los, prazos, limites, palavra-passe e link público: fase do portal.
- Ecrãs de clientes e de projectos.
- A falha 19 (ZIP64), que tem decisão própria.

## 7. Riscos

| Risco | Mitigação |
|---|---|
| Retirar um entregável que um cliente está a descarregar | URL de 5 min (ADR-019); o download em curso termina; registado no `AuditLog` |
| Eliminar por engano | Só OWNER/ADMIN, título escrito, ficheiros com 30 dias de restauro, `AuditLog` CRITICAL |
| Mostrar valores financeiros a quem não devia | D3 decide; o valor vem do livro-razão, dentro do contexto da organização |
