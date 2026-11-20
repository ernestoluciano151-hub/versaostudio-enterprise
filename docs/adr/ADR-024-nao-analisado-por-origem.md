# ADR-024 — Ficheiros «não analisados»: download conforme quem os enviou e libertação pelo OWNER

**Data:** 2026-11-20 · **Estado:** aceite (decisão do responsável, 20/11: «Decisão sobre ficheiros
"Não analisado" (aplicar antes de os clientes poderem enviar)»); **parcialmente substituído por
[ADR-025](ADR-025-partilha-nao-analisado-e-rollback.md)** no §2.2, linha «`NOT_SCANNED` enviado pela equipa»: o cliente só o
descarrega depois de quem partilha confirmar
**Substitui:** [ADR-022](ADR-022-verificacao-de-ficheiros-clamav.md) D2/§2.4 no ponto «`NOT_SCANNED`
descarrega-se como um `CLEAN`», e a linha 2 do §3 do [ADR-023](ADR-023-ajustes-verificacao-rollback-token.md).
**Complementa:** ADR-019 (libertação administrativa de entregáveis, o mesmo padrão), rbac.md.
**Migração:** [`008-nao-analisado-origem.md`](../migrations/008-nao-analisado-origem.md) ·
**Testes e evidência:** [QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md), «ADR-024».

---

## 1. Contexto

Um ficheiro fica `NOT_SCANNED` quando o antivírus não o pôde analisar todo: maior que 2 GB, ou um
arquivo com conteúdo acima de 2000 MiB (ADR-023 §2.3). O SHA-256 é verificado, mas um vírus pode lá
estar. Até aqui descarregava-se como um `CLEAN`. O responsável decidiu, antes de os clientes poderem
enviar ficheiros:

1. Enviados por clientes: download bloqueado por omissão.
2. Enviados pela equipa: download permitido, com aviso visível «Não analisado».
3. Um OWNER pode libertar manualmente um ficheiro bloqueado; o livro de auditoria regista quem,
   quando e porquê.
4. Testes para os três casos.

«Ficheiro bloqueado» no ponto 3 lê-se como o ficheiro `NOT_SCANNED` de um cliente com o download
bloqueado. Um ficheiro `BLOCKED` (vírus encontrado) ou `CHECKSUM_MISMATCH` continua sem restauro nem
libertação (ADR-022 D4).

## 2. Decisões

### 2.1 Quem enviou: decidido pela base, no envio, e imutável

- Coluna nova `FileObject."uploadedByClient"` (booleano). O trigger do `INSERT` calcula-a, sem
  confiar no valor que a app envia: `true` quando quem envia não é membro activo da equipa
  (`Membership`) da organização, ou não é conhecido. Os clientes entram por `ClientUser`, nunca por
  `Membership` (CHECK `role <> 'CLIENT'`).
- Depois do `INSERT` não muda (trigger) e a app não tem `UPDATE` nela (privilégios por coluna).
- As linhas que já existem ficam `false`: até hoje os clientes não enviam (`file:upload` não está dado a
  `CLIENT`); em produção há 0 ficheiros.

### 2.2 Download

| Estado | Enviado pela equipa | Enviado por um cliente |
|---|---|---|
| `CLEAN` | Descarrega | Descarrega |
| `NOT_SCANNED` | Descarrega; a biblioteca diz «Não analisado» no estado, no aviso e no botão («Descarregar (não analisado)») | **`409` «Não analisado: bloqueado até um OWNER o libertar»**, para a equipa e para o cliente, salvo libertação (§2.3) |
| `PENDING`, `ERROR` | `409` «Em verificação» (sem mudança) | igual |
| `BLOCKED`, `CHECKSUM_MISMATCH` | `409` «Ficheiro bloqueado» (sem mudança) | igual |

A recusa fica em `FileAccessLog` `ACCESS_DENIED` com o motivo `SCAN_NOT_RELEASED`. A regra financeira
vem depois, como antes. O download é um redireccionamento (302) para o R2, sem corpo onde pôr um
aviso: o aviso está na biblioteca, e o portal do cliente, quando existir, usa os mesmos rótulos
(`scanStatusLabel`, `notScannedNotice`).

### 2.3 Libertação pelo OWNER

- Permissão nova **`file:release_unscanned`**, só do OWNER (rbac.md).
- Só um ficheiro `NOT_SCANNED`, enviado por um cliente, ainda não libertado e não eliminado.
  Justificação obrigatória, de 10 a 500 caracteres (como a do ADR-019).
- Colunas `scanReleasedAt`, `scanReleasedById`, `scanReleaseReason`. A guarda da base aceita-as só de
  uma vez, nas condições acima, com um `scanReleasedById` que seja OWNER activo da organização; depois
  não mudam. Não há «retirar a libertação»: um engano corrige-se eliminando o ficheiro.
- Registo, na mesma transacção: `AuditLog` `file.scan.release`, **CRITICAL**, com quem (`actorId`),
  quando (`at`), porquê (`reason`), o motivo da não análise e o pedido (IP, user agent); e
  `FileAccessLog` `SCAN_RELEASED`.
- Na biblioteca: «Libertar o download» no detalhe, só para quem tem a permissão; o estado passa a
  «Não analisado: libertado por um OWNER».

## 3. Riscos

| Risco | Porquê se aceita | O que o limita |
|---|---|---|
| Um ficheiro da equipa `NOT_SCANNED` descarrega-se (também por um cliente, num entregável) | Decisão do responsável (ponto 2) | Aviso «Não analisado» na biblioteca; SHA-256 verificado. O cliente ainda não tem portal onde ver o aviso |
| A versão anterior da app (rollback) não aplica esta regra | As migrações só avançam; hoje os clientes não enviam | Ver a migração 008, «Rollback» |
| Um ficheiro libertado pode ter um vírus depois do limite | A libertação é uma decisão humana registada | Só o OWNER, justificação, CRITICAL no livro de auditoria |
| Quem enviou é decidido pela pertença à equipa no momento do envio | Um membro que deixa a equipa não muda os ficheiros que já enviou | Guardado no envio, imutável |

## 4. Alternativas rejeitadas

| Alternativa | Porquê não |
|---|---|
| Decidir a origem no download, pelo papel actual de quem enviou | Mudaria com o papel; a coluna fixa o que aconteceu no envio |
| A app enviar `uploadedByClient` | Uma app com erro ou comprometida poderia mentir; a base decide |
| Permitir retirar a libertação | Não pedido; um registo só de ida é mais simples de auditar |
