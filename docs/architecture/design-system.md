# 07 — Identidade visual evolutiva e design system

**Princípio:** evolução, não rutura. A paleta dourada sobre creme já é reconhecível e distingue
a Versão Digital das agências que usam azul/roxo genérico. Mantém-se o ADN; corrige-se o que
não passa em contraste, densidade de informação e uso em interface de produto.

---

## 1. O que se herda do site atual

```css
--gold: #B8862A;   /* dourado principal */
--gb:   #FDF6E8;   /* creme claro */
--gm:   #F5E6C0;   /* creme médio */
--cr:   #FEFCF5;   /* quase branco */
--dk:   #1A1208;   /* castanho escuro (texto) */
--bd:   #E8D5A0;   /* bordas */
```

Tipografia: **Playfair Display** (títulos) + **Raleway** (corpo).

**Diagnóstico honesto**

| Aspeto | Avaliação |
|---|---|
| Dourado sobre creme | Distintivo e memorável — **manter** |
| Playfair Display | Excelente para títulos de marca — **manter em `(public)`** |
| Raleway em corpo pequeno | Legibilidade fraca abaixo de 14 px em ecrãs de baixa densidade — **substituir no produto** |
| Contraste `#B8862A` sobre `#FDF6E8` | ≈ 3,4:1 — **falha WCAG AA para texto** (mínimo 4,5:1) |
| Ausência de escala de cinzentos | Impossível construir tabelas, formulários e estados de UI |
| Ausência de cores semânticas | Sem sucesso/erro/aviso — obrigatório num produto financeiro |

---

## 2. Tokens

### Cor

```ts
// tailwind.config.ts — extend.colors
const colors = {
  brand: {
    50:'#FEFCF5', 100:'#FDF6E8', 200:'#F5E6C0', 300:'#E8D5A0', 400:'#D4AF5F',
    500:'#B8862A',  // dourado da marca — decorativo, fundos, ícones
    600:'#966D1F',  // ← usar este para TEXTO dourado (contraste ≥ 4,5:1 sobre creme)
    700:'#7A5818', 800:'#5C4212', 900:'#3D2C0C', 950:'#1A1208',
  },
  ink: { // escala neutra derivada do castanho da marca — não cinzento puro
    50:'#FAF9F7', 100:'#F2F0EC', 200:'#E3E0D9', 300:'#C9C4B9', 400:'#A39D8F',
    500:'#7D776A', 600:'#5F5A50', 700:'#474339', 800:'#2E2A22', 900:'#1A1208',
  },
  success: { 50:'#ECFDF3', 500:'#12B76A', 700:'#027A48' },
  warning: { 50:'#FFFAEB', 500:'#F79009', 700:'#B54708' },
  danger:  { 50:'#FEF3F2', 500:'#F04438', 700:'#B42318' },
  info:    { 50:'#EFF8FF', 500:'#2E90FA', 700:'#175CD3' },
};
```

**Regra de contraste, sem exceções:** `brand.500` nunca é usado para texto sobre fundos claros.
Para texto dourado, `brand.600` ou mais escuro. Verificado por teste de acessibilidade em CI.

### Cores de estado de negócio

Reutilizadas em toda a aplicação, sempre com **ícone além da cor** (daltonismo):

| Estado | Cor | Uso |
|---|---|---|
| `CONFIRMED`, `CAPTURED`, `PAID` | `success` | Reserva confirmada, pagamento capturado |
| `PENDING`, `INITIATED` | `warning` | Aguarda pagamento ou confirmação |
| `FAILED`, `CANCELLED`, `OVERDUE` | `danger` | Falha, cancelamento, atraso |
| `DRAFT`, `ARCHIVED` | `ink` | Rascunho, arquivado |
| `IN_PRODUCTION`, `SCHEDULED` | `info` | Em curso |

### Tipografia

```ts
fontFamily: {
  display: ['var(--font-playfair)', 'Georgia', 'serif'],  // títulos em (public)
  sans:    ['var(--font-inter)', 'system-ui', 'sans-serif'], // TODO o produto
}
```

**Decisão:** Playfair Display fica no website público (é a voz da marca). O portal e o
back-office usam **Inter** — desenhada para densidade de informação, números tabulares e
tamanhos pequenos. Raleway sai do produto e mantém-se apenas onde já vive, no marketing.

**Decisão do responsável (24/11/2026):** no website público, **Playfair Display + Raleway** (corpo e etiquetas);
no portal e no back-office, **Inter**. Resolve a contradição entre a tabela do §3 (que dizia Inter no público), o
`DESIGN.md` (Raleway) e o prompt mestre de design (Inter). Sem Plus Jakarta Sans: as etiquetas em maiúsculas
usam Raleway 700 espaçado. Nos preços em Raleway, `font-variant-numeric: lining-nums tabular-nums`.

**Números tabulares obrigatórios** em qualquer coluna monetária:
`font-variant-numeric: tabular-nums` — sem isto, colunas de kwanzas ficam desalinhadas.

```
Escala:  xs 12 · sm 14 · base 16 · lg 18 · xl 20 · 2xl 24 · 3xl 30 · 4xl 36 · 5xl 48 · 6xl 60
Corpo mínimo em produto: 14 px.  Nunca abaixo.
```

### Espaçamento, raio e sombra

```
Espaçamento: escala de 4 px (4, 8, 12, 16, 24, 32, 48, 64, 96)
Raio:        sm 6 · md 8 · lg 12 · xl 16 · full 9999
Sombra:      brand: 0 4px 32px rgba(184,134,42,.10)   ← herdada do site atual
             card:  0 1px 3px rgba(26,18,8,.08)
             modal: 0 20px 48px rgba(26,18,8,.18)
```

---

## 3. Dois modos visuais, uma marca

| | Website público | Produto (portal + admin) |
|---|---|---|
| Objetivo | Emocionar e converter | Executar tarefas depressa |
| Tipografia | Playfair + Raleway (decidido a 24/11, abaixo) | Inter |
| Densidade | Ampla, respirada | Compacta |
| Cor | Dourado generoso | Dourado como acento; neutros dominam |
| Imagem | Grande, protagonista | Miniaturas funcionais |
| Movimento | Transições suaves | Mínimo — feedback apenas |

São o mesmo sistema de tokens com densidades diferentes. Não são duas marcas.

---

## 4. Componentes (shadcn/ui personalizado)

**Base:** Button, Input, Select, Checkbox, Radio, Switch, Textarea, Label, Dialog, Sheet,
Dropdown, Popover, Tooltip, Toast, Tabs, Accordion, Badge, Avatar, Skeleton, Table, Pagination.

**De domínio, construídos sobre a base:**

| Componente | Regra crítica |
|---|---|
| `<Money>` | Formata a partir de `amountMinor` + `currency`. **Nunca** recebe `number` solto. Tabular nums. |
| `<StatusBadge>` | Cor + ícone + rótulo em português. Mapeamento único e central. |
| `<BookingCard>` | Mostra estado, data, valor pago vs. total, e a próxima ação |
| `<AvailabilityCalendar>` | Slots livres/ocupados/em hold; fuso `Africa/Luanda` sempre explícito |
| `<PaymentMethodPicker>` | MCX Express primeiro em AO; Stripe só fora de AO |
| `<FileDropzone>` | Upload direto para R2 com progresso, retoma e verificação de checksum |
| `<DeliverableGallery>` | Lazy loading, marca de água em pré-visualização, download auditado |
| `<DataTable>` | Ordenação, filtros, paginação no servidor, exportação CSV |

---

## 5. Acessibilidade (não negociável)

- Contraste ≥ 4,5:1 em texto normal, ≥ 3:1 em texto grande e componentes de interface.
- Todo o fluxo operável só com teclado; foco visível com anel dourado `brand.600`.
- `aria-expanded`, `aria-current`, `aria-live` corretos — o site atual já faz isto no menu
  mobile, o que é um bom sinal e deve manter-se.
- Formulários: `<label>` associado, erro ligado por `aria-describedby`, nunca só cor a indicar erro.
- Alvos de toque ≥ 44×44 px.
- `prefers-reduced-motion` respeitado.
- Testes `axe-core` em CI; violação de nível A ou AA bloqueia o merge.

---

## 6. Responsividade e realidade angolana

```
Breakpoints: sm 640 · md 768 · lg 1024 · xl 1280 · 2xl 1536
```

**Mobile-first é literal, não uma preferência.** A maioria do tráfego angolano chega por
telemóvel, frequentemente em 3G/4G instável.

- Imagens em AVIF com fallback WebP; `sizes` sempre declarado.
  No site público, a primeira fase da média usa só WebP em três larguras
  ([ADR-043](../adr/ADR-043-media-publica-do-site.md) D3).
- Fontes: `display: swap`, subset latino, pré-carregamento apenas da fonte da dobra.
- Sem bibliotecas de animação pesadas. Transições CSS bastam.
- Estados de carregamento com skeletons — nunca um ecrã em branco.
- Formulários guardam rascunho localmente para sobreviver a quebras de ligação.
- Botão de WhatsApp fixo no mobile: é o canal preferido do mercado.

---

## 7. Diretrizes de imagem

| Contexto | Rácio | Formato |
|---|---|---|
| Hero | 16:9 (desktop) / 4:5 (mobile) | AVIF, ≤ 200 KB |
| Cartão de serviço | 3:2 | AVIF, ≤ 80 KB |
| Portfólio | Variável, grelha masonry | AVIF, ≤ 150 KB |
| OG image | 1200×630 | Gerada dinamicamente por `opengraph-image.tsx` |
| Avatar | 1:1 | WebP, ≤ 20 KB |

Fotografia da própria empresa é o principal ativo visual — **zero imagens de stock** no site
de um estúdio de fotografia. Todas as fotos com `alt` descritivo real, não "imagem1".

---

## 8. Plano de implementação

| Fase | Ação |
|---|---|
| 1 | Extrair tokens para `styles/tokens.css` + `tailwind.config.ts` |
| 2 | Instalar shadcn/ui e sobrepor tema da marca |
| 3 | Construir componentes de domínio com testes de acessibilidade |
| 4 | Storybook (ou rota `/admin/design-system`) como referência viva |
| 5 | Auditoria de contraste em toda a UI; corrigir todos os usos de `brand.500` em texto |
| 6 | Testes de regressão visual (Playwright screenshots) nas páginas críticas |

---

## 9. Painéis da equipa ([ADR-034](../adr/ADR-034-paineis-da-equipa.md), Fase 1, 25/11)

O backoffice usa o tema escuro «Prestige Liquid Glass» (`src/app/globals.css`) com os tokens que os ecrãs do
Stitch acrescentam. Sem Material Symbols nem Plus Jakarta Sans: ícones SVG próprios e Raleway/Playfair.

| Grupo | Tokens (`--color-*`) | Uso |
|---|---|---|
| Superfícies | `surface-lowest`, `surface-low`, `surface-container`, `surface-high`, `surface-highest`, `surface-bright` | Menu lateral, cartões, linhas em destaque, trilho das barras |
| Contornos | `outline`, `outline-variant` | Etiquetas de secção, divisórias, grelha dos gráficos |
| Acento | `primary`, `primary-container`, `on-primary`, `on-primary-container`, `secondary` | Entrada activa do menu, avatar, séries dos gráficos |
| Estados | `success`/`success-container` (concluído), `warning`/`warning-container` (pendente), `on-error-container`/`error-container` (urgente) | `StatusPill`, variações dos indicadores; sempre com texto |

Escala de texto: `text-label-ui`, `text-body-md`, `text-body-sm`, `text-headline-sm|md|lg` (mais o `label-caps`).
Os pares de cor usados passam AA (4,5:1), verificado em `tests/ui/panel-tokens.test.ts`; `on-primary-container`
ficou em `#2a1b00` (mais escuro que o do Stitch) para passar.

**Moldura** (`src/app/admin/_components/shell/`): menu lateral fixo a partir de 1024 px; abaixo disso uma gaveta
num `<details>` (abre sem JavaScript; com ele fecha ao navegar, ao tocar numa entrada e com Escape). O menu vem de
`buildNav` (`src/app/admin/_lib/nav.ts`), filtrado pelas permissões no servidor. A barra de topo não usa
`backdrop-filter`: tornaria a barra o contentor da gaveta e prendia-a a 64 px.

**Peças** (`src/app/admin/_components/panel/`): `Icon`, `SectionLabel`, `PanelCard`, `KpiCard`, `StatusPill`,
`EmptyState`, `ProgressBar`, `PerformanceBadge`, `LinkTabs` (separadores que são ligações), `DataTable` (cartões no
telemóvel) e `ChartCard` (linha para evolução, barras horizontais para comparação; uma série, valor de cada marca
ao passar o rato e a tabela dos valores). Pré-visualização em `/dev/paineis`, só em desenvolvimento (404 em produção).

**Supervisão e acesso (Fase 3):** `SupervisionBanner` mostra o nome e o papel de quem se está a ver, avisa que é só
de leitura e que os valores estão escondidos (quando estão), e tem o caminho de volta ao próprio painel. Usa
`role="status"` e as cores de aviso. No telemóvel o link passa para baixo do texto. O 403 (`src/app/forbidden.tsx`)
não tem a moldura do backoffice: diz o que aconteceu e leva ao próprio painel.

**Painel do membro (Fase 4):** `src/app/admin/_components/panel/member.tsx`. `MemberHeader` (iniciais, título do
painel, papel, estado em pílula: «Em linha» no próprio painel, a última actividade em supervisão; «Ligado ao
Titular» em todos menos no do titular; atalhos à direita). `ReportToOwner` abre por baixo do cabeçalho
(`details`/`summary`: sem JavaScript, com teclado): tipo em três botões de opção, mensagem, anexo opcional (só
ficheiros que a pessoa enviou e já foram verificados) e «É urgente». `TaskList` com os separadores «Hoje», «Esta
semana» e «Atrasadas» (`?tarefas=`), prioridade e prazo em texto (as atrasadas a vermelho e com a palavra
«Atrasada»), cliente, projecto e quem atribuiu; no próprio painel cada tarefa tem a lista do estado e «Guardar»,
em supervisão só a pílula. `ActivityTimeline` («O que fiz hoje»: registo rápido e a lista do dia com a hora de
Luanda), `NotificationsPanel` (as novas marcadas com a palavra «Nova», marcar uma ou todas como lidas) e
`MonthPerformanceCard` (concluídas e % de prazos cumpridos; sem prazos, «—» e a explicação). Em supervisão nada tem
formulários. No telemóvel tudo numa coluna; a partir de `lg`, tarefas e registo à esquerda, notificações e mês à
direita.

**Centro de Comando e painel do Administrador (Fase 5):** `src/app/admin/_components/panel/command.tsx` e
`admin.tsx`. Ambos em separadores que são ligações (`?vista=`, `LinkTabs`); o último, «O meu trabalho», é o painel
comum da Fase 4. Titular: `AlertList` (cada alerta com ícone, texto e a palavra «Urgente» ou «Atenção», com ligação
quando há onde agir), `CommandKpis` (um cartão só aparece se o caso de uso o devolveu: sem `finance:amounts` não há
facturação nem margem; montantes com `formatMinor`, espaços inseparáveis), `ApprovalQueue` (aprovar ou rejeitar em
botões de opção, explícitos, e o comentário; o próprio pedido não tem formulário), `ReportsInbox`, `Pipeline` (seis
fases numeradas), `LiveTeam` (cartões que levam à supervisão; carga em barra com valor, relativa a quem tem mais
tarefas abertas, e dito no texto), `TeamFeed` (filtro por papel em separadores), `Ranking` (`DataTable`, cartões no
telemóvel) e `RevenueVsCosts` (duas barras por mês num só eixo a partir de zero, receita em
`--color-primary-container` e custos no token novo `--color-chart-cool` `#5f95d0`: par validado contra
`surface-low` com o validador de paletas, todos os controlos a passar; legenda, valor ao lado de cada barra, `title`
ao passar o rato e a tabela). Administrador: `NewTaskForm` (`details`/`summary`, prazo com `min` de hoje),
`TaskBoard` (quatro colunas: uma no telemóvel, duas a partir de `md`, quatro a partir de `xl`; atribuir em cada
tarefa aberta), `CalendarAgenda` (por dia de Luanda, ícone e tipo em texto), `EquipmentInventory`, `MemberDirectory`
(2FA, último acesso e estado em pílulas; gerir em «Equipa») e `AuditTrail` (sem antes/depois). Em supervisão, o
titular e o administrador têm `CommentToMember` por baixo do painel da pessoa.

**Painéis de produção (Fase 6, [ADR-035](../adr/ADR-035-paineis-de-producao.md)):**
`src/app/admin/_components/panel/production.tsx`. Separadores por papel (`?vista=`): Produtor «Produção», «Sessões»,
«Edição», «Equipamento», «O meu trabalho»; Fotógrafo e Videógrafo sem «Produção» nem «Edição»; Editor sem «Produção»
nem «Sessões». `NewShootForm` e `NewEditJobForm` em `details`/`summary` (botão dourado que abre o formulário);
datas em `datetime-local` lidas em Luanda, com `min` de agora. `ShootCard` e `EditJobCard` são `details`: o
cabeçalho tem o ícone do tipo, o título (mínimo de 12 rem, para as pílulas passarem para a linha de baixo no
telemóvel em vez de o esmagarem), a linha de contexto e as pílulas de estado (sempre com texto). A shot list e a
checklist são botões com `aria-pressed` e uma caixa desenhada (alvo de 44 px); risca-se o feito. Os ficheiros de
uma sessão mostram o nome numa linha própria no telemóvel, o estado do armazenamento em pílula e «Favorita» em
fotografia. Comentários de revisão com o timecode em monoespaçada dourada; resolvidos riscados e com a pílula
«Resolvido». `ProductionProjects` usa `DataTable` (cartões no telemóvel); a coluna «Orçamento» só existe com
`production:budget`, com o gasto em barra (verde, amarelo a partir de 80 %, vermelho acima do orçamento, e dito no
texto). `EquipmentRequestQueue` decide com «Aprovar» e «Recusar» explícitos; `TimeLog` numa linha a partir de
`sm`. `CollaboratorBanner` é uma faixa `role="note"` com o escudo. Acções que tiram o formulário do ecrã voltam ao
mesmo separador com `?vista=…&feito=…` (campo escondido `vista`).

**Painéis de negócio (Fase 7, [ADR-036](../adr/ADR-036-paineis-de-negocio.md)):** `finance.tsx`, `sales.tsx` e
`content.tsx` em `src/app/admin/_components/panel/`. Separadores: Financeiro «Visão geral», «Facturas», «Contas a
pagar», «Despesas», «Rentabilidade», «O meu trabalho»; Comercial «Pipeline», «Follow-ups», «O meu trabalho» (os
indicadores ficam sempre por cima); Conteúdo «Pipeline», «Calendário», «Métricas», «Ideias», «Relatório mensal», «O meu
trabalho»; no Centro de Comando, «Metas». Os indicadores usam a grelha de uma coluna, duas a partir de 420 px e quatro
só a partir de `2xl` (a 1366 px, quatro cartões com valores em Kz não cabiam). O fluxo de caixa a 90 dias tem 13
semanas em barras horizontais agrupadas (entradas `primary-container`, saídas `chart-cool`), o saldo de cada semana
em texto, legenda e a tabela em `details`; no telemóvel o rótulo da semana passa para cima das barras. As tabelas de
rentabilidade ficam lado a lado só a partir de `2xl`. O pipeline comercial e o de publicações são colunas por etapa
(uma no telemóvel, duas a partir de `md`, três a partir de `xl`; cinco no comercial a partir de `2xl`); cada cartão
muda de etapa por um `select` com «Mover» (comercial) ou por botões com o nome do passo (conteúdo: o primeiro
dourado, «Voltar a …» para recuar, «Desagendar», «Arquivar» discreto). O calendário editorial é um formulário GET
(mês, cliente, rede), que funciona sem JavaScript. «VN INVOICE: por ligar» aparece em pílula e em nota tracejada até
a ligação existir. As metas de um mês passado não têm formulário («Mês passado: as metas ficam como estavam»).

**Fluxo entre painéis e Mapa de Fluxo (Fase 8, [ADR-037](../adr/ADR-037-fluxo-automatico-e-mapa.md)):** `flow.tsx`
em `src/app/admin/_components/panel/`. No Comercial, por cima do pipeline, «Proposta ganha → Passar para Produção»:
cada negócio ganho é um `details` com a pílula «Ganho» e o formulário (nome, tipo, prazo; o e-mail só quando o
pedido não tem cliente nem e-mail). No Financeiro, «Prontos a facturar» em `DataTable` (tabela no desktop, lista no
telemóvel) com a pílula «Por ligar» do VN INVOICE. Nos projectos em produção, a coluna «Fase» tem a pílula da fase e
dois botões pequenos, «← fase anterior» e «fase seguinte →», com `aria-label` que diz o código e o destino; nas
pontas, só um. O Mapa de Fluxo (`/admin/painel/fluxo`, no menu em «Trabalho» para quem supervisiona) segue o ecrã
`mapa_de_fluxo` do Stitch: o projecto em monitorização (escolhido por um formulário GET) com as seis fases em
cartões (feita com ✓, a actual com borda dourada, as que faltam tracejadas; uma coluna no telemóvel, duas a partir de
420 px, seis a partir de `lg`) e o histórico; a faixa transversal do Administrador; o nó central do Titular; os seis
passos (Recebe, Faz, Entrega, «Passa a:») com a pílula «Automático» ou «Notificação» e «Abrir painel»; e a legenda.
Do ecrã do Stitch ficam de fora o SLA e a telemetria, que não existem nos dados (D4). O mapa não mostra valores.

**Actualização automática (Fase 9, [ADR-038](../adr/ADR-038-actualizacao-automatica.md)):** `LiveRefresh.tsx` em
`src/app/admin/_components/panel/` (componente de cliente) por cima de cada painel e do Mapa de Fluxo, alinhado à
direita. `LiveIndicator` é só o desenho: uma `StatusPill` com o estado por escrito («Actualizado há 15 s» verde,
«… · a cada minuto» âmbar, «Há novidades» dourado, «Sem ligação» vermelho, «Em pausa (sem actividade)» neutro,
«Sessão terminada» vermelho) e o botão «Actualizar» (ícone `refresh`, 44 px; «Entrar de novo» com a sessão
terminada; «A actualizar…» e `aria-busy` a recarregar). Uma região `role="status"` escondida anuncia só as mudanças
de estado. Os segundos andam de 5 em 5. A pré-visualização mostra os seis estados (`/dev/paineis`, «Fase 9»).

---

## 10. Contactos por e-mail ([ADR-044](../adr/ADR-044-contactos-da-empresa.md), 01/12)

Os endereços vêm todos de `src/domain/content/contacts.ts`. Nenhuma página escreve um à mão.

- **Páginas públicas:** `ObfuscatedEmail` (`src/components/contact/`). O servidor envia «suporte (arroba)
  versaodigitallda.com» em texto; no browser passa a ligação `mailto:` com o assunto escrito. Com `label`, o texto
  do botão vem antes do endereço, dentro da mesma ligação («Reservar estúdio: studio@…»); com `stacked`, o rótulo
  fica numa linha e o endereço por baixo (cartões estreitos). Alvo de 44 px (`min-h-11`). O geral@ é a excepção:
  ligação simples, no rodapé e em `/contacto`.
- **Cartões de departamento (`/contacto`):** duas colunas a partir de `sm`, nunca quatro: um endereço de 30
  caracteres não cabe num cartão estreito sem partir a meio. Ícone à esquerda, título, uma linha e o endereço.
- **Área do Cliente:** `ContactHint` no fim das páginas de projectos, facturas e pedidos, e «Ajuda / Suporte» no
  cartão «Atendimento» do menu e no fim de cada página (no telemóvel o menu é uma gaveta). Ligação directa, sem
  ofuscação: tem sessão.
- **Painéis da equipa:** `AreaMailboxes`, por baixo do papel, no cabeçalho: «Remetente sugerido» e «Contacto para o
  cliente». Só informação.

## 11. Pagamentos por referência ([ADR-046](../adr/ADR-046-pagamentos-por-referencia-easypay.md), 04/12)

- **Página pública `/pagar/<código>`:** fora do layout do site (sem menu e sem medição de visitas: o endereço leva o
  código do link). Coluna única de 36 rem no máximo, tipografia do site (Playfair nos títulos e no montante). Por
  ordem: quem recebe com o NIF (D5), o estado numa pílula com texto (`role="status"`, anunciado quando muda), a
  descrição e o montante grande, e só num pedido por pagar com a referência válida os «Dados para pagar»: entidade
  e referência em letra mono, a referência agrupada de 3 em 3 algarismos para ler, cada uma com «Copiar» de 44 px
  (copia sem espaços). Estados: por pagar, referência expirada, a preparar, pago, cancelado, não encontrado (404) e
  demasiados pedidos. Sem `loading.tsx`: com ele o 404 deixava de ser 404.
- **Backoffice `/admin/pagamentos`:** peças dos painéis (`LinkTabs` para o filtro por estado, `DataTable` que passa a
  cartões abaixo de 768 px, `StatusPill`, `PanelCard`, `EmptyState`). Âmbar por pagar, verde pago, vermelho
  cancelado ou falhado, sempre com o texto. O novo pedido é em dois passos (cliente por formulário GET, depois o
  resto), funciona sem JavaScript; os erros ficam junto de cada campo (`aria-describedby`, `aria-invalid`).
  `CopyMessage` é o «Copiar mensagem» dos convites, com aviso quando o browser não deixa copiar.
- **Área do Cliente:** `PaymentRequestList` em «Facturas» e `ProjectDueNotice` (borda âmbar, ícone da carteira) no
  primeiro entregável de cada projecto e na página do projecto: quanto falta pagar e os dados para pagar.
