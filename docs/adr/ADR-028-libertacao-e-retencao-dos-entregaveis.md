# ADR-028: Libertação ao cliente e data de retenção na página do entregável

**Data:** 2026-11-21 · **Estado:** aceite. O responsável aprovou a 21/11 a D6 da
[proposta da fase 9](../roadmap/storage-fase-9-proposta.md) («Aprovo D1–D7»): juntar à página dos
entregáveis, antes da fase, o botão «Libertar ao cliente» / «Revogar» (ST-6.3) e a data de retenção
(`Deliverable.purgeAt`), cada um com testes. A implementação espera aprovação.

**Complementa:**
- [ADR-027](ADR-027-entregaveis-no-backoffice.md) (a página; não o muda);
- [ADR-019](ADR-019-download-livro-razao-e-csp.md) (fecho de caixa) e a ST-6.3 (libertação administrativa,
  cujo caso de uso e auditoria já existiam);
- [ADR-022](ADR-022-verificacao-de-ficheiros-clamav.md) §2.7 («`Deliverable.purgeAt` passa para a página
  dos entregáveis»).

**Sem migração** e sem mudanças na matriz de permissões. Testes e evidência:
[QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md), secção «ADR-028».

---

## 1. Decisão

### 1.1 «Libertar ao cliente» e «Revogar a libertação»

- Reutiliza `releaseDeliverable` e `revokeRelease` (ST-6.3):
  - justificação de 10 a 500 caracteres;
  - `AuditLog` CRITICAL com o saldo do momento;
  - nada financeiro muda: facturas, pagamentos e livro-razão ficam como estão.
- A página acrescenta:
  - o limite por utilizador dos entregáveis (30 por minuto, Redis, falha fechada);
  - os estados em que se oferece: libertar só um entregável protegido, não eliminado e por libertar;
    revogar só uma libertação em vigor, com a caixa de confirmação marcada.
- Permissão: `deliverable:release` (OWNER e FINANCE_MANAGER). O ADMIN e o PRODUCER não a têm. O
  FINANCE_MANAGER não tem `deliverable:read`, por isso, na página, hoje só o OWNER liberta.
- **Correcção encontrada aqui:** o store da libertação aceitava libertar um entregável `PURGED` (uma
  corrida com a eliminação). A escrita condicional passa a exigir `status <> PURGED`. Teste de regressão
  que falha sem a correcção (regra 19).

### 1.2 Data de retenção (`purgeAt`)

- **A data não elimina nada.** Marca o dia em que o entregável deve ser revisto para eliminação. Nesse dia:
  - aparece na lista com «Retenção vencida a …», e no filtro «Retenção vencida»;
  - a página mostra um aviso vermelho;
  - quem elimina decide, com a eliminação do ADR-027 (título escrito, `PURGED`, 30 dias de restauro dos
    ficheiros).
- Porque não elimina sozinha: os entregáveis são o que o cliente pagou. Uma eliminação automática seria
  irreversível para o entregável e não há ainda política de retenção aprovada pelo responsável. Uma tarefa
  automática pede um ADR próprio.
- Entrada: um dia (AAAA-MM-DD) de Luanda (UTC+1, sem hora de verão), depois de hoje e até 10 anos. Guarda-se
  a meia-noite de Luanda desse dia. Vazio tira a data. Um dia que não existe (30 de Fevereiro) é recusado.
- Só num entregável não eliminado. `AuditLog` WARNING `deliverable.retention.set`, com a data anterior e a
  nova.
- Permissão: `deliverable:delete` (OWNER e ADMIN): quem decide a eliminação é quem marca a data.

## 2. Alternativas consideradas

- **Eliminar automaticamente quando `purgeAt` passa.** Rejeitada: irreversível, sem política aprovada.
- **Deixar a libertação e a retenção para a fase do portal.** Rejeitada pela D6.
- **Dar a libertação ao ADMIN.** Fora deste ADR: muda a matriz, decisão do responsável.

## 3. Riscos que ficam

| Risco | Estado |
|---|---|
| Libertar por engano | Só OWNER (na página), com justificação; `AuditLog` CRITICAL com o saldo; revoga-se a qualquer momento |
| Um URL emitido depois da libertação continua 5 minutos depois da revogação | Igual ao «Retirar do cliente» (ADR-027) |
| Retenção vencida sem ninguém ver | Aparece na lista e no filtro; não há alerta por email. Fica para a fase da documentação/monitorização |
| O FINANCE_MANAGER não liberta pela página | Pela matriz de hoje; dar-lhe `deliverable:read` é decisão do responsável |
