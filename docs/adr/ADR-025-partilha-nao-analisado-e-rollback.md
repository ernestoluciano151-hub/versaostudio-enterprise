# ADR-025 — Partilha de um ficheiro «não analisado» da equipa com o cliente, e rollback para antes das regras

**Data:** 2026-11-20 · **Estado:** aceite (responsável, 20/11: «Fase 8 e ADR-024 aprovados, com dois
ajustes»)
**Substitui:** [ADR-024](ADR-024-nao-analisado-por-origem.md) §2.2, na linha «`NOT_SCANNED` enviado pela
equipa» para o cliente (deixa de se descarregar sem confirmação).
**Complementa:** ADR-023 §2.1 (scripts da base no rollback), ADR-011 (as migrações só avançam).
**Migração:** [`009-partilha-nao-analisado.md`](../migrations/009-partilha-nao-analisado.md) ·
**Testes e evidência:** [QUALITY-ASSURANCE.md](../QUALITY-ASSURANCE.md), «ADR-025».

---

## 1. Contexto

O responsável aprovou a fase 8 e o ADR-024 com dois ajustes:

1. «Ficheiro "Não analisado" da equipa: ao partilhar com um cliente (ou ao tornar o download disponível
   para ele), pedir confirmação explícita a quem partilha e registar no livro de auditoria quem
   confirmou e quando. Quando o portal do cliente existir, mostrar lá o aviso.»
2. «deploy.sh: avisar e pedir confirmação quando um rollback vai para uma versão anterior à migração 008.»

Um ficheiro chega a um cliente por um entregável (`deliverableId`), e o cliente só o descarrega
num entregável publicado. Isso acontece de três maneiras: publicar um entregável que já tem o
ficheiro; associar o ficheiro a um entregável já publicado; ou enviá-lo para um entregável publicado
e o resultado da verificação chegar depois. Ainda não há ecrã de entregáveis nem portal do cliente.

## 2. Decisões

### 2.1 Confirmação da partilha, por ficheiro

- Colunas `clientShareConfirmedAt` e `clientShareConfirmedById` em `FileObject`. A confirmação é do
  ficheiro e vale para o cliente dele.
- **Quem confirma:** quem pode partilhar com o cliente (`deliverable:publish`: OWNER, ADMIN,
  PRODUCER), membro activo da equipa. Só um `NOT_SCANNED` enviado pela equipa, activo e ainda por
  confirmar. Uma vez; não se retira (como a libertação do ADR-024).
- **Explícita:** no detalhe do ficheiro, uma caixa «Confirmo que este ficheiro não foi analisado pelo
  antivírus e que o quero disponibilizar ao cliente» e o botão. O caso de uso recusa sem a caixa.
- **Registo:** `AuditLog` `file.scan.share_confirm`, **WARNING**, com quem (`actorId`), quando (`at`;
  na coluna, o `now()` da base) e o pedido; `FileAccessLog` `SCAN_SHARE_CONFIRMED`.
- **Na base (migração 009):** a guarda aceita a confirmação só de uma vez, nessas condições, com um
  membro activo e o «quando» da base, e depois não a deixa mudar. Publicar um entregável, ou associar
  um ficheiro a um entregável publicado, com um `NOT_SCANNED` da equipa por confirmar é recusado
  (`file_share_not_confirmed`).

### 2.2 Download

| Estado | Equipa (biblioteca) | Cliente |
|---|---|---|
| `CLEAN` | Descarrega | Descarrega (regras do entregável e financeiras) |
| `NOT_SCANNED` da equipa | Descarrega, com aviso | **Só depois da confirmação**; senão `409` «Ainda não disponível» (`ACCESS_DENIED` `SCAN_SHARE_NOT_CONFIRMED`) |
| `NOT_SCANNED` de um cliente | Só depois da libertação do OWNER (ADR-024) | igual |

O download decide no servidor em todos os casos. Um ficheiro enviado para um entregável já publicado
fica fechado ao cliente até à confirmação, mesmo sem ninguém publicar nada.

### 2.3 Portal do cliente

Ainda não existe. **Requisito para quando existir:** um ficheiro `NOT_SCANNED` mostra ao cliente o
aviso `clientNotScannedNotice()` (domínio, testado), junto do botão de download. Fica na lista de
tarefas do portal; o teste do domínio garante o texto, sem o nome de nenhuma assinatura.

### 2.4 Rollback para antes das regras

- `deploy/lib/rollback-guard.sh`, lido antes do `git checkout`, tem a lista das migrações que protegem
  uma regra: **008** (ADR-024: «não analisado» de um cliente bloqueado até um OWNER o libertar) e
  **009** (§2.1: confirmação da partilha).
- Depois do checkout e **antes de construir**, o `deploy.sh` compara as migrações aplicadas com as do
  código a instalar. Se a versão não conhece uma migração protegida aplicada, mostra que regras se
  perdem e pede confirmação: escrever o nome da migração mais antiga perdida no terminal, ou correr com
  `CONFIRMAR_ROLLBACK=<essa migração>` (sem terminal, como no `ssh … </dev/null`). Sem confirmação,
  volta o clone à versão em funcionamento e pára: nada mudou.
- O rollback automático (a versão nova não ficou saudável) não pede confirmação, para não deixar a
  aplicação em baixo: repõe a versão anterior e mostra as regras perdidas, se as houver.

## 3. Riscos

| Risco | Porquê se aceita | O que o limita |
|---|---|---|
| A confirmação é por ficheiro, não por entregável nem por cliente | O ficheiro pertence a um só cliente (o do projecto) | Mover só entre projectos do mesmo cliente (fase 7, D2) |
| Um rollback confirmado desliga as regras do ADR-024 e deste ADR na app | É o propósito da confirmação | Aviso com as regras perdidas; o rollback automático também avisa |
| Um rollback com um `deploy.sh` anterior a esta versão não tem a guarda | Não se muda código publicado | `deploy/README.md`: o rollback faz-se a partir do clone actualizado |

## 4. Alternativas rejeitadas

| Alternativa | Porquê não |
|---|---|
| Confirmar por entregável, na publicação | Não há ecrã de entregáveis, e um ficheiro pode chegar a um entregável já publicado sem publicação nova |
| Pedir confirmação também no rollback automático | Deixaria a aplicação em baixo à espera de alguém |
| `--force` no `deploy.sh` | Uma palavra genérica confirma sem ler; o nome da migração obriga a ver o que se perde |
