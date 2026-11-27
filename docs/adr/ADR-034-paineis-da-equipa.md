# ADR-034: Painéis da equipa e Centro de Comando do Titular

**Data:** 2026-11-25 · **Estado:** **aceite.** Decisões D1 a D5 e o plano por fases aprovados a 25/11 («Aprovo o
plano»); a matriz do §4 aprovada a 25/11 no relatório da Fase 1 («Aprovo, avançar») e aplicada na Fase 2;
**parcialmente substituído por [ADR-035](ADR-035-paineis-de-producao.md)** no §4, só para acrescentar
`production:budget` (orçamento de produção e gasto aprovado, sem facturas nem margem) ao arrancar a Fase 6.

**Pedido do responsável (25/11):** o prompt «Painéis da Equipa» (`Referencias/paineis-equipa/`, fora do git):
cada membro com um painel de trabalho do seu papel, todos a alimentar o Centro de Comando do Titular, com os
ecrãs do Google Stitch como referência visual. O prompt manda analisar primeiro, trabalhar por fases com
relatório e confirmação entre elas, numa branch própria, sem push, merge nem deploy sem ordem.

**Substitui em parte:** o [rbac.md](../security/rbac.md) §4 (ADMIN e SALES nos valores financeiros; §4 abaixo).
**Complementa:** [ADR-014](ADR-014-autenticacao-better-auth.md) (sessão e papéis), [ADR-027](ADR-027-entregaveis-no-backoffice.md),
[ADR-033](ADR-033-leads-no-backoffice-e-eliminacao-autorizada.md) (as autorizações de eliminação são um caso das aprovações).

---

## 1. Contexto

- O backoffice tem a entrada com 2FA, a Equipa (convites, papéis), Pedidos, Ficheiros, Entregáveis,
  Armazenamento, Autorizações e A minha conta, com um menu no topo igual para todos (filtrado por permissão).
- O modelo de dados já tem clientes, projectos (estado `BRIEFING` → … → `DELIVERED`), atribuições, trabalhos de
  produção com fases, propostas, facturas, pagamentos e livro-razão, recursos (incluindo `EQUIPMENT`) e as suas
  reservas, plano de conteúdos e publicações, notificações (`IN_APP`), auditoria e eventos de domínio.
- Faltam: tarefas, o registo de actividade da equipa, «Reportar ao Titular», aprovações em geral, despesas,
  registo de horas, sessões e captações, e comentários por timecode.
- Os ecrãs do Stitch usam a mesma paleta e as mesmas fontes de títulos do site («Prestige Liquid Glass»), mas
  mostram módulos que não existem (VN TICKETS, Podcast Studio, Agenda 4K, Fecho EMIS) e números e nomes inventados.

## 2. Decisões (aceites a 25/11)

### D1. Os painéis vivem em `/admin/painel/<papel>`

`/admin` já tem a protecção da sessão e do 2FA, a CSP do backoffice e `noindex`; `/admin/equipa` já é a página
da Equipa. Os painéis ficam em `/admin/painel/titular`, `/admin/painel/admin`, `/admin/painel/financeiro`,
`/admin/painel/produtor`, `/admin/painel/fotografo`, `/admin/painel/videografo`, `/admin/painel/editor`,
`/admin/painel/conteudo`, `/admin/painel/comercial`, `/admin/painel/colaborador` e o Mapa de Fluxo em
`/admin/painel/fluxo`. «Início» (`/admin`) leva cada membro ao painel do seu papel. Os menus actuais ficam.

### D2. Valores financeiros só para quem os deve ver

O Administrador deixa de ver valores financeiros; o Comercial vê só os dos seus negócios. É uma mudança na
matriz de permissões (§4), feita no `rbac.md` e no `permissions.ts` no mesmo commit, com o teste que compara os
dois e um teste por papel que confirma que não lê o que não deve.

### D3. Design: os tokens do Stitch no tema que já existe, sem dependências novas

- As cores do Stitch entram como tokens no `globals.css` (as que faltam: superfícies, contornos, verde de
  «concluído», âmbar de «pendente», vermelho de «urgente»). Os componentes usam os tokens, nunca cores soltas.
- Títulos em Playfair Display e texto em Raleway, como hoje. Não entram a Plus Jakarta Sans nem a fonte de
  ícones Material Symbols (pedidos a um servidor externo e um ficheiro pesado para a rede 3G): os ícones são
  SVG próprios, desenhados no código.
- Telemóvel primeiro: o menu lateral passa a gaveta, os indicadores ficam em 2 colunas e as tabelas em cartões.

### D4. Só dados reais

- Os painéis mostram só o que existe, com estados vazios honestos («Ainda não há tarefas»), nunca números de
  exemplo. Módulos que não existem não aparecem no menu.
- VN INVOICE e a validação da AGT: só uma interface *stub* com TODO, sem simular validações fiscais.
- Os nomes fictícios dos ecrãs vão só para o seed de desenvolvimento, marcado como demonstração e recusado fora
  do ambiente local (verificação do ambiente e da base).

### D5. Git e migrações

- Branch `feature/paineis-equipa` a partir de `rebuild/hetzner`; um commit por passo; sem push, merge nem deploy
  sem ordem do responsável.
- Migrações só aditivas (tabelas e colunas novas), cada uma com o SQL que a desfaz escrito em
  `docs/migrations/` e testado no `test:db`. Antes de qualquer migração fora do ambiente local, pedir ao
  responsável a cópia de segurança.

## 3. Plano por fases

Cada fase termina com testes, lint, build, verificação no browser (desktop e 375 px) e um relatório; a
seguinte só começa com a confirmação do responsável.

| Fase | Entrega |
|---|---|
| 1 | Tokens, menu lateral e barra de topo, gaveta no telemóvel, componentes base |
| 2 | Migrações, matriz de permissões (§4), seed de desenvolvimento protegido |
| 3 | «Início» → painel do papel, um membro só abre o seu (403), supervisão em só leitura (Titular; Administrador sem finanças), testes de acesso por papel |
| 4 | Cabeçalho do membro, tarefas, «O que fiz hoje», «Reportar ao Titular», notificações, registo de actividade |
| 5 | Centro de Comando do Titular e painel do Administrador |
| 6 | Produtor, Fotógrafo, Videógrafo, Editor, Colaborador ([ADR-035](ADR-035-paineis-de-producao.md)) |
| 7 | Gestor financeiro, Comercial, Gestor de conteúdo ([ADR-036](ADR-036-paineis-de-negocio.md)) |
| 8 | Fluxo automático entre painéis e Mapa de Fluxo ([ADR-037](ADR-037-fluxo-automatico-e-mapa.md)) |
| 9 | Actualização automática (primeiro de 20 em 20 s; preparado para passar a SSE) ([ADR-038](ADR-038-actualizacao-automatica.md)) |
| 10 | Verificação final, revisão de segurança, instruções de deploy ([deploy](../release/paineis-equipa-deploy.md), [QA](../QUALITY-ASSURANCE.md)) |

Fora deste plano: os ecrãs «ERP Comercial» (3) e «Backoffice executivo», que não estão no prompt.

## 4. Matriz de permissões (aprovada a 25/11)

**Retiradas ao ADMIN:** `invoice:read`, `invoice:create`, `invoice:issue`, `payment:read`, `ledger:read`,
`analytics:financial` e, pela mesma decisão D2, `reconciliation:run` (reconciliar é ler pagamentos e o livro-razão;
faltava na lista da proposta). Continua com `proposal:*` e `project:*`, mas sem os valores (abaixo).

**SALES:** `invoice:read` passa de ✅ a 🔒 (só as facturas dos clientes e propostas que lhe pertencem).

**Novas permissões:**

| Permissão | OWN | ADM | FIN | PRD | PHO | VID | EDT | CNT | SAL | STF |
|---|---|---|---|---|---|---|---|---|---|---|
| `finance:amounts` (ver valores em propostas, projectos e painéis) | ✅ | — | ✅ | — | — | — | — | — | 🔒 | — |
| `panel:supervise` (abrir o painel de outro membro, só leitura) | ✅ | ✅ | — | — | — | — | — | — | — | — |
| `task:read` | ✅ | ✅ | — | ✅ | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 |
| `task:assign` (criar e atribuir) | ✅ | ✅ | — | ✅ | — | — | — | — | — | — |
| `task:update` (estado das suas) | ✅ | ✅ | 🔒 | ✅ | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 |
| `activity:log` («O que fiz hoje») | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `activity:read_team` (feed da equipa) | ✅ | ✅ | — | — | — | — | — | — | — | — |
| `report:create` («Reportar ao Titular») | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `report:read` | ✅ | — | — | — | — | — | — | — | — | — |
| `approval:decide` (propostas, orçamentos, entregáveis finais) | ✅ | — | — | — | — | — | — | — | — | — |
| `expense:create` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `expense:read` | ✅ | — | ✅ | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 |
| `expense:approve` | ✅ | — | ✅ | — | — | — | — | — | — | — |
| `time:log` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `time:read` | ✅ | ✅ | — | ✅ | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 | 🔒 |

🔒 = só os registos próprios ou atribuídos, verificado na consulta. O CLIENT não tem nenhuma.

> **[ADR-039](ADR-039-salarios-e-supervisao-do-titular.md) (27/11):** `panel:supervise` não abre o painel do titular:
> ninguém o supervisiona. O administrador supervisiona os outros membros, sem valores. Toda a acção
sensível (aprovações, mudanças de papel, suspensões, exportações, supervisão) fica no `AuditLog`.

## 5. Riscos

| Risco | Resposta |
|---|---|
| Mudar a matriz parte ecrãs que o ADMIN já usa (saldo do entregável) | A Fase 2 muda a matriz e os ecrãs juntos; os testes por papel e os e2e correm antes do commit |
| Painéis vazios enquanto não há reservas, facturação nem propostas | Estados vazios honestos; nunca números de exemplo |
| Supervisão vira forma de agir em nome de outro | Só leitura, com a faixa «A ver como», e registada no `AuditLog` |
| Actualização a cada 20 s pesa na CPX32 | Consultas com índices e limites; medir na Fase 9 antes de passar a SSE |
| Dados fictícios em produção | O seed recusa correr fora do ambiente local, com teste |
