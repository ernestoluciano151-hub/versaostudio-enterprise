# Análise das referências visuais

**Data:** 2026-11-06 · **Pasta analisada:** `Referencias/` (13 ficheiros, todos lidos)
**Regra:** os originais não são movidos, renomeados nem alterados. Versões optimizadas, se
forem precisas, vão para `public/` ou `docs/assets/`, nunca para `Referencias/`.

---

## 1. Inventário

| # | Pasta | Ficheiros | O que é | Módulo |
|---|---|---|---|---|
| 1 | `prestige_liquid_glass/` | `DESIGN.md` | Design system completo: tokens de cor, tipografia, espaçamento, raios, componentes | Transversal |
| 2 | `vers_o_digital_cockpit_executivo_liquid_glass/` | `screen.png`, `code.html` | Cockpit executivo: KPIs, monitor de produção, campanhas, carteira de contas | `admin` · analítica |
| 3 | `crm_de_administra_o_pipeline_leads_contratos/` | `screen.png`, `code.html` | CRM: KPIs de pipeline, Kanban de 5 colunas, auditoria recente, acções rápidas | `admin` · `crm` |
| 4 | `crm_de_administra_o_cloudflare_r2_armazenamento/` | `screen.png`, `code.html` | Armazenamento R2: ocupação, política de retenção, regra de fecho de caixa, explorador de entregas | `admin` · `delivery` |
| 5 | `portal_do_cliente_resultados_p_s_marketing_analytics/` | `screen.png`, `code.html` | Portal do cliente: resultados de marketing, desempenho por canal, ranking de criativos | `cliente` · `marketing` |
| 6 | `rea_do_lead_portf_lio_servi_os_360_proposta_b2b/` | `screen.png`, `code.html` | Site público: hero, portefólio, 8 serviços, formulário de proposta B2B, estúdio | `public` · `content` · `crm` |
| 7 | `Prompt para claudecode Hetzner/` | `DESIGN.md`, `versaostudio_prompt_hetzner_vps_claude_code.md` | Cópia idêntica do design system (verificado com `diff`) + blueprint de infraestrutura | Transversal |
| — | `docs/VersaoStudio-Enterprise-Arquitectura.pdf` | 9 páginas | Arquitectura, modelo de funcionamento, roadmap e decisões pendentes | Transversal |

Nenhum ficheiro ficou por interpretar. Os `code.html` são protótipos gerados com Tailwind por
CDN e Material Symbols: servem para medir espaçamentos e ler a hierarquia, não para copiar.

---

## 2. Linguagem visual (Prestige Liquid Glass)

### Cores — fonte: `DESIGN.md` §Colors

| Token | Valor | Uso |
|---|---|---|
| Preto quente | `#1A1208` | Fundo raiz |
| Castanho escuro | `#2C1F08` | Contentores secundários |
| Castanho médio | `#7A6540` | Texto subordinado |
| Ouro principal | `#B8862A` | Estados activos, marca |
| Ouro médio (hover) | `#D4A843` | Hover, foco |
| Ouro claro | `#F0C96A` | Contraste em fundo escuro, valores |
| Creme | `#FDF6E8` / `#FEFCF5` | Superfícies claras, texto em fundo escuro |
| Divisor | `rgba(184,134,42,0.25)` | Bordas de vidro |

### Tipografia

- **Playfair Display:** títulos, valores monetários de destaque, itálico em frases-chave
  («*em Referências Digitais*»).
- **Raleway:** corpo, etiquetas e métricas.
- O `DESIGN.md` usa ainda **Plus Jakarta Sans** nas etiquetas em maiúsculas. **Decisão:** não
  a carregar. As directrizes do projecto fixam Playfair + Raleway, e uma terceira família custa
  peso em 3G. As etiquetas em maiúsculas usam Raleway 700 com `letter-spacing: 0.18em`, que
  reproduz o mesmo efeito.

### Superfícies e profundidade

- Painel de vidro: `backdrop-filter: blur(20px) saturate(160%)`, gradiente
  `rgba(44,31,8,.6) → rgba(26,18,8,.8)`, borda `1px rgba(184,134,42,.25)`, reflexo dourado no topo.
- Brilho de hover: `0 16px 32px -8px rgba(184,134,42,.15)`.
- Raios: cartões 16–24 px; botões e chips em pílula ou 8 px.

---

## 3. Padrões de navegação

| Contexto | Padrão observado | Referência |
|---|---|---|
| Backoffice e portal | Barra lateral fixa com dois grupos («Área do cliente», «CRM & Gestão»), logótipo no topo, cartão de estado do estúdio em baixo | 3, 4, 5 |
| Barra superior | Alternância Portal / Administração, hora de Luanda (WAT), notificações, avatar com papel | 3, 4, 5 |
| Cockpit | Selector de serviço, estado, moeda AOA/EUR | 2 |
| Site público | Barra horizontal com CTA dourado «Solicitar Proposta» e «Agendar Reunião» | 6 |
| Cabeçalho de página | Sobretítulo em maiúsculas com `◆`, título Playfair com parte em itálico dourado, descrição curta, acções à direita | Todas |

**Decisão:** a alternância Portal / Administração na barra superior **não** é reproduzida tal
como está. Cliente e equipa são contextos de sessão diferentes (`/cliente` e `/admin`, ver
PDF §2.4); um botão que troca entre eles sugeriria que a mesma sessão vê os dois. Fica um
único contexto por sessão, com a mesma linguagem visual.

---

## 4. Componentes a implementar

| Componente | Visto em | Notas |
|---|---|---|
| `GlassPanel` | Todas | Base de todos os cartões |
| `KpiCard` | 2, 3, 4, 5 | Sobretítulo, ícone, valor Playfair, delta, barra de progresso opcional |
| `PageHeader` | Todas | Sobretítulo `◆`, título com itálico, descrição, acções |
| `Sidebar` / `Topbar` | 3, 4, 5 | Grupos, item activo em pílula dourada |
| `Button` (primário, vidro, fantasma) | Todas | Primário em gradiente dourado com texto escuro |
| `Chip` / `StatusBadge` | Todas | Estados financeiros: PAGO (dourado), BLOQUEADO (vermelho) |
| `DataTable` | 2, 3, 4, 5 | Cabeçalhos em maiúsculas espaçadas, linhas com avatar de iniciais |
| `KanbanBoard` + `DealCard` | 3 | 5 colunas, contador por coluna, valor em Kz e EUR |
| `AuditFeed` | 3 | Hora WAT, entidade, acção, valor, operador |
| `RetentionTimeline` | 4 | Três fases: disponível, alerta, arquivo |
| `PresignPanel` | 4 | Cliente, validade (24 h / 7 dias), canal de envio |
| `BarChart`, `DonutChart` | 4, 5 | Barras empilhadas pago/orgânico; donut de episódios |
| `LeadForm` | 6 | 8 serviços em caixas, orçamento, prazo, briefing |
| `ServiceCard` | 6 | Número, categoria, título, descrição, CTA |

---

## 5. Correspondência ecrã → rota

| Referência | Rota prevista | Fase do roadmap |
|---|---|---|
| 6 — Área do lead | `/`, `/servicos`, `/servicos/[slug]`, `/proposta` | 1 · Website & SEO |
| 4 — Armazenamento R2 | `/admin/armazenamento`; download em `/cliente/entregas` | 3 · Portal |
| 3 — Pipeline CRM | `/admin/pipeline` | 4 · CRM |
| 5 — Resultados marketing | `/cliente/resultados` | 8 · Marketing |
| 2 — Cockpit executivo | `/admin` | 7 · Analítica |
| (sem referência) | `/agendar`, `/admin/reservas` | 2 · Reservas |

O agendamento do estúdio não tem ecrã de referência. Será desenhado com os mesmos componentes
e anotado aqui quando existir.

---

## 6. Conteúdo das referências que NÃO pode ir para produção

| Conteúdo | Onde | Porquê |
|---|---|---|
| Nomes de empresas reais (Banco BAI, Sonangol, Unitel, TAAG, BFA, Catoca, TotalEnergies, ENSA, Standard Bank…) como clientes | 2, 3, 4, 6 | Sem autorização escrita de cada empresa. O `CLAUDE.md` proíbe-o e as directrizes proíbem dados fictícios apresentados como reais |
| Bloco «Marcas que Confiam na Nossa Autoridade» com logótipos | 6 | Idem. Fica fora do site até haver autorizações |
| Métricas inventadas (4.8M alcance, 4.6x ROI, Kz 248.5M, 98.4% retenção) | 2, 5, 6 | Números sem fonte verificável |
| Citação atribuída a uma pessoa real | 6 | Sem autorização |
| «Certificado VD 2026», «Compliance Fiscal AGT», «Certificações Técnicas» | 2, 4, 6 | Não existe certificação |
| Blueprint: seed com «Banco BAI, Sonangol, Unitel, Catoca» | `Prompt…/…hetzner….md` Etapa 3 | Substituído por dados de demonstração identificados como tal («Cliente Demonstração A») e só em desenvolvimento |

Os layouts são usados; estes conteúdos são substituídos por dados reais da Versão Digital ou
por estados vazios honestos.

---

## 7. Melhorias de usabilidade propostas

1. **Contraste:** vários textos em `#7A6540` sobre `#1A1208` ficam abaixo de 4.5:1. O texto
   secundário passa a `#D3C4B1` (`on-surface-variant` do `DESIGN.md`).
2. **Mobile:** as referências são todas desktop. A barra lateral passa a gaveta abaixo de
   1024 px; as tabelas passam a cartões abaixo de 768 px; o Kanban faz scroll horizontal com
   *snap* por coluna.
3. **3G:** sem vídeo em autoplay no hero; imagens com `next/image` em AVIF/WebP; Material
   Symbols substituídos por `lucide-react` (só os ícones usados entram no bundle).
4. **Acessibilidade:** estados financeiros não dependem só da cor (texto + ícone); foco
   visível dourado em todos os controlos.
5. **Formulário B2B:** 8 serviços como caixas com rótulo clicável; orçamento e prazo como
   listas fechadas; validação no servidor com Zod.

---

## 8. Pontos que precisam de esclarecimento

| # | Questão | Bloqueia |
|---|---|---|
| R-1 | Há autorização de algum cliente para aparecer no site (nome, logótipo, case)? | Bloco de clientes e portefólio |
| R-2 | Fotografias reais do Estúdio Talatona e dos trabalhos para o portefólio | Hero e portefólio |
| R-3 | O preço dos serviços é público? (PDF §6, «Preços e prazos de entrega») | Página de serviços |
| R-4 | Logótipo em vector (SVG) — as referências usam um símbolo de três cubos | Cabeçalho, favicon |
