# ADR-035: Painéis de produção (sessões, captações, fila de edição) e orçamento de produção

**Data:** 2026-11-26 · **Estado:** **aceite.** A permissão `production:budget` foi escolhida pelo responsável a
26/11 («Permissão estreita»), ao arrancar a Fase 6 do [ADR-034](ADR-034-paineis-da-equipa.md).

**Complementa:** [ADR-034](ADR-034-paineis-da-equipa.md) (Fase 6: Produtor, Fotógrafo, Videógrafo, Editor e
Colaborador). **Substitui em parte:** o §4 do ADR-034 e do [rbac.md](../security/rbac.md), só para acrescentar
`production:budget` (abaixo). D2 continua: nenhum destes papéis vê facturas, contratos, pagamentos nem margem.

---

## 1. Contexto

O prompt dos painéis pede, para a produção:

- **Produtor:** projectos em produção, folha de produção (briefing, local, horário, equipa escalada, equipamento
  reservado), checklist de pré-produção, agenda de captações, orçamento de produção vs gasto real, atribuição de
  tarefas;
- **Fotógrafo:** sessões com briefing, shot list e equipamento; estados Agendada → Captada → Seleccionada →
  Retocada → Entregue; ficheiros da sessão e favoritas; «Enviar para retoque»; entregas; requisição de equipamento;
- **Videógrafo:** agenda; shot list e checklist de equipamento; material bruto com o estado da cópia; estados
  Agendado → Captado → Backup → Enviado para edição; notas e problemas no local para o Produtor e o Titular;
- **Editor:** fila (cliente, formato, prazo, prioridade); estados Por iniciar → Em edição → Revisão interna →
  Revisão do cliente → Aprovado; versões com comentários por timecode; material recebido; assets da marca; tempo
  por projecto; «Enviar versão aprovada» para o Gestor de conteúdo;
- **Colaborador:** acesso restrito, só as suas tarefas, entregáveis, ficheiros e horas.

O que já existe: `Project` (fase, prazo), `ProjectAssignment`, `Resource` (incluindo `EQUIPMENT`),
`FileObject` (com versões), `Deliverable`, `Task`, `TimeEntry`, `Expense` (com projecto). `Booking` e
`ProductionJob` existem no esquema mas nenhum código os usa, e a reserva carrega pagamento, sinal e as regras do
módulo de reservas (confirmar só com pagamento verificado, `Idempotency-Key`). Faltam: sessões e captações,
equipa e equipamento de cada uma, favoritas, fila de edição, versões com comentários por timecode, requisições
de equipamento, notas de produção e o orçamento de produção.

## 2. Decisões

### P1. Sessões e captações numa tabela própria, não na reserva

`Shoot` é a folha de produção: projecto, tipo (`PHOTO` ou `VIDEO`), título, briefing, local, início e fim, estado,
shot list e checklist (listas de até 50 linhas). A reserva (`Booking`) fica para o cliente que marca e paga; uma
captação interna não passa por pagamento. O `ProductionJob` (preso a uma reserva, com fases que não são as do
prompt) não é usado.

Os estados seguem o prompt, por tipo, e só avançam um passo (ou cancelam):

| Tipo | Estados |
|---|---|
| Fotografia | Agendada → Captada → Seleccionada → Retocada → Entregue |
| Vídeo | Agendado → Captado → Backup → Enviado para edição |

A base recusa: «Seleccionada» sem nenhuma favorita, «Backup» sem nenhum ficheiro concluído no armazenamento.

### P2. Equipa, equipamento e ficheiros de cada sessão

- `ShootCrew`: quem vai (membros activos); recebem uma notificação.
- `ShootEquipment`: equipamento (`Resource` do tipo `EQUIPMENT`, activo). A base recusa o mesmo equipamento em
  duas sessões que se sobreponham, ou numa sessão e numa reserva ao mesmo tempo. O inventário do Administrador
  passa a mostrar estas reservas.
- `ShootFile`: ficheiros do mesmo projecto ligados à sessão, com «favorita». O estado da cópia de cada ficheiro é
  o que o armazenamento confirma (`COMPLETED` com checksum); não há cópia local para seguir.

### P3. Fila de edição, versões e comentários por timecode

- `EditJob`: projecto, sessão de origem (opcional), título, formato, editor, prioridade, prazo e estado
  (Por iniciar → Em edição → Revisão interna → Revisão do cliente → Aprovado; das revisões pode voltar a «Em
  edição»). «Aprovado» exige uma versão. «Enviar versão aprovada» marca a data e avisa os gestores de conteúdo.
- `EditVersion`: V1, V2, V3… cada uma um ficheiro concluído do projecto; o número é o seguinte, dado pela base.
- `ReviewComment`: comentário numa versão, com timecode opcional (em milissegundos), que se pode marcar como
  resolvido; não se edita nem se apaga.
- «Enviar para retoque» (fotografia) e «Enviar para edição» (vídeo) criam um `EditJob` a partir da sessão.

### P4. Requisições de equipamento e notas de produção

- `EquipmentRequest`: quem pede, sessão e equipamento (opcionais), descrição e período; decide quem tem
  `resource:manage` (Titular, Administrador, Produtor), nunca o próprio, com motivo para recusar. Aprovar com
  sessão e equipamento reserva-o na sessão.
- `ProductionNote`: nota ou problema no local, numa sessão; não muda. Um problema avisa os produtores e os
  titulares.

### P5. Orçamento de produção: `production:budget`

- Coluna nova `Project.productionBudgetMinor` (na moeda do projecto, ≥ 0, opcional).
- `production:budget` (OWNER, FINANCE_MANAGER e PRODUCER, em toda a organização): ver o orçamento de produção de
  cada projecto e o gasto real, que é a soma das despesas **aprovadas** desse projecto. Nunca o valor do
  contrato, as facturas, o saldo nem a margem.
- Definir o orçamento exige `production:budget` e `finance:amounts` (OWNER e FINANCE_MANAGER), fica no
  `AuditLog`, e é feito no Centro de Comando (o painel do Gestor financeiro chega na Fase 7).

### P6. Permissões (sem outras mudanças na matriz)

| Acção | Permissão |
|---|---|
| Ver sessões e edições | `production:read` (🔒 = sou da equipa da sessão, ou o editor da edição) |
| Criar a folha, escalar equipa e equipamento, criar e atribuir edições | `production:assign` |
| Avançar o estado, ficheiros, favoritas, shot list, notas, enviar para edição | `production:update` (🔒 = idem) |
| Versões e comentários | `production:update` (o editor na sua; o produtor em todas) |
| Pedir equipamento | `resource:read` e `production:update` |
| Decidir pedidos de equipamento | `resource:manage` |
| Orçamento de produção | `production:budget` (ver); `+ finance:amounts` (definir) |

### P7. Colaborador

O menu do Colaborador fica com Início (as suas tarefas), Entregáveis, Ficheiros e Registo de horas, e o painel
mostra «Acesso restrito · Colaborador». «Mensagens» não aparece: não há módulo de mensagens (ADR-034 D4); as
notificações fazem esse papel. O registo de horas (`TimeEntry`, migração 011) passa a ter ecrã, para todos os
papéis com `time:log`.

## 3. Consequências

- Migração 013, só aditiva: 9 tabelas, 5 enums, 1 coluna, valores novos nos enums das notificações e do feed, a
  permissão nova na restrição das concessões, RLS e guardas. Rollback em `docs/migrations/013-producao.md`,
  testado no `test:db`.
- O fluxo automático (uma sessão captada passa o projecto a «Edição», etc.) fica para a Fase 8: na Fase 6 as
  passagens são manuais, com notificação.
- Sem dados de exemplo fora do seed local; sem projectos, as listas mostram o estado vazio.
