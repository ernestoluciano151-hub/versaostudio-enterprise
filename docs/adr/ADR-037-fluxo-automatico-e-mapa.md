# ADR-037: Fluxo automático entre painéis e Mapa de Fluxo

**Data:** 2026-11-26 · **Estado:** **aceite.** As quatro escolhas abaixo (F1, F2, F3, F5) foram feitas pelo
responsável a 26/11, ao arrancar a Fase 8 do [ADR-034](ADR-034-paineis-da-equipa.md): «Botão no ganho», «Criar do
pedido», «Só as do prompt», «Projecto em Entrega».

**Complementa:** [ADR-034](ADR-034-paineis-da-equipa.md) (Fase 8), [ADR-035](ADR-035-paineis-de-producao.md) e
[ADR-036](ADR-036-paineis-de-negocio.md). **Não muda** a matriz de permissões: usa `project:create`,
`project:update`, `client:create` e `panel:supervise` como estão no [rbac.md](../security/rbac.md). D2 continua: o
Mapa de Fluxo não mostra valores, e o Administrador nunca os vê.

---

## 1. Contexto

O prompt pede cinco passagens automáticas entre painéis, cada uma registada num histórico de fases
(`StageTransition`) e no feed, e visível num Mapa de Fluxo:

1. o Comercial marca a proposta como **Ganha** → nasce um projecto em *Briefing*; o Produtor e o Titular são avisados;
2. o Produtor cria a folha de produção e atribui tarefas → Fotógrafo, Videógrafo e Colaborador são avisados;
3. a captação termina → o projecto passa a *Edição* e o Editor é avisado;
4. o Editor aprova a versão → o Gestor de conteúdo recebe a peça pronta a agendar;
5. a entrega termina → o Gestor financeiro recebe «pronto a facturar» (o VN INVOICE fica para depois).

O que já existe: os passos 2 e 4 (Fase 6: notificações `SHOOT_ASSIGNED`, `TASK_ASSIGNED`, `EDIT_ASSIGNED`,
`READY_FOR_CONTENT`) e o envio de uma sessão para edição. Não existe: nenhum código cria projectos nem muda a fase
de um projecto; não há histórico de fases; um negócio ganho não tem ligação ao projecto; o Mapa de Fluxo
(`/admin/painel/fluxo`, ADR-034 D1) não existe.

## 2. Decisões

### F1. «Passar para Produção» é um botão no negócio ganho (escolha: «Botão no ganho»)

Um projecto precisa de cliente, nome, tipo e prazo, que o pedido nem sempre tem. No painel do Comercial, cada
negócio **ganho** dele que ainda não passou à produção mostra «Proposta ganha → Passar para Produção», com nome,
tipo e prazo (opcional). Ao confirmar:

- nasce o `Project` em *Briefing*, ligado ao negócio (`Project.leadId`), com o código gerado a partir do cliente e
  do ano (`BAI-2026-1`, `BAI-2026-2`…);
- os Produtores e os Titulares recebem a notificação `NEW_PROJECT`;
- fica no `AuditLog` (`project.create_from_lead`) e, pela base, no histórico de fases e no feed.

Um negócio dá **no máximo um** projecto: a base tem um índice único em `(organizationId, leadId)` e só aceita o
`leadId` de um negócio ganho, desta organização. Marcar «Ganho» continua a não criar nada sozinho. O valor do
contrato fica em zero: o valor estimado do negócio não é um contrato (define-o o Gestor financeiro).

### F2. O cliente cria-se a partir do pedido (escolha: «Criar do pedido»)

Pela ordem: o cliente já convertido do negócio; senão, o cliente activo com o mesmo e-mail; senão, um cliente
novo com o nome (ou a empresa), o e-mail e o telefone do pedido. Se o pedido não tem e-mail, o formulário pede-o.
O negócio fica com `convertedClientId` e `convertedAt`. Exige `client:create` só quando cria o cliente.

### F3. Só as passagens do prompt são automáticas (escolha: «Só as do prompt»)

- **Ganho → Briefing** (F1).
- **Enviado para edição ou retoque → Edição:** quando uma edição nasce de uma sessão («Enviar para edição»,
  «Enviar para retoque»), o projecto passa a `POST_PRODUCTION` se ainda estava em Briefing, Pré-produção ou
  Captação. Faz-o a **base**, no mesmo `INSERT` da edição (trigger), para não depender do caminho do código. O
  editor escolhido já é avisado (`EDIT_ASSIGNED`); sem editor, os Produtores.
- As outras fases mudam **à mão**, pelo Produtor (ou o Titular, ou o Administrador: `project:update` em toda a
  organização), um passo de cada vez, para a frente ou para trás, no painel de produção. A base recusa saltos.
- Nada recua sozinho.

### F4. Histórico de fases e feed, escritos pela base

`ProjectStageTransition` guarda cada mudança de fase: de onde, para onde, a causa (`CREATED`, `LEAD_WON`,
`MANUAL`, `EDIT_SENT`), quem (o utilizador da sessão; nulo = sistema) e quando. Escreve-a um trigger depois de
cada `INSERT` e de cada mudança de `Project.status`, junto com a linha do feed (`PROJECT_STAGE`). A app não a
escreve nem a muda (sem `INSERT`, `UPDATE`, `DELETE` nem `TRUNCATE`): é só de acrescentar, como o `AuditLog`.

### F5. «Entrega concluída» é o projecto em *Entrega* (escolha: «Projecto em Entrega»)

Quando o projecto passa a `DELIVERED`, os Gestores financeiros recebem `READY_TO_INVOICE` (sem nenhum, os
Titulares). O painel financeiro mostra «Prontos a facturar»: os projectos entregues sem factura válida (não
`VOID`), com a data da entrega e «VN INVOICE: por ligar». Emitir a factura continua fora (ADR-006).

### F6. Mapa de Fluxo em `/admin/painel/fluxo` (Titular e Administrador)

Com `panel:supervise` (OWNER, ADMIN), só de leitura e **sem valores**:

- **Projecto em monitorização:** um projecto real (o último a mudar de fase, ou o escolhido) nas seis fases
  Briefing → Pré-produção → Captação → Edição → Revisão → Entrega, com a actual destacada e o histórico (quando,
  quem, porquê). Sem projectos, o estado vazio diz-o.
- **Diagrama:** o Administrador como camada transversal; o Titular ao centro (projectos activos, aprovações por
  decidir); os seis passos (Comercial → Produção → Captação → Pós-produção → Conteúdo → Financeiro), cada um com
  quem tem esse papel, o que recebe e entrega, um número real (por exemplo, ganhos por passar à produção,
  edições abertas, prontos a facturar) e «Abrir painel».
- **Legenda** das ligações: passagem automática, notificação e supervisão.

Não há SLA nem telemetria inventados (D4): os números do ecrã do Stitch que não existem nos dados ficam de fora.

## 3. Consequências

- Migração 015, só aditiva: 1 tabela, 1 enum, 2 valores nas notificações, 1 coluna (`Project.leadId`) com índice
  único e FK, RLS, guardas e triggers. Rollback em `docs/migrations/015-fluxo.md`, testado no `test:db`.
- Guarda nova em `Project` (`project_guard`): o `leadId` só ao criar e não muda; a fase muda com `project:update`
  (OWNER, ADMIN, PRODUCER, ou concessão pontual), um passo nas seis fases; a passagem automática a Edição só com
  uma edição de uma sessão do projecto.
- O passo 2 e o 4 já existiam; o Mapa mostra-os, mas não mudam.
- Fica para depois: emitir a factura e o VN INVOICE (ADR-006), o valor do contrato no projecto, e o tempo real
  (Fase 9).
