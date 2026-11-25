# ADR-033: Leads registados no backoffice e eliminação com autorização prévia

**Data:** 2026-11-25 · **Estado:** aceite pelo responsável a 25/11 («Aprovo tudo»: este ADR e o texto novo da
política de privacidade, versão 2026-11-25.2). Implementado a 25/11; notas da implementação no §7.

**Pedidos do responsável (25/11):**
- «considero que deva ter opções de eliminar os editáveis mas com prévia autorização do titular». Âmbito
  confirmado: Pedidos de orçamento, Ficheiros e Entregáveis. «Titular» são os dois: a pessoa dona dos dados,
  quando foi ela a pedir, e o proprietário da conta (OWNER), que aprova sempre.
- «também a possibilidade de adicionar leads pelo sistema, para quando o cliente é registado localmente».

**Substitui em parte:**
- [ADR-021](ADR-021-biblioteca-versoes-e-eliminacao-definitiva.md): `file:delete` deixa de eliminar directamente quando quem pede
  não é o OWNER.
- [ADR-027](ADR-027-entregaveis-no-backoffice.md): o mesmo para `deliverable:delete`.

**Complementa:** [ADR-032](ADR-032-pedido-de-orcamento.md) (o `Lead`, a política de privacidade) e o
[rbac.md](../security/rbac.md) (uma permissão nova).

---

## 1. Contexto

- Os Ficheiros e os Entregáveis já se eliminam no backoffice (OWNER e ADMIN; eliminação definitiva de um
  ficheiro só o OWNER, com o nome escrito). Hoje um ADMIN elimina sem ninguém aprovar.
- Os Pedidos de orçamento só se lêem. Os dois pedidos de teste de 25/11 estão na base e não há forma de os
  tirar sem ir à base à mão, o que não fazemos.
- Quem chega ao estúdio, liga ou escreve no WhatsApp não fica registado: só entram leads pelo formulário do site.
- A política de privacidade (versão 25/11) fala só do formulário do site e promete apagar a pedido, com
  resposta em 30 dias.

## 2. Decisão

### D1. Registar um lead no backoffice

- Botão «Novo pedido» na página Pedidos de orçamento. Permissão `lead:create` (OWNER, ADMIN, CONTENT_MANAGER,
  SALES), já na matriz.
- Campos: nome (obrigatório), telefone ou e-mail (pelo menos um), empresa, serviço e pacote (as mesmas listas
  do site), mensagem ou notas, e **como chegou**: Presencial, Telefone, WhatsApp, E-mail, Indicação, Redes
  sociais, Outro.
- Caixa obrigatória: «A pessoa foi informada de como tratamos os dados (política de privacidade)». Sem ela, o
  pedido não grava.
- Fica `Lead` com `landingPage` vazio e a origem no campo `utmSource` = `backoffice:<canal>`. O cartão mostra
  «Registado por <nome> · Presencial».
- `AuditLog` `lead.create` com `actorType` USER, `{ origin: "backoffice", channel, consent: true,
  privacyVersion }`, sem dados pessoais. Mesma transacção. Zod na entrada, limite por utilizador (Redis, falha
  fechada), o mesmo de outras acções do backoffice.
- Sem Turnstile e sem e-mail de aviso: quem regista já está dentro.

### D2. Eliminar passa a ser um pedido que o OWNER aprova

Vale para Pedidos de orçamento, Ficheiros (eliminar e eliminar definitivamente) e Entregáveis.

| Quem carrega em «Eliminar» | O que acontece |
|---|---|
| **OWNER** | Elimina logo, com a confirmação que já existe (nome ou título escrito). Para um pedido de orçamento, escreve o nome da pessoa. |
| **ADMIN** (ou quem tiver a permissão de eliminar) | Cria um **pedido de eliminação**, que fica pendente. Nada se apaga. O OWNER aprova ou recusa. |

- O pedido tem: o quê (tipo e registo), quem pediu, quando, **o motivo** (D3) e uma nota sem dados pessoais
  (até 300 caracteres).
- Página nova **«Autorizações»** no backoffice, só para o OWNER: os pedidos pendentes, cada um com «Aprovar» ou
  «Recusar» (recusa com motivo). O número de pendentes aparece no menu.
- Aprovar executa a eliminação nesse momento, com as regras de cada tipo (D4), em nome de quem aprovou.
- Um pedido pendente caduca ao fim de 14 dias. Quem pediu pode cancelá-lo.
- **A base confirma**, numa função como as das ADR-024 e ADR-025:
  - quem aprova é OWNER activo da organização;
  - quem aprova não é quem pediu;
  - o pedido está pendente e o registo ainda existe.
  O ecrã sozinho não chega.
- Restaurar um ficheiro eliminado (dentro dos 30 dias) não precisa de autorização: desfaz, não apaga.
- `AuditLog` em cada passo: `deletion.request` (WARNING), `deletion.approve` (CRITICAL), `deletion.reject`,
  `deletion.cancel` e `deletion.expire` (INFO), além do registo da própria eliminação, que já existe para
  ficheiros e entregáveis e passa a existir para pedidos.

### D3. O motivo, e quando foi o titular dos dados a pedir

Ao pedir ou fazer uma eliminação, escolhe-se o motivo:

- **A pessoa pediu para apagar os seus dados.** Pede também por onde pediu (e-mail, WhatsApp, telefone,
  presencial) e em que dia. O prazo da lei e da política (30 dias) conta desse dia. A página «Autorizações»
  mostra estes pedidos primeiro, com os dias que faltam.
- **Pedido de teste.**
- **Duplicado.**
- **Lixo ou abuso.**
- **Outro**, com a nota obrigatória.

Para Ficheiros e Entregáveis, o primeiro motivo diz «O cliente pediu para apagar».

### D4. O que «eliminar» faz em cada tipo

- **Pedido de orçamento:**
  - apaga a linha do `Lead`. Os dados pessoais saem da base. Fica só o `AuditLog`, que não os tem;
  - se o lead já tiver proposta ou cliente associado, não se apaga: o pedido explica que esses dados seguem
    a conservação da facturação. Hoje nenhum lead tem.
- **Ficheiro:** como hoje. Eliminar = 30 dias para restaurar. Eliminar definitivamente tira do R2.
- **Entregável:** como hoje. Apaga-se se nunca saiu, senão passa a `PURGED` e os ficheiros ficam eliminados com
  30 dias.

### D5. Permissões

- **Nova:** `deletion:approve`, só o OWNER. Aprovar, recusar e ver «Autorizações».
- `lead:delete`, `file:delete`, `file:purge` e `deliverable:delete` passam a significar «pedir ou fazer a
  eliminação». Só o OWNER a faz directamente. Os papéis que as têm não mudam.
- O teste que compara `permissions.ts` com o `rbac.md` cobre a nova.

### D6. Política de privacidade (nova versão, precisa da aprovação do responsável)

Proposta de texto, a juntar a «Que dados recolhemos»:

> Se nos fizer um pedido em pessoa, por telefone, WhatsApp ou e-mail, registamos os mesmos dados (nome,
> contacto, serviço e mensagem) e a forma como nos contactou, depois de o informarmos desta política.

E, em «Os seus direitos», depois da frase do prazo:

> Quando pede para apagar, apagamos o pedido e os seus contactos da nossa base. Fica só o registo de que foi
> apagado, sem os seus dados.

Muda `PRIVACY_VERSION`.

## 3. Modelo de dados (migração nova)

- Tabela `DeletionRequest`:
  - `organizationId`, `entityType` (LEAD, FILE, FILE_PURGE, DELIVERABLE), `entityId`;
  - `reason` (SUBJECT_REQUEST, TEST, DUPLICATE, SPAM, OTHER), `subjectChannel`, `subjectRequestedAt`, `note`;
  - `status` (PENDING, APPROVED, REJECTED, CANCELLED, EXPIRED);
  - `requestedById`, `decidedById`, `decidedAt`, `decisionNote`, `expiresAt`, `createdAt`.
- RLS por organização, como as outras tabelas.
- Índice único parcial: um só pedido pendente por registo.
- Funções `app_approve_deletion` e `app_reject_deletion`, com as verificações de D2.
- Não guarda o nome nem o contacto da pessoa: o ecrã lê-os do registo enquanto existe.
- A expiração corre na tarefa horária que já existe.
- `Lead` não muda: a origem do backoffice usa campos que já existem.

## 4. Riscos

| Risco | Resposta |
|---|---|
| Um ADMIN apaga às escondidas | Não consegue: só cria o pedido. A base recusa aprovar o próprio pedido. |
| O OWNER está sozinho e quer apagar já | Elimina directamente, com a confirmação escrita. Não espera por ninguém. |
| Um pedido do titular fica esquecido e passa o prazo | Aparece no topo, com os dias que faltam. Caducar não o esconde: um pedido do titular que caduca volta à lista. |
| Apagar um lead que já virou cliente perde histórico de facturação | D4: recusa e explica. |
| Registo no backoffice sem informar a pessoa | Caixa obrigatória e a política diz como se recolhe. |
| Mais passos para um ADMIN que hoje elimina sozinho | É o pedido do responsável. Restaurar continua livre. |

## 5. Testes previstos

- Unitários dos casos de uso: OWNER elimina directamente; ADMIN cria pedido e nada se apaga; aprovar executa;
  recusar, cancelar, caducar; motivos e campos obrigatórios; confirmação escrita; registo manual com e sem a
  caixa; Zod; limite por utilizador.
- Base de dados (Postgres real, como os outros testes de RLS): aprovar o próprio pedido falha; não OWNER falha;
  outra organização falha; dois pendentes para o mesmo registo falham; o `AuditLog` não tem dados pessoais.
- Mutações no catálogo: «admin elimina directamente», «aprova o próprio pedido», «sem caixa da política».
- e2e no browser: OWNER regista um lead, ADMIN pede a eliminação, OWNER aprova, o lead desaparece.
- `verify.sh`: a página «Autorizações» só abre com sessão; a migração aplicada.

## 6. Critérios de aceite

- No backoffice, o OWNER e quem tem `lead:create` registam um pedido presencial, que aparece na lista com a
  origem.
- O OWNER apaga os dois pedidos de teste de 25/11, com o motivo «Pedido de teste», e o `AuditLog` mostra-o.
- Um ADMIN não consegue apagar nada sem a aprovação do OWNER, nem pela página nem pela base.
- CI 6/6, deploy, `verify.sh` sem falhas, documentação em QA, tarefas e EXECUTION-LOG.

## 7. Notas da implementação (25/11)

O que mudou em relação à proposta, sem mudar as decisões:

- **Na base, triggers em vez de funções `app_approve_deletion` e `app_reject_deletion`.** A aplicação escreve o
  `DeletionRequest` com o Prisma e o trigger `DeletionRequest_guard` impõe as regras de D2: quem pede é o
  utilizador da sessão e membro activo; uma autorização directa só nasce de um OWNER activo; aprovar e recusar só
  um OWNER activo que não é quem pediu; cancelar só quem pediu; nada muda além da decisão; nunca se apaga
  (`DELETE` e `TRUNCATE` recusados, e a aplicação não tem o privilégio). A aplicação não executa nenhuma das
  funções novas (a lista de funções da aplicação não mudou).
- **Um só pendente por registo, no trigger** (com bloqueio consultivo), e não num índice único parcial: os
  pedidos caducados contam como fechados sem precisar de mudar de estado, e o `prisma migrate diff` fica limpo.
- **As eliminações têm guardas na base.** `Lead` (DELETE), `FileObject` (`deletedAt` e `purgeRequestedAt`) e
  `Deliverable` (DELETE ou estado `PURGED`): com sessão de utilizador, só um OWNER activo com uma autorização
  `APPROVED` decidida por ele **na mesma transacção**. Sem utilizador (a eliminação definitiva dos 30 dias, o
  verificador de ficheiros) a guarda não se aplica. Por isso a autorização (directa ou a aprovação do pedido) e a
  eliminação entram juntas: se a eliminação falhar, a aprovação também volta atrás e o pedido continua pendente.
- **O pedido do titular dos dados não caduca** (`expiresAt` vazio), em vez de caducar e voltar à lista: o
  resultado é o mesmo (nunca se esconde) e fica mais simples.
- **O `AuditLog`:** `deletion.direct`, `deletion.request`, `deletion.approve`, `deletion.reject`, `deletion.cancel`
  e `deletion.expire`, com o tipo, o identificador, o motivo, o canal e o dia; sem a nota e sem nomes nem
  contactos. O `lead.delete` é CRITICAL e guarda só o estado, a origem e o motivo.
- **A caducidade** corre ao abrir as listas e ao criar um pedido novo (não na tarefa horária): é a mesma regra,
  sem uma tarefa a mais.
- **Testes no browser:** só o OWNER tem sessão nos testes; o pedido do ADMIN nasce na base descartável com a
  sessão dele (o mesmo trigger) e o OWNER aprova pela página. A recusa ao ADMIN de eliminar directamente está nos
  testes da base (`tests/db/deletions.test.ts`).

