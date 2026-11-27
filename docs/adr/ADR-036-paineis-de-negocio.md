# ADR-036: Painéis de negócio (Gestor financeiro, Comercial, Gestor de conteúdo)

**Data:** 2026-11-26 · **Estado:** **aceite.** As quatro escolhas abaixo (N1, N3, N4, N6) foram feitas pelo
responsável a 26/11, ao arrancar a Fase 7 do [ADR-034](ADR-034-paineis-da-equipa.md): «Acrescentar etapas»,
«Titular define», «Tabela nova simples», «Pedido vai ao Produtor».

**Complementa:** [ADR-034](ADR-034-paineis-da-equipa.md) (Fase 7) e [ADR-035](ADR-035-paineis-de-producao.md).
**Substitui em parte:** o §4 do ADR-034 e do [rbac.md](../security/rbac.md), só para acrescentar três permissões
(N7). D2 continua: o Administrador não vê valores; o Comercial só vê os dos seus negócios.

---

## 1. Contexto

O prompt dos painéis pede:

- **Gestor financeiro:** KPIs em Kz (recebido no mês, a receber, vencido, despesas, saldo previsto); fluxo de
  caixa a 90 dias com «Enviar relatório ao Titular»; facturas e recibos com estado e um *stub* do VN INVOICE/AGT;
  contas a pagar (fornecedores, freelancers, salários); pedidos de despesa da equipa; rentabilidade por
  projecto e por cliente.
- **Comercial:** KPIs pessoais (volume negociado, meta vs realizado, taxa de conversão, comissão estimada);
  pipeline pessoal Lead → Contacto → Proposta → Negociação → Ganho/Perdido; follow-ups do dia; propostas à
  espera do visto do Titular; atalhos do ERP Comercial, se existirem; «Proposta ganha → Passar para Produção».
- **Gestor de conteúdo:** peças aprovadas prontas a agendar; pipeline Ideia → Copy → Design/Vídeo → Aprovação →
  Agendado → Publicado; calendário editorial por cliente e rede; métricas introduzidas à mão; banco de ideias e
  hashtags; pedidos de peças à equipa; «Gerar relatório mensal».

O que já existe (esquema inicial e fases anteriores): `Invoice`, `Payment`, `LedgerEntry`, `Expense` (com
projecto), `Lead` (com responsável, valor estimado e estado), `Activity` (follow-ups com data), `Proposal`,
`Approval` (Fase 2), `SocialMediaPost` (rede, formato, legenda, hashtags, agendamento, métricas), `ContentPlan`,
`EditJob` aprovado e «enviado ao conteúdo» (Fase 6). Ainda não há módulo de facturação, de propostas nem de
publicação: nenhum código emite facturas, cria propostas ou publica nas redes. Faltam: contas a pagar, metas e
comissões, a etapa «Negociação», as etapas «Ideia», «Copy» e «Design/Vídeo», a data em que um negócio fechou, a
ligação de uma publicação à peça aprovada e a ligação ao VN INVOICE.

## 2. Decisões

### N1. Etapas novas nos pipelines (escolha do responsável: «Acrescentar etapas»)

- `LeadStatus` ganha `NEGOTIATION`. O pipeline do Comercial: **Lead** (`NEW`) → **Contacto** (`CONTACTED`,
  com `QUALIFIED` mostrado como «Qualificado», a seguir) → **Proposta** (`PROPOSAL_SENT`) → **Negociação** →
  **Ganho** / **Perdido**. Um negócio pode voltar atrás enquanto está aberto; ganho e perdido reabrem-se só
  voltando a uma etapa aberta.
- `Lead.closedAt` (novo): a base põe a data quando o negócio passa a ganho ou perdido e tira-a se reabrir. O
  realizado do mês e a taxa de conversão contam por esta data.
- `PostStatus` ganha `IDEA`, `COPY` e `DESIGN`. O pipeline: **Ideia** → **Copy** → **Design/Vídeo** →
  **Aprovação** (`PENDING_APPROVAL`, e `APPROVED` quando aprovada) → **Agendado** (`SCHEDULED`) → **Publicado**.
  `DRAFT` (do esquema inicial) mostra-se como «Ideia».

### N2. Gestor financeiro

- **KPIs** (por moeda; AOA à frente):
  - recebido no mês = pagamentos capturados no mês, menos o reembolsado;
  - a receber = por pagar das facturas emitidas ainda dentro do prazo;
  - vencido = por pagar das facturas com o prazo passado;
  - despesas do mês = despesas da equipa aprovadas + contas a pagar pagas no mês;
  - saldo previsto a 90 dias = a receber nos 90 dias − contas a pagar abertas nos 90 dias. **Não** é o saldo
    bancário (não há ligação ao banco), e o cartão diz isso.
- **Fluxo de caixa a 90 dias:** 13 semanas, entradas previstas (facturas por prazo) e saídas previstas (contas a
  pagar por vencimento); o vencido entra na primeira semana. Gráfico de barras num eixo, com tabela.
- **«Enviar relatório ao Titular»:** um reporte (Fase 4) com o resumo dos KPIs e do fluxo. Só o Titular lê
  reportes (`report:read`), por isso os valores não chegam ao Administrador.
- **Facturas e recibos:** lista só de leitura (não há emissão nesta fase), com o estado e «Vencida» quando o
  prazo passou. **Stub do VN INVOICE/AGT:** coluna nova `Invoice.vnInvoiceId`, vazia; a lista mostra «Por
  ligar». Nenhum código fala com o VN INVOICE.
- **Pedidos de despesa:** a mesma fila e a mesma decisão do Centro de Comando (Fase 5), no painel dele.
- **Rentabilidade:** por projecto e por cliente, nos últimos 12 meses: facturado (facturas − notas de crédito) −
  despesas aprovadas − contas a pagar pagas desse projecto. Sem facturação, «—» e a explicação.

### N3. Contas a pagar (escolha: «Tabela nova simples»)

`Payable`: tipo (`SUPPLIER` fornecedor, `FREELANCER`, `SALARY` salário), beneficiário, descrição, valor, moeda,
vencimento, projecto (opcional) e estado (`OPEN` → `PAID` ou `CANCELLED`). Registar, pagar e cancelar exigem
`payable:manage` (OWNER, FINANCE_MANAGER) e ficam no `AuditLog`. Os valores não se editam: cancela-se e regista-se
de novo. Não vão ao feed da equipa (o feed não leva valores). A base recusa: quem regista ou paga não ser o
utilizador da sessão; mudar uma conta paga ou cancelada; valor ≤ 0.

### N4. Meta e comissão do Comercial (escolha: «Titular define»)

> **Substituído em parte pelo [ADR-039](ADR-039-salarios-e-supervisao-do-titular.md) (27/11):** não há comissões, a
> equipa é assalariada. A meta mensal fica; a % de comissão e a «Comissão estimada» saem.

`SalesTarget`: por comercial e por mês, a meta em Kz e a % de comissão (0–100 %, em pontos base). Só o Titular
define (`sales:target`), no Centro de Comando, vista «Metas»; cada alteração fica no `AuditLog` e avisa o
comercial. A base recusa uma meta para quem não é comercial activo.

- **Realizado do mês** = valor estimado dos negócios do comercial ganhos no mês (`closedAt`).
- **Comissão estimada** = % do mês × pagamentos capturados no mês de facturas dos clientes que o comercial
  converteu (`Lead.convertedClientId`, responsável = ele). Sem meta definida, os cartões dizem «Meta por
  definir».

### N5. Comercial: o resto

- **Volume negociado** = valor estimado dos seus negócios em Proposta e em Negociação.
- **Taxa de conversão** = ganhos ÷ (ganhos + perdidos) com `closedAt` nos últimos 90 dias.
- **Pipeline pessoal:** os negócios de que é responsável, por etapa; mover de etapa e actualizar o valor
  estimado. Os pedidos sem responsável aparecem à parte, com «Assumir» (`lead:assign`).
- **Follow-ups do dia:** `Activity` dele com data até hoje e por fazer; marcar como feito; marcar um novo
  follow-up num negócio. A base confirma que cada um os marca e os fecha em seu nome.
- **Propostas à espera do visto:** as aprovações de propostas que pediu, ainda pendentes.
- **«Proposta ganha → Passar para Produção»:** fica para a Fase 8 (fluxo automático: um negócio ganho cria o
  projecto). Na Fase 7 o painel lista os ganhos do mês; nenhum botão finge essa passagem.
- **Atalhos do ERP Comercial:** só «Pedidos» (`/admin/leads`), o único módulo que existe (ADR-034 D4).

### N6. Gestor de conteúdo (pedidos: «Pedido vai ao Produtor»)

- **Peças aprovadas prontas a agendar:** edições aprovadas e enviadas ao conteúdo (Fase 6) ainda sem
  publicação. «Agendar» cria a publicação já agendada (rede, formato, data, legenda, hashtags), ligada à peça
  (`SocialMediaPost.editJobId`, novo).
- **Pipeline:** criar uma ideia (cliente opcional, rede, formato, texto) e avançar as etapas de N1; aprovar exige
  `post:approve`; agendar exige data futura; publicar regista a data e, opcionalmente, o endereço público. Nada é
  publicado nas redes: «Publicado» é o registo de que se publicou.
- **Calendário editorial:** publicações agendadas e publicadas por dia, com filtro por cliente e rede.
- **Métricas à mão:** alcance, impressões, interacções, cliques, guardados e partilhas de cada publicação
  publicada.
- **Banco de ideias e hashtags:** as ideias são as publicações na etapa «Ideia»; as hashtags são as mais usadas
  nas publicações de cada cliente (calculadas, sem tabela nova).
- **Pedidos de peças:** `content:request` (CONTENT_MANAGER, OWNER) cria, a partir de uma publicação ainda em curso,
  uma tarefa (origem `CONTENT_REQUEST`, ligada à publicação) para um produtor activo escolhido; o produtor decide
  quem a faz (reatribui, `task:assign`). O gestor de conteúdo não atribui trabalho a mais ninguém.
- **Relatório mensal:** por cliente, as publicações do mês e as métricas somadas (taxa de interacção =
  interacções ÷ alcance), numa vista que se imprime; «Enviar ao Titular» manda o resumo num reporte.
- Sem valores financeiros: o orçamento das campanhas (`MarketingCampaign`) não aparece.

### N7. Permissões

| Acção | Permissão | Quem |
|---|---|---|
| Contas a pagar (ver, registar, pagar, cancelar) | `payable:manage` (nova) | OWNER, FINANCE_MANAGER |
| Meta e comissão dos comerciais | `sales:target` (nova) | OWNER |
| Pedir peças ao Produtor | `content:request` (nova) | OWNER, CONTENT_MANAGER |
| KPIs, fluxo, rentabilidade, facturas | `finance:amounts` (all) + `invoice:read` / `payment:read` | OWNER, FINANCE_MANAGER |
| Pipeline, valores e comissão do próprio | `lead:update`, `finance:amounts` (🔒 os seus) | SALES |
| Publicações | `post:read`, `post:create`, `post:approve`, `post:publish` | como no rbac.md |

O resto da matriz não muda.

A base repete estas permissões (defesa em profundidade, como as despesas na migração 011). A função `business_can`
aceita quem tem o papel da tabela acima ou a concessão pontual (`grantedPermissions`). Aplica-se às contas a pagar
(`payable:manage`), às metas (`sales:target`), às publicações (`post:create`, `post:approve` ao aprovar,
`post:publish` ao agendar, publicar e registar métricas) e aos pedidos de peça (`content:request`). Quem passar à
frente dos casos de uso continua a ser recusado pela base.

### N8. Feed, notificações e auditoria

- Feed: `LEAD_STAGE` (sem valor) e `POST_STATUS`. As contas a pagar e as metas não vão ao feed.
- Notificações: `SALES_TARGET` (ao comercial). O pedido de peça usa `TASK_ASSIGNED`; o relatório, os reportes.
- `AuditLog`: `payable.create`, `payable.pay`, `payable.cancel`, `sales_target.set`, `lead.stage`, `lead.value`,
  `lead.assign`, `post.create`, `post.status`, `post.update`, `post.metrics`, `task.content_request`. Os relatórios
  (financeiro e de conteúdo) são reportes ao titular (`TeamReport`, Fase 4): ficam lá, não no AuditLog.

## 3. Consequências

- Migração 014, só aditiva: 2 tabelas, 2 enums, valores novos em 5 enums, 3 colunas, guardas, RLS e as três
  permissões na restrição das concessões. Rollback em `docs/migrations/014-negocio.md`, testado no `test:db`.
- O KPI «pedidos em curso» do Centro de Comando passa a contar também «Negociação».
- O que fica para depois: emitir facturas e falar com o VN INVOICE/AGT (módulo de facturação, ADR-006), criar
  propostas (módulo comercial), publicar nas redes (sem integração), e a passagem automática ganho → projecto
  (Fase 8).
